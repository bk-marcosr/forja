import { z } from "zod";
import { CheckinSchema, MOMENTUM_LABEL, localDay } from "@/lib/checkin/schema";
import { appTimeZone, formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card } from "@/components/ui";
import { CheckinNoteForm } from "./tracking-forms";

const StoredCheckin = CheckinSchema.extend({ commits: z.number().int().optional() });

/** Check-in do dia (gerado às 8h no fuso do app) + nota do dev + histórico curto. */
export async function CheckinCard({ projectId }: { projectId: string }) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("checkins")
    .select("day, user_note, result")
    .eq("project_id", projectId)
    .order("day", { ascending: false })
    .limit(7);
  if (error) throw new Error(`Falha ao ler check-ins: ${error.message}`);

  const today = localDay(appTimeZone());
  const rows = (data ?? []).map((row) => {
    const parsed = StoredCheckin.safeParse(row.result);
    return { ...row, checkin: parsed.success ? parsed.data : null };
  });
  const todayRow = rows.find((r) => r.day === today) ?? null;
  const latest = rows.find((r) => r.checkin) ?? null;
  const history = rows.filter((r) => r !== latest && r.checkin);

  return (
    <Card
      title="Check-in diário"
      actions={latest?.checkin && <Badge tone={latest.checkin.momentum === "parado" ? "danger" : "accent"}>{MOMENTUM_LABEL[latest.checkin.momentum]}</Badge>}
    >
      {latest?.checkin ? (
        <div className="mb-4 space-y-3 text-sm">
          <p className="text-xs text-muted">
            {latest.day === today ? "Hoje" : formatDay(latest.day)} · {latest.checkin.commits ?? 0} commit(s) no período
          </p>
          <p>{latest.checkin.summary}</p>
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">Próximo passo</p>
            <p className="mt-1 font-medium">{latest.checkin.nextTask.title}</p>
            <p className="mt-1 text-xs text-muted">{latest.checkin.nextTask.why}</p>
          </div>
          <p className="text-muted">{latest.checkin.advice}</p>
          {latest.checkin.risks.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs text-danger">
              {latest.checkin.risks.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <p className="text-xs italic text-muted">{latest.checkin.question}</p>
        </div>
      ) : (
        <p className="mb-4 text-sm text-muted">
          O primeiro check-in sai às 8h. Se quiser antecipar, escreva a nota do dia abaixo.
        </p>
      )}

      <CheckinNoteForm projectId={projectId} note={todayRow?.user_note ?? null} />

      {history.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs text-muted">Dias anteriores</summary>
          <ul className="mt-2 space-y-2 text-xs">
            {history.map((r) => (
              <li key={r.day} className="rounded-md border border-border p-2">
                <span className="font-mono text-muted">{formatDay(r.day)}</span> {r.checkin?.summary}
                {r.user_note && <p className="mt-1 text-muted">Sua nota: {r.user_note}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
