import { describe, expect, it } from "vitest";
import { checkAssertion, readPath, runAcceptancePlan, type FetchLike } from "@/lib/acceptance/runner";
import { validatePlan, type AcceptancePlan, type AcceptanceStep } from "@/lib/acceptance/schema";

const step = (over: Partial<AcceptanceStep>): AcceptanceStep => ({
  name: "passo",
  method: "GET",
  path: "/",
  useAuth: false,
  headers: [],
  body: null,
  expectStatus: [200],
  expectBodyContains: [],
  assertions: [],
  capture: [],
  ...over,
});

const plan = (steps: AcceptanceStep[], over: Partial<AcceptancePlan> = {}): AcceptancePlan => ({
  feasible: true,
  reason: "prova o critério",
  requiresAuth: steps.some((s) => s.useAuth),
  steps,
  ...over,
});

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

/** Fake do deploy: uma API de produtos em memória. */
function fakeApi(): { fetcher: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const produtos: { id: number; nome: string; estoque: number }[] = [];
  const fetcher: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const { pathname } = new URL(url);
    if (init.method === "POST" && pathname === "/api/produtos") {
      const data = JSON.parse(init.body ?? "{}");
      if (!data.nome) return { status: 422, body: JSON.stringify({ erro: "nome obrigatório" }) };
      const produto = { id: produtos.length + 1, nome: data.nome, estoque: data.estoque ?? 0 };
      produtos.push(produto);
      return { status: 201, body: JSON.stringify(produto) };
    }
    const match = pathname.match(/^\/api\/produtos\/(\d+)$/);
    if (init.method === "GET" && match) {
      const produto = produtos.find((p) => p.id === Number(match[1]));
      return produto ? { status: 200, body: JSON.stringify(produto) } : { status: 404, body: "{}" };
    }
    if (init.method === "GET" && pathname === "/api/privado") {
      return init.headers.Authorization === "Bearer segredo" ? { status: 200, body: '{"ok":true}' } : { status: 401, body: "{}" };
    }
    return { status: 404, body: "não encontrado" };
  };
  return { fetcher, calls };
}

describe("runAcceptancePlan", () => {
  it("encadeia passos com capture, {{$run}} e asserções", async () => {
    const { fetcher, calls } = fakeApi();
    const run = await runAcceptancePlan(
      plan([
        step({
          name: "cria",
          method: "POST",
          path: "/api/produtos",
          body: '{"nome":"dipirona-{{$run}}","estoque":5}',
          expectStatus: [201],
          capture: [{ variable: "produto_id", path: "id" }],
        }),
        step({
          name: "lê",
          path: "/api/produtos/{{produto_id}}",
          assertions: [
            { path: "nome", op: "equals", value: "dipirona-r1" },
            { path: "estoque", op: "gte", value: "5" },
          ],
        }),
      ]),
      { baseUrl: "https://app.exemplo.com", fetcher, runId: "r1" },
    );
    expect(run.passed).toBe(true);
    expect(calls[1].url).toBe("https://app.exemplo.com/api/produtos/1");
    expect(calls[0].headers["Content-Type"]).toBe("application/json");
    expect(calls[0].headers["X-Forja-Acceptance"]).toBe("r1");
  });

  it("para no primeiro passo que falha e marca os seguintes como pulados", async () => {
    const { fetcher, calls } = fakeApi();
    const run = await runAcceptancePlan(
      plan([
        step({ method: "POST", path: "/api/produtos", body: "{}", expectStatus: [201] }),
        step({ path: "/api/produtos/1" }),
      ]),
      { baseUrl: "https://app.exemplo.com", fetcher },
    );
    expect(run.passed).toBe(false);
    expect(run.steps[0].failures[0]).toMatch(/status 422/);
    expect(run.steps[0].bodyExcerpt).toContain("nome obrigatório");
    expect(run.steps[1].skipped).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("injeta a credencial só nos passos useAuth e nunca a devolve no resultado", async () => {
    const { fetcher, calls } = fakeApi();
    const run = await runAcceptancePlan(
      plan([step({ path: "/api/privado", useAuth: true, assertions: [{ path: "ok", op: "equals", value: "true" }] })]),
      { baseUrl: "https://app.exemplo.com", fetcher, auth: { name: "Authorization", value: "Bearer segredo" } },
    );
    expect(run.passed).toBe(true);
    expect(calls[0].headers.Authorization).toBe("Bearer segredo");
    expect(JSON.stringify(run)).not.toContain("segredo");
  });

  it("falha sem credencial quando o passo exige autenticação", async () => {
    const { fetcher, calls } = fakeApi();
    const run = await runAcceptancePlan(plan([step({ path: "/api/privado", useAuth: true })]), {
      baseUrl: "https://app.exemplo.com",
      fetcher,
    });
    expect(run.passed).toBe(false);
    expect(run.steps[0].failures[0]).toMatch(/autenticação/);
    expect(calls).toHaveLength(0);
  });

  it("não sai do domínio do deploy nem com variável maliciosa", async () => {
    const { fetcher, calls } = fakeApi();
    const evil: FetchLike = async (url, init) =>
      url.endsWith("/start") ? { status: 200, body: JSON.stringify({ next: "//evil.com/x" }) } : fetcher(url, init);
    const run = await runAcceptancePlan(
      plan([
        step({ path: "/start", capture: [{ variable: "next", path: "next" }] }),
        step({ path: "/{{next}}" }), // encodeURIComponent mantém no mesmo host
      ]),
      { baseUrl: "https://app.exemplo.com", fetcher: evil },
    );
    expect(run.steps[1].path).toBe("/%2F%2Fevil.com%2Fx");
    expect(calls.every((c) => new URL(c.url).host === "app.exemplo.com")).toBe(true);

    const direct = await runAcceptancePlan(plan([step({ path: "//evil.com/x" })]), { baseUrl: "https://app.exemplo.com", fetcher });
    expect(direct.passed).toBe(false);
    expect(direct.steps[0].failures[0]).toMatch(/domínio/);
  });

  it("escapa valores capturados dentro do corpo JSON", async () => {
    const calls: Call[] = [];
    const fetcher: FetchLike = async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      return calls.length === 1 ? { status: 200, body: JSON.stringify({ nome: 'a"b\\c' }) } : { status: 200, body: "{}" };
    };
    await runAcceptancePlan(
      plan([
        step({ path: "/a", capture: [{ variable: "nome", path: "nome" }] }),
        step({ method: "POST", path: "/b", body: '{"nome":"{{nome}}"}' }),
      ]),
      { baseUrl: "https://app.exemplo.com", fetcher },
    );
    expect(JSON.parse(calls[1].body!)).toEqual({ nome: 'a"b\\c' });
  });

  it("reporta variável não capturada e erro de rede sem lançar", async () => {
    const failing: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    const missing = await runAcceptancePlan(plan([step({ path: "/x/{{id}}" })]), { baseUrl: "https://a.com", fetcher: failing });
    expect(missing.steps[0].failures[0]).toMatch(/\{\{id\}\}/);
    const network = await runAcceptancePlan(plan([step({ path: "/x" })]), { baseUrl: "https://a.com", fetcher: failing });
    expect(network.steps[0].failures[0]).toBe("ECONNREFUSED");
  });

  it("respeita o prazo total", async () => {
    let t = 0;
    const fetcher: FetchLike = async () => {
      t += 40_000;
      return { status: 200, body: "{}" };
    };
    const run = await runAcceptancePlan(plan([step({}), step({}), step({})]), {
      baseUrl: "https://a.com",
      fetcher,
      now: () => t,
      deadlineMs: 60_000,
    });
    expect(run.steps[0].ok).toBe(true);
    expect(run.steps[1].ok).toBe(true);
    expect(run.steps[2].failures[0]).toMatch(/tempo/);
  });
});

describe("asserções", () => {
  const json = { itens: [{ nome: "a" }, { nome: "b" }], total: 2, tags: ["x", "y"], vazio: null };
  it("readPath navega objetos e listas", () => {
    expect(readPath(json, "itens.1.nome")).toBe("b");
    expect(readPath(json, "itens.-1.nome")).toBe("b");
    expect(readPath(json, "itens.9.nome")).toBeUndefined();
    expect(readPath(json, "__proto__")).toBeUndefined();
    expect(readPath(json, "")).toBe(json);
  });
  it.each([
    [{ path: "total", op: "equals", value: "2" }, true],
    [{ path: "total", op: "equals", value: "3" }, false],
    [{ path: "tags", op: "contains", value: "y" }, true],
    [{ path: "itens.0.nome", op: "contains", value: "a" }, true],
    [{ path: "total", op: "lte", value: "1" }, false],
    [{ path: "itens", op: "length_gte", value: "2" }, true],
    [{ path: "vazio", op: "exists", value: null }, false],
    [{ path: "itens", op: "gte", value: "1" }, false],
  ] as const)("%o -> %s", (assertion, ok) => {
    expect(checkAssertion(json, { ...assertion }) === null).toBe(ok);
  });
});

describe("validatePlan", () => {
  it("aceita plano bem formado e ignora regras em plano inviável", () => {
    expect(validatePlan(plan([step({ path: "/api" })]))).toEqual([]);
    expect(validatePlan(plan([], { feasible: false }))).toEqual([]);
  });
  it("recusa path absoluto, cabeçalho proibido, variável inválida e excesso de passos", () => {
    const problems = validatePlan(
      plan([
        step({ path: "https://evil.com" }),
        step({ headers: [{ name: "Host", value: "x" }] }),
        step({ capture: [{ variable: "Id-Errado", path: "id" }] }),
        step({ assertions: [{ path: "a", op: "gte", value: "abc" }] }),
        ...Array.from({ length: 10 }, () => step({})),
      ]),
    );
    expect(problems.join("\n")).toMatch(/path precisa ser relativo/);
    expect(problems.join("\n")).toMatch(/cabeçalho não permitido/);
    expect(problems.join("\n")).toMatch(/variável inválida/);
    expect(problems.join("\n")).toMatch(/não numérico/);
    expect(problems.join("\n")).toMatch(/mais de 12 passos/);
  });
  it("exige requiresAuth coerente com os passos", () => {
    expect(validatePlan(plan([step({ useAuth: true })], { requiresAuth: false }))).toContain("requiresAuth inconsistente com os passos");
  });
});
