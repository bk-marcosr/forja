"use client";

import { linkRepo } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui";

export function RepoLinkForm({ projectId, repos }: { projectId: string; repos: { id: number; full_name: string }[] }) {
  return (
    <ActionForm action={linkRepo}>
      {(pending) => (
        <div className="flex flex-wrap gap-2">
          <input type="hidden" name="projectId" value={projectId} />
          <select
            name="repoId"
            required
            defaultValue=""
            className="min-w-64 flex-1 rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          >
            <option value="" disabled>
              Selecione o repositório
            </option>
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name}
              </option>
            ))}
          </select>
          <Button pending={pending} pendingLabel="Vinculando...">
            Vincular
          </Button>
        </div>
      )}
    </ActionForm>
  );
}
