import { z } from "zod";

/** Payload de cada tipo de job, validado na entrada (enqueue) e na saída (worker). */
export const JobPayloads = {
  generate_spec: z.object({ projectId: z.uuid(), userId: z.uuid() }),
  github_workflow_run: z.object({
    repoId: z.number().int(),
    installationId: z.number().int(),
    runId: z.number().int(),
    headBranch: z.string(),
    headSha: z.string(),
    conclusion: z.string().nullable(),
    htmlUrl: z.url(),
  }),
  github_push: z.object({
    repoId: z.number().int(),
    ref: z.string(),
    commits: z.array(z.object({ id: z.string(), message: z.string(), url: z.url() })).max(100),
  }),
  check_deploy: z.object({ projectId: z.uuid() }),
  llm_review: z.object({ projectId: z.uuid(), headSha: z.string().min(7) }),
  daily_checkin: z.object({
    projectId: z.uuid(),
    day: z.iso.date(),
    reason: z.enum(["scheduled", "note"]).default("scheduled"),
  }),
  run_acceptance: z.object({ projectId: z.uuid(), milestoneId: z.uuid() }),
} as const;

export type JobKind = keyof typeof JobPayloads;
export type JobPayload<K extends JobKind> = z.infer<(typeof JobPayloads)[K]>;

/** Falha transitória: o worker reagenda com backoff. */
export class RetryableJobError extends Error {
  readonly retryable = true;
}

/** Falha definitiva: não adianta tentar de novo. */
export class PermanentJobError extends Error {
  readonly retryable = false;
}

/**
 * Não é falha: o handler pede para voltar depois (ex.: aguardando um batch da
 * Claude API), guardando `state` para a próxima execução. Não consome tentativa.
 */
export class YieldJob extends Error {
  readonly retryable = true;
  constructor(
    readonly delaySeconds: number,
    readonly state: Record<string, unknown>,
    readonly maxYields = 500,
  ) {
    super(`job reagendado em ${delaySeconds}s`);
    this.name = "YieldJob";
  }
}

/** Estado salvo pela última execução que cedeu a vez (null na primeira). */
export type JobContext = { state: Record<string, unknown> | null };
