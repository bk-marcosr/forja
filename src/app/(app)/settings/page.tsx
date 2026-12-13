import { Suspense } from "react";
import Link from "next/link";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card, Skeleton } from "@/components/ui";
import { PortfolioForm } from "./portfolio-form";

export const metadata = { title: "Configurações" };

async function SettingsContent() {
  const userId = await requireUserId();
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("github_login, portfolio_public, portfolio_bio")
    .eq("id", userId)
    .single();
  if (error) throw new Error(`Falha ao carregar perfil: ${error.message}`);

  return (
    <div className="space-y-4">
      <PortfolioForm portfolioPublic={profile.portfolio_public} bio={profile.portfolio_bio ?? ""} />
      {profile.github_login ? (
        profile.portfolio_public && (
          <p className="text-sm">
            Endereço público:{" "}
            <Link href={`/u/${profile.github_login}`} className="font-mono text-accent hover:underline">
              /u/{profile.github_login}
            </Link>
          </p>
        )
      ) : (
        <p className="text-sm text-danger">Seu perfil não tem login do GitHub; o portfólio público fica indisponível.</p>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Configurações</h1>
        <p className="text-sm text-muted">
          <Link href="/onboarding" className="hover:text-fg">
            Editar perfil de aprendizado
          </Link>
        </p>
      </div>
      <Card title="Portfólio público">
        <p className="mb-4 text-sm text-muted">
          Mostra só projetos concluídos (que passaram em todos os gates), com stack, critérios verificados e links de código e
          deploy. Projetos em andamento, abandonados e suas notas nunca aparecem.
        </p>
        <Suspense fallback={<Skeleton lines={3} />}>
          <SettingsContent />
        </Suspense>
      </Card>
    </div>
  );
}
