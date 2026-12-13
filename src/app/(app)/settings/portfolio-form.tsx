"use client";

import { savePortfolio } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui";

export function PortfolioForm({ portfolioPublic, bio }: { portfolioPublic: boolean; bio: string }) {
  return (
    <ActionForm action={savePortfolio} className="space-y-3">
      {(pending) => (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="portfolioPublic" defaultChecked={portfolioPublic} className="size-4 accent-[var(--color-accent)]" />
            Publicar meu portfólio
          </label>
          <textarea
            name="bio"
            maxLength={280}
            rows={2}
            defaultValue={bio}
            placeholder="Uma linha sobre você (opcional, até 280 caracteres)"
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <Button pending={pending} pendingLabel="Salvando...">
            Salvar
          </Button>
        </>
      )}
    </ActionForm>
  );
}
