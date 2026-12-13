import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { runWorker } from "@/lib/jobs/worker";
import { createAdminClient } from "@/lib/supabase/admin";

// Vercel Hobby permite até 300 s; o worker para de iniciar jobs após 60 s e cada job cabe em ~200 s.
export const maxDuration = 300;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** Worker da fila. Chamado por cron (Vercel Cron ou pg_cron + pg_net) com Bearer CRON_SECRET. */
async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  try {
    // Agenda health checks e check-ins vencidos; falha aqui não impede o worker.
    const { data: scheduled, error } = await createAdminClient().rpc("enqueue_periodic_jobs", {
      p_timezone: serverEnv().APP_TIMEZONE,
    });
    if (error) console.error("[jobs/run] enqueue_periodic_jobs", error);
    const result = await runWorker({ limit: 10, budgetMs: 60_000 });
    return NextResponse.json({ ...result, scheduled: scheduled ?? 0 });
  } catch (error) {
    console.error("[jobs/run]", error);
    return NextResponse.json({ error: "falha no worker" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
