"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

function safeNext(value: string | null): string {
  // Evita open redirect: só caminhos internos.
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/dashboard";
}

export function GithubLoginButton() {
  const searchParams = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(searchParams.get("error"));

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      const next = safeNext(searchParams.get("next"));
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
      const { error: oauthError } = await createClient().auth.signInWithOAuth({
        provider: "github",
        options: { redirectTo, scopes: "read:user user:email" },
      });
      if (oauthError) throw oauthError;
    } catch {
      setError("Não foi possível iniciar o login. Tente novamente.");
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        className="w-full rounded-lg bg-fg px-4 py-2.5 font-medium text-bg transition hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Redirecionando..." : "Continuar com GitHub"}
      </button>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
