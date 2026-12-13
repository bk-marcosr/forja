import { z } from "zod";

/**
 * Saída estruturada da revisão por LLM de um milestone.
 * `criteria` cobre só critérios llm_review; `testAdequacy` avalia se os testes
 * [AC-x.y] dos critérios ci realmente exercitam o comportamento.
 */
export const ReviewSchema = z.object({
  summary: z.string().describe("Visão geral do estado do milestone no commit, em 2 a 5 frases."),
  score: z.number().int().describe("Nota de 0 a 100 para a qualidade do código entregue no milestone."),
  criteria: z
    .array(
      z.object({
        code: z.string().describe("Código do critério sem o prefixo AC-, ex.: 2.1"),
        passed: z.boolean(),
        justification: z.string().describe("Evidência no código (arquivos/trechos) que sustenta o veredito."),
      }),
    )
    .describe("Veredito para cada critério com evidence_kind llm_review."),
  testAdequacy: z
    .array(
      z.object({
        code: z.string().describe("Código do critério ci, ex.: 1.2"),
        adequate: z.boolean(),
        note: z.string(),
      }),
    )
    .describe("Para cada critério ci: os testes marcados realmente verificam o comportamento?"),
  issues: z
    .array(
      z.object({
        severity: z.enum(["critical", "major", "minor"]),
        file: z.string(),
        line: z.number().int().nullable(),
        message: z.string(),
        suggestion: z.string(),
      }),
    )
    .describe("Problemas reais encontrados, do mais grave ao menos grave."),
});

export type Review = z.infer<typeof ReviewSchema>;

/** Normaliza campos que o JSON Schema não restringe (faixa da nota, tamanho da lista). */
export function normalizeReview(review: Review): Review {
  const severityOrder = { critical: 0, major: 1, minor: 2 } as const;
  return {
    ...review,
    score: Math.min(100, Math.max(0, Math.round(review.score))),
    criteria: review.criteria.map((c) => ({ ...c, code: c.code.replace(/^\[?AC-/i, "").replace(/\]$/, "") })),
    testAdequacy: review.testAdequacy.map((t) => ({ ...t, code: t.code.replace(/^\[?AC-/i, "").replace(/\]$/, "") })),
    issues: [...review.issues].sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]).slice(0, 15),
  };
}
