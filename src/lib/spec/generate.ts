import "server-only";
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
- acceptance_test é executado pela plataforma com requisições HTTP contra o deploy: só use quando o cenário puder ser provado chamando rotas do contrato \`api\` (inclua rotas públicas de health, cadastro e login quando o fluxo exigir autenticação). Para comportamento de interface, use ci (testes E2E no CI do dev).
- deploy é verificado por health check: a raiz da URL pública responde sem erro e as rotas GET públicas sem parâmetro do contrato existem.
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

/** Parâmetros da geração do spec (enviada via Message Batches pelo job). */
export function buildSpecRequest(ctx: GenerationContext, customId: string) {
  return {
    customId,
    schema: ProjectSpecSchema,
    system: SYSTEM_PROMPT,
    user: buildUserPrompt(ctx),
    model: serverEnv().SPEC_MODEL,
    effort: "high" as const,
    maxTokens: 64000,
  };
}

/** Regras de domínio sobre o spec já parseado. Spec inválido: gera de novo. */
export function assertValidSpec(spec: ProjectSpec): ProjectSpec {
  const problems = validateSpecInvariants(spec);
  if (problems.length > 0) throw new SpecGenerationError(`Spec inválido: ${problems.join("; ")}.`, true);
  return spec;
}
