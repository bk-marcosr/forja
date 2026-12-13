import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { JobPayloads, type JobKind } from "./types";
import { handleGenerateSpec, onGenerateSpecDead } from "./handlers/generate-spec";
import { handleWorkflowRun } from "./handlers/workflow-run";
import { handlePush } from "./handlers/push";
import { handleCheckDeploy } from "./handlers/check-deploy";
import { handleLlmReview } from "./handlers/llm-review";
import { handleDailyCheckin } from "./handlers/daily-checkin";

type Handler = (payload: unknown) => Promise<void>;

const HANDLERS: Record<JobKind, { run: Handler; onDead?: Handler }> = {
  generate_spec: {
    run: (p) => handleGenerateSpec(JobPayloads.generate_spec.parse(p)),
    onDead: (p) => onGenerateSpecDead(JobPayloads.generate_spec.parse(p)),
  },
  github_workflow_run: { run: (p) => handleWorkflowRun(JobPayloads.github_workflow_run.parse(p)) },
  github_push: { run: (p) => handlePush(JobPayloads.github_push.parse(p)) },
  check_deploy: { run: (p) => handleCheckDeploy(JobPayloads.check_deploy.parse(p)) },
  llm_review: { run: (p) => handleLlmReview(JobPayloads.llm_review.parse(p)) },
  daily_checkin: { run: (p) => handleDailyCheckin(JobPayloads.daily_checkin.parse(p)) },
};

function isKnownKind(kind: string): kind is JobKind {
  return kind in HANDLERS;
}

function isRetryable(error: unknown): boolean {
  if (error && typeof error === "object" && "retryable" in error) return Boolean(error.retryable);
  return true; // erro inesperado: tenta de novo até max_attempts
}

export type WorkerResult = { processed: number; failed: number };

/**
 * Processa até `limit` jobs em sequência. Seguro para rodar em paralelo
 * (claim_jobs usa SKIP LOCKED). Chamado pelo cron e logo após enfileirar.
 */
export async function runWorker({ limit = 5 }: { limit?: number } = {}): Promise<WorkerResult> {
  const db = createAdminClient();
  const { data: jobs, error } = await db.rpc("claim_jobs", { p_limit: limit });
  if (error) throw new Error(`Falha ao reservar jobs: ${error.message}`);

  let failed = 0;
  for (const job of jobs ?? []) {
    try {
      if (!isKnownKind(job.kind)) throw Object.assign(new Error(`Tipo de job desconhecido: ${job.kind}`), { retryable: false });
      await HANDLERS[job.kind].run(job.payload);
      const { error: doneError } = await db.rpc("complete_job", { p_job_id: job.id });
      if (doneError) console.error("[worker] complete_job", job.id, doneError);
    } catch (jobError) {
      failed++;
      const message = jobError instanceof Error ? jobError.message : String(jobError);
      console.error("[worker] job falhou", { id: job.id, kind: job.kind, attempt: job.attempts, message });
      const { data: dead, error: failError } = await db.rpc("fail_job", {
        p_job_id: job.id,
        p_error: message.slice(0, 2000),
        p_retryable: isRetryable(jobError),
      });
      if (failError) {
        console.error("[worker] fail_job", job.id, failError);
        continue;
      }
      if (dead && isKnownKind(job.kind)) {
        await HANDLERS[job.kind].onDead?.(job.payload).catch((e) => console.error("[worker] onDead", job.id, e));
      }
    }
  }
  return { processed: jobs?.length ?? 0, failed };
}
