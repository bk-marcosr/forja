"use client";

import { abandon, setTaskDone } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui";

const INPUT = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

export function TaskToggle({ projectId, taskId, done, disabled }: { projectId: string; taskId: string; done: boolean; disabled: boolean }) {
  return (
    <ActionForm action={setTaskDone}>
      {(pending) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="done" value={String(!done)} />
          <button
            type="submit"
            disabled={disabled || pending}
            aria-label={done ? "Marcar como pendente" : "Marcar como feita"}
            className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
              done ? "border-ok bg-ok/20 text-ok" : "border-border hover:border-accent"
            }`}
          >
            {done ? "✓" : ""}
          </button>
        </>
      )}
    </ActionForm>
  );
}

export function AbandonForm({ projectId }: { projectId: string }) {
  return (
    <details className="group">
      <summary className="cursor-pointer text-sm text-muted hover:text-danger">Abandonar projeto</summary>
      <ActionForm action={abandon} className="mt-3 space-y-2">
        {(pending) => (
          <>
            <input type="hidden" name="projectId" value={projectId} />
            <textarea
              name="reason"
              required
              minLength={10}
              rows={3}
              placeholder="Por que você está abandonando? Isso entra no histórico e calibra o próximo projeto."
              className={INPUT}
            />
            <Button pending={pending} variant="danger" pendingLabel="Abandonando...">
              Confirmar abandono
            </Button>
          </>
        )}
      </ActionForm>
    </details>
  );
}
