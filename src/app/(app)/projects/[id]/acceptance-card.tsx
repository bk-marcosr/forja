import { getTestCredentialName } from "@/lib/projects/tracking";
import { Card } from "@/components/ui";
import { RunAcceptanceButton, TestCredentialForm } from "./tracking-forms";

/**
 * Testes de aceite: a Forja gera um plano HTTP por critério (uma vez) e executa contra o deploy.
 * Só renderizado depois que a página confirmou que o projeto é do usuário.
 */
export async function AcceptanceCard({ projectId, hasCriteria }: { projectId: string; hasCriteria: boolean }) {
  if (!hasCriteria) return null;
  const headerName = await getTestCredentialName(projectId);
  return (
    <Card title="Testes de aceite">
      <div className="space-y-4 text-sm">
        <p className="text-muted">
          Para cada critério de teste de aceite do milestone aberto, a Forja escreve um roteiro de requisições HTTP a partir do
          cenário e o executa contra o seu deploy. Rodam sozinhos depois de um CI verde (com 3 min de folga para o deploy) e
          a cada health check enquanto algum critério não passou. Os dados criados usam um sufixo único por execução e as
          requisições levam o cabeçalho <code className="font-mono">X-Forja-Acceptance</code>.
        </p>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Conta de teste (opcional)</p>
          <p className="mb-2 text-xs text-muted">
            Se as rotas exigem login, informe o cabeçalho de uma conta criada só para testes. O valor fica guardado no servidor
            e nunca é exibido.{headerName ? ` Configurado: ${headerName}.` : ""}
          </p>
          <TestCredentialForm projectId={projectId} headerName={headerName} />
        </div>
        <RunAcceptanceButton projectId={projectId} />
      </div>
    </Card>
  );
}
