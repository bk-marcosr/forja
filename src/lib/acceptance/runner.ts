import type { AcceptancePlan, AcceptanceStep, PlanRun, StepResult } from "./schema";

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; timeoutMs: number; maxBytes: number },
) => Promise<{ status: number; body: string }>;

export type RunOptions = {
  baseUrl: string;
  fetcher: FetchLike;
  auth?: { name: string; value: string } | null;
  runId?: string;
  deadlineMs?: number;
  now?: () => number;
};

const STEP_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const EXCERPT_CHARS = 500;

class StepError extends Error {}

/** Lê "a.0.b" de um JSON. "" devolve a raiz. */
export function readPath(data: unknown, path: string): unknown {
  if (!path) return data;
  let current: unknown = data;
  for (const key of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number(key);
      current = Number.isInteger(index) ? current.at(index) : undefined;
    } else if (typeof current === "object") {
      current = Object.hasOwn(current, key) ? (current as Record<string, unknown>)[key] : undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Substitui {{var}}. `encode` adapta o valor ao contexto (URL, JSON ou cabeçalho). */
function interpolate(template: string, vars: Map<string, string>, encode: (v: string) => string): string {
  return template.replace(/\{\{\s*(\$?[a-z][a-z0-9_]*)\s*\}\}/gi, (_, name: string) => {
    const value = vars.get(name);
    if (value === undefined) throw new StepError(`variável {{${name}}} não foi capturada`);
    return encode(value);
  });
}

const jsonEncode = (v: string) => JSON.stringify(v).slice(1, -1);

export function checkAssertion(json: unknown, a: AcceptanceStep["assertions"][number]): string | null {
  const actual = readPath(json, a.path);
  const label = a.path || "(raiz)";
  switch (a.op) {
    case "exists":
      return actual === undefined || actual === null ? `${label} ausente` : null;
    case "equals":
      return asText(actual) === a.value ? null : `${label}: esperado ${a.value}, veio ${asText(actual).slice(0, 120)}`;
    case "contains": {
      const expected = a.value ?? "";
      const ok = Array.isArray(actual) ? actual.some((item) => asText(item) === expected) : asText(actual).includes(expected);
      return ok ? null : `${label} não contém ${expected}`;
    }
    case "gte":
    case "lte": {
      const n = Number(actual);
      const limit = Number(a.value);
      if (actual === null || actual === undefined || Number.isNaN(n)) return `${label} não é número`;
      return (a.op === "gte" ? n >= limit : n <= limit) ? null : `${label}: ${n} ${a.op === "gte" ? "<" : ">"} ${limit}`;
    }
    case "length_gte": {
      const length = Array.isArray(actual) || typeof actual === "string" ? actual.length : null;
      if (length === null) return `${label} não é lista nem texto`;
      return length >= Number(a.value) ? null : `${label}: tamanho ${length} < ${a.value}`;
    }
  }
}

/**
 * Executa o plano em sequência. Para no primeiro passo que falha (os seguintes
 * dependem dele). Nunca devolve o valor do cabeçalho de autenticação.
 */
export async function runAcceptancePlan(plan: AcceptancePlan, options: RunOptions): Promise<PlanRun> {
  const now = options.now ?? Date.now;
  const started = now();
  const runId = options.runId ?? Math.random().toString(36).slice(2, 10);
  const deadline = started + (options.deadlineMs ?? 60_000);
  const base = new URL(options.baseUrl);
  const vars = new Map<string, string>([["$run", runId]]);
  const results: StepResult[] = [];
  let failed = false;

  for (const step of plan.steps) {
    const result: StepResult = {
      name: step.name,
      method: step.method,
      path: step.path,
      status: null,
      ok: false,
      skipped: failed,
      failures: [],
      durationMs: null,
      bodyExcerpt: null,
    };
    results.push(result);
    if (failed) continue;

    const stepStart = now();
    try {
      if (stepStart > deadline) throw new StepError("tempo total da execução esgotado");
      if (step.useAuth && !options.auth) throw new StepError("passo exige autenticação e não há credencial de teste configurada");

      const path = interpolate(step.path, vars, encodeURIComponent);
      const url = new URL(path, base);
      if (url.origin !== base.origin || !path.startsWith("/") || path.startsWith("//")) {
        throw new StepError("o passo tentou sair do domínio do deploy");
      }
      result.path = url.pathname + url.search;

      const headers: Record<string, string> = { Accept: "application/json", "X-Forja-Acceptance": runId };
      for (const h of step.headers) headers[h.name] = interpolate(h.value, vars, (v) => v.replace(/[\r\n]/g, ""));
      const body = step.body === null ? undefined : interpolate(step.body, vars, jsonEncode);
      if (body !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
        headers["Content-Type"] = "application/json";
      }
      if (step.useAuth && options.auth) headers[options.auth.name] = options.auth.value;

      const res = await options.fetcher(url.toString(), {
        method: step.method,
        headers,
        body,
        timeoutMs: Math.max(1_000, Math.min(STEP_TIMEOUT_MS, deadline - now())),
        maxBytes: MAX_RESPONSE_BYTES,
      });
      result.status = res.status;

      const allowed = step.expectStatus.length > 0 ? step.expectStatus : [200, 201, 202, 204];
      if (!allowed.includes(res.status)) result.failures.push(`status ${res.status}, esperado ${allowed.join(" ou ")}`);
      for (const fragment of step.expectBodyContains) {
        if (!res.body.includes(fragment)) result.failures.push(`corpo não contém "${fragment.slice(0, 80)}"`);
      }

      let json: unknown = undefined;
      const needsJson = step.assertions.length > 0 || step.capture.length > 0;
      if (needsJson) {
        try {
          json = JSON.parse(res.body);
        } catch {
          result.failures.push("resposta não é JSON");
        }
      }
      if (json !== undefined) {
        for (const a of step.assertions) {
          const failure = checkAssertion(json, a);
          if (failure) result.failures.push(failure);
        }
        for (const c of step.capture) {
          const value = readPath(json, c.path);
          if (value === undefined || value === null) result.failures.push(`não capturou ${c.variable} em ${c.path || "(raiz)"}`);
          else vars.set(c.variable, asText(value));
        }
      }
      result.ok = result.failures.length === 0;
      if (!result.ok) result.bodyExcerpt = res.body.slice(0, EXCERPT_CHARS);
    } catch (error) {
      result.failures.push(error instanceof Error ? error.message.slice(0, 300) : String(error));
    } finally {
      result.durationMs = now() - stepStart;
    }
    if (!result.ok) failed = true;
  }

  const passed = results.length > 0 && results.every((r) => r.ok);
  return {
    passed,
    runId,
    startedAt: new Date(started).toISOString(),
    durationMs: now() - started,
    steps: results,
    error: null,
  };
}
