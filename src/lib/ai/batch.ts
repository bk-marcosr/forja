import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { PermanentJobError, RetryableJobError } from "@/lib/jobs/types";
import { anthropic } from "./structured";

/**
 * Chamadas longas (spec completo, revisão de repositório) vão pela Message Batches API:
 * o job envia, cede a vez e volta para buscar o resultado. Nenhuma invocação fica
 * presa esperando a geração, e o batch custa metade do preço.
 */
export type BatchRequest<T extends z.ZodType> = {
  customId: string;
  schema: T;
  system: string;
  user: string;
  model: string;
  effort: "low" | "medium" | "high";
  maxTokens: number;
};

export type BatchOutcome<T> =
  | { status: "pending" }
  | { status: "done"; data: T; model: string; inputTokens: number; outputTokens: number };

function mapApiError(error: unknown): never {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    throw new PermanentJobError("Credencial da Claude API inválida.");
  }
  if (error instanceof Anthropic.BadRequestError) throw new PermanentJobError(`Requisição recusada pela Claude API: ${error.message}`);
  if (error instanceof Anthropic.NotFoundError) throw new RetryableJobError("Batch não encontrado; reenviando.");
  if (error instanceof Anthropic.APIError) throw new RetryableJobError(`Claude API ${error.status ?? "?"}: ${error.message}`);
  throw new RetryableJobError(error instanceof Error ? error.message : String(error));
}

export async function submitStructuredBatch<T extends z.ZodType>(req: BatchRequest<T>): Promise<string> {
  // Só o JSON Schema vai na requisição; o parse é feito na coleta.
  const { type, schema } = zodOutputFormat(req.schema);
  try {
    const batch = await anthropic().messages.batches.create({
      requests: [
        {
          custom_id: req.customId,
          params: {
            model: req.model,
            max_tokens: req.maxTokens,
            thinking: { type: "adaptive" },
            output_config: { effort: req.effort, format: { type, schema } },
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: req.user }],
          },
        },
      ],
    });
    return batch.id;
  } catch (error) {
    mapApiError(error);
  }
}

/** Lê o batch. pending enquanto processa; falha definitiva ou retry conforme o resultado. */
export async function collectStructuredBatch<T extends z.ZodType>(
  batchId: string,
  customId: string,
  schema: T,
): Promise<BatchOutcome<z.infer<T>>> {
  try {
    const batch = await anthropic().messages.batches.retrieve(batchId);
    if (batch.processing_status !== "ended") return { status: "pending" };

    const results = await anthropic().messages.batches.results(batchId);
    for await (const item of results) {
      if (item.custom_id !== customId) continue;
      const result = item.result;
      if (result.type === "errored") throw new RetryableJobError(`Batch com erro: ${JSON.stringify(result.error).slice(0, 300)}`);
      if (result.type !== "succeeded") throw new RetryableJobError(`Batch ${result.type}; reenviando.`);

      const message = result.message;
      if (message.stop_reason === "refusal") throw new PermanentJobError("O modelo recusou a solicitação.");
      if (message.stop_reason === "max_tokens") throw new RetryableJobError("Resposta excedeu o limite de tokens.");
      const text = message.content.find((b) => b.type === "text");
      if (!text || text.type !== "text") throw new RetryableJobError("Resposta sem conteúdo de texto.");

      let json: unknown;
      try {
        json = JSON.parse(text.text);
      } catch {
        throw new RetryableJobError("Resposta não é JSON válido.");
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new RetryableJobError(`Resposta fora do schema: ${parsed.error.message.slice(0, 300)}`);
      return {
        status: "done",
        data: parsed.data,
        model: message.model,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      };
    }
    throw new RetryableJobError("Resultado do batch não encontrado.");
  } catch (error) {
    if (error instanceof RetryableJobError || error instanceof PermanentJobError) throw error;
    mapApiError(error);
  }
}
