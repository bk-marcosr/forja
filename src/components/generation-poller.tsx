"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Revalida a página enquanto o spec é gerado. Para sozinho quando o status muda (componente desmonta). */
export function GenerationPoller({ intervalMs = 15000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = window.setInterval(() => router.refresh(), intervalMs);
    return () => window.clearInterval(id);
  }, [router, intervalMs]);
  return null;
}
