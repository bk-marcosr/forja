import "server-only";
import { z } from "zod";

const ServerEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  SPEC_MODEL: z.string().default("claude-opus-5-5"),
  REVIEW_MODEL: z.string().default("claude-opus-5-5"),
  CHECKIN_MODEL: z.string().default("claude-opus-5-5"),
  APP_TIMEZONE: z.string().default("America/Belem"),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cached: ServerEnv | null = null;

/** Valida as variáveis de ambiente uma única vez e falha cedo com mensagem clara. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = ServerEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Variáveis de ambiente inválidas ou ausentes: ${missing}`);
  }
  cached = parsed.data;
  return cached;
}
