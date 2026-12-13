import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requestProject } from "@/app/actions";
import { requireUserId } from "@/lib/auth";
import { expireStaleGeneration } from "@/lib/projects/service";
import { createClient } from "@/lib/supabase/server";
import { ActionButton } from "@/components/action-button";
import { Badge, Card, Skeleton } from "@/components/ui";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/projects/labels";

export const metadata = { title: "Painel" };
// A Server Action desta página dispara o worker em after(), que herda este limite.
export const maxDuration = 300;

async function DashboardContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const githubError = typeof params.github_error === "string" ? params.github_error.slice(0, 200) : null;
  const userId = await requireUserId();
  await expireStaleGeneration(userId);
  const supabase = await createClient();

  const [{ data: profile, error: pErr }, { data: projects, error: prErr }] = await Promise.all([
    supabase.from("profiles").select("display_name, onboarded_at").eq("id", userId).single(),
    supabase
      .from("projects")
      .select("id, status, title, summary, difficulty, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  if (pErr || prErr) throw new Error(pErr?.message ?? prErr?.message);
  if (!profile.onboarded_at) redirect("/onboarding");

  const open = projects.find((p) => ["generating", "proposed", "active"].includes(p.status));
  const history = projects.filter((p) => p.id !== open?.id && p.title);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Olá{profile.display_name ? `, ${profile.display_name.split(" ")[0]}` : ""}</h1>
          <p className="text-sm text-muted">Um projeto por vez. O próximo só sai quando este passar no gate final.</p>
        </div>
        <div className="flex gap-4 text-sm text-muted">
          <Link href="/onboarding" className="hover:text-fg">
            Editar perfil
          </Link>
          <Link href="/settings" className="hover:text-fg">
            Portfólio
          </Link>
        </div>
      </div>

      {githubError && (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
          {githubError}
        </p>
      )}

      {open ? (
        <Card title="Projeto atual" actions={<Badge tone={STATUS_TONE[open.status]}>{STATUS_LABEL[open.status]}</Badge>}>
          <Link href={`/projects/${open.id}`} className="group block space-y-1">
            <p className="text-lg font-medium group-hover:text-accent">{open.title ?? "Gerando seu próximo projeto..."}</p>
            {open.summary && <p className="text-sm text-muted">{open.summary}</p>}
          </Link>
        </Card>
      ) : (
        <Card title="Nenhum projeto em andamento">
          <p className="mb-4 text-sm text-muted">
            A geração leva alguns minutos: requisitos, arquitetura, stack, modelo de dados, design e milestones.
          </p>
          <ActionButton action={requestProject} label="Gerar meu próximo projeto" pendingLabel="Iniciando..." />
        </Card>
      )}

      {history.length > 0 && (
        <Card title="Histórico">
          <ul className="divide-y divide-border">
            {history.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-4 py-3">
                <Link href={`/projects/${p.id}`} className="hover:text-accent">
                  {p.title}
                </Link>
                <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <DashboardContent searchParams={props.searchParams} />
    </Suspense>
  );
}
