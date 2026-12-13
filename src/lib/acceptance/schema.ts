import { z } from "zod";

/**
 * Plano de teste de aceite: requisições HTTP contra a API pública do deploy.
 * Gerado pela LLM a partir do Gherkin e do contrato; executado pela plataforma.
 */
const Assertion = z.object({
  path: z.string().describe('Caminho no JSON da resposta com pontos, ex.: "items.0.nome". Vazio = raiz.'),
  op: z.enum(["exists", "equals", "contains", "gte", "lte", "length_gte"]),
  value: z.string().nullable().describe("Valor esperado como texto. null apenas para exists."),
});

const Step = z.object({
  name: z.string().describe("O que o passo verifica, em português."),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().describe("Caminho relativo começando com /. Pode usar {{variavel}} capturada antes e {{$run}} (id único da execução)."),
  useAuth: z.boolean().describe("true para enviar o cabeçalho de autenticação de teste configurado pelo dev."),
  headers: z.array(z.object({ name: z.string(), value: z.string() })),
  body: z.string().nullable().describe("Corpo JSON como texto (ou null). Pode usar {{variavel}} e {{$run}}."),
  expectStatus: z.array(z.number().int()).describe("Status HTTP aceitos, ex.: [200] ou [201]."),
  expectBodyContains: z.array(z.string()).describe("Trechos de texto que precisam aparecer no corpo."),
  assertions: z.array(Assertion),
  capture: z
    .array(z.object({ variable: z.string().describe("Nome em snake_case."), path: z.string() }))
    .describe("Valores do JSON da resposta guardados para os próximos passos."),
});

export const AcceptancePlanSchema = z.object({
  feasible: z.boolean().describe("false se o critério não pode ser verificado só com HTTP contra a API pública."),
  reason: z.string().describe("Como o plano prova o critério; ou, se inviável, o que o dev precisa expor ou configurar."),
  requiresAuth: z.boolean().describe("true se algum passo depende do cabeçalho de autenticação de teste."),
  steps: z.array(Step),
});

export type AcceptancePlan = z.infer<typeof AcceptancePlanSchema>;
export type AcceptanceStep = z.infer<typeof Step>;

export const MAX_STEPS = 12;
export const MAX_PLAN_GENERATIONS = 3;
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "proxy-authorization"]);
const VARIABLE_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** Regras que o JSON Schema não expressa. Retorna a lista de problemas (vazia = plano válido). */
export function validatePlan(plan: AcceptancePlan): string[] {
  const problems: string[] = [];
  if (!plan.feasible) return problems;
  if (plan.steps.length === 0) problems.push("plano viável sem passos");
  if (plan.steps.length > MAX_STEPS) problems.push(`mais de ${MAX_STEPS} passos`);
  plan.steps.forEach((s, i) => {
    const n = i + 1;
    if (!s.path.startsWith("/") || s.path.startsWith("//") || s.path.includes("://") || s.path.includes("\\")) {
      problems.push(`passo ${n}: path precisa ser relativo e começar com /`);
    }
    if (s.expectStatus.some((code) => code < 100 || code > 599)) problems.push(`passo ${n}: status inválido`);
    for (const h of s.headers) {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(h.name) || FORBIDDEN_HEADERS.has(h.name.toLowerCase())) {
        problems.push(`passo ${n}: cabeçalho não permitido (${h.name})`);
      }
    }
    for (const a of s.assertions) {
      if (a.op !== "exists" && a.value === null) problems.push(`passo ${n}: asserção ${a.op} sem valor`);
      if ((a.op === "gte" || a.op === "lte" || a.op === "length_gte") && Number.isNaN(Number(a.value))) {
        problems.push(`passo ${n}: asserção ${a.op} com valor não numérico`);
      }
    }
    for (const c of s.capture) if (!VARIABLE_RE.test(c.variable)) problems.push(`passo ${n}: variável inválida (${c.variable})`);
    if (s.body !== null && s.body.length > 20_000) problems.push(`passo ${n}: corpo grande demais`);
  });
  if (plan.requiresAuth !== plan.steps.some((s) => s.useAuth)) problems.push("requiresAuth inconsistente com os passos");
  return problems;
}

/** Resultado de uma execução, gravado no payload da evidência. */
export const StepResultSchema = z.object({
  name: z.string(),
  method: z.string(),
  path: z.string(),
  status: z.number().nullable(),
  ok: z.boolean(),
  skipped: z.boolean(),
  failures: z.array(z.string()),
  durationMs: z.number().nullable(),
  bodyExcerpt: z.string().nullable(),
});

export const PlanRunSchema = z.object({
  passed: z.boolean(),
  runId: z.string(),
  startedAt: z.string(),
  durationMs: z.number(),
  steps: z.array(StepResultSchema),
  error: z.string().nullable(),
});

export type StepResult = z.infer<typeof StepResultSchema>;
export type PlanRun = z.infer<typeof PlanRunSchema>;
