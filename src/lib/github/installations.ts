import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { DomainError } from "@/lib/projects/service";
import { getInstallation, listInstallationRepos, type InstallationRepo } from "./client";

/**
 * Registra a instalação do App para o usuário. O installation_id vem da URL
 * (forjável), então confirmamos com o GitHub que a conta instalada é a do usuário.
 */
export async function claimInstallation(userId: string, installationId: number): Promise<void> {
  const db = createAdminClient();
  const { data: profile, error } = await db.from("profiles").select("github_login").eq("id", userId).single();
  if (error) throw new Error(`Falha ao ler perfil: ${error.message}`);
  if (!profile.github_login) throw new DomainError("Seu perfil não tem login do GitHub associado.");

  const installation = await getInstallation(installationId);
  const accountLogin = installation.account?.login;
  if (!accountLogin || accountLogin.toLowerCase() !== profile.github_login.toLowerCase()) {
    throw new DomainError("Instale o app na sua conta pessoal do GitHub (organizações ainda não são suportadas).");
  }

  const { error: upsertError } = await db
    .from("github_installations")
    .upsert({ installation_id: installationId, user_id: userId, account_login: accountLogin }, { onConflict: "installation_id" });
  if (upsertError) throw new Error(`Falha ao salvar instalação: ${upsertError.message}`);
}

export async function getUserInstallation(userId: string): Promise<{ installation_id: number; account_login: string } | null> {
  const { data, error } = await createAdminClient()
    .from("github_installations")
    .select("installation_id, account_login")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler instalação: ${error.message}`);
  return data;
}

export async function listUserRepos(userId: string): Promise<{ installationId: number; repos: InstallationRepo[] } | null> {
  const installation = await getUserInstallation(userId);
  if (!installation) return null;
  return { installationId: installation.installation_id, repos: await listInstallationRepos(installation.installation_id) };
}

/** Vincula um repo (que precisa estar acessível à instalação do usuário) ao projeto ativo. */
export async function linkRepository(userId: string, projectId: string, repoId: number): Promise<void> {
  const db = createAdminClient();
  const { data: project, error } = await db
    .from("projects")
    .select("id, status")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler projeto: ${error.message}`);
  if (!project) throw new DomainError("Projeto não encontrado.");
  if (project.status !== "active") throw new DomainError("Só é possível vincular repositório a um projeto ativo.");

  const result = await listUserRepos(userId);
  if (!result) throw new DomainError("Instale o GitHub App antes de vincular um repositório.");
  const repo = result.repos.find((r) => r.id === repoId);
  if (!repo) throw new DomainError("Repositório não encontrado na sua instalação do app.");

  const { error: upsertError } = await db.from("repo_links").upsert(
    {
      project_id: projectId,
      installation_id: result.installationId,
      repo_id: repo.id,
      repo_full_name: repo.full_name,
      default_branch: repo.default_branch,
    },
    { onConflict: "project_id" },
  );
  if (upsertError) throw new Error(`Falha ao vincular repositório: ${upsertError.message}`);
}
