import Link from "next/link";
import { signOut } from "@/app/actions";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-border">
        <nav className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3">
          <Link href="/dashboard" className="font-mono font-semibold text-accent">
            forja
          </Link>
          <form action={signOut}>
            <button type="submit" className="text-sm text-muted hover:text-fg">
              Sair
            </button>
          </form>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">{children}</main>
    </div>
  );
}
