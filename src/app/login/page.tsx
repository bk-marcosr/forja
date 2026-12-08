import { Suspense } from "react";
import { GithubLoginButton } from "./github-login-button";

export const metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Entrar na Forja</h1>
        <p className="text-sm text-muted">O login é pelo GitHub, porque a validação dos projetos lê seus repositórios.</p>
      </div>
      <Suspense>
        <GithubLoginButton />
      </Suspense>
    </main>
  );
}
