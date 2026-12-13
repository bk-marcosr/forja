"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import {
  DomainError,
  abandonProject,
  acceptProject,
  createGeneratingProject,
  rejectAndReroll,
  toggleTask,
} from "@/lib/projects/service";
import {
  recheckDeploy,
  regenerateAcceptancePlan,
  requestReview,
  runAcceptance,
  saveCheckinNote,
  saveTestCredential,
  setDeployUrl,
} from "@/lib/projects/tracking";
import { portfolioTag } from "@/lib/portfolio";
import { linkRepository } from "@/lib/github/installations";
import { runWorker } from "@/lib/jobs/worker";

/** notice: mensagem de sucesso; poll: a página deve se atualizar até o job em background terminar. */
export type ActionState = { error: string | null; notice?: string | null; poll?: boolean };

function toActionError(error: unknown, scope: string): ActionState {
  if (error instanceof DomainError) return { error: error.message };
  console.error(`[action:${scope}]`, error);
  return { error: "Algo deu errado. Tente novamente." };
}

const splitList = (value: FormDataEntryValue | null) =>
  String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);

const OnboardingSchema = z.object({
  level: z.enum(["iniciante", "intermediario", "avancado"]),
  hoursPerWeek: z.coerce.number().int().min(1).max(80),
});

export async function saveOnboarding(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const parsed = OnboardingSchema.safeParse({
    level: formData.get("level"),
    hoursPerWeek: formData.get("hoursPerWeek"),
  });
  if (!parsed.success) return { error: "Informe nível e horas por semana (1 a 80)." };

  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from("profiles")
      .update({
        level: parsed.data.level,
        hours_per_week: parsed.data.hoursPerWeek,
        known_stacks: splitList(formData.get("knownStacks")),
        learning_goals: splitList(formData.get("learningGoals")),
        onboarded_at: new Date().toISOString(),
      })
      .eq("id", userId);
    if (error) throw new Error(error.message);
  } catch (error) {
    return toActionError(error, "onboarding");
  }
  redirect("/dashboard");
}

/** O job já está na fila (durável). Isto só antecipa o processamento; o cron cobre falhas. */
function kickWorker() {
  after(() => runWorker({ limit: 1 }).catch((error) => console.error("[action] worker", error)));
}

export async function requestProject(): Promise<ActionState> {
  const userId = await requireUserId();
  let projectId: string;
  try {
    projectId = await createGeneratingProject(userId);
  } catch (error) {
    return toActionError(error, "request-project");
  }
  kickWorker();
  redirect(`/projects/${projectId}`);
}

const IdSchema = z.uuid();

export async function acceptProposal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  try {
    await acceptProject(projectId.data, userId);
  } catch (error) {
    return toActionError(error, "accept");
  }
  revalidatePath(`/projects/${projectId.data}`);
  return { error: null };
}

export async function rerollProposal(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  let newId: string;
  try {
    newId = await rejectAndReroll(projectId.data, userId);
  } catch (error) {
    return toActionError(error, "reroll");
  }
  kickWorker();
  redirect(`/projects/${newId}`);
}

export async function abandon(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  try {
    await abandonProject(projectId.data, userId, String(formData.get("reason") ?? ""));
  } catch (error) {
    return toActionError(error, "abandon");
  }
  redirect("/dashboard");
}

export async function setTaskDone(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const taskId = IdSchema.safeParse(formData.get("taskId"));
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!taskId.success || !projectId.success) return { error: "Tarefa inválida." };
  try {
    await toggleTask(taskId.data, userId, formData.get("done") === "true");
  } catch (error) {
    return toActionError(error, "task");
  }
  revalidatePath(`/projects/${projectId.data}`);
  return { error: null };
}

export async function linkRepo(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  const repoId = z.coerce.number().int().positive().safeParse(formData.get("repoId"));
  if (!projectId.success || !repoId.success) return { error: "Selecione um repositório." };
  try {
    await linkRepository(userId, projectId.data, repoId.data);
  } catch (error) {
    return toActionError(error, "link-repo");
  }
  revalidatePath(`/projects/${projectId.data}`);
  return { error: null };
}

export async function saveDeployUrl(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  let scheduled: boolean;
  try {
    scheduled = await setDeployUrl(userId, projectId.data, String(formData.get("deployUrl") ?? ""));
  } catch (error) {
    return toActionError(error, "deploy-url");
  }
  if (scheduled) kickWorker();
  revalidatePath(`/projects/${projectId.data}`);
  return scheduled ? { error: null, notice: "URL salva. Verificando o deploy...", poll: true } : { error: null, notice: "URL removida." };
}

export async function recheckDeployNow(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  try {
    await recheckDeploy(userId, projectId.data);
  } catch (error) {
    return toActionError(error, "deploy-recheck");
  }
  kickWorker();
  return { error: null, notice: "Verificação agendada.", poll: true };
}

export async function requestReviewNow(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  try {
    await requestReview(userId, projectId.data);
  } catch (error) {
    return toActionError(error, "review");
  }
  kickWorker();
  return { error: null, notice: "Revisão agendada. Leva alguns minutos.", poll: true };
}

export async function saveDailyNote(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  let scheduled: boolean;
  try {
    scheduled = await saveCheckinNote(userId, projectId.data, String(formData.get("note") ?? ""));
  } catch (error) {
    return toActionError(error, "checkin-note");
  }
  if (scheduled) kickWorker();
  revalidatePath(`/projects/${projectId.data}`);
  return scheduled
    ? { error: null, notice: "Nota salva. Atualizando o check-in...", poll: true }
    : { error: null, notice: "Nota salva. Limite de check-ins de hoje atingido; ela entra no de amanhã." };
}

export async function runAcceptanceNow(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  try {
    await runAcceptance(userId, projectId.data);
  } catch (error) {
    return toActionError(error, "acceptance-run");
  }
  kickWorker();
  return { error: null, notice: "Testes de aceite agendados.", poll: true };
}

export async function regeneratePlan(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  const criterionId = IdSchema.safeParse(formData.get("criterionId"));
  if (!projectId.success || !criterionId.success) return { error: "Critério inválido." };
  try {
    await regenerateAcceptancePlan(userId, projectId.data, criterionId.data, String(formData.get("hint") ?? ""));
  } catch (error) {
    return toActionError(error, "acceptance-plan");
  }
  kickWorker();
  return { error: null, notice: "Novo plano pedido. Ele roda em seguida.", poll: true };
}

export async function saveTestCredentialAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!projectId.success) return { error: "Projeto inválido." };
  let saved: boolean;
  try {
    saved = await saveTestCredential(
      userId,
      projectId.data,
      String(formData.get("headerName") ?? ""),
      String(formData.get("headerValue") ?? ""),
    );
  } catch (error) {
    return toActionError(error, "test-credential");
  }
  revalidatePath(`/projects/${projectId.data}`);
  return { error: null, notice: saved ? "Credencial de teste salva." : "Credencial de teste removida." };
}

const PortfolioSchema = z.object({
  portfolioPublic: z.boolean(),
  bio: z.string().trim().max(280),
});

export async function savePortfolio(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const parsed = PortfolioSchema.safeParse({
    portfolioPublic: formData.get("portfolioPublic") === "on",
    bio: String(formData.get("bio") ?? ""),
  });
  if (!parsed.success) return { error: "A bio pode ter no máximo 280 caracteres." };

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("profiles")
      .update({ portfolio_public: parsed.data.portfolioPublic, portfolio_bio: parsed.data.bio || null })
      .eq("id", userId)
      .select("github_login")
      .single();
    if (error) throw new Error(error.message);
    if (data.github_login) updateTag(portfolioTag(data.github_login));
  } catch (error) {
    return toActionError(error, "portfolio");
  }
  revalidatePath("/settings");
  return { error: null, notice: parsed.data.portfolioPublic ? "Portfólio público ativado." : "Portfólio privado." };
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
