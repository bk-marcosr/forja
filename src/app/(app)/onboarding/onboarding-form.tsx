"use client";

import { saveOnboarding } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui";

type Defaults = { level: string; knownStacks: string; learningGoals: string; hoursPerWeek: number };

const INPUT = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

export function OnboardingForm({ defaults }: { defaults: Defaults }) {
  return (
    <ActionForm action={saveOnboarding} className="space-y-5">
      {(pending) => (
        <>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Nível</span>
            <select name="level" defaultValue={defaults.level} className={INPUT}>
              <option value="iniciante">Iniciante</option>
              <option value="intermediario">Intermediário</option>
              <option value="avancado">Avançado</option>
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Stacks que você domina</span>
            <input name="knownStacks" defaultValue={defaults.knownStacks} placeholder="TypeScript, React, Node, PostgreSQL" className={INPUT} />
            <span className="text-xs text-muted">Separe por vírgula.</span>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">O que você quer aprender</span>
            <input name="learningGoals" defaultValue={defaults.learningGoals} placeholder="Go, filas, observabilidade" className={INPUT} />
            <span className="text-xs text-muted">Usado como preferência. A stack de cada projeto continua livre.</span>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Horas por semana</span>
            <input name="hoursPerWeek" type="number" min={1} max={80} defaultValue={defaults.hoursPerWeek} className={INPUT} />
          </label>
          <Button pending={pending} pendingLabel="Salvando...">
            Salvar perfil
          </Button>
        </>
      )}
    </ActionForm>
  );
}
