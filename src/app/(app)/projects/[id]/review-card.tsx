import { ReviewSchema } from "@/lib/review/schema";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card } from "@/components/ui";
import { RequestReviewButton } from "./tracking-forms";

const SEVERITY = {
  critical: { label: "Crítico", tone: "danger" },
  major: { label: "Importante", tone: "accent" },
  minor: { label: "Menor", tone: "muted" },
} as const;

/** Última revisão de código por LLM. Informativa: só decide critérios llm_review, nunca o milestone sozinha. */
export async function ReviewCard({ projectId }: { projectId: string }) {
  const supabase = await createClient();
  const [{ data, error }, { data: link, error: linkError }] = await Promise.all([
    supabase
      .from("reviews")
      .select("head_sha, model, result, created_at, milestones(position, title)")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("repo_links").select("project_id").eq("project_id", projectId).maybeSingle(),
  ]);
  if (error) throw new Error(`Falha ao ler revisão: ${error.message}`);
  if (linkError) throw new Error(`Falha ao ler vínculo: ${linkError.message}`);
  const hasRepo = Boolean(link);

  const parsed = data ? ReviewSchema.safeParse(data.result) : null;
  const review = parsed?.success ? parsed.data : null;
  const milestone = data ? (Array.isArray(data.milestones) ? data.milestones[0] : data.milestones) : null;

  return (
    <Card
      title="Revisão de código"
      actions={review && <Badge tone={review.score >= 70 ? "ok" : review.score >= 40 ? "accent" : "danger"}>{review.score}/100</Badge>}
    >
      {!hasRepo && <p className="text-sm text-muted">Vincule o repositório para receber revisões automáticas a cada CI verde.</p>}
      {hasRepo && !review && (
        <p className="mb-3 text-sm text-muted">
          A revisão roda sozinha quando o CI fica verde na branch padrão. Você também pode pedir uma agora.
        </p>
      )}

      {review && data && (
        <div className="mb-4 space-y-4">
          <p className="text-xs text-muted">
            Milestone {milestone?.position}: {milestone?.title} · commit <code className="font-mono">{data.head_sha.slice(0, 7)}</code> ·{" "}
            {formatDateTime(data.created_at)}
          </p>
          <p className="text-sm">{review.summary}</p>

          {review.testAdequacy.length > 0 && (
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Os testes provam o critério?</h4>
              <ul className="space-y-1 text-sm">
                {review.testAdequacy.map((t) => (
                  <li key={t.code}>
                    <span className={t.adequate ? "text-ok" : "text-danger"}>{t.adequate ? "✓" : "✗"}</span>{" "}
                    <code className="font-mono text-xs text-accent">AC-{t.code}</code> <span className="text-muted">{t.note}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {review.issues.length > 0 && (
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Problemas</h4>
              <ul className="space-y-3">
                {review.issues.map((issue, i) => (
                  <li key={i} className="rounded-md border border-border p-3 text-sm">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY[issue.severity].tone}>{SEVERITY[issue.severity].label}</Badge>
                      <code className="break-all font-mono text-xs text-muted">
                        {issue.file}
                        {issue.line !== null ? `:${issue.line}` : ""}
                      </code>
                    </div>
                    <p>{issue.message}</p>
                    <p className="mt-1 text-xs text-muted">Sugestão: {issue.suggestion}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {hasRepo && <RequestReviewButton projectId={projectId} />}
    </Card>
  );
}
