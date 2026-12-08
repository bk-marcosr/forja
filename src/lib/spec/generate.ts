import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { serverEnv } from "@/lib/env";
import { ProjectSpecSchema, validateSpecInvariants, type ProjectSpec } from "./schema";

export type GenerationContext = {
  level: string | null;
  knownStacks: string[];
  learningGoals: string[];
  hoursPerWeek: number | null;
  /** Projetos já feitos ou recusados, para não repetir domínio/stack. */
  history: { title: string; status: string; stack: string[] }[];
  rerollIndex: number;
};

export type GenerationResult = {
  spec: ProjectSpec;
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export class SpecGenerationError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "SpecGenerationError";
  }
}

// Prompt de sistema estável (sem dados variáveis) para aproveitar prompt caching.
const SYSTEM_PROMPT = `Você é um Staff Engineer e arquiteto de soluções que cria projetos de software guiados para um desenvolvedor praticar.

Gere UM projeto realista, de um domínio de negócio concreto (ex.: farmácia, clínica, logística, escola, oficina), com spec completo para ele só precisar desenvolver.

Regras:
- Escreva tudo em português do Brasil, técnico e direto.
- O escopo precisa caber nas horas disponíveis do desenvolvedor em 2 a 6 semanas. Corte escopo em vez de inflar.
- A stack é livre: escolha a mais adequada ao problema, com justificativa e alternativas. Varie em relação ao histórico quando fizer sentido, e use os objetivos de aprendizado como preferência, não obrigação.
- Siga padrões de mercado: separação de camadas, validação de entrada, tratamento de erro, testes automatizados, CI, variáveis de ambiente, LGPD quando houver dado pessoal.
- Diagramas em Mermaid válido. DDL em SQL válido.
- Milestones: 3 a 8, em ordem de entrega incremental. O primeiro deve terminar com o esqueleto rodando no CI e com deploy.
- Cada milestone precisa de critérios de aceite verificáveis por máquina. Use evidenceKind repository, ci, deploy ou acceptance_test como critérios obrigatórios. llm_review serve só como critério complementar de qualidade e nunca pode ser o único obrigatório de um milestone.
- Critérios de aceite precisam ser objetivos: rotas, status HTTP, comportamento observável, cobertura mínima, nunca "código limpo" ou "boa UX" sem métrica.
- difficulty de 1 a 5, coerente com o nível do desenvolvedor (um pouco acima do conforto dele).`;

function buildUserPrompt(ctx: GenerationContext): string {
  const history =
    ctx.history.length === 0
      ? "Nenhum projeto anterior."
      : ctx.history.map((h) => `- ${h.title} (${h.status}; stack: ${h.stack.join(", ") || "n/d"})`).join("\n");

  return `Perfil do desenvolvedor:
- Nível: ${ctx.level ?? "não informado"}
- Stacks que domina: ${ctx.knownStacks.join(", ") || "não informado"}
- Quer aprender: ${ctx.learningGoals.join(", ") || "não informado"}
- Horas por semana: ${ctx.hoursPerWeek ?? "não informado"}

Histórico de projetos (não repita domínio nem proponha algo equivalente):
${history}

${ctx.rerollIndex > 0 ? `Esta é a tentativa ${ctx.rerollIndex + 1}: o desenvolvedor recusou a proposta anterior, então proponha um domínio claramente diferente.` : ""}

Gere o spec completo do próximo projeto.`;
}

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: serverEnv().ANTHROPIC_API_KEY, timeout: 15 * 60 * 1000 });
  return client;
}

/**
 * Gera o spec com structured outputs (JSON Schema derivado do Zod).
 * Streaming evita timeout HTTP em saídas grandes; finalMessage() já devolve o objeto parseado.
 */
export async function generateProjectSpec(ctx: GenerationContext): Promise<GenerationResult> {
  const model = serverEnv().SPEC_MODEL;

  let message;
  try {
    const stream = anthropic().messages.stream({
      model,
      max_tokens: 64000,
      thinking: { type: "adaptive" },
      output_config: { effort: "high", format: zodOutputFormat(ProjectSpecSchema) },
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: buildUserPrompt(ctx) }],
    });
    message = await stream.finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      throw new SpecGenerationError("Limite de uso da API atingido. Tente de novo em alguns minutos.", true);
    }
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new SpecGenerationError("Credencial da Claude API inválida no servidor.", false);
    }
    if (error instanceof Anthropic.APIConnectionError) {
      throw new SpecGenerationError("Falha de conexão com a Claude API.", true);
    }
    if (error instanceof Anthropic.APIError) {
      throw new SpecGenerationError(`Claude API retornou erro ${error.status ?? "desconhecido"}.`, true);
    }
    throw error;
  }

  if (message.stop_reason === "refusal") {
    throw new SpecGenerationError("O modelo recusou gerar este projeto. Gere outra proposta.", true);
  }
  if (message.stop_reason === "max_tokens") {
    throw new SpecGenerationError("O spec excedeu o limite de tamanho. Gere outra proposta.", true);
  }

  const spec = message.parsed_output;
  if (!spec) throw new SpecGenerationError("A resposta não seguiu o schema do spec.", true);

  const problems = validateSpecInvariants(spec);
  if (problems.length > 0) {
    throw new SpecGenerationError(`Spec inválido: ${problems.join("; ")}.`, true);
  }

  return {
    spec,
    model: message.model,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  };
}
