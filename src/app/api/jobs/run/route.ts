import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runWorker } from "@/lib/jobs/worker";

export const maxDuration = 800;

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
    const result = await runWorker({ limit: 5 });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[jobs/run]", error);
    return NextResponse.json({ error: "falha no worker" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
