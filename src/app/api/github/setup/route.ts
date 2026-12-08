import { NextResponse, type NextRequest } from "next/server";
import { getUserId } from "@/lib/auth";
import { claimInstallation } from "@/lib/github/installations";
import { DomainError } from "@/lib/projects/service";
import { createClient } from "@/lib/supabase/server";

/** Setup URL do GitHub App: o GitHub redireciona para cá após instalar. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const userId = await getUserId();
  if (!userId) {
    const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, origin));
  }

  const installationId = Number(searchParams.get("installation_id"));
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    return NextResponse.redirect(new URL("/dashboard?github=erro", origin));
  }

  try {
    await claimInstallation(userId, installationId);
  } catch (error) {
    const message = error instanceof DomainError ? error.message : "Falha ao conectar o GitHub.";
    if (!(error instanceof DomainError)) console.error("[github-setup]", error);
    return NextResponse.redirect(new URL(`/dashboard?github_error=${encodeURIComponent(message)}`, origin));
  }

  const supabase = await createClient();
  const { data: active } = await supabase
    .from("projects")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  return NextResponse.redirect(new URL(active ? `/projects/${active.id}#repositorio` : "/dashboard", origin));
}
