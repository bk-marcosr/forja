import type { Enums } from "@/lib/supabase/database.types";

export const STATUS_LABEL: Record<Enums<"project_status">, string> = {
  generating: "Gerando",
  proposed: "Proposta",
  active: "Em andamento",
  completed: "Concluído",
  abandoned: "Abandonado",
  rejected: "Recusado",
  failed: "Falhou",
};

export const STATUS_TONE: Record<Enums<"project_status">, "muted" | "accent" | "ok" | "danger"> = {
  generating: "accent",
  proposed: "accent",
  active: "accent",
  completed: "ok",
  abandoned: "danger",
  rejected: "muted",
  failed: "danger",
};

export const EVIDENCE_LABEL: Record<Enums<"evidence_kind">, string> = {
  manual: "Manual",
  repository: "Repositório",
  ci: "CI",
  deploy: "Deploy",
  acceptance_test: "Teste de aceite",
  llm_review: "Revisão por LLM",
};
