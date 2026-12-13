import { DeployResultSchema } from "@/lib/deploy/schema";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card } from "@/components/ui";
import { DeployUrlForm, RecheckDeployButton } from "./tracking-forms";

/** URL pública do deploy + resultado do último health check. */
export async function DeployCard({ projectId }: { projectId: string }) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("deploy_url, deploy_checked_at, deploy_healthy, deploy_last_result")
    .eq("id", projectId)
    .single();
  if (error) throw new Error(`Falha ao ler deploy: ${error.message}`);

  const parsed = DeployResultSchema.safeParse(data.deploy_last_result);
  const result = parsed.success ? parsed.data : null;
  const status =
    !data.deploy_url ? null : data.deploy_healthy === null ? "pending" : data.deploy_healthy ? "ok" : "fail";

  return (
    <Card
      title="Deploy"
      actions={
        status && (
          <Badge tone={status === "ok" ? "ok" : status === "fail" ? "danger" : "muted"}>
            {status === "ok" ? "Saudável" : status === "fail" ? "Com falha" : "Verificando"}
          </Badge>
        )
      }
    >
      <p className="mb-3 text-sm text-muted">
        URL pública do projeto. A Forja verifica a cada 30 min: a raiz precisa responder sem erro e as rotas GET públicas do
        contrato da API não podem retornar 404 ou 5xx. Critérios de deploy passam com o health check verde.
      </p>
      <DeployUrlForm projectId={projectId} deployUrl={data.deploy_url} />

      {data.deploy_url && (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>Última verificação: {formatDateTime(data.deploy_checked_at)}</span>
            <RecheckDeployButton projectId={projectId} />
          </div>
          {result && (
            <ul className="space-y-1 font-mono text-xs">
              {[result.root, ...result.routes].map((p) => (
                <li key={p.url} className="flex flex-wrap gap-2">
                  <span className={p.ok ? "text-ok" : "text-danger"}>{p.ok ? "✓" : "✗"}</span>
                  <span className="text-muted">{p.status ?? "sem resposta"}</span>
                  <span className="break-all">{p.url}</span>
                  {p.durationMs !== null && <span className="text-muted">{p.durationMs} ms</span>}
                  {p.error && <span className="text-danger">{p.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
