import { describe, expect, it } from "vitest";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ProjectSpecSchema, validateSpecInvariants } from "@/lib/spec/schema";
import { buildSpec } from "./fixtures";

describe("ProjectSpecSchema", () => {
  it("aceita um spec completo", () => {
    expect(ProjectSpecSchema.safeParse(buildSpec()).success).toBe(true);
  });

  it("converte para o formato de structured outputs sem erro", () => {
    expect(() => zodOutputFormat(ProjectSpecSchema)).not.toThrow();
  });
});

describe("validateSpecInvariants", () => {
  it("não aponta problemas num spec válido", () => {
    expect(validateSpecInvariants(buildSpec())).toEqual([]);
  });

  it("rejeita milestone que depende só de revisão por LLM", () => {
    const spec = buildSpec();
    spec.milestones[0].acceptanceCriteria = [
      { description: "Código bom", gherkin: "-", evidenceKind: "llm_review", required: true },
    ];
    expect(validateSpecInvariants(spec)).toContain("milestone 1 depende só de llm_review");
  });

  it("rejeita quantidade de milestones fora de 3..8", () => {
    const spec = buildSpec();
    spec.milestones = spec.milestones.slice(0, 2);
    expect(validateSpecInvariants(spec)[0]).toMatch(/3 a 8 milestones/);
  });

  it("rejeita milestone sem critério obrigatório e dificuldade inválida", () => {
    const spec = buildSpec({ difficulty: 9 });
    spec.milestones[1].acceptanceCriteria = spec.milestones[1].acceptanceCriteria.map((c) => ({ ...c, required: false }));
    const problems = validateSpecInvariants(spec);
    expect(problems).toContain("difficulty fora de 1..5");
    expect(problems).toContain("milestone 2 sem critério obrigatório");
  });
});
