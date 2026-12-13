import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { localDay } from "@/lib/checkin/schema";
import { probeablePaths } from "@/lib/deploy/schema";
import { normalizeReview, type Review } from "@/lib/review/schema";

vi.mock("server-only", () => ({}));
const { renderSnapshot, snapshotFromZip } = await import("@/lib/github/snapshot");

describe("probeablePaths", () => {
  it("só GET público, sem parâmetro, sem duplicata e no máximo 5", () => {
    const api = [
      { method: "GET", path: "/health", auth: false },
      { method: "GET", path: "/produtos", auth: true },
      { method: "POST", path: "/vendas", auth: false },
      { method: "GET", path: "/produtos/:id", auth: false },
      { method: "GET", path: "/produtos/{id}", auth: false },
      { method: "GET", path: "/arquivos/*", auth: false },
      { method: "GET", path: "relativo", auth: false },
      { method: "GET", path: "/catalogo?pagina=1", auth: false },
      { method: "GET", path: "/catalogo", auth: false },
      ...["/a", "/b", "/c", "/d"].map((path) => ({ method: "GET", path, auth: false })),
    ];
    expect(probeablePaths(api)).toEqual(["/health", "/catalogo", "/a", "/b", "/c"]);
  });
});

describe("snapshotFromZip", () => {
  const root = "dono-repo-abc123/";
  const zip = zipSync({
    [`${root}README.md`]: strToU8("# Projeto"),
    [`${root}src/vendas.ts`]: strToU8("export const vender = () => 1;"),
    [`${root}src/vendas.test.ts`]: strToU8('it("[AC-1.2] vende", () => {});'),
    [`${root}node_modules/lib/index.js`]: strToU8("lixo"),
    [`${root}package-lock.json`]: strToU8("{}"),
    [`${root}logo.png`]: new Uint8Array([137, 80, 78, 71]),
    [`${root}src/grande.ts`]: strToU8("x".repeat(50_000)),
    [`${root}src/binario.ts`]: new Uint8Array([104, 0, 105]),
  });

  it("remove a raiz, ignora vendor/lock/binário e prioriza arquivos com [AC-", () => {
    const { files } = snapshotFromZip(zip);
    const paths = files.map((f) => f.path);
    expect(paths[0]).toBe("src/vendas.test.ts");
    expect(paths[1]).toBe("README.md");
    expect(paths).toContain("src/vendas.ts");
    expect(paths.some((p) => p.includes("node_modules") || p.endsWith(".png") || p.endsWith("lock.json"))).toBe(false);
    expect(paths).not.toContain("src/binario.ts");
    expect(files.find((f) => f.path === "src/grande.ts")?.content).toContain("truncado");
  });

  it("respeita o orçamento e lista o que ficou de fora", () => {
    const { files, omitted } = snapshotFromZip(zip, 1_000);
    expect(files.reduce((n, f) => n + f.content.length, 0)).toBeLessThanOrEqual(1_000);
    expect(omitted).toContain("src/grande.ts");
  });

  it("renderSnapshot envolve cada arquivo numa tag com o caminho", () => {
    expect(renderSnapshot([{ path: 'a"b.ts', content: "x" }])).toBe("<file path=\"a'b.ts\">\nx\n</file>");
  });
});

describe("normalizeReview", () => {
  it("limita a nota, tira o prefixo AC- e ordena problemas por gravidade", () => {
    const review: Review = {
      summary: "ok",
      score: 140,
      criteria: [{ code: "[AC-1.2]", passed: true, justification: "x" }],
      testAdequacy: [{ code: "AC-1.1", adequate: false, note: "vazio" }],
      issues: [
        { severity: "minor", file: "a", line: null, message: "m", suggestion: "s" },
        { severity: "critical", file: "b", line: 1, message: "m", suggestion: "s" },
      ],
    };
    const n = normalizeReview(review);
    expect(n.score).toBe(100);
    expect(n.criteria[0].code).toBe("1.2");
    expect(n.testAdequacy[0].code).toBe("1.1");
    expect(n.issues.map((i) => i.severity)).toEqual(["critical", "minor"]);
  });
});

describe("localDay", () => {
  it("usa o fuso informado, não o UTC", () => {
    const instant = new Date("2026-12-14T02:00:00Z"); // 23h do dia 13 em Belém (UTC-3)
    expect(localDay("America/Belem", instant)).toBe("2026-12-13");
    expect(localDay("UTC", instant)).toBe("2026-12-14");
  });
});
