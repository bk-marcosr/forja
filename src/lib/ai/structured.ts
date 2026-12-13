import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { serverEnv } from "@/lib/env";
import { PermanentJobError, RetryableJobError } from "@/lib/jobs/types";

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: serverEnv().ANTHROPIC_API_KEY, timeout: 10 * 60 * 1000 });
  return client;
}

export type StructuredCallOptions<T extends z.ZodType> = {
  schema: T;
  system: string;
  user: string;
  model?: string;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
  /** Prazo da requisição; mantém a invocação abaixo do limite da função (300 s no Hobby). */
  timeoutMs?: number;
};

export type StructuredResult<T> = { data: T; model: string; inputTokens: number; outputTokens: number };

/**
 * Chamada síncrona (streaming) com structured outputs para tarefas curtas dentro de
 * jobs (check-in, plano de aceite). Tarefas longas usam ai/batch.ts.
 * Converte falhas da API nos erros que o worker entende (retry ou falha definitiva).
 */
export async function structuredCall<T extends z.ZodType>(opts: StructuredCallOptions<T>): Promise<StructuredResult<z.infer<T>>> {
  const model = opts.model ?? serverEnv().SPEC_MODEL;
  let message;
  try {
    const stream = anthropic().messages.stream({
      model,
      max_tokens: opts.maxTokens ?? 32000,
      thinking: { type: "adaptive" },
      output_config: { effort: opts.effort ?? "medium", format: zodOutputFormat(opts.schema) },
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: opts.user }],
    }, { timeout: opts.timeoutMs ?? 170_000, maxRetries: 1 });
    message = await stream.finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new PermanentJobError("Credencial da Claude API inválida.");
    }
    if (error instanceof Anthropic.BadRequestError) {
      throw new PermanentJobError(`Requisição recusada pela Claude API: ${error.message}`);
    }
    if (error instanceof Anthropic.APIError) {
      throw new RetryableJobError(`Claude API ${error.status ?? "?"}: ${error.message}`);
    }
    throw new RetryableJobError(error instanceof Error ? error.message : String(error));
  }

  if (message.stop_reason === "refusal") throw new PermanentJobError("O modelo recusou a solicitação.");
  if (message.stop_reason === "max_tokens") throw new RetryableJobError("Resposta excedeu o limite de tokens.");
  const data = message.parsed_output;
  if (data === null || data === undefined) throw new RetryableJobError("Resposta fora do schema.");

  return {
    data: data as z.infer<T>,
    model: message.model,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
}
