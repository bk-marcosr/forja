import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { probeablePaths, type Probe } from "@/lib/deploy/schema";
import { safeFetch, UnsafeUrlError } from "@/lib/net/safe-fetch";
import { ProjectSpecSchema } from "@/lib/spec/schema";
import { loadOpenMilestoneForProject, recordEvidenceAndEvaluate } from "@/lib/validation/collect";
import { enqueueJob } from "../queue";
import { RetryableJobError, type JobPayload } from "../types";

async function probe(url: string, okWhen: (status: number) => boolean): Promise<Probe> {
  try {
    const res = await safeFetch(url, { timeoutMs: 10_000, maxBytes: 64 * 1024 });
    return { url: res.url, status: res.status, ok: okWhen(res.status), durationMs: res.durationMs };
  } catch (error) {
    const message = error instanceof UnsafeUrlError ? error.message : error instanceof Error ? error.message : String(error);
    return { url, status: null, ok: false, durationMs: null, error: message.slice(0, 300) };
  }
}

/**
 * Health check do deploy: a URL raiz responde < 400 e as rotas GET públicas do
 * contrato não retornam 404/5xx. Resultado vira evidência dos critérios 'deploy'.
 */
export async function handleCheckDeploy({ projectId }: JobPayload<"check_deploy">): Promise<void> {
  const db = createAdminClient();
  const { data: project, error } = await db
    .from("projects")
    .select("status, deploy_url, project_specs(spec, version)")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw new RetryableJobError(`Falha ao ler projeto: ${error.message}`);
  if (!project || project.status !== "active" || !project.deploy_url) return;

  const specRow = [...(project.project_specs ?? [])].sort((a, b) => b.version - a.version)[0];
  const spec = specRow ? ProjectSpecSchema.safeParse(specRow.spec) : null;
  const paths = spec?.success ? probeablePaths(spec.data.api) : [];

  const root = await probe(project.deploy_url, (s) => s < 400);
  const base = new URL(project.deploy_url);
  const routes = root.ok
    ? await Promise.all(paths.map((p) => probe(new URL(p, base).toString(), (s) => s !== 404 && s < 500)))
    : [];
  const healthy = root.ok && routes.every((r) => r.ok);
  const checkedAt = new Date().toISOString();

  const { error: updError } = await db
    .from("projects")
    .update({
      deploy_checked_at: checkedAt,
      deploy_healthy: healthy,
      deploy_last_result: { root, routes, checkedAt } as unknown as Json,
    })
    .eq("id", projectId);
  if (updError) throw new RetryableJobError(`Falha ao salvar health check: ${updError.message}`);

  const milestone = await loadOpenMilestoneForProject(projectId);
  if (!milestone) return;
  const deployCriteria = milestone.acceptance_criteria.filter((c) => c.evidence_kind === "deploy");

  await recordEvidenceAndEvaluate(
    milestone.id,
    deployCriteria.map((c) => ({
      criterionId: c.id,
      kind: "deploy",
      passed: healthy,
      source: `deploy_check:${checkedAt}`,
      payload: { root, routes, checkedAt } as unknown as Json,
    })),
  );

  // Testes de aceite só contra deploy saudável, e só enquanto algum critério ainda não passou
  // (evita criar dados no app do dev a cada 30 min). Regressões entram pelo CI verde.
  if (!healthy) return;
  const acceptance = milestone.acceptance_criteria.filter((c) => c.evidence_kind === "acceptance_test");
  if (acceptance.length === 0) return;
  const { data: latest, error: evError } = await db
    .from("evidence")
    .select("criterion_id, passed, seq")
    .in("criterion_id", acceptance.map((c) => c.id))
    .order("seq", { ascending: false })
    .limit(200);
  if (evError) throw new RetryableJobError(`Falha ao ler evidências: ${evError.message}`);
  const passing = new Set<string>();
  const seen = new Set<string>();
  for (const e of latest ?? []) {
    if (seen.has(e.criterion_id)) continue;
    seen.add(e.criterion_id);
    if (e.passed) passing.add(e.criterion_id);
  }
  if (acceptance.every((c) => passing.has(c.id))) return;
  await enqueueJob("run_acceptance", { projectId, milestoneId: milestone.id }, { dedupeKey: `run_acceptance:${milestone.id}` });
}
