import type { ReactNode } from "react";

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      {(title || actions) && (
        <header className="mb-4 flex items-center justify-between gap-4">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

const BUTTON_VARIANTS = {
  primary: "bg-accent text-black hover:opacity-90",
  secondary: "border border-border text-fg hover:bg-border/40",
  danger: "border border-danger/50 text-danger hover:bg-danger/10",
} as const;

export function Button({
  children,
  pending,
  variant = "primary",
  pendingLabel = "Aguarde...",
  name,
  value,
}: {
  children: ReactNode;
  pending?: boolean;
  variant?: keyof typeof BUTTON_VARIANTS;
  pendingLabel?: string;
  name?: string;
  value?: string;
}) {
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      className={`rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${BUTTON_VARIANTS[variant]}`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "accent" | "ok" | "danger" }) {
  const tones = {
    muted: "border-border text-muted",
    accent: "border-accent/40 text-accent",
    ok: "border-ok/40 text-ok",
    danger: "border-danger/40 text-danger",
  };
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <figure className="overflow-hidden rounded-lg border border-border">
      {label && <figcaption className="border-b border-border px-3 py-1.5 font-mono text-xs text-muted">{label}</figcaption>}
      <pre className="max-h-96 overflow-auto bg-bg p-3 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="animate-pulse space-y-3" aria-busy="true">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="h-4 rounded bg-border" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}
