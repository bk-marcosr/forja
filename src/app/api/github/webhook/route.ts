import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { githubEnv } from "@/lib/github/env";
import { verifyWebhookSignature } from "@/lib/github/signature";
import { enqueueJob } from "@/lib/jobs/queue";
import { runWorker } from "@/lib/jobs/worker";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

const MAX_BODY_BYTES = 5 * 1024 * 1024;

const RepoRef = z.object({ id: z.number().int() });

const PushEvent = z.object({
  ref: z.string(),
  repository: RepoRef,
  commits: z
    .array(z.object({ id: z.string(), message: z.string(), url: z.url() }))
    .default([]),
});

const WorkflowRunEvent = z.object({
  action: z.string(),
  installation: z.object({ id: z.number().int() }),
  repository: RepoRef,
  workflow_run: z.object({
    id: z.number().int(),
    head_branch: z.string().nullable(),
    head_sha: z.string(),
    conclusion: z.string().nullable(),
    html_url: z.url(),
  }),
});

const InstallationEvent = z.object({
  action: z.string(),
  installation: z.object({ id: z.number().int() }),
});

const InstallationReposEvent = z.object({
  action: z.string(),
  installation: z.object({ id: z.number().int() }),
  repositories_removed: z.array(RepoRef).default([]),
});

/** Converte o evento em job (ou efeito direto, para eventos de ciclo de vida). Retorna true se enfileirou. */
async function dispatch(event: string, body: unknown): Promise<boolean> {
  const db = createAdminClient();
  switch (event) {
    case "push": {
      const e = PushEvent.parse(body);
      if (e.commits.length === 0) return false;
      await enqueueJob("github_push", {
        repoId: e.repository.id,
        ref: e.ref,
        commits: e.commits.slice(0, 100).map((c) => ({ id: c.id, message: c.message, url: c.url })),
      });
      return true;
    }
    case "workflow_run": {
      const e = WorkflowRunEvent.parse(body);
      if (e.action !== "completed" || !e.workflow_run.head_branch) return false;
      await enqueueJob("github_workflow_run", {
        repoId: e.repository.id,
        installationId: e.installation.id,
        runId: e.workflow_run.id,
        headBranch: e.workflow_run.head_branch,
        headSha: e.workflow_run.head_sha,
        conclusion: e.workflow_run.conclusion,
        htmlUrl: e.workflow_run.html_url,
      });
      return true;
    }
    case "installation": {
      const e = InstallationEvent.parse(body);
      if (e.action === "deleted") {
        // Cascade remove os vínculos de repo dessa instalação.
        const { error } = await db.from("github_installations").delete().eq("installation_id", e.installation.id);
        if (error) throw new Error(error.message);
      }
      return false;
    }
    case "installation_repositories": {
      const e = InstallationReposEvent.parse(body);
      const removed = e.repositories_removed.map((r) => r.id);
      if (e.action === "removed" && removed.length > 0) {
        const { error } = await db
          .from("repo_links")
          .delete()
          .eq("installation_id", e.installation.id)
          .in("repo_id", removed);
        if (error) throw new Error(error.message);
      }
      return false;
    }
    default:
      return false;
  }
}

export async function POST(request: NextRequest) {
  const env = githubEnv();
  if (!env) return NextResponse.json({ error: "GitHub App não configurado" }, { status: 503 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ error: "payload grande demais" }, { status: 413 });

  const rawBody = await request.text();
  if (!verifyWebhookSignature(rawBody, request.headers.get("x-hub-signature-256"), env.GITHUB_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "assinatura inválida" }, { status: 401 });
  }

  const event = request.headers.get("x-github-event") ?? "";
  const deliveryId = request.headers.get("x-github-delivery") ?? "";
  if (!event || !deliveryId) return NextResponse.json({ error: "headers ausentes" }, { status: 400 });
  if (event === "ping") return NextResponse.json({ ok: true });

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const db = createAdminClient();
  const { error: dupError } = await db.from("webhook_deliveries").insert({ delivery_id: deliveryId, event });
  if (dupError?.code === "23505") return NextResponse.json({ ok: true, duplicate: true });
  if (dupError) {
    console.error("[webhook] delivery", dupError);
    return NextResponse.json({ error: "erro interno" }, { status: 500 });
  }

  try {
    const enqueued = await dispatch(event, body);
    if (enqueued) after(() => runWorker({ limit: 3 }).catch((e) => console.error("[webhook] worker", e)));
    return NextResponse.json({ ok: true, enqueued }, { status: 202 });
  } catch (error) {
    // Libera a delivery para o GitHub poder reentregar.
    await db.from("webhook_deliveries").delete().eq("delivery_id", deliveryId);
    if (error instanceof z.ZodError) {
      console.error("[webhook] payload inesperado", event, error.issues.slice(0, 5));
      return NextResponse.json({ error: "payload inesperado" }, { status: 422 });
    }
    console.error("[webhook] dispatch", event, error);
    return NextResponse.json({ error: "erro interno" }, { status: 500 });
  }
}
