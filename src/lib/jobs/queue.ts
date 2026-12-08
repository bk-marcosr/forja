import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { JobPayloads, type JobKind, type JobPayload } from "./types";

const MAX_ATTEMPTS: Record<JobKind, number> = {
  generate_spec: 3,
  github_workflow_run: 5,
  github_push: 5,
};

export async function enqueueJob<K extends JobKind>(kind: K, payload: JobPayload<K>): Promise<number> {
  const parsed = JobPayloads[kind].parse(payload);
  const { data, error } = await createAdminClient()
    .from("jobs")
    .insert({ kind, payload: parsed as Json, max_attempts: MAX_ATTEMPTS[kind] })
    .select("id")
    .single();
  if (error) throw new Error(`Falha ao enfileirar job ${kind}: ${error.message}`);
  return data.id;
}
