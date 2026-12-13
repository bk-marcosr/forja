"use client";

import { useActionState, useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ActionState } from "@/app/actions";

type Props = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  children: (pending: boolean) => ReactNode;
  className?: string;
};

const INITIAL: ActionState = { error: null };
const POLL_INTERVAL_MS = 5000;
const POLL_WINDOW_MS = 3 * 60 * 1000;

/** Atualiza a página por um tempo limitado enquanto um job em background roda. */
function usePollAfter(state: ActionState) {
  const router = useRouter();
  useEffect(() => {
    if (!state.poll) return;
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      if (Date.now() - startedAt > POLL_WINDOW_MS) return window.clearInterval(id);
      router.refresh();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [state, router]);
}

/** Form com Server Action + estado de erro/aviso/pending, sem JS extra por formulário. */
export function ActionForm({ action, children, className }: Props) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  usePollAfter(state);
  return (
    <form action={formAction} className={className}>
      {children(pending)}
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      {!state.error && state.notice && (
        <p role="status" className="mt-2 text-sm text-muted">
          {state.notice}
        </p>
      )}
    </form>
  );
}
