import "server-only";
import { localDay, MAX_CHECKIN_GENERATIONS_PER_DAY } from "@/lib/checkin/schema";
import { serverEnv } from "@/lib/env";
import { GithubApiError, installationRequest } from "@/lib/github/client";
import { enqueueJob } from "@/lib/jobs/queue";
import { assertSafeUrl, UnsafeUrlError } from "@/lib/net/safe-fetch";
import { createAdminClient } from "@/lib/supabase/admin";
import { DomainError, getOwnedProject } from "./service";

const MAX_REVIEWS_PER_DAY = 10;

async function requireActiveProject(projectId: string, userId: string) {
  const project = await getOwnedProject(projectId, userId);
  if (project.status !== "active") throw new DomainError("Disponível apenas para o projeto ativo.");
  return project;
}

/** Define (ou remove, com string vazia) a URL pública do deploy e agenda o primeiro health check. */
export async function setDeployUrl(userId: string, projectId: string, rawUrl: string): Promise<boolean> {
  await requireActiveProject(projectId, userId);
  const trimmed = rawUrl.trim();

  let deployUrl: string | null = null;
  if (trimmed) {
    try {
      const url = assertSafeUrl(trimmed);
      url.hash = "";
      deployUrl = url.toString();
    } catch (error) {
      if (error instanceof UnsafeUrlError) throw new DomainError(error.message);
      throw error;
    }
  }

  const { error } = await createAdminClient()
    .from("projects")
    .update({ deploy_url: deployUrl, deploy_checked_at: null, deploy_healthy: null })
    .eq("id", projectId);
  if (error) throw new Error(`Falha ao salvar URL do deploy: ${error.message}`);

  if (!deployUrl) return false;
  await enqueueJob("check_deploy", { projectId }, { dedupeKey: `check_deploy:${projectId}` });
  return true;
}

/** Agenda um novo health check (respeitando a deduplicação). */
export async function recheckDeploy(userId: string, projectId: string): Promise<void> {
  await requireActiveProject(projectId, userId);
  const { data, error } = await createAdminClient().from("projects").select("deploy_url").eq("id", projectId).single();
  if (error) throw new Error(`Falha ao ler projeto: ${error.message}`);
  if (!data.deploy_url) throw new DomainError("Informe a URL do deploy primeiro.");
  await enqueueJob("check_deploy", { projectId }, { dedupeKey: `check_deploy:${projectId}` });
}

/** Revisão sob demanda do HEAD da branch padrão. */
export async function requestReview(userId: string, projectId: string): Promise<void> {
  await requireActiveProject(projectId, userId);
  const db = createAdminClient();

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [{ data: link, error: linkError }, { count, error: countError }] = await Promise.all([
    db.from("repo_links").select("installation_id, repo_id, default_branch").eq("project_id", projectId).maybeSingle(),
    db.from("reviews").select("id", { count: "exact", head: true }).eq("project_id", projectId).gte("created_at", since),
  ]);
  if (linkError) throw new Error(`Falha ao ler vínculo: ${linkError.message}`);
  if (countError) throw new Error(`Falha ao contar revisões: ${countError.message}`);
  if (!link) throw new DomainError("Vincule o repositório antes de pedir revisão.");
  if ((count ?? 0) >= MAX_REVIEWS_PER_DAY) throw new DomainError(`Limite de ${MAX_REVIEWS_PER_DAY} revisões em 24 h atingido.`);

  let headSha: string;
  try {
    const commit = await installationRequest<{ sha: string }>(
      link.installation_id,
      `/repositories/${link.repo_id}/commits/${encodeURIComponent(link.default_branch)}`,
    );
    headSha = commit.sha;
  } catch (error) {
    if (error instanceof GithubApiError && error.status === 409) throw new DomainError("O repositório ainda está vazio.");
    throw error;
  }

  const queued = await enqueueJob("llm_review", { projectId, headSha }, { dedupeKey: `llm_review:${projectId}` });
  if (queued === null) throw new DomainError("Já existe uma revisão em andamento.");
}

/**
 * Salva a nota do dia e, se ainda houver cota, reprocessa o check-in para
 * considerar a nota. Retorna true quando um novo check-in foi agendado.
 */
export async function saveCheckinNote(userId: string, projectId: string, rawNote: string): Promise<boolean> {
  await requireActiveProject(projectId, userId);
  const note = rawNote.trim();
  if (note.length < 3) throw new DomainError("Escreva pelo menos uma frase sobre o seu dia no projeto.");
  if (note.length > 2000) throw new DomainError("A nota pode ter no máximo 2000 caracteres.");

  const day = localDay(serverEnv().APP_TIMEZONE);
  const db = createAdminClient();
  const { data: row, error } = await db
    .from("checkins")
    .upsert({ project_id: projectId, day, user_note: note }, { onConflict: "project_id,day" })
    .select("generation_count")
    .single();
  if (error) throw new Error(`Falha ao salvar nota: ${error.message}`);

  if (row.generation_count >= MAX_CHECKIN_GENERATIONS_PER_DAY) return false;
  const queued = await enqueueJob(
    "daily_checkin",
    { projectId, day, reason: "note" },
    { dedupeKey: `daily_checkin:${projectId}:${day}` },
  );
  return queued !== null;
}
