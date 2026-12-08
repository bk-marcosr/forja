import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateProjectSpec, SpecGenerationError } from "@/lib/spec/generate";
import type { ProjectSpec } from "@/lib/spec/schema";
import type { Json } from "@/lib/supabase/database.types";
import { PermanentJobError, RetryableJobError, type JobPayload } from "../types";

async function markFailed(projectId: string, message: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("projects")
    .update({ status: "failed", generation_error: message })
    .eq("id", projectId)
    .eq("status", "generating");
  if (error) console.error("[generate-spec] markFailed", projectId, error);
}

/** Lê perfil e histórico, gera o spec e persiste tudo numa transação (RPC). */
export async function handleGenerateSpec({ projectId, userId }: JobPayload<"generate_spec">): Promise<void> {
  const db = createAdminClient();

  const { data: project, error: projectError } = await db
    .from("projects")
    .select("status, reroll_index")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (projectError) throw new RetryableJobError(`Falha ao ler projeto: ${projectError.message}`);
  // Projeto sumiu ou já saiu de 'generating' (ex.: expirado): nada a fazer.
  if (!project || project.status !== "generating") return;

  const [{ data: profile, error: pErr }, { data: past, error: hErr }] = await Promise.all([
    db.from("profiles").select("level, known_stacks, learning_goals, hours_per_week").eq("id", userId).single(),
    db
      .from("projects")
      .select("title, status, project_specs(spec)")
      .eq("user_id", userId)
      .in("status", ["completed", "abandoned", "rejected", "active"])
      .not("title", "is", null)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (pErr || hErr) throw new RetryableJobError(`Falha ao ler contexto: ${pErr?.message ?? hErr?.message}`);

  const history = (past ?? []).map((p) => {
    const spec = p.project_specs?.[0]?.spec as Partial<ProjectSpec> | undefined;
    return { title: p.title ?? "", status: p.status, stack: (spec?.stack ?? []).map((s) => s.choice) };
  });

  let result;
  try {
    result = await generateProjectSpec({
      level: profile.level,
      knownStacks: profile.known_stacks,
      learningGoals: profile.learning_goals,
      hoursPerWeek: profile.hours_per_week,
      history,
      rerollIndex: project.reroll_index,
    });
  } catch (error) {
    if (error instanceof SpecGenerationError && !error.retryable) {
      await markFailed(projectId, error.message);
      throw new PermanentJobError(error.message);
    }
    throw new RetryableJobError(error instanceof Error ? error.message : String(error));
  }

  const { error: rpcError } = await db.rpc("persist_generated_spec", {
    p_project_id: projectId,
    p_model: result.model,
    p_spec: result.spec as unknown as Json,
    p_input_tokens: result.inputTokens,
    p_output_tokens: result.outputTokens,
  });
  if (rpcError) throw new RetryableJobError(`Falha ao salvar spec: ${rpcError.message}`);
}

/** Todas as tentativas falharam: libera o usuário para tentar de novo. */
export async function onGenerateSpecDead({ projectId }: JobPayload<"generate_spec">): Promise<void> {
  await markFailed(projectId, "Não foi possível gerar o projeto após várias tentativas. Tente novamente.");
}
