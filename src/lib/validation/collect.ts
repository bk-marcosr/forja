import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { evaluateMilestoneGate } from "@/lib/projects/service";

export type OpenMilestoneContext = {
  projectId: string;
  installationId: number;
  defaultBranch: string;
  milestoneId: string;
  criteria: { id: string; code: string; evidence_kind: string }[];
};

/** Projeto ativo → milestone aberto e seus critérios (sem depender de repo). */
export async function loadOpenMilestoneForProject(projectId: string) {
  const { data, error } = await createAdminClient()
    .from("milestones")
    .select("id, position, title, goal, acceptance_criteria(id, code, description, gherkin, evidence_kind, required), projects!inner(status)")
    .eq("project_id", projectId)
    .eq("status", "open")
    .eq("projects.status", "active")
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler milestone: ${error.message}`);
  return data;
}

/** Repo vinculado → projeto ativo → milestone aberto e seus critérios. null se nada a validar. */
export async function loadOpenMilestoneForRepo(repoId: number): Promise<OpenMilestoneContext | null> {
  const db = createAdminClient();
  const { data: links, error } = await db
    .from("repo_links")
    .select("project_id, installation_id, default_branch, projects!inner(status)")
    .eq("repo_id", repoId)
    .eq("projects.status", "active");
  if (error) throw new Error(`Falha ao ler vínculo do repo: ${error.message}`);
  const link = links?.[0];
  if (!link) return null;

  const { data: milestone, error: mErr } = await db
    .from("milestones")
    .select("id, acceptance_criteria(id, code, evidence_kind)")
    .eq("project_id", link.project_id)
    .eq("status", "open")
    .maybeSingle();
  if (mErr) throw new Error(`Falha ao ler milestone: ${mErr.message}`);
  if (!milestone) return null;

  return {
    projectId: link.project_id,
    installationId: link.installation_id,
    defaultBranch: link.default_branch,
    milestoneId: milestone.id,
    criteria: milestone.acceptance_criteria,
  };
}

export type EvidenceInput = {
  criterionId: string;
  kind: "ci" | "repository" | "deploy" | "acceptance_test" | "llm_review";
  passed: boolean;
  source: string;
  payload: Json;
};

/** Grava evidências de forma idempotente (unique criterion_id+source) e reavalia o gate. */
export async function recordEvidenceAndEvaluate(milestoneId: string, items: EvidenceInput[]): Promise<void> {
  if (items.length === 0) return;
  const { error } = await createAdminClient()
    .from("evidence")
    .upsert(
      items.map((i) => ({ criterion_id: i.criterionId, kind: i.kind, passed: i.passed, source: i.source, payload: i.payload })),
      { onConflict: "criterion_id,source", ignoreDuplicates: true },
    );
  if (error) throw new Error(`Falha ao gravar evidências: ${error.message}`);
  await evaluateMilestoneGate(milestoneId);
}
