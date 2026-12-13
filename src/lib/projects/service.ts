import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { enqueueJob } from "@/lib/jobs/queue";

export const MAX_REROLLS = 2;
// Folga para 3 tentativas com backoff (cada geração leva alguns minutos).
const GENERATION_TIMEOUT_MS = 45 * 60 * 1000;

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
 * Cria o projeto em 'generating' e enfileira a geração (job durável, com retry).
 * O índice único garante 1 projeto em aberto.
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

  try {
    await enqueueJob("generate_spec", { projectId: data.id, userId });
  } catch (enqueueError) {
    // Sem job o projeto ficaria preso em 'generating' bloqueando o usuário.
    await db.from("projects").update({ status: "failed", generation_error: "Falha ao agendar a geração." }).eq("id", data.id);
    throw enqueueError;
  }
  return data.id;
}

/** Rede de segurança: se o worker nunca concluir (ex.: cron desligado), libera o usuário após o timeout. */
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

export async function getOwnedProject(projectId: string, userId: string) {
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

/** Tipos com coletor automático: não aceitam evidência manual. */
export const AUTOMATED_EVIDENCE_KINDS = ["ci", "repository", "deploy", "llm_review"] as const;

export function acceptsManualEvidence(kind: string): boolean {
  return !(AUTOMATED_EVIDENCE_KINDS as readonly string[]).includes(kind);
}

/**
 * Evidência manual: só para critérios cujo coletor ainda não existe (acceptance_test).
 * CI e repositório vêm do GitHub, deploy do health check e llm_review da revisão.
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
  if (!acceptsManualEvidence(criterion.evidence_kind)) {
    throw new DomainError("Este critério é validado automaticamente pela Forja.");
  }
  const milestone = await getOpenMilestoneForUser(criterion.milestone_id, userId);

  const trimmed = note.trim();
  if (trimmed.length < 5) throw new DomainError("Descreva a evidência (link do commit, PR, URL ou print).");

  const { error: insError } = await db.from("evidence").insert({
    criterion_id: criterionId,
    kind: "manual",
    passed: true,
    source: `manual:${crypto.randomUUID()}`,
    payload: { note: trimmed, intendedKind: criterion.evidence_kind },
  });
  if (insError) throw new Error(`Falha ao registrar evidência: ${insError.message}`);

  await evaluateMilestoneGate(milestone.id);
}

/** Gate avaliado no banco (fonte única para evidência manual e automática). */
export async function evaluateMilestoneGate(milestoneId: string): Promise<string> {
  const { data, error } = await createAdminClient().rpc("evaluate_milestone_gate", { p_milestone_id: milestoneId });
  if (error) throw new Error(`Falha ao avaliar gate: ${error.message}`);
  return data;
}
