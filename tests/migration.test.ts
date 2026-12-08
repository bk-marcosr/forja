import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { buildSpec } from "./fixtures";

// Simula o mínimo do Supabase (roles e schema auth) para rodar as migrations reais.
const SUPABASE_STUB = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb not null default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
`;

const MIGRATIONS_DIR = join(__dirname, "..", "supabase", "migrations");
const USER_ID = "11111111-1111-1111-1111-111111111111";

let db: PGlite;

beforeEach(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  await db.query(`insert into auth.users (id, raw_user_meta_data) values ($1, $2)`, [
    USER_ID,
    JSON.stringify({ user_name: "dev", full_name: "Dev Teste" }),
  ]);
});

async function createProject(status = "generating"): Promise<string> {
  const res = await db.query<{ id: string }>(
    `insert into public.projects (user_id, status) values ($1, $2) returning id`,
    [USER_ID, status],
  );
  return res.rows[0].id;
}

describe("migrations", () => {
  it("cria o perfil automaticamente no signup", async () => {
    const res = await db.query<{ github_login: string; display_name: string }>(
      `select github_login, display_name from public.profiles where id = $1`,
      [USER_ID],
    );
    expect(res.rows[0]).toEqual({ github_login: "dev", display_name: "Dev Teste" });
  });

  it("permite só 1 projeto em aberto por usuário", async () => {
    await createProject("active");
    await expect(createProject("generating")).rejects.toThrow(/projects_one_open_per_user/);
  });

  it("libera novo projeto depois que o anterior é concluído", async () => {
    const id = await createProject("active");
    await db.query(`update public.projects set status = 'completed' where id = $1`, [id]);
    await expect(createProject("generating")).resolves.toBeTypeOf("string");
  });

  it("exige motivo para abandonar", async () => {
    const id = await createProject("active");
    await expect(db.query(`update public.projects set status = 'abandoned' where id = $1`, [id])).rejects.toThrow(
      /abandon_requires_reason/,
    );
  });

  it("persist_generated_spec grava spec, milestones, tarefas e critérios de forma atômica", async () => {
    const id = await createProject();
    const spec = buildSpec();
    await db.query(`select public.persist_generated_spec($1, $2, $3::jsonb, $4, $5)`, [
      id,
      "claude-opus-5-5",
      JSON.stringify(spec),
      100,
      200,
    ]);

    const project = await db.query<{ status: string; title: string; difficulty: number }>(
      `select status, title, difficulty from public.projects where id = $1`,
      [id],
    );
    expect(project.rows[0]).toEqual({ status: "proposed", title: spec.title, difficulty: 3 });

    const milestones = await db.query<{ position: number; status: string }>(
      `select position, status from public.milestones where project_id = $1 order by position`,
      [id],
    );
    expect(milestones.rows.map((m) => m.status)).toEqual(["open", "locked", "locked"]);

    const counts = await db.query<{ tasks: number; criteria: number }>(
      `select
         (select count(*)::int from public.tasks t join public.milestones m on m.id = t.milestone_id where m.project_id = $1) as tasks,
         (select count(*)::int from public.acceptance_criteria c join public.milestones m on m.id = c.milestone_id where m.project_id = $1) as criteria`,
      [id],
    );
    expect(counts.rows[0]).toEqual({ tasks: 3, criteria: 6 });
  });

  it("persist_generated_spec recusa projeto que não está gerando", async () => {
    const id = await createProject("active");
    await expect(
      db.query(`select public.persist_generated_spec($1, 'm', $2::jsonb, 1, 1)`, [id, JSON.stringify(buildSpec())]),
    ).rejects.toThrow(/is not generating/);
  });
});
