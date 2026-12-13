import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildSpec } from "./fixtures";
import { USER_ID, createTestDb } from "./db";

let db: PGlite;

beforeEach(async () => {
  db = await createTestDb();
});

async function activeProject(deployUrl: string | null = "https://app.exemplo.com"): Promise<string> {
  const res = await db.query<{ id: string }>(
    `insert into public.projects (user_id, status) values ($1, 'generating') returning id`,
    [USER_ID],
  );
  const id = res.rows[0].id;
  await db.query(`select public.persist_generated_spec($1, 'm', $2::jsonb, 1, 1)`, [id, JSON.stringify(buildSpec())]);
  await db.query(`update public.projects set status = 'active', deploy_url = $2 where id = $1`, [id, deployUrl]);
  return id;
}

async function jobs(kind?: string) {
  const res = await db.query<{ kind: string; payload: Record<string, unknown>; dedupe_key: string; status: string }>(
    `select kind, payload, dedupe_key, status from public.jobs ${kind ? "where kind = $1" : ""} order by id`,
    kind ? [kind] : [],
  );
  return res.rows;
}

describe("dedupe de jobs", () => {
  it("bloqueia duplicata pendente e libera depois que o job termina", async () => {
    await db.query(`insert into public.jobs (kind, dedupe_key) values ('check_deploy', 'k1')`);
    await expect(db.query(`insert into public.jobs (kind, dedupe_key) values ('check_deploy', 'k1')`)).rejects.toThrow(/duplicate|unique/i);
    await db.query(`update public.jobs set status = 'done' where dedupe_key = 'k1'`);
    await db.query(`insert into public.jobs (kind, dedupe_key) values ('check_deploy', 'k1')`);
    await db.query(`insert into public.jobs (kind) values ('check_deploy'), ('check_deploy')`); // sem chave: livre
    expect((await jobs("check_deploy")).length).toBe(4);
  });
});

describe("deploy_url", () => {
  it("só aceita https", async () => {
    const id = await activeProject(null);
    await expect(db.query(`update public.projects set deploy_url = 'http://x.com' where id = $1`, [id])).rejects.toThrow(/check/i);
    await expect(db.query(`update public.projects set deploy_url = 'https://x.com/a b' where id = $1`, [id])).rejects.toThrow(/check/i);
    await db.query(`update public.projects set deploy_url = 'https://x.com/app' where id = $1`, [id]);
  });
});

describe("enqueue_periodic_jobs", () => {
  it("agenda health check e check-in uma vez por janela", async () => {
    const id = await activeProject();
    await activeProject(null).catch(() => undefined); // índice permite só 1 aberto por usuário; segundo falha e é ignorado

    const first = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 0) as n`);
    expect(first.rows[0].n).toBe(2);
    const again = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 0) as n`);
    expect(again.rows[0].n).toBe(0);

    const deploy = await jobs("check_deploy");
    expect(deploy).toHaveLength(1);
    expect(deploy[0].payload).toEqual({ projectId: id });
    const checkin = await jobs("daily_checkin");
    expect(checkin).toHaveLength(1);
    expect(checkin[0].payload).toMatchObject({ projectId: id, reason: "scheduled" });
    expect(checkin[0].payload.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("não repete health check recente nem check-in já gerado", async () => {
    const id = await activeProject();
    await db.query(`update public.projects set deploy_checked_at = now() where id = $1`, [id]);
    await db.query(
      `insert into public.checkins (project_id, day, result) values ($1, (now() at time zone 'America/Belem')::date, '{}'::jsonb)`,
      [id],
    );
    const res = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 0) as n`);
    expect(res.rows[0].n).toBe(0);

    await db.query(`update public.projects set deploy_checked_at = now() - interval '31 minutes' where id = $1`, [id]);
    const later = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 0) as n`);
    expect(later.rows[0].n).toBe(1);
  });

  it("respeita a hora do check-in e ignora projetos inativos", async () => {
    const id = await activeProject(null);
    const none = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 24) as n`);
    expect(none.rows[0].n).toBe(0);

    await db.query(`update public.projects set status = 'abandoned', abandon_reason = 'mudei de foco agora' where id = $1`, [id]);
    const inactive = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 0) as n`);
    expect(inactive.rows[0].n).toBe(0);
  });

  it("não insiste num check-in que falhou de vez nas últimas 6 h", async () => {
    const id = await activeProject(null);
    await db.query(
      `insert into public.jobs (kind, status, finished_at, dedupe_key)
       values ('daily_checkin', 'failed', now(), 'daily_checkin:' || $1 || ':' || (now() at time zone 'America/Belem')::date)`,
      [id],
    );
    const res = await db.query<{ n: number }>(`select public.enqueue_periodic_jobs(interval '30 minutes', 'America/Belem', 0) as n`);
    expect(res.rows[0].n).toBe(0);
  });
});

describe("RLS de reviews e checkins", () => {
  it("dono lê; outro usuário não", async () => {
    const id = await activeProject(null);
    const milestone = await db.query<{ id: string }>(`select id from public.milestones where project_id = $1 and position = 1`, [id]);
    await db.query(
      `insert into public.reviews (project_id, milestone_id, head_sha, model, result) values ($1, $2, 'abc1234', 'm', '{}')`,
      [id, milestone.rows[0].id],
    );
    await db.query(`insert into public.checkins (project_id, day) values ($1, current_date)`, [id]);
    await db.exec(`grant usage on schema public to authenticated; grant select on all tables in schema public to authenticated;`);

    const count = async (sub: string) => {
      await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${sub}', false);`);
      const r = await db.query<{ r: number; c: number }>(
        `select (select count(*)::int from public.reviews) as r, (select count(*)::int from public.checkins) as c`,
      );
      await db.exec(`reset role;`);
      return r.rows[0];
    };
    expect(await count(USER_ID)).toEqual({ r: 1, c: 1 });
    expect(await count("22222222-2222-2222-2222-222222222222")).toEqual({ r: 0, c: 0 });
  });
});
