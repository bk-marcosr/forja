import "server-only";
import { z } from "zod";

const GithubEnvSchema = z.object({
  GITHUB_APP_ID: z.string().regex(/^\d+$/),
  GITHUB_APP_SLUG: z.string().min(1),
  GITHUB_APP_PRIVATE_KEY: z.string().includes("PRIVATE KEY"),
  GITHUB_WEBHOOK_SECRET: z.string().min(16),
});

export type GithubEnv = z.infer<typeof GithubEnvSchema>;

let cached: GithubEnv | null = null;

/** null quando o GitHub App não está configurado (a integração fica desligada na UI). */
export function githubEnv(): GithubEnv | null {
  if (cached) return cached;
  const parsed = GithubEnvSchema.safeParse(process.env);
  if (!parsed.success) return null;
  // Em painéis de env a chave costuma chegar com "\n" literais.
  cached = { ...parsed.data, GITHUB_APP_PRIVATE_KEY: parsed.data.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n") };
  return cached;
}

export function requireGithubEnv(): GithubEnv {
  const env = githubEnv();
  if (!env) throw new Error("GitHub App não configurado (GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET).");
  return env;
}
