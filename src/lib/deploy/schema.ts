import { z } from "zod";

export const ProbeSchema = z.object({
  url: z.string(),
  status: z.number().nullable(),
  ok: z.boolean(),
  durationMs: z.number().nullable(),
  error: z.string().optional(),
});

/** Resultado do último health check, gravado em projects.deploy_last_result. */
export const DeployResultSchema = z.object({
  root: ProbeSchema,
  routes: z.array(ProbeSchema),
  checkedAt: z.string(),
});

export type Probe = z.infer<typeof ProbeSchema>;
export type DeployResult = z.infer<typeof DeployResultSchema>;

const MAX_ROUTE_PROBES = 5;

/** Rotas GET públicas e sem parâmetro do contrato da API: sondadas para confirmar que existem. */
export function probeablePaths(api: { method: string; path: string; auth: boolean }[]): string[] {
  return api
    .filter((r) => r.method === "GET" && !r.auth && r.path.startsWith("/") && !/[:{}*\[\]]/.test(r.path))
    .map((r) => r.path.split("?")[0])
    .filter((path, i, all) => all.indexOf(path) === i)
    .slice(0, MAX_ROUTE_PROBES);
}
