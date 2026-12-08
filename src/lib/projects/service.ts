import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateProjectSpec, SpecGenerationError } from "@/lib/spec/generate";
import type { ProjectSpec } from "@/lib/spec/schema";
import type { Json } from "@/lib/supabase/database.types";

export const MAX_REROLLS = 2;
const GENERATION_TIMEOUT_MS = 15 * 60 * 1000;

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainError";
  }
}

/** Erro de violação do índice único parcial (já existe projeto em aberto). */
function isUniqueViolation(error: { code?: string } | null): boolean {
  return error?.code === "23505";
}

/**
 * Cria a linha do projeto em 'generating'. A geração roda depois (after()),
 * para a request responder na hora. O índice único garante 1 projeto em aberto.
 */
export async function createGeneratingProject(userId: string, rerollIndex = 0): Promise<string> {
  const db = createAdminClient();

  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("onboarded_at")
    .eq("id", userId)
    .single();
  if (profileError) throw new Error(`Falha ao ler perfil: ${profileError.message}`);
  if (!profile.onboarded_at) throw new DomainError("Complete o onboarding antes de gerar um projeto.");

  const { data, error } = await db
    .from("projects")
    .insert({ user_id: userId, status: "generating", reroll_index: rerollIndex })
    .select("id")
    .single();

  if (isUniqueViolation(error)) {
    throw new DomainError("Você já tem um projeto em aberto. Conclua ou abandone antes de pedir outro.");
  }
  if (error) throw new Error(`Falha ao criar projeto: ${error.message}`);
  return data.id;
}

/** Job de geração: lê contexto, chama a LLM e persiste de forma atômica via RPC. */
export async function runSpecGeneration(projectId: string, userId: string): Promise<void> {
  const db = createAdminClient();

  try {
    const [{ data: profile, error: pErr }, { data: past, error: hErr }, { data: project, error: prErr }] =
      await Promise.all([
        db.from("profiles").select("level, known_stacks, learning_goals, hours_per_week").eq("id", userId).single(),
        db
          .from("projects")
          .select("title, status, project_specs(spec)")
          .eq("user_id", userId)
          .in("status", ["completed", "abandoned", "rejected", "active"])
          .not("title", "is", null)
          .order("created_at", { ascending: false })
          .limit(20),
        db.from("projects").select("reroll_index").eq("id", projectId).eq("user_id", userId).single(),
      ]);
    if (pErr || hErr || prErr) throw new Error(pErr?.message ?? hErr?.message ?? prErr?.message);

    const history = (past ?? []).map((p) => {
      const specRow = Array.isArray(p.project_specs) ? p.project_specs[0] : null;
      const spec = specRow?.spec as Partial<ProjectSpec> | undefined;
      return {
        title: p.title ?? "",
        status: p.status,
        stack: (spec?.stack ?? []).map((s) => s.choice),
      };
    });

    const result = await generateProjectSpec({
      level: profile.level,
      knownStacks: profile.known_stacks,
      learningGoals: profile.learning_goals,
      hoursPerWeek: profile.hours_per_week,
      history,
      rerollIndex: project.reroll_index,
    });

    const { error: rpcError } = await db.rpc("persist_generated_spec", {
      p_project_id: projectId,
      p_model: result.model,
      p_spec: result.spec as unknown as Json,
      p_input_tokens: result.inputTokens,
      p_output_tokens: result.outputTokens,
    });
    if (rpcError) throw new Error(`Falha ao salvar spec: ${rpcError.message}`);
  } catch (error) {
    const message =
      error instanceof SpecGenerationError ? error.message : "Erro interno ao gerar o projeto. Tente novamente.";
    console.error("[spec-generation]", { projectId, error });
    await db
      .from("projects")
      .update({ status: "failed", generation_error: message })
      .eq("id", projectId)
      .eq("status", "generating");
  }
}

/** after() é best-effort: se o processo morrer, o projeto fica preso. Marca como falho após o timeout. */
export async function expireStaleGeneration(userId: string): Promise<void> {
  const db = createAdminClient();
  const cutoff = new Date(Date.now() - GENERATION_TIMEOUT_MS).toISOString();
  const { error } = await db
    .from("projects")
    .update({ status: "failed", generation_error: "A geração excedeu o tempo limite. Tente novamente." })
    .eq("user_id", userId)
    .eq("status", "generating")
    .lt("generation_started_at", cutoff);
  if (error) console.error("[expire-stale-generation]", error);
}

async function getOwnedProject(projectId: string, userId: string) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("projects")
    .select("id, status, reroll_index")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler projeto: ${error.message}`);
  if (!data) throw new DomainError("Projeto não encontrado.");
  return data;
}

export async function acceptProject(projectId: string, userId: string): Promise<void> {
  const project = await getOwnedProject(projectId, userId);
  if (project.status !== "proposed") throw new DomainError("Só é possível aceitar uma proposta pendente.");

  const { error } = await createAdminClient()
    .from("projects")
    .update({ status: "active", accepted_at: new Date().toISOString() })
    .eq("id", projectId)
    .eq("status", "proposed");
  if (error) throw new Error(`Falha ao aceitar projeto: ${error.message}`);
}

/** Recusa a proposta e devolve o id da nova geração. Limite de MAX_REROLLS por ciclo. */
export async function rejectAndReroll(projectId: string, userId: string): Promise<string> {
  const project = await getOwnedProject(projectId, userId);
  if (project.status !== "proposed" && project.status !== "failed") {
    throw new DomainError("Só é possível trocar uma proposta pendente ou com falha.");
  }

  const isRetry = project.status === "failed";
  if (!isRetry && project.reroll_index >= MAX_REROLLS) {
    throw new DomainError(`Limite de ${MAX_REROLLS} trocas atingido. Aceite a proposta ou ajuste seu perfil.`);
  }

  if (!isRetry) {
    const { error } = await createAdminClient()
      .from("projects")
      .update({ status: "rejected" })
      .eq("id", projectId)
      .eq("status", "proposed");
    if (error) throw new Error(`Falha ao recusar proposta: ${error.message}`);
  }

  return createGeneratingProject(userId, isRetry ? project.reroll_index : project.reroll_index + 1);
}

export async function abandonProject(projectId: string, userId: string, reason: string): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed.length < 10) throw new DomainError("Explique o motivo em pelo menos 10 caracteres.");

  const project = await getOwnedProject(projectId, userId);
  if (project.status !== "active") throw new DomainError("Só é possível abandonar um projeto ativo.");

  const { error } = await createAdminClient()
    .from("projects")
    .update({ status: "abandoned", abandoned_at: new Date().toISOString(), abandon_reason: trimmed })
    .eq("id", projectId)
    .eq("status", "active");
  if (error) throw new Error(`Falha ao abandonar projeto: ${error.message}`);
}

/** Garante que a tarefa/critério pertence a um milestone aberto de um projeto ativo do usuário. */
async function getOpenMilestoneForUser(milestoneId: string, userId: string) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("milestones")
    .select("id, project_id, position, status, projects!inner(user_id, status)")
    .eq("id", milestoneId)
    .eq("projects.user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler milestone: ${error.message}`);
  if (!data) throw new DomainError("Milestone não encontrado.");
  const project = Array.isArray(data.projects) ? data.projects[0] : data.projects;
  if (project?.status !== "active") throw new DomainError("Aceite o projeto antes de registrar progresso.");
  if (data.status !== "open") throw new DomainError("Este milestone não está aberto.");
  return data;
}

export async function toggleTask(taskId: string, userId: string, done: boolean): Promise<void> {
  const db = createAdminClient();
  const { data: task, error } = await db.from("tasks").select("id, milestone_id").eq("id", taskId).maybeSingle();
  if (error) throw new Error(`Falha ao ler tarefa: ${error.message}`);
  if (!task) throw new DomainError("Tarefa não encontrada.");
  await getOpenMilestoneForUser(task.milestone_id, userId);

  const { error: updError } = await db
    .from("tasks")
    .update({ done_at: done ? new Date().toISOString() : null })
    .eq("id", taskId);
  if (updError) throw new Error(`Falha ao atualizar tarefa: ${updError.message}`);
}

/**
 * F0: confirmação manual de critério (provisória, marcada como 'manual').
 * Na F1 este caminho só fica liberado para critérios sem coletor automático.
 */
export async function confirmCriterionManually(criterionId: string, userId: string, note: string): Promise<void> {
  const db = createAdminClient();
  const { data: criterion, error } = await db
    .from("acceptance_criteria")
    .select("id, milestone_id, evidence_kind")
    .eq("id", criterionId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler critério: ${error.message}`);
  if (!criterion) throw new DomainError("Critério não encontrado.");
  const milestone = await getOpenMilestoneForUser(criterion.milestone_id, userId);

  const trimmed = note.trim();
  if (trimmed.length < 5) throw new DomainError("Descreva a evidência (link do commit, PR, URL ou print).");

  const { error: insError } = await db.from("evidence").insert({
    criterion_id: criterionId,
    kind: "manual",
    passed: true,
    source: "user",
    payload: { note: trimmed, intendedKind: criterion.evidence_kind },
  });
  if (insError) throw new Error(`Falha ao registrar evidência: ${insError.message}`);

  await evaluateMilestoneGate(milestone.id, milestone.project_id, milestone.position);
}

/** Gate: todos os critérios obrigatórios com evidência aprovada => fecha o milestone e abre o próximo. */
async function evaluateMilestoneGate(milestoneId: string, projectId: string, position: number): Promise<void> {
  const db = createAdminClient();
  const { data: criteria, error } = await db
    .from("acceptance_criteria")
    .select("id, required, evidence(passed)")
    .eq("milestone_id", milestoneId);
  if (error) throw new Error(`Falha ao avaliar gate: ${error.message}`);

  const allRequiredPassed = (criteria ?? [])
    .filter((c) => c.required)
    .every((c) => (c.evidence ?? []).some((e) => e.passed));
  if (!allRequiredPassed) return;

  const now = new Date().toISOString();
  const { error: passError } = await db
    .from("milestones")
    .update({ status: "passed", passed_at: now })
    .eq("id", milestoneId)
    .eq("status", "open");
  if (passError) throw new Error(`Falha ao fechar milestone: ${passError.message}`);

  const { data: next, error: nextError } = await db
    .from("milestones")
    .update({ status: "open" })
    .eq("project_id", projectId)
    .eq("position", position + 1)
    .select("id");
  if (nextError) throw new Error(`Falha ao abrir próximo milestone: ${nextError.message}`);

  if (!next || next.length === 0) {
    const { error: doneError } = await db
      .from("projects")
      .update({ status: "completed", completed_at: now })
      .eq("id", projectId)
      .eq("status", "active");
    if (doneError) throw new Error(`Falha ao concluir projeto: ${doneError.message}`);
  }
}
