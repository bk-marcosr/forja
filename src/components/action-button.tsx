"use client";

import type { ActionState } from "@/app/actions";
import { ActionForm } from "./action-form";
import { Button } from "./ui";

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  fields?: Record<string, string>;
  label: string;
  pendingLabel?: string;
  variant?: "primary" | "secondary" | "danger";
};

/** Botão único ligado a uma Server Action, com campos ocultos e erro inline. */
export function ActionButton({ action, fields = {}, label, pendingLabel, variant }: Props) {
  return (
    <ActionForm action={action}>
      {(pending) => (
        <>
          {Object.entries(fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <Button pending={pending} pendingLabel={pendingLabel} variant={variant}>
            {label}
          </Button>
        </>
      )}
    </ActionForm>
  );
}
