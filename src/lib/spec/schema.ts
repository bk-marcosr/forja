import { z } from "zod";

/**
 * Contrato do spec gerado pela LLM. É a fonte da verdade do projeto:
 * a UI, o banco (milestones/tarefas/critérios) e a validação derivam daqui.
 * Mudança incompatível => incrementar SPEC_SCHEMA_VERSION.
 */
export const SPEC_SCHEMA_VERSION = 1;

export const EVIDENCE_KINDS = ["repository", "ci", "deploy", "acceptance_test", "llm_review"] as const;

const AcceptanceCriterion = z.object({
  description: z.string().describe("Critério objetivo e verificável, em português."),
  gherkin: z.string().describe("Cenário em Gherkin (Dado/Quando/Então)."),
  evidenceKind: z
    .enum(EVIDENCE_KINDS)
    .describe(
      "Como a plataforma vai verificar: repository (estrutura/commits), ci (testes no CI), deploy (URL pública responde), acceptance_test (a plataforma gera e executa requisições HTTP contra a API pública do deploy; use só se o critério for verificável chamando rotas do contrato `api`, incluindo cadastro/login de uma conta de teste se necessário), llm_review (revisão de código; use só para qualidade, nunca como única evidência de um milestone).",
    ),
  required: z.boolean(),
});

const Task = z.object({
  title: z.string(),
  description: z.string().describe("O que fazer e o critério de pronto da tarefa."),
  estimateHours: z.number(),
});

const Milestone = z.object({
  title: z.string(),
  goal: z.string().describe("Resultado entregue ao fim do milestone."),
  tasks: z.array(Task),
  acceptanceCriteria: z.array(AcceptanceCriterion),
});

const StackItem = z.object({
  layer: z.string().describe("Ex.: frontend, backend, banco, auth, testes, infra, observabilidade."),
  choice: z.string().describe("Tecnologia concreta com versão major quando relevante."),
  justification: z.string(),
  alternativesConsidered: z.array(z.string()),
});

const Adr = z.object({
  title: z.string(),
  context: z.string(),
  decision: z.string(),
  consequences: z.string(),
});

const UserStory = z.object({
  id: z.string().describe("Ex.: US-01"),
  persona: z.string(),
  story: z.string().describe("Como <persona>, quero <ação>, para <benefício>."),
  priority: z.enum(["must", "should", "could"]),
  acceptance: z.array(z.string()).describe("Cenários Gherkin."),
});

const Screen = z.object({
  name: z.string(),
  purpose: z.string(),
  keyComponents: z.array(z.string()),
  states: z.array(z.string()).describe("Ex.: vazio, carregando, erro, sucesso."),
});

export const ProjectSpecSchema = z.object({
  title: z.string(),
  pitch: z.string().describe("Uma frase que descreve o produto."),
  difficulty: z.number().int().describe("1 (simples) a 5 (complexo)."),
  domainContext: z.string().describe("Contexto de negócio e problema real que o sistema resolve."),
  personas: z.array(z.object({ name: z.string(), needs: z.string() })),
  scope: z.array(z.string()),
  outOfScope: z.array(z.string()),
  userStories: z.array(UserStory),
  nonFunctionalRequirements: z.array(
    z.object({
      category: z.string().describe("performance, segurança, LGPD, acessibilidade, disponibilidade..."),
      requirement: z.string(),
      metric: z.string().describe("Métrica verificável."),
    }),
  ),
  architecture: z.object({
    style: z.string(),
    overview: z.string(),
    c4ContextMermaid: z.string().describe("Diagrama C4 de contexto em Mermaid (flowchart)."),
    c4ContainerMermaid: z.string().describe("Diagrama C4 de containers em Mermaid (flowchart)."),
    adrs: z.array(Adr),
  }),
  stack: z.array(StackItem),
  dataModel: z.object({
    erdMermaid: z.string().describe("erDiagram em Mermaid."),
    ddl: z.string().describe("DDL SQL das tabelas principais."),
  }),
  api: z.array(
    z.object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z.string(),
      description: z.string(),
      auth: z.boolean(),
    }),
  ),
  design: z.object({
    principles: z.array(z.string()),
    tokens: z.object({
      colors: z.array(z.object({ name: z.string(), hex: z.string(), usage: z.string() })),
      typography: z.array(z.object({ role: z.string(), font: z.string(), size: z.string() })),
      spacingScale: z.array(z.string()),
      radius: z.string(),
    }),
    screens: z.array(Screen),
  }),
  repositoryLayout: z.string().describe("Árvore de diretórios sugerida."),
  testingStrategy: z.string(),
  milestones: z.array(Milestone),
  learningOutcomes: z.array(z.string()).describe("O que o dev aprende ao concluir."),
});

export type ProjectSpec = z.infer<typeof ProjectSpecSchema>;

/** Validação de domínio que o JSON Schema não expressa. Retorna a lista de problemas. */
export function validateSpecInvariants(spec: ProjectSpec): string[] {
  const problems: string[] = [];
  if (spec.difficulty < 1 || spec.difficulty > 5) problems.push("difficulty fora de 1..5");
  if (spec.milestones.length < 3 || spec.milestones.length > 8) {
    problems.push(`esperado 3 a 8 milestones, veio ${spec.milestones.length}`);
  }
  spec.milestones.forEach((m, i) => {
    if (m.tasks.length === 0) problems.push(`milestone ${i + 1} sem tarefas`);
    const required = m.acceptanceCriteria.filter((c) => c.required);
    if (required.length === 0) problems.push(`milestone ${i + 1} sem critério obrigatório`);
    if (required.length > 0 && required.every((c) => c.evidenceKind === "llm_review")) {
      problems.push(`milestone ${i + 1} depende só de llm_review`);
    }
  });
  return problems;
}
