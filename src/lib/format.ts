/** Fuso usado na UI e no agendamento do check-in. Não depende das demais variáveis do servidor. */
export function appTimeZone(): string {
  return process.env.APP_TIMEZONE || "America/Belem";
}

export function formatDateTime(iso: string | null | undefined, timeZone = appTimeZone()): string {
  if (!iso) return "nunca";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "data inválida";
  return new Intl.DateTimeFormat("pt-BR", { timeZone, dateStyle: "short", timeStyle: "short" }).format(date);
}

/** "2026-12-13" -> "13/12" sem passar por fuso (é uma data local, não um instante). */
export function formatDay(day: string): string {
  const [, month, date] = day.split("-");
  return month && date ? `${date}/${month}` : day;
}
