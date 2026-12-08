import Link from "next/link";

export default function LandingPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-8 px-6 py-16">
      <div className="space-y-4">
        <p className="font-mono text-sm text-accent">forja</p>
        <h1 className="text-4xl font-semibold tracking-tight">Um projeto por vez. Do spec ao deploy.</h1>
        <p className="text-lg text-muted">
          A Forja gera um projeto de software completo, com requisitos, arquitetura, stack, modelo de dados e design,
          e só libera o próximo quando o atual passa nos critérios de aceite.
        </p>
      </div>
      <div className="flex gap-3">
        <Link
          href="/dashboard"
          className="rounded-lg bg-accent px-5 py-2.5 font-medium text-black transition hover:opacity-90"
        >
          Começar
        </Link>
      </div>
    </main>
  );
}
