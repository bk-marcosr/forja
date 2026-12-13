import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { JobPayloads, type JobKind, type JobPayload } from "./types";

const MAX_ATTEMPTS: Record<JobKind, number> = {
  generate_spec: 3,
  github_workflow_run: 5,
  github_push: 5,
  check_deploy: 2,
  llm_review: 3,
  daily_checkin: 3,
  run_acceptance: 2,
};

/**
 * Enfileira um job. Com dedupeKey, não cria duplicata enquanto houver um igual
 * pendente ou rodando (índice único parcial); nesse caso retorna null.
 * delaySeconds adia a primeira execução (ex.: esperar o deploy terminar).
 */
export async function enqueueJob<K extends JobKind>(
  kind: K,
  payload: JobPayload<K>,
  { dedupeKey, delaySeconds }: { dedupeKey?: string; delaySeconds?: number } = {},
): Promise<number | null> {
  const parsed = JobPayloads[kind].parse(payload);
  const runAfter = delaySeconds && delaySeconds > 0 ? new Date(Date.now() + delaySeconds * 1000).toISOString() : undefined;
  const { data, error } = await createAdminClient()
    .from("jobs")
    .insert({
      kind,
      payload: parsed as Json,
      max_attempts: MAX_ATTEMPTS[kind],
      dedupe_key: dedupeKey ?? null,
      ...(runAfter ? { run_after: runAfter } : {}),
    })
    .select("id")
    .single();
  if (error?.code === "23505" && dedupeKey) return null;
  if (error) throw new Error(`Falha ao enfileirar job ${kind}: ${error.message}`);
  return data.id;
}
