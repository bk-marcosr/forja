import type { ProjectSpec } from "@/lib/spec/schema";
import { Badge, Card, CodeBlock } from "@/components/ui";

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

function Subheading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 mt-5 text-sm font-semibold uppercase tracking-wide text-muted first:mt-0">{children}</h3>;
}

/** Renderização do spec completo. Server Component puro: zero JS no client. */
export function SpecView({ spec }: { spec: ProjectSpec }) {
  return (
    <div className="space-y-6">
      <Card title="Contexto e escopo">
        <p className="text-sm leading-relaxed">{spec.domainContext}</p>
        <Subheading>Personas</Subheading>
        <ul className="space-y-1 text-sm">
          {spec.personas.map((p) => (
            <li key={p.name}>
              <span className="font-medium">{p.name}:</span> <span className="text-muted">{p.needs}</span>
            </li>
          ))}
        </ul>
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <Subheading>Escopo</Subheading>
            <List items={spec.scope} />
          </div>
          <div>
            <Subheading>Fora de escopo</Subheading>
            <List items={spec.outOfScope} />
          </div>
        </div>
      </Card>

      <Card title="Requisitos">
        <Subheading>User stories</Subheading>
        <ul className="space-y-3">
          {spec.userStories.map((us) => (
            <li key={us.id} className="rounded-md border border-border p-3">
              <div className="mb-1 flex items-center gap-2">
                <span className="font-mono text-xs text-accent">{us.id}</span>
                <Badge tone={us.priority === "must" ? "accent" : "muted"}>{us.priority}</Badge>
              </div>
              <p className="text-sm">{us.story}</p>
              {us.acceptance.length > 0 && (
                <div className="mt-2">
                  <CodeBlock code={us.acceptance.join("\n\n")} />
                </div>
              )}
            </li>
          ))}
        </ul>
        <Subheading>Não funcionais</Subheading>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-2 pr-4">Categoria</th>
                <th className="py-2 pr-4">Requisito</th>
                <th className="py-2">Métrica</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {spec.nonFunctionalRequirements.map((r, i) => (
                <tr key={i}>
                  <td className="py-2 pr-4 align-top">{r.category}</td>
                  <td className="py-2 pr-4 align-top">{r.requirement}</td>
                  <td className="py-2 align-top text-muted">{r.metric}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Arquitetura">
        <p className="mb-1 text-sm font-medium">{spec.architecture.style}</p>
        <p className="mb-4 text-sm leading-relaxed text-muted">{spec.architecture.overview}</p>
        <div className="grid gap-4 md:grid-cols-2">
          <CodeBlock label="C4: contexto (mermaid)" code={spec.architecture.c4ContextMermaid} />
          <CodeBlock label="C4: containers (mermaid)" code={spec.architecture.c4ContainerMermaid} />
        </div>
        <Subheading>Decisões (ADRs)</Subheading>
        <ul className="space-y-3">
          {spec.architecture.adrs.map((adr, i) => (
            <li key={i} className="rounded-md border border-border p-3 text-sm">
              <p className="font-medium">{adr.title}</p>
              <p className="mt-1 text-muted">
                <span className="text-fg">Contexto:</span> {adr.context}
              </p>
              <p className="mt-1 text-muted">
                <span className="text-fg">Decisão:</span> {adr.decision}
              </p>
              <p className="mt-1 text-muted">
                <span className="text-fg">Consequências:</span> {adr.consequences}
              </p>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Stack">
        <ul className="space-y-3">
          {spec.stack.map((s, i) => (
            <li key={i} className="grid gap-1 border-b border-border pb-3 text-sm last:border-0 md:grid-cols-[10rem_1fr]">
              <span className="text-muted">{s.layer}</span>
              <div>
                <p className="font-medium">{s.choice}</p>
                <p className="text-muted">{s.justification}</p>
                {s.alternativesConsidered.length > 0 && (
                  <p className="mt-1 text-xs text-muted">Alternativas: {s.alternativesConsidered.join(", ")}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Modelo de dados e API">
        <div className="grid gap-4 md:grid-cols-2">
          <CodeBlock label="ERD (mermaid)" code={spec.dataModel.erdMermaid} />
          <CodeBlock label="DDL" code={spec.dataModel.ddl} />
        </div>
        <Subheading>Rotas</Subheading>
        <ul className="space-y-1 font-mono text-xs">
          {spec.api.map((r, i) => (
            <li key={i} className="flex gap-3">
              <span className="w-14 text-accent">{r.method}</span>
              <span className="flex-1">{r.path}</span>
              <span className="hidden font-sans text-muted md:inline">{r.description}</span>
              {r.auth && <span className="text-muted">auth</span>}
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Design">
        <List items={spec.design.principles} />
        <Subheading>Cores</Subheading>
        <div className="flex flex-wrap gap-3">
          {spec.design.tokens.colors.map((c) => (
            <div key={c.name} className="flex items-center gap-2 text-xs">
              <span className="size-6 rounded border border-border" style={{ backgroundColor: c.hex }} />
              <span>
                {c.name} <span className="font-mono text-muted">{c.hex}</span>
              </span>
            </div>
          ))}
        </div>
        <Subheading>Tipografia</Subheading>
        <ul className="space-y-1 text-sm">
          {spec.design.tokens.typography.map((t, i) => (
            <li key={i}>
              {t.role}: <span className="text-muted">{t.font}, {t.size}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">
          Espaçamento: {spec.design.tokens.spacingScale.join(", ")} · Raio: {spec.design.tokens.radius}
        </p>
        <Subheading>Telas</Subheading>
        <ul className="grid gap-3 md:grid-cols-2">
          {spec.design.screens.map((s) => (
            <li key={s.name} className="rounded-md border border-border p-3 text-sm">
              <p className="font-medium">{s.name}</p>
              <p className="text-muted">{s.purpose}</p>
              <p className="mt-1 text-xs text-muted">Componentes: {s.keyComponents.join(", ")}</p>
              <p className="text-xs text-muted">Estados: {s.states.join(", ")}</p>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Repositório e testes">
        <CodeBlock label="Estrutura" code={spec.repositoryLayout} />
        <Subheading>Estratégia de testes</Subheading>
        <p className="text-sm leading-relaxed text-muted">{spec.testingStrategy}</p>
        <Subheading>O que você aprende</Subheading>
        <List items={spec.learningOutcomes} />
      </Card>
    </div>
  );
}
