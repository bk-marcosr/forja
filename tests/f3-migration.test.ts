import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildSpec } from "./fixtures";
import { USER_ID, createTestDb } from "./db";

let db: PGlite;
const OTHER = "22222222-2222-2222-2222-222222222222";

beforeEach(async () => {
  db = await createTestDb();
  await db.exec(`grant usage on schema public to anon, authenticated;
                 grant select on all tables in schema public to anon, authenticated;`);
});

async function project(status: "active" | "completed", userId = USER_ID): Promise<string> {
  const res = await db.query<{ id: string }>(`insert into public.projects (user_id, status) values ($1, 'generating') returning id`, [userId]);
  const id = res.rows[0].id;
  await db.query(`select public.persist_generated_spec($1, 'm', $2::jsonb, 1, 1)`, [id, JSON.stringify(buildSpec())]);
  await db.query(
    `update public.projects set status = $2::public.project_status, accepted_at = now() - interval '10 days',
            completed_at = case when $2::text = 'completed' then now() end, deploy_url = 'https://farmacia.exemplo.com'
      where id = $1`,
    [id, status],
  );
  return id;
}

async function asRole<T>(role: "anon" | "authenticated", sub: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${sub ?? ""}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role;`);
  }
}

describe("fim da evidência manual", () => {
  it("não aceita nova evidência manual", async () => {
    const id = await project("active");
    const c = await db.query<{ id: string }>(
      `select c.id from public.acceptance_criteria c join public.milestones m on m.id = c.milestone_id where m.project_id = $1 limit 1`,
      [id],
    );
    await expect(
      db.query(`insert into public.evidence (criterion_id, kind, passed, source) values ($1, 'manual', true, 'x')`, [c.rows[0].id]),
    ).rejects.toThrow(/evidence_no_manual/);
  });
});

describe("perfil: colunas editáveis pelo cliente", () => {
  it("github_login não pode ser alterado pelo usuário; preferências sim", async () => {
    const res = await db.query<{ login: boolean; pub: boolean; bio: boolean }>(
      `select has_column_privilege('authenticated', 'public.profiles', 'github_login', 'UPDATE') as login,
              has_column_privilege('authenticated', 'public.profiles', 'portfolio_public', 'UPDATE') as pub,
              has_column_privilege('authenticated', 'public.profiles', 'portfolio_bio', 'UPDATE') as bio`,
    );
    expect(res.rows[0]).toEqual({ login: false, pub: true, bio: true });
  });

  it("bio limitada a 280 caracteres", async () => {
    await expect(db.query(`update public.profiles set portfolio_bio = repeat('a', 281) where id = $1`, [USER_ID])).rejects.toThrow(/check/i);
  });
});

describe("public_portfolio", () => {
  it("devolve null enquanto o perfil não é público", async () => {
    await project("completed");
    const res = await db.query<{ p: unknown }>(`select public.public_portfolio('dev') as p`);
    expect(res.rows[0].p).toBeNull();
  });

  it("lista só projetos concluídos, com stack e critérios verificados, para anon", async () => {
    const done = await project("completed");
    await db.query(`update public.projects set status = 'abandoned', abandon_reason = 'troquei de foco' where id <> $1`, [done]);
    await project("active");
    await db.query(`update public.profiles set portfolio_public = true, portfolio_bio = 'Dev em Belém' where id = $1`, [USER_ID]);

    const criterion = await db.query<{ id: string }>(
      `select c.id from public.acceptance_criteria c join public.milestones m on m.id = c.milestone_id
        where m.project_id = $1 and c.evidence_kind = 'ci' order by m.position limit 1`,
      [done],
    );
    await db.query(`insert into public.evidence (criterion_id, kind, passed, source) values ($1, 'ci', true, 'run:1')`, [criterion.rows[0].id]);
    await db.query(
      `insert into public.repo_links (project_id, installation_id, repo_id, repo_full_name, default_branch)
       values ($1, 1, 10, 'dev/farmacia', 'main')`,
      [done],
    ).catch(async () => {
      // repo_links exige instalação registrada (FK): cria e tenta de novo.
      await db.query(`insert into public.github_installations (installation_id, user_id, account_login) values (1, $1, 'dev')`, [USER_ID]);
      await db.query(
        `insert into public.repo_links (project_id, installation_id, repo_id, repo_full_name, default_branch)
         values ($1, 1, 10, 'dev/farmacia', 'main')`,
        [done],
      );
    });

    const portfolio = await asRole("anon", null, async () => {
      const res = await db.query<{ p: Record<string, unknown> & { projects: Record<string, unknown>[] } }>(
        `select public.public_portfolio('DEV') as p`,
      );
      return res.rows[0].p;
    });
    expect(portfolio.login).toBe("dev");
    expect(portfolio.bio).toBe("Dev em Belém");
    expect(portfolio.projects).toHaveLength(1);
    expect(portfolio.projects[0]).toMatchObject({
      id: done,
      repo: "dev/farmacia",
      deployUrl: "https://farmacia.exemplo.com",
      stack: ["Go 1.24"],
      milestones: 3,
      criteriaVerified: 1,
      evidenceKinds: ["ci"],
    });
  });

  it("anon não lê tabelas diretamente (só via RPC)", async () => {
    await project("completed");
    await db.query(`update public.profiles set portfolio_public = true where id = $1`, [USER_ID]);
    const rows = await asRole("anon", null, async () => (await db.query(`select * from public.projects`)).rows);
    expect(rows).toHaveLength(0);
  });
});

describe("RLS de testes de aceite", () => {
  it("plano visível só para o dono; credencial invisível até para o dono", async () => {
    const id = await project("active");
    const c = await db.query<{ id: string }>(
      `select c.id from public.acceptance_criteria c join public.milestones m on m.id = c.milestone_id where m.project_id = $1 limit 1`,
      [id],
    );
    await db.query(`insert into public.acceptance_plans (criterion_id, project_id, plan, model) values ($1, $2, '{}', 'm')`, [c.rows[0].id, id]);
    await db.query(`insert into public.project_test_credentials (project_id, header_name, header_value) values ($1, 'Authorization', 'Bearer x')`, [id]);

    const owner = await asRole("authenticated", USER_ID, async () => ({
      plans: (await db.query(`select 1 from public.acceptance_plans`)).rows.length,
      creds: (await db.query(`select 1 from public.project_test_credentials`)).rows.length,
    }));
    expect(owner).toEqual({ plans: 1, creds: 0 });
    const other = await asRole("authenticated", OTHER, async () => (await db.query(`select 1 from public.acceptance_plans`)).rows.length);
    expect(other).toBe(0);
  });

  it("valida nome de cabeçalho da credencial", async () => {
    const id = await project("active");
    await expect(
      db.query(`insert into public.project_test_credentials (project_id, header_name, header_value) values ($1, 'X Bad', 'v')`, [id]),
    ).rejects.toThrow(/check/i);
  });
});

describe("jobs que cedem a vez", () => {
  async function claimed(): Promise<number> {
    await db.query(`insert into public.jobs (kind, max_attempts, dedupe_key) values ('generate_spec', 3, 'spec:1')`);
    const res = await db.query<{ id: number }>(`select id from public.claim_jobs(1)`);
    return res.rows[0].id;
  }
  const job = async (id: number) =>
    (
      await db.query<{ status: string; attempts: number; yields: number; state: unknown; delay: boolean }>(
        `select status, attempts, yields, state, run_after > now() as delay from public.jobs where id = $1`,
        [id],
      )
    ).rows[0];

  it("reagenda sem consumir tentativa, guarda o estado e mantém a dedupe", async () => {
    const id = await claimed();
    expect((await job(id)).attempts).toBe(1);
    const dead = await db.query<{ d: boolean }>(`select public.reschedule_job($1, 30, '{"batchId":"b1"}'::jsonb) as d`, [id]);
    expect(dead.rows[0].d).toBe(false);
    expect(await job(id)).toMatchObject({ status: "queued", attempts: 0, yields: 1, state: { batchId: "b1" }, delay: true });
    await expect(db.query(`insert into public.jobs (kind, dedupe_key) values ('generate_spec', 'spec:1')`)).rejects.toThrow(/unique|duplicate/i);
  });

  it("morre ao estourar o limite de reagendamentos", async () => {
    const id = await claimed();
    await db.query(`update public.jobs set yields = 5 where id = $1`, [id]);
    const dead = await db.query<{ d: boolean }>(`select public.reschedule_job($1, 30, '{}'::jsonb, 5) as d`, [id]);
    expect(dead.rows[0].d).toBe(true);
    expect((await job(id)).status).toBe("failed");
  });

  it("falha com retry descarta o estado (nova tentativa recomeça)", async () => {
    const id = await claimed();
    await db.query(`update public.jobs set state = '{"batchId":"b1"}' where id = $1`, [id]);
    const dead = await db.query<{ d: boolean }>(`select public.fail_job($1, 'fora do schema', true) as d`, [id]);
    expect(dead.rows[0].d).toBe(false);
    expect(await job(id)).toMatchObject({ status: "queued", attempts: 1, state: null });
  });
});
