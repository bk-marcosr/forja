import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { JobPayloads, YieldJob, type JobContext, type JobKind } from "./types";
import { handleGenerateSpec, onGenerateSpecDead } from "./handlers/generate-spec";
import { handleWorkflowRun } from "./handlers/workflow-run";
import { handlePush } from "./handlers/push";
import { handleCheckDeploy } from "./handlers/check-deploy";
import { handleLlmReview } from "./handlers/llm-review";
import { handleDailyCheckin } from "./handlers/daily-checkin";
import { handleRunAcceptance } from "./handlers/run-acceptance";

type Handler = (payload: unknown, ctx: JobContext) => Promise<void>;

const HANDLERS: Record<JobKind, { run: Handler; onDead?: (payload: unknown) => Promise<void> }> = {
  generate_spec: {
    run: (p, ctx) => handleGenerateSpec(JobPayloads.generate_spec.parse(p), ctx),
    onDead: (p) => onGenerateSpecDead(JobPayloads.generate_spec.parse(p)),
  },
  github_workflow_run: { run: (p) => handleWorkflowRun(JobPayloads.github_workflow_run.parse(p)) },
  github_push: { run: (p) => handlePush(JobPayloads.github_push.parse(p)) },
  check_deploy: { run: (p) => handleCheckDeploy(JobPayloads.check_deploy.parse(p)) },
  llm_review: { run: (p, ctx) => handleLlmReview(JobPayloads.llm_review.parse(p), ctx) },
  daily_checkin: { run: (p) => handleDailyCheckin(JobPayloads.daily_checkin.parse(p)) },
  run_acceptance: { run: (p, ctx) => handleRunAcceptance(JobPayloads.run_acceptance.parse(p), ctx) },
};

function isKnownKind(kind: string): kind is JobKind {
  return kind in HANDLERS;
}

function isRetryable(error: unknown): boolean {
  if (error && typeof error === "object" && "retryable" in error) return Boolean(error.retryable);
  return true; // erro inesperado: tenta de novo até max_attempts
}

function asState(value: Json | null): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export type WorkerResult = { processed: number; failed: number; yielded: number };

/**
 * Processa jobs um a um até `limit` ou até o orçamento de tempo acabar. Não começa
 * um job novo depois de `budgetMs`: cada handler é desenhado para caber em ~200 s,
 * então a invocação inteira fica abaixo dos 300 s do Vercel Hobby.
 * Seguro para rodar em paralelo (claim_jobs usa SKIP LOCKED).
 */
export async function runWorker({ limit = 5, budgetMs = 60_000 }: { limit?: number; budgetMs?: number } = {}): Promise<WorkerResult> {
  const db = createAdminClient();
  const startedAt = Date.now();
  const result: WorkerResult = { processed: 0, failed: 0, yielded: 0 };

  while (result.processed < limit && Date.now() - startedAt < budgetMs) {
    const { data: jobs, error } = await db.rpc("claim_jobs", { p_limit: 1 });
    if (error) throw new Error(`Falha ao reservar jobs: ${error.message}`);
    const job = jobs?.[0];
    if (!job) break;
    result.processed++;

    try {
      if (!isKnownKind(job.kind)) throw Object.assign(new Error(`Tipo de job desconhecido: ${job.kind}`), { retryable: false });
      await HANDLERS[job.kind].run(job.payload, { state: asState(job.state) });
      const { error: doneError } = await db.rpc("complete_job", { p_job_id: job.id });
      if (doneError) console.error("[worker] complete_job", job.id, doneError);
    } catch (jobError) {
      let dead: boolean | null = null;

      if (jobError instanceof YieldJob) {
        result.yielded++;
        const { data, error: rescheduleError } = await db.rpc("reschedule_job", {
          p_job_id: job.id,
          p_delay_seconds: jobError.delaySeconds,
          p_state: jobError.state as Json,
          p_max_yields: jobError.maxYields,
        });
        if (rescheduleError) {
          console.error("[worker] reschedule_job", job.id, rescheduleError);
          continue;
        }
        dead = data;
      } else {
        result.failed++;
        const message = jobError instanceof Error ? jobError.message : String(jobError);
        console.error("[worker] job falhou", { id: job.id, kind: job.kind, attempt: job.attempts, message });
        const { data, error: failError } = await db.rpc("fail_job", {
          p_job_id: job.id,
          p_error: message.slice(0, 2000),
          p_retryable: isRetryable(jobError),
        });
        if (failError) {
          console.error("[worker] fail_job", job.id, failError);
          continue;
        }
        dead = data;
      }

      if (dead && isKnownKind(job.kind)) {
        await HANDLERS[job.kind].onDead?.(job.payload).catch((e) => console.error("[worker] onDead", job.id, e));
      }
    }
  }
  return result;
}
