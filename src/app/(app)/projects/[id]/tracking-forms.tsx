"use client";

import {
  recheckDeployNow,
  regeneratePlan,
  requestReviewNow,
  runAcceptanceNow,
  saveDailyNote,
  saveDeployUrl,
  saveTestCredentialAction,
} from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui";

const INPUT = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

export function DeployUrlForm({ projectId, deployUrl }: { projectId: string; deployUrl: string | null }) {
  return (
    <ActionForm action={saveDeployUrl}>
      {(pending) => (
        <div className="flex flex-wrap gap-2">
          <input type="hidden" name="projectId" value={projectId} />
          <input
            name="deployUrl"
            type="url"
            inputMode="url"
            defaultValue={deployUrl ?? ""}
            placeholder="https://meu-projeto.vercel.app"
            pattern="https://.*"
            className={`${INPUT} min-w-64 flex-1`}
          />
          <Button pending={pending} pendingLabel="Salvando..." variant="secondary">
            Salvar
          </Button>
        </div>
      )}
    </ActionForm>
  );
}

export function RecheckDeployButton({ projectId }: { projectId: string }) {
  return (
    <ActionButton action={recheckDeployNow} fields={{ projectId }} label="Verificar agora" pendingLabel="Agendando..." variant="secondary" />
  );
}

export function RequestReviewButton({ projectId }: { projectId: string }) {
  return (
    <ActionButton action={requestReviewNow} fields={{ projectId }} label="Revisar o HEAD agora" pendingLabel="Agendando..." variant="secondary" />
  );
}

export function CheckinNoteForm({ projectId, note }: { projectId: string; note: string | null }) {
  return (
    <ActionForm action={saveDailyNote} className="space-y-2">
      {(pending) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <textarea
            name="note"
            rows={3}
            required
            minLength={3}
            maxLength={2000}
            defaultValue={note ?? ""}
            placeholder="O que você fez hoje, onde travou, o que quer atacar amanhã."
            className={INPUT}
          />
          <Button pending={pending} pendingLabel="Salvando..." variant="secondary">
            Salvar nota do dia
          </Button>
        </>
      )}
    </ActionForm>
  );
}

export function RunAcceptanceButton({ projectId }: { projectId: string }) {
  return <ActionButton action={runAcceptanceNow} fields={{ projectId }} label="Rodar testes de aceite" pendingLabel="Agendando..." />;
}

export function TestCredentialForm({ projectId, headerName }: { projectId: string; headerName: string | null }) {
  return (
    <ActionForm action={saveTestCredentialAction} className="space-y-2">
      {(pending) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <div className="flex flex-wrap gap-2">
            <input
              name="headerName"
              defaultValue={headerName ?? "Authorization"}
              placeholder="Authorization"
              className={`${INPUT} w-44`}
              autoComplete="off"
            />
            <input
              name="headerValue"
              type="password"
              placeholder={headerName ? "Configurada. Deixe vazio e salve para remover." : "Bearer <token da conta de teste>"}
              className={`${INPUT} min-w-56 flex-1`}
              autoComplete="off"
            />
            <Button pending={pending} pendingLabel="Salvando..." variant="secondary">
              Salvar
            </Button>
          </div>
        </>
      )}
    </ActionForm>
  );
}

export function RegeneratePlanForm({ projectId, criterionId }: { projectId: string; criterionId: string }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-muted hover:text-fg">O plano está errado? Peça outro</summary>
      <ActionForm action={regeneratePlan} className="mt-2 space-y-2">
        {(pending) => (
          <>
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="criterionId" value={criterionId} />
            <textarea
              name="hint"
              rows={2}
              required
              minLength={10}
              maxLength={1000}
              placeholder="Ex.: o cadastro é POST /api/usuarios e o login devolve { token } em POST /api/sessoes."
              className={INPUT}
            />
            <Button pending={pending} pendingLabel="Pedindo..." variant="secondary">
              Gerar novo plano
            </Button>
          </>
        )}
      </ActionForm>
    </details>
  );
}
