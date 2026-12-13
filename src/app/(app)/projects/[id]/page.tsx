import { Suspense } from "react";
import { notFound } from "next/navigation";
import { acceptProposal, rerollProposal } from "@/app/actions";
import { requireUserId } from "@/lib/auth";
import { MAX_REROLLS, expireStaleGeneration } from "@/lib/projects/service";
import { EVIDENCE_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/projects/labels";
import { ProjectSpecSchema, type ProjectSpec } from "@/lib/spec/schema";
import { createClient } from "@/lib/supabase/server";
import { ActionButton } from "@/components/action-button";
import { GenerationPoller } from "@/components/generation-poller";
import { Badge, Card, CodeBlock, Skeleton } from "@/components/ui";
import { AbandonForm, TaskToggle } from "./progress-forms";
import { SpecView } from "./spec-view";
import { RepositoryCard } from "./repository-card";
import { DeployCard } from "./deploy-card";
import { CheckinCard } from "./checkin-card";
import { ReviewCard } from "./review-card";
import { AcceptanceCard } from "./acceptance-card";
import { AcceptanceDetail, type StoredPlanRow } from "./acceptance-detail";

export const metadata = { title: "Projeto" };
// after(runWorker) das Server Actions herda este limite (máx. do Vercel Hobby).
export const maxDuration = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function waitingMessage(kind: string, code: string, failedLast: boolean): string {
  switch (kind) {
    case "ci":
      return `${failedLast ? "Último CI falhou neste critério. " : ""}Aguardando CI verde com testes marcados [AC-${code}].`;
    case "repository":
      return `Aguardando commit na branch padrão citando [AC-${code}].`;
    case "deploy":
      return failedLast ? "O último health check do deploy falhou." : "Aguardando health check do deploy (informe a URL no card Deploy).";
    case "llm_review":
      return failedLast ? "A última revisão não considerou o critério cumprido." : "Aguardando revisão de código após CI verde.";
    case "acceptance_test":
      return failedLast ? "O último teste de aceite falhou." : "Aguardando teste de aceite contra o deploy.";
    default:
      return "Aguardando validação.";
  }
}

async function loadPlans(projectId: string): Promise<Map<string, NonNullable<StoredPlanRow>>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("acceptance_plans")
    .select("criterion_id, plan, generation_count, stale")
    .eq("project_id", projectId);
  if (error) throw new Error(`Falha ao carregar planos de aceite: ${error.message}`);
  return new Map((data ?? []).map((row) => [row.criterion_id, row]));
}

async function loadProject(projectId: string, userId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select(
      `id, status, title, summary, difficulty, reroll_index, generation_error, abandon_reason,
       project_specs(spec, version, model),
       milestones(id, position, title, goal, status,
         tasks(id, position, title, description, estimate_hours, done_at),
         acceptance_criteria(id, code, position, description, gherkin, evidence_kind, required,
           evidence(id, seq, kind, passed, payload, source, created_at)))`,
    )
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao carregar projeto: ${error.message}`);
  return data;
}

async function ProjectContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();

  const userId = await requireUserId();
  await expireStaleGeneration(userId);
  const [project, plans] = await Promise.all([loadProject(id, userId), loadPlans(id)]);
  if (!project) notFound();

  const specRow = [...(project.project_specs ?? [])].sort((a, b) => b.version - a.version)[0];
  const parsedSpec = specRow ? ProjectSpecSchema.safeParse(specRow.spec) : null;
  const spec: ProjectSpec | null = parsedSpec?.success ? parsedSpec.data : null;

  const milestones = [...(project.milestones ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((m) => ({
      ...m,
      tasks: [...m.tasks].sort((a, b) => a.position - b.position),
      acceptance_criteria: [...m.acceptance_criteria]
        .sort((a, b) => a.position - b.position)
        .map((c) => ({ ...c, latest: [...c.evidence].sort((a, b) => b.seq - a.seq)[0] ?? null })),
    }));

  const isActive = project.status === "active";
  const openMilestone = milestones.find((m) => m.status === "open");
  const hasAcceptance = Boolean(openMilestone?.acceptance_criteria.some((c) => c.evidence_kind === "acceptance_test"));

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[project.status]}>{STATUS_LABEL[project.status]}</Badge>
          {project.difficulty && <Badge>Dificuldade {project.difficulty}/5</Badge>}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">{project.title ?? "Gerando seu próximo projeto"}</h1>
        {project.summary && <p className="text-muted">{project.summary}</p>}
      </header>

      {project.status === "generating" && (
        <Card>
          <GenerationPoller />
          <p className="mb-4 text-sm text-muted">
            Escrevendo requisitos, arquitetura, stack, modelo de dados, design e milestones. Leva alguns minutos e esta página
            atualiza sozinha.
          </p>
          <Skeleton lines={5} />
        </Card>
      )}

      {project.status === "failed" && (
        <Card title="A geração falhou">
          <p className="mb-4 text-sm text-danger">{project.generation_error ?? "Erro desconhecido."}</p>
          <ActionButton action={rerollProposal} fields={{ projectId: project.id }} label="Tentar de novo" pendingLabel="Iniciando..." />
        </Card>
      )}

      {project.status === "proposed" && (
        <Card title="Aceitar este projeto?">
          <p className="mb-4 text-sm text-muted">
            Depois de aceito, ele vira seu único projeto ativo até passar no gate final ou ser abandonado com motivo. Trocas
            restantes: {MAX_REROLLS - project.reroll_index}.
          </p>
          <div className="flex flex-wrap gap-3">
            <ActionButton action={acceptProposal} fields={{ projectId: project.id }} label="Aceitar e começar" pendingLabel="Aceitando..." />
            {project.reroll_index < MAX_REROLLS && (
              <ActionButton
                action={rerollProposal}
                fields={{ projectId: project.id }}
                label="Quero outro projeto"
                pendingLabel="Trocando..."
                variant="secondary"
              />
            )}
          </div>
        </Card>
      )}

      {project.status === "abandoned" && project.abandon_reason && (
        <Card title="Motivo do abandono">
          <p className="text-sm text-muted">{project.abandon_reason}</p>
        </Card>
      )}

      {isActive && (
        <>
          <CheckinCard projectId={project.id} />
          <div className="grid gap-6 lg:grid-cols-2">
            <div id="repositorio">
              <RepositoryCard projectId={project.id} userId={userId} />
            </div>
            <DeployCard projectId={project.id} />
          </div>
          <AcceptanceCard projectId={project.id} hasCriteria={hasAcceptance} />
          <ReviewCard projectId={project.id} />
        </>
      )}

      {milestones.length > 0 && (
        <Card title="Milestones">
          {isActive && (
            <p className="mb-4 rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-muted">
              Nada aqui é autodeclarado: CI e repositório são validados pelo GitHub, deploy pelo health check, testes de aceite
              pela própria Forja contra o seu deploy e revisão pela LLM (que nunca aprova um milestone sozinha).
            </p>
          )}
          <ol className="space-y-4">
            {milestones.map((m) => {
              const open = isActive && m.status === "open";
              return (
                <li key={m.id} className={`rounded-lg border p-4 ${open ? "border-accent/50" : "border-border"}`}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">
                      {m.position}. {m.title}
                    </h3>
                    <Badge tone={m.status === "passed" ? "ok" : m.status === "open" ? "accent" : "muted"}>
                      {m.status === "passed" ? "Aprovado" : m.status === "open" ? "Aberto" : "Bloqueado"}
                    </Badge>
                  </div>
                  <p className="mb-3 text-sm text-muted">{m.goal}</p>

                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Tarefas</h4>
                  <ul className="mb-4 space-y-2">
                    {m.tasks.map((t) => (
                      <li key={t.id} className="flex gap-3">
                        <TaskToggle projectId={project.id} taskId={t.id} done={Boolean(t.done_at)} disabled={!open} />
                        <div>
                          <p className={`text-sm ${t.done_at ? "text-muted line-through" : ""}`}>
                            {t.title}
                            {t.estimate_hours !== null && <span className="ml-2 text-xs text-muted">~{t.estimate_hours}h</span>}
                          </p>
                          <p className="text-xs text-muted">{t.description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Critérios de aceite</h4>
                  <ul className="space-y-3">
                    {m.acceptance_criteria.map((c) => {
                      const passed = c.latest?.passed === true;
                      const failedLast = c.latest?.passed === false;
                      return (
                        <li key={c.id} className="rounded-md border border-border p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={passed ? "text-ok" : failedLast ? "text-danger" : "text-muted"}>
                              {passed ? "✓" : failedLast ? "✗" : "○"}
                            </span>
                            <code className="font-mono text-xs text-accent">AC-{c.code}</code>
                            <p className="flex-1 text-sm">{c.description}</p>
                            <Badge>{EVIDENCE_LABEL[c.evidence_kind]}</Badge>
                            {!c.required && <Badge>Opcional</Badge>}
                          </div>
                          {c.gherkin && (
                            <details className="mt-2">
                              <summary className="cursor-pointer text-xs text-muted">Cenário</summary>
                              <div className="mt-2">
                                <CodeBlock code={c.gherkin} />
                              </div>
                            </details>
                          )}
                          {c.evidence_kind === "acceptance_test" && (
                            <AcceptanceDetail
                              projectId={project.id}
                              criterionId={c.id}
                              planRow={plans.get(c.id) ?? null}
                              latestPayload={c.latest?.payload ?? null}
                              open={open}
                            />
                          )}
                          {open && !passed && c.evidence_kind !== "acceptance_test" && (
                            <p className="mt-2 text-xs text-muted">
                              {waitingMessage(c.evidence_kind, c.code, failedLast)}
                            </p>
                          )}
                          {c.latest && typeof c.latest.payload === "object" && c.latest.payload && "runUrl" in c.latest.payload && (
                            <a
                              href={String(c.latest.payload.runUrl)}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-block text-xs text-muted hover:text-fg"
                            >
                              Ver execução do CI
                            </a>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      {spec && <SpecView spec={spec} />}
      {specRow && !spec && (
        <Card>
          <p className="text-sm text-danger">O spec salvo não segue o schema atual e não pode ser exibido.</p>
        </Card>
      )}

      {isActive && (
        <Card>
          <AbandonForm projectId={project.id} />
        </Card>
      )}
    </div>
  );
}

export default function ProjectPage(props: PageProps<"/projects/[id]">) {
  return (
    <Suspense fallback={<Skeleton lines={8} />}>
      <ProjectContent params={props.params} />
    </Suspense>
  );
}
