import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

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
export const USER_ID = "11111111-1111-1111-1111-111111111111";

export async function createTestDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  await db.query(`insert into auth.users (id, raw_user_meta_data) values ($1, $2)`, [
    USER_ID,
    JSON.stringify({ user_name: "dev", full_name: "Dev Teste" }),
  ]);
  return db;
}
