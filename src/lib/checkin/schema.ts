import { z } from "zod";

/** Saída estruturada do check-in diário. */
export const CheckinSchema = z.object({
  summary: z.string().describe("O que avançou desde o último check-in, com base nos commits e evidências. 2 a 4 frases."),
  momentum: z
    .enum(["parado", "lento", "no_ritmo", "acelerado"])
    .describe("Ritmo comparado às horas por semana declaradas pelo dev."),
  nextTask: z.object({
    title: z.string().describe("Próximo passo concreto, executável em uma sessão de trabalho."),
    why: z.string().describe("Por que este passo agora (qual critério ou tarefa ele destrava)."),
  }),
  advice: z.string().describe("Uma orientação técnica específica para o passo, citando arquivos ou conceitos."),
  risks: z.array(z.string()).describe("Riscos para concluir o milestone: critérios sem evidência, CI vermelho, deploy fora. No máximo 3."),
  question: z.string().describe("Uma pergunta curta de reflexão para o dev responder na nota do dia seguinte."),
});

export type Checkin = z.infer<typeof CheckinSchema>;

export const MOMENTUM_LABEL: Record<Checkin["momentum"], string> = {
  parado: "Parado",
  lento: "Lento",
  no_ritmo: "No ritmo",
  acelerado: "Acelerado",
};

/** Data local (YYYY-MM-DD) no fuso informado. */
export function localDay(timeZone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Máximo de gerações por dia (1 automática + reprocessamentos ao salvar a nota). */
export const MAX_CHECKIN_GENERATIONS_PER_DAY = 3;
