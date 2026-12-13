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
};

/**
 * Enfileira um job. Com dedupeKey, não cria duplicata enquanto houver um igual
 * pendente ou rodando (índice único parcial); nesse caso retorna null.
 */
export async function enqueueJob<K extends JobKind>(
  kind: K,
  payload: JobPayload<K>,
  { dedupeKey }: { dedupeKey?: string } = {},
): Promise<number | null> {
  const parsed = JobPayloads[kind].parse(payload);
  const { data, error } = await createAdminClient()
    .from("jobs")
    .insert({ kind, payload: parsed as Json, max_attempts: MAX_ATTEMPTS[kind], dedupe_key: dedupeKey ?? null })
    .select("id")
    .single();
  if (error?.code === "23505" && dedupeKey) return null;
  if (error) throw new Error(`Falha ao enfileirar job ${kind}: ${error.message}`);
  return data.id;
}
