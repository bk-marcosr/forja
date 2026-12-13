import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EVIDENCE_LABEL } from "@/lib/projects/labels";
import { LOGIN_RE, getPublicPortfolio, type PortfolioProject } from "@/lib/portfolio";
import { Badge, Skeleton } from "@/components/ui";
import type { Enums } from "@/lib/supabase/database.types";

export async function generateMetadata({ params }: PageProps<"/u/[login]">): Promise<Metadata> {
  const { login } = await params;
  const portfolio = LOGIN_RE.test(login) ? await getPublicPortfolio(login) : null;
  if (!portfolio) return { title: "Portfólio", robots: { index: false } };
  const name = portfolio.displayName ?? portfolio.login;
  return {
    title: `${name} · portfólio`,
    description: `${portfolio.projects.length} projeto(s) concluído(s) e validado(s) por evidência na Forja.`,
  };
}

function daysBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? Math.max(1, Math.round(ms / 86_400_000)) : null;
}

function formatMonth(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
}

function ProjectItem({ project }: { project: PortfolioProject }) {
  const days = daysBetween(project.acceptedAt, project.completedAt);
  return (
    <li className="rounded-xl border border-border bg-surface p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{project.title ?? "Projeto"}</h2>
        <div className="flex flex-wrap gap-2">
          {project.difficulty && <Badge>Dificuldade {project.difficulty}/5</Badge>}
          <Badge tone="ok">Concluído {formatMonth(project.completedAt)}</Badge>
        </div>
      </div>
      {project.summary && <p className="mb-3 text-sm text-muted">{project.summary}</p>}

      <p className="mb-3 text-xs text-muted">
        {project.milestones} milestones · {project.criteriaVerified} critérios verificados
        {days !== null && ` · ${days} dia(s)`}
      </p>

      {project.stack.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-1.5">
          {project.stack.map((s) => (
            <li key={s} className="rounded border border-border px-2 py-0.5 font-mono text-xs text-muted">
              {s}
            </li>
          ))}
        </ul>
      )}

      {project.evidenceKinds.length > 0 && (
        <p className="mb-3 text-xs text-muted">
          Validado por:{" "}
          {project.evidenceKinds.map((k) => EVIDENCE_LABEL[k as Enums<"evidence_kind">] ?? k).join(", ")}
        </p>
      )}

      {project.learningOutcomes.length > 0 && (
        <details className="mb-3">
          <summary className="cursor-pointer text-xs text-muted">O que aprendeu</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            {project.learningOutcomes.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap gap-4 text-sm">
        {project.repo && (
          <a href={`https://github.com/${project.repo}`} target="_blank" rel="noreferrer" className="text-accent hover:underline">
            Código
          </a>
        )}
        {project.deployUrl && (
          <a href={project.deployUrl} target="_blank" rel="noreferrer nofollow" className="text-accent hover:underline">
            Deploy
          </a>
        )}
      </div>
    </li>
  );
}

async function PortfolioContent({ params }: { params: Promise<{ login: string }> }) {
  const { login } = await params;
  if (!LOGIN_RE.test(login)) notFound();
  const portfolio = await getPublicPortfolio(login);
  if (!portfolio) notFound();

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="font-mono text-sm text-accent">@{portfolio.login}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{portfolio.displayName ?? portfolio.login}</h1>
        {portfolio.bio && <p className="text-muted">{portfolio.bio}</p>}
        <p className="text-xs text-muted">
          {portfolio.projects.length} projeto(s) concluído(s). Cada um só aparece aqui depois de passar em todos os critérios
          de aceite, verificados por CI, commits, deploy e testes executados pela plataforma.
        </p>
      </header>

      {portfolio.projects.length === 0 ? (
        <p className="text-sm text-muted">Nenhum projeto concluído ainda.</p>
      ) : (
        <ul className="space-y-4">
          {portfolio.projects.map((p) => (
            <ProjectItem key={p.id} project={p} />
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PortfolioPage(props: PageProps<"/u/[login]">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-12">
      <Suspense fallback={<Skeleton lines={6} />}>
        <PortfolioContent params={props.params} />
      </Suspense>
      <footer className="mt-12 text-xs text-muted">
        <Link href="/" className="font-mono text-accent hover:underline">
          forja
        </Link>{" "}
        · um projeto por vez, validado por evidência.
      </footer>
    </main>
  );
}
