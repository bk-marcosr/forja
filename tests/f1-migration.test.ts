import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildSpec } from "./fixtures";
import { USER_ID, createTestDb } from "./db";

let db: PGlite;

beforeEach(async () => {
  db = await createTestDb();
});

/** Projeto ativo com o spec padrão (3 milestones; cada um com 1 critério ci obrigatório + 1 llm_review opcional). */
async function activeProject(): Promise<string> {
  const res = await db.query<{ id: string }>(
    `insert into public.projects (user_id, status) values ($1, 'generating') returning id`,
    [USER_ID],
  );
  const id = res.rows[0].id;
  await db.query(`select public.persist_generated_spec($1, 'm', $2::jsonb, 1, 1)`, [id, JSON.stringify(buildSpec())]);
  await db.query(`update public.projects set status = 'active' where id = $1`, [id]);
  return id;
}

async function criterion(projectId: string, code: string): Promise<{ id: string; milestone_id: string }> {
  const res = await db.query<{ id: string; milestone_id: string }>(
    `select c.id, c.milestone_id from public.acceptance_criteria c
       join public.milestones m on m.id = c.milestone_id
      where m.project_id = $1 and c.code = $2`,
    [projectId, code],
  );
  return res.rows[0];
}

async function addEvidence(criterionId: string, passed: boolean, source: string) {
  await db.query(
    `insert into public.evidence (criterion_id, kind, passed, source) values ($1, 'ci', $2, $3)`,
    [criterionId, passed, source],
  );
}

async function gate(milestoneId: string): Promise<string> {
  const res = await db.query<{ status: string }>(`select public.evaluate_milestone_gate($1) as status`, [milestoneId]);
  return res.rows[0].status;
}

async function milestoneStatuses(projectId: string): Promise<string[]> {
  const res = await db.query<{ status: string }>(
    `select status from public.milestones where project_id = $1 order by position`,
    [projectId],
  );
  return res.rows.map((r) => r.status);
}

describe("códigos de critério", () => {
  it("gera código milestone.posição automaticamente", async () => {
    const id = await activeProject();
    const res = await db.query<{ code: string }>(
      `select c.code from public.acceptance_criteria c join public.milestones m on m.id = c.milestone_id
        where m.project_id = $1 order by m.position, c.position`,
      [id],
    );
    expect(res.rows.map((r) => r.code)).toEqual(["1.1", "1.2", "2.1", "2.2", "3.1", "3.2"]);
  });
});

describe("evaluate_milestone_gate", () => {
  it("mantém o milestone aberto sem evidência", async () => {
    const id = await activeProject();
    const c = await criterion(id, "1.1");
    expect(await gate(c.milestone_id)).toBe("active");
    expect(await milestoneStatuses(id)).toEqual(["open", "locked", "locked"]);
  });

  it("usa a evidência mais recente: verde depois vermelho não aprova", async () => {
    const id = await activeProject();
    const c = await criterion(id, "1.1");
    await addEvidence(c.id, true, "workflow_run:1");
    await addEvidence(c.id, false, "workflow_run:2");
    expect(await gate(c.milestone_id)).toBe("active");
    expect(await milestoneStatuses(id)).toEqual(["open", "locked", "locked"]);
  });

  it("aprova e abre o próximo quando o obrigatório passa (opcional não bloqueia)", async () => {
    const id = await activeProject();
    const c = await criterion(id, "1.1");
    await addEvidence(c.id, false, "workflow_run:1");
    await addEvidence(c.id, true, "workflow_run:2");
    expect(await gate(c.milestone_id)).toBe("active");
    expect(await milestoneStatuses(id)).toEqual(["passed", "open", "locked"]);
  });

  it("conclui o projeto no último milestone", async () => {
    const id = await activeProject();
    for (const code of ["1.1", "2.1", "3.1"]) {
      const c = await criterion(id, code);
      await addEvidence(c.id, true, `workflow_run:${code}`);
      await gate(c.milestone_id);
    }
    const res = await db.query<{ status: string; completed_at: string | null }>(
      `select status, completed_at from public.projects where id = $1`,
      [id],
    );
    expect(res.rows[0].status).toBe("completed");
    expect(res.rows[0].completed_at).not.toBeNull();
  });

  it("evidência é idempotente por (critério, origem)", async () => {
    const id = await activeProject();
    const c = await criterion(id, "1.1");
    await addEvidence(c.id, true, "workflow_run:9");
    await expect(addEvidence(c.id, true, "workflow_run:9")).rejects.toThrow(/evidence_criterion_source_uidx/);
  });
});

describe("fila de jobs", () => {
  async function enqueue(kind = "generate_spec", maxAttempts = 3): Promise<number> {
    const res = await db.query<{ id: number }>(
      `insert into public.jobs (kind, payload, max_attempts) values ($1, '{}'::jsonb, $2) returning id`,
      [kind, maxAttempts],
    );
    return Number(res.rows[0].id);
  }

  async function job(id: number) {
    const res = await db.query<{ status: string; attempts: number; run_after: string; last_error: string | null }>(
      `select status, attempts, run_after, last_error from public.jobs where id = $1`,
      [id],
    );
    return res.rows[0];
  }

  it("claim_jobs reserva em ordem e incrementa tentativas", async () => {
    const a = await enqueue();
    const b = await enqueue();
    const claimed = await db.query<{ id: number }>(`select id from public.claim_jobs(1)`);
    expect(claimed.rows.map((r) => Number(r.id))).toEqual([a]);
    expect(await job(a)).toMatchObject({ status: "running", attempts: 1 });
    expect((await job(b)).status).toBe("queued");
  });

  it("não reserva job agendado para o futuro", async () => {
    const a = await enqueue();
    await db.query(`update public.jobs set run_after = now() + interval '1 hour' where id = $1`, [a]);
    const claimed = await db.query(`select id from public.claim_jobs(5)`);
    expect(claimed.rows).toHaveLength(0);
  });

  it("fail_job reagenda com backoff e mata após max_attempts", async () => {
    const a = await enqueue("generate_spec", 2);
    await db.query(`select public.claim_jobs(1)`);
    const first = await db.query<{ dead: boolean }>(`select public.fail_job($1, 'boom', true) as dead`, [a]);
    expect(first.rows[0].dead).toBe(false);
    const queued = await job(a);
    expect(queued.status).toBe("queued");
    expect(new Date(queued.run_after).getTime()).toBeGreaterThan(Date.now() + 30_000);

    await db.query(`update public.jobs set run_after = now() where id = $1`, [a]);
    await db.query(`select public.claim_jobs(1)`);
    const second = await db.query<{ dead: boolean }>(`select public.fail_job($1, 'boom de novo', true) as dead`, [a]);
    expect(second.rows[0].dead).toBe(true);
    expect(await job(a)).toMatchObject({ status: "failed", attempts: 2, last_error: "boom de novo" });
  });

  it("fail_job não retentável morre na hora", async () => {
    const a = await enqueue();
    await db.query(`select public.claim_jobs(1)`);
    const res = await db.query<{ dead: boolean }>(`select public.fail_job($1, 'fatal', false) as dead`, [a]);
    expect(res.rows[0].dead).toBe(true);
    expect((await job(a)).status).toBe("failed");
  });

  it("devolve para a fila job travado com lock expirado", async () => {
    const a = await enqueue();
    await db.query(`select public.claim_jobs(1)`);
    await db.query(`update public.jobs set locked_at = now() - interval '1 hour' where id = $1`, [a]);
    const reclaimed = await db.query<{ id: number }>(`select id from public.claim_jobs(1)`);
    expect(reclaimed.rows.map((r) => Number(r.id))).toEqual([a]);
    expect(await job(a)).toMatchObject({ status: "running", attempts: 2 });
  });

  it("complete_job finaliza", async () => {
    const a = await enqueue();
    await db.query(`select public.claim_jobs(1)`);
    await db.query(`select public.complete_job($1)`, [a]);
    expect((await job(a)).status).toBe("done");
  });
});
