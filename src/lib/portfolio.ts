import { createClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, assertPublicEnv } from "@/lib/supabase/public-env";

const PortfolioProjectSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  summary: z.string().nullable(),
  difficulty: z.number().nullable(),
  acceptedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  repo: z.string().nullable(),
  deployUrl: z.string().nullable(),
  stack: z.array(z.string().nullable()).transform((items) => items.filter((s): s is string => Boolean(s))),
  learningOutcomes: z.array(z.string()).catch([]),
  milestones: z.number(),
  criteriaVerified: z.number(),
  evidenceKinds: z.array(z.string()),
});

export const PortfolioSchema = z.object({
  login: z.string(),
  displayName: z.string().nullable(),
  bio: z.string().nullable(),
  memberSince: z.string(),
  projects: z.array(PortfolioProjectSchema),
});

export type Portfolio = z.infer<typeof PortfolioSchema>;
export type PortfolioProject = z.infer<typeof PortfolioProjectSchema>;

export const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export function portfolioTag(login: string): string {
  return `portfolio:${login.toLowerCase()}`;
}

/**
 * Portfólio público (só perfis que optaram, só projetos concluídos).
 * Cacheado por login; o toggle nas configurações invalida a tag na hora,
 * e conclusões de projeto aparecem quando o cache expira (minutos).
 */
export async function getPublicPortfolio(login: string): Promise<Portfolio | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(portfolioTag(login));

  if (!LOGIN_RE.test(login)) return null;
  assertPublicEnv();
  const anon = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await anon.rpc("public_portfolio", { p_login: login });
  if (error) throw new Error(`Falha ao carregar portfólio: ${error.message}`);
  if (data === null) return null;
  const parsed = PortfolioSchema.safeParse(data);
  if (!parsed.success) throw new Error("Portfólio em formato inesperado.");
  return parsed.data;
}
