import "server-only";
import { GithubApiError, installationDownload, installationRequest, type Artifact } from "@/lib/github/client";
import { loadOpenMilestoneForRepo, recordEvidenceAndEvaluate } from "@/lib/validation/collect";
import { REPORT_ARTIFACT_NAME, evaluateCriteria, parseReportArchive } from "@/lib/validation/junit";
import { enqueueJob } from "../queue";
import { PermanentJobError, RetryableJobError, type JobPayload } from "../types";

const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024;
const ACCEPTANCE_DELAY_SECONDS = 180;

function wrapGithubError(error: unknown): never {
  if (error instanceof GithubApiError) {
    throw error.retryable ? new RetryableJobError(error.message) : new PermanentJobError(error.message);
  }
  throw error;
}

/**
 * CI terminou na branch padrão: baixa o relatório JUnit publicado como artifact
 * "forja-report" e marca os critérios 'ci' cujos testes carregam o código [AC-x.y].
 */
export async function handleWorkflowRun(payload: JobPayload<"github_workflow_run">): Promise<void> {
  const ctx = await loadOpenMilestoneForRepo(payload.repoId);
  if (!ctx) return;
  if (payload.headBranch !== ctx.defaultBranch) return;

  // CI verde na branch padrão dispara a revisão do commit e, se houver critérios de aceite,
  // os testes contra o deploy depois de uma folga para o deploy automático terminar.
  if (payload.conclusion === "success") {
    await enqueueJob("llm_review", { projectId: ctx.projectId, headSha: payload.headSha }, { dedupeKey: `llm_review:${ctx.projectId}` });
    if (ctx.criteria.some((c) => c.evidence_kind === "acceptance_test")) {
      await enqueueJob(
        "run_acceptance",
        { projectId: ctx.projectId, milestoneId: ctx.milestoneId },
        { dedupeKey: `run_acceptance:${ctx.milestoneId}`, delaySeconds: ACCEPTANCE_DELAY_SECONDS },
      );
    }
  }

  const ciCriteria = ctx.criteria.filter((c) => c.evidence_kind === "ci");
  if (ciCriteria.length === 0) return;

  let artifacts: Artifact[];
  try {
    const data = await installationRequest<{ artifacts: Artifact[] }>(
      ctx.installationId,
      `/repositories/${payload.repoId}/actions/runs/${payload.runId}/artifacts?per_page=100`,
    );
    artifacts = data.artifacts;
  } catch (error) {
    wrapGithubError(error);
  }

  const report = artifacts.find((a) => a.name === REPORT_ARTIFACT_NAME && !a.expired);
  if (!report) return; // workflow sem relatório: nada a avaliar
  if (report.size_in_bytes > MAX_ARTIFACT_BYTES) throw new PermanentJobError("Artifact forja-report acima de 10 MB.");

  let zip: Uint8Array;
  try {
    zip = await installationDownload(
      ctx.installationId,
      `/repositories/${payload.repoId}/actions/artifacts/${report.id}/zip`,
      MAX_ARTIFACT_BYTES,
    );
  } catch (error) {
    wrapGithubError(error);
  }

  let cases;
  try {
    cases = parseReportArchive(zip);
  } catch (error) {
    throw new PermanentJobError(`Relatório inválido: ${error instanceof Error ? error.message : String(error)}`);
  }

  const results = evaluateCriteria(
    cases,
    ciCriteria.map((c) => c.code),
  );
  const byCode = new Map(ciCriteria.map((c) => [c.code, c.id]));

  await recordEvidenceAndEvaluate(
    ctx.milestoneId,
    results.map((r) => ({
      criterionId: byCode.get(r.code)!,
      kind: "ci",
      passed: r.passed,
      source: `workflow_run:${payload.runId}`,
      payload: {
        runUrl: payload.htmlUrl,
        headSha: payload.headSha,
        conclusion: payload.conclusion,
        tests: r.tests.slice(0, 50),
      },
    })),
  );
}
