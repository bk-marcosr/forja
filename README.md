# Forja

Um projeto de software por vez. A Forja gera um projeto completo (requisitos, arquitetura, stack, modelo de dados, design e milestones), acompanha o desenvolvimento e só libera o próximo quando o atual passa nos critérios de aceite.

Desenho da solução: [arquitetura v0](https://claude.ai/artifact/1LHj4UYtF8tzst21JaC1yL).

## Princípios

- **1 projeto em aberto por usuário**, garantido no banco (índice único parcial em `projects`).
- **Validação por evidência**, não por autodeclaração. Cada critério de aceite declara como será verificado (`repository`, `ci`, `deploy`, `acceptance_test`, `llm_review`). Revisão por LLM nunca é a única evidência obrigatória de um milestone.
- **Spec como contrato**: gerado pela Claude API com structured outputs a partir de um schema Zod (`src/lib/spec/schema.ts`), validado de novo no servidor e persistido de forma atômica (`persist_generated_spec`).

## Stack

Next.js 16 (App Router, Cache Components, PWA) · Supabase (Postgres, Auth GitHub, RLS) · Claude API (`claude-opus-5-5`) · Vercel.

## Fases

| Fase | Entrega | Status |
|---|---|---|
| F0 | Login GitHub, onboarding, geração do spec, página do projeto, milestones com gate | Concluída |
| F1 | Fila durável de jobs, GitHub App + webhooks, evidência automática de CI (JUnit) e commits | Concluída |
| F2 | Check-in diário, revisão por LLM com rubrica, health check do deploy | Concluída |
| F3 | Testes de aceite gerados pela plataforma contra o deploy, portfólio público, fim da evidência manual, compatível com Vercel Hobby | Concluída |

## Setup

Passo a passo completo (Supabase, login GitHub, Claude API, Vercel, GitHub App e cron): **[SETUP.md](SETUP.md)**.

```bash
cp .env.example .env.local   # preencha as chaves
npm install
npm run dev
```

### Fila de jobs

Toda tarefa assíncrona roda numa fila no Postgres (`jobs`), com:
- `FOR UPDATE SKIP LOCKED`;
- retry com backoff exponencial;
- recuperação de lock expirado;
- `dedupe_key` (1 pendente por chave).

As tarefas são: geração de spec, webhooks, health check, revisão, check-in e testes de aceite.

Um handler pode **ceder a vez** (`YieldJob`): o job volta para a fila sem consumir tentativa e guarda estado em `jobs.state`. É assim que as chamadas longas à Claude API (spec e revisão) usam a Message Batches API sem segurar uma função aberta. O worker para de iniciar jobs depois de 60 s, e cada handler cabe em cerca de 200 s, então tudo roda dentro dos 300 s do Vercel Hobby.

O cron (`pg_cron` + `pg_net`, ver SETUP.md) chama `/api/jobs/run` a cada minuto. Antes de processar, a rota chama `enqueue_periodic_jobs`, que agenda o health check do deploy a cada 30 min e o check-in diário a partir das 8h (`APP_TIMEZONE`, padrão `America/Belem`).

## Scripts

| Comando | O que faz |
|---|---|
| `npm run lint` | ESLint |
| `npm run typecheck` | Gera tipos de rota do Next e roda `tsc` |
| `npm test` | Vitest: schema do spec, parser JUnit, assinatura de webhook, JWT do App, proteção SSRF, recorte do repositório, runner de testes de aceite e migrations reais (fila, dedupe, yield, jobs periódicos, gate, RLS, grants, portfólio) em PGlite |
| `npm run build` | Build de produção |

## Como a validação funciona

| Tipo de critério | Coletor | Regra |
|---|---|---|
| `ci` | Webhook `workflow_run` + artifact `forja-report` (JUnit XML) | Testes com `[AC-x.y]` no nome; passa se todos passam no CI da branch padrão |
| `repository` | Webhook `push` | Commit na branch padrão citando `[AC-x.y]` |
| `deploy` | Health check (`check_deploy`, a cada 30 min ou sob demanda) | Raiz responde < 400 e rotas GET públicas do contrato não retornam 404/5xx |
| `llm_review` | Revisão (`llm_review`) após CI verde na branch padrão ou sob demanda | A LLM lê o recorte do repositório no commit e decide cada critério `llm_review`; também avalia se os testes `[AC-x.y]` exercitam o critério. Nunca é a única evidência obrigatória |
| `acceptance_test` | Plano HTTP gerado pela LLM a partir do Gherkin e do contrato da API (1 vez por critério, até 3 gerações com dica do dev), executado de forma determinística contra o deploy (`run_acceptance`) | Todos os passos passam: status, trechos do corpo e asserções JSON; dados únicos por execução com `{{$run}}` |

O gate (`evaluate_milestone_gate`) considera a **evidência mais recente** de cada critério obrigatório: um CI vermelho depois de um verde reabre o critério. Não existe evidência manual: o banco recusa `kind = 'manual'` e o gate ignora registros antigos desse tipo.

Gatilhos dos testes de aceite:
- CI verde na branch padrão, 3 min depois, para dar tempo do deploy automático;
- health check saudável enquanto algum critério ainda não passou;
- botão na página do projeto.

As requisições usam `safeFetch` (mesma proteção SSRF do health check), não saem do domínio do deploy e levam o cabeçalho `X-Forja-Acceptance`. Rotas autenticadas usam o cabeçalho de uma conta de teste configurada pelo dev. Ele fica numa tabela sem policy (só o servidor lê) e nunca aparece nos resultados.

## Portfólio público

`/u/<login>` mostra só projetos **concluídos**, de quem ativou em `/settings`, com:
- stack;
- milestones;
- critérios verificados e tipos de evidência;
- links de código e deploy.

Os dados vêm da RPC `public_portfolio`, que expõe só esses campos sem abrir as tabelas para `anon`. A página é cacheada por login (`"use cache"`, `cacheLife("minutes")`), e o toggle invalida a tag na hora.

## Limitações conhecidas

- Instalação do GitHub App só em conta pessoal (organizações ficam para depois).
- Testes de aceite são HTTP (API). Comportamento de interface deve virar critério `ci` com testes E2E no CI do dev.
- A credencial de teste é guardada em texto no banco (acesso só do servidor). Use uma conta criada só para testes.
- Critérios `ci` dependem de o dev marcar os testes com o código; a revisão por LLM aponta testes que não exercitam o critério (informativo, não bloqueia o CI).
- O health check só acessa URLs `https` na porta 443 que resolvem para IP público (proteção contra SSRF, inclusive DNS rebinding).
- A revisão lê no máximo ~300 mil caracteres do repositório, priorizando arquivos que citam `[AC-`.
- Diagramas Mermaid aparecem como código.
