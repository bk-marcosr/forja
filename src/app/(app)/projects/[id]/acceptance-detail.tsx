import { AcceptancePlanSchema, MAX_PLAN_GENERATIONS, PlanRunSchema } from "@/lib/acceptance/schema";
import { z } from "zod";
import { RegeneratePlanForm } from "./tracking-forms";

const InfeasibleSchema = z.object({ infeasible: z.literal(true), reason: z.string() });

export type StoredPlanRow = { plan: unknown; generation_count: number; stale: boolean } | null;

/** Plano e última execução de um critério acceptance_test (somente leitura + pedido de novo plano). */
export function AcceptanceDetail({
  projectId,
  criterionId,
  planRow,
  latestPayload,
  open,
}: {
  projectId: string;
  criterionId: string;
  planRow: StoredPlanRow;
  latestPayload: unknown;
  open: boolean;
}) {
  const plan = planRow ? AcceptancePlanSchema.safeParse(planRow.plan) : null;
  const run = PlanRunSchema.safeParse(latestPayload);
  const infeasible = InfeasibleSchema.safeParse(latestPayload);
  const canRegenerate = open && planRow !== null && !planRow.stale && planRow.generation_count < MAX_PLAN_GENERATIONS;

  return (
    <div className="mt-2 space-y-2 text-xs">
      {!planRow && open && <p className="text-muted">O plano é gerado na primeira execução dos testes de aceite.</p>}
      {planRow?.stale && <p className="text-muted">Novo plano pedido; ele é gerado na próxima execução.</p>}

      {infeasible.success && (
        <p className="text-danger">Não verificável por HTTP: {infeasible.data.reason}</p>
      )}

      {run.success && (
        <ol className="space-y-1 font-mono">
          {run.data.steps.map((s, i) => (
            <li key={i}>
              <span className={s.ok ? "text-ok" : s.skipped ? "text-muted" : "text-danger"}>{s.ok ? "✓" : s.skipped ? "·" : "✗"}</span>{" "}
              {s.method} {s.path} <span className="text-muted">{s.status ?? ""}</span>{" "}
              <span className="font-sans text-muted">{s.name}</span>
              {s.failures.length > 0 && <p className="ml-4 font-sans text-danger">{s.failures.join("; ")}</p>}
              {s.bodyExcerpt && (
                <pre className="ml-4 mt-1 max-h-24 overflow-auto rounded bg-bg p-2 text-muted">{s.bodyExcerpt}</pre>
              )}
            </li>
          ))}
        </ol>
      )}

      {plan?.success && plan.data.feasible && !run.success && (
        <details>
          <summary className="cursor-pointer text-muted">Roteiro ({plan.data.steps.length} passos)</summary>
          <ol className="mt-1 space-y-1 font-mono text-muted">
            {plan.data.steps.map((s, i) => (
              <li key={i}>
                {s.method} {s.path} <span className="font-sans">{s.name}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      {canRegenerate && <RegeneratePlanForm projectId={projectId} criterionId={criterionId} />}
    </div>
  );
}
