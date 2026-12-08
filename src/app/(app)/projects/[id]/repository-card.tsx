import { githubEnv } from "@/lib/github/env";
import { listUserRepos } from "@/lib/github/installations";
import { createClient } from "@/lib/supabase/server";
import { Card, CodeBlock } from "@/components/ui";
import { RepoLinkForm } from "./repo-link-form";

const WORKFLOW_SNIPPET = `# .github/workflows/ci.yml (no repositório do seu projeto)
name: CI
on:
  push:
    branches: [main]
  pull_request:
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # ... setup da sua stack e instalação de dependências ...
      # Rode os testes gerando JUnit XML em ./reports, por exemplo:
      #   Vitest: vitest run --reporter=junit --outputFile=reports/junit.xml
      #   Jest:   jest --reporters=default --reporters=jest-junit
      #   pytest: pytest --junitxml=reports/junit.xml
      #   Go:     gotestsum --junitfile reports/junit.xml
      - name: Publicar relatório para a Forja
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: forja-report
          path: reports/*.xml`;

function Instructions() {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">Como a validação automática funciona:</p>
      <ul className="list-disc space-y-1 pl-5 text-muted">
        <li>
          Critérios de <span className="text-fg">CI</span>: coloque o código do critério no nome do teste, por exemplo{" "}
          <code className="font-mono text-fg">it(&quot;[AC-1.2] cria produto&quot;)</code>. O critério passa quando todos os
          testes com aquele código passam no CI da branch padrão. Se um teste falhar depois, o critério volta a ficar pendente.
        </li>
        <li>
          Critérios de <span className="text-fg">repositório</span>: cite o código na mensagem de um commit que chega na branch
          padrão, por exemplo <code className="font-mono text-fg">feat: estrutura de pastas [AC-1.1]</code>.
        </li>
      </ul>
      <CodeBlock label="Workflow mínimo" code={WORKFLOW_SNIPPET} />
    </div>
  );
}

/** Vínculo do projeto com um repositório GitHub. Degrada com mensagem clara se o App não estiver configurado. */
export async function RepositoryCard({ projectId, userId }: { projectId: string; userId: string }) {
  const env = githubEnv();
  if (!env) {
    return (
      <Card title="Repositório">
        <p className="text-sm text-muted">
          A integração com o GitHub não está configurada neste ambiente. Defina as variáveis GITHUB_APP_* (ver README).
        </p>
      </Card>
    );
  }

  const supabase = await createClient();
  const { data: link, error } = await supabase
    .from("repo_links")
    .select("repo_full_name, default_branch")
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler vínculo: ${error.message}`);

  if (link) {
    return (
      <Card title="Repositório">
        <p className="mb-4 text-sm">
          <a href={`https://github.com/${link.repo_full_name}`} className="font-mono text-accent hover:underline" target="_blank" rel="noreferrer">
            {link.repo_full_name}
          </a>{" "}
          <span className="text-muted">· branch {link.default_branch}</span>
        </p>
        <Instructions />
      </Card>
    );
  }

  const installUrl = `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;
  let repos: { id: number; full_name: string }[] | null = null;
  let loadError: string | null = null;
  try {
    const result = await listUserRepos(userId);
    repos = result?.repos.map((r) => ({ id: r.id, full_name: r.full_name })) ?? null;
  } catch (e) {
    console.error("[repository-card]", e);
    loadError = "Não foi possível listar seus repositórios agora.";
  }

  return (
    <Card title="Repositório">
      <p className="mb-4 text-sm text-muted">
        Vincule o repositório do projeto. Critérios de CI e de repositório só são validados pelo GitHub.
      </p>
      {loadError && <p className="mb-3 text-sm text-danger">{loadError}</p>}
      {repos && repos.length > 0 ? (
        <div className="space-y-3">
          <RepoLinkForm projectId={projectId} repos={repos} />
          <a href={installUrl} className="text-xs text-muted hover:text-fg">
            Não achou o repo? Dê acesso a ele no GitHub App.
          </a>
        </div>
      ) : (
        <a
          href={installUrl}
          className="inline-block rounded-lg bg-fg px-4 py-2 text-sm font-medium text-bg transition hover:opacity-90"
        >
          Instalar o GitHub App
        </a>
      )}
    </Card>
  );
}
