import type { ProjectSpec } from "@/lib/spec/schema";

export function buildSpec(overrides: Partial<ProjectSpec> = {}): ProjectSpec {
  const milestone = (n: number): ProjectSpec["milestones"][number] => ({
    title: `Milestone ${n}`,
    goal: `Entrega ${n}`,
    tasks: [{ title: `Tarefa ${n}`, description: "Fazer algo verificável", estimateHours: 3 }],
    acceptanceCriteria: [
      {
        description: "CI verde na main",
        gherkin: "Dado um push na main\nQuando o CI rodar\nEntão todos os testes passam",
        evidenceKind: "ci",
        required: true,
      },
      {
        description: "Revisão de qualidade",
        gherkin: "Dado o diff\nQuando revisado\nEntão não há problemas graves",
        evidenceKind: "llm_review",
        required: false,
      },
    ],
  });

  return {
    title: "Sistema para farmácia",
    pitch: "Controle de estoque e vendas para farmácias de bairro.",
    difficulty: 3,
    domainContext: "Farmácias pequenas controlam estoque em planilhas.",
    personas: [{ name: "Balconista", needs: "Registrar vendas rápido" }],
    scope: ["Cadastro de produtos"],
    outOfScope: ["Integração fiscal"],
    userStories: [
      {
        id: "US-01",
        persona: "Balconista",
        story: "Como balconista, quero registrar uma venda, para baixar o estoque.",
        priority: "must",
        acceptance: ["Dado um produto em estoque\nQuando vendo 1 unidade\nEntão o estoque diminui 1"],
      },
    ],
    nonFunctionalRequirements: [{ category: "performance", requirement: "Busca rápida", metric: "p95 < 300ms" }],
    architecture: {
      style: "Monólito modular",
      overview: "API REST + SPA",
      c4ContextMermaid: "flowchart LR\n  A-->B",
      c4ContainerMermaid: "flowchart LR\n  A-->B",
      adrs: [{ title: "Postgres", context: "Dados relacionais", decision: "Usar Postgres", consequences: "Migrations" }],
    },
    stack: [{ layer: "backend", choice: "Go 1.24", justification: "Simples", alternativesConsidered: ["Node"] }],
    dataModel: { erdMermaid: "erDiagram\n  PRODUTO ||--o{ VENDA : tem", ddl: "create table produto (id uuid primary key);" },
    api: [{ method: "GET", path: "/produtos", description: "Lista", auth: true }],
    design: {
      principles: ["Clareza"],
      tokens: {
        colors: [{ name: "primária", hex: "#0ea5e9", usage: "ações" }],
        typography: [{ role: "corpo", font: "Inter", size: "16px" }],
        spacingScale: ["4px", "8px"],
        radius: "8px",
      },
      screens: [{ name: "Vendas", purpose: "Registrar venda", keyComponents: ["Busca"], states: ["vazio", "erro"] }],
    },
    repositoryLayout: "cmd/\ninternal/",
    testingStrategy: "Unitários + integração",
    milestones: [milestone(1), milestone(2), milestone(3)],
    learningOutcomes: ["Go"],
    ...overrides,
  };
}
