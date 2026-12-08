"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import {
  DomainError,
  abandonProject,
  acceptProject,
  confirmCriterionManually,
  createGeneratingProject,
  rejectAndReroll,
  toggleTask,
} from "@/lib/projects/service";
import { linkRepository } from "@/lib/github/installations";
import { runWorker } from "@/lib/jobs/worker";

export type ActionState = { error: string | null };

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

export async function submitManualEvidence(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const criterionId = IdSchema.safeParse(formData.get("criterionId"));
  const projectId = IdSchema.safeParse(formData.get("projectId"));
  if (!criterionId.success || !projectId.success) return { error: "Critério inválido." };
  try {
    await confirmCriterionManually(criterionId.data, userId, String(formData.get("note") ?? ""));
  } catch (error) {
    return toActionError(error, "evidence");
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

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
