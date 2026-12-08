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
| F2 | Check-in diário, revisão por LLM com rubrica, health check do deploy | |
| F3 | Testes de aceite gerados pela plataforma rodando em sandbox, portfólio público | |

## Rodando localmente

```bash
cp .env.example .env.local   # preencha as chaves
npm install
npm run dev
```

### Supabase

1. Crie um projeto e aplique `supabase/migrations/` (`npx supabase db push` ou SQL Editor).
2. Em Authentication > Providers, habilite **GitHub** (OAuth App com callback `https://<project-ref>.supabase.co/auth/v1/callback`).
3. Em Authentication > URL Configuration, adicione `http://localhost:3000/auth/callback` e a URL de produção em Redirect URLs.

### GitHub App (validação automática)

1. Em GitHub > Settings > Developer settings > GitHub Apps > New GitHub App:
   - **Webhook URL**: `https://<seu-dominio>/api/github/webhook`, com um **Webhook secret** forte.
   - **Setup URL**: `https://<seu-dominio>/api/github/setup` (marque *Redirect on update*).
   - **Permissões de repositório** (todas só leitura): *Actions*, *Contents*, *Metadata*.
   - **Eventos**: *Push*, *Workflow run* (os de instalação chegam por padrão).
   - *Where can this GitHub App be installed?*: *Any account*.
2. Gere uma private key e preencha `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` e `GITHUB_WEBHOOK_SECRET`.
3. Para testar webhooks localmente use um túnel (ex.: `npx smee-client` ou `cloudflared`).

### Fila de jobs

Geração de spec e processamento de webhooks rodam numa fila no Postgres (`jobs`, com `FOR UPDATE SKIP LOCKED`, retry com backoff exponencial e recuperação de lock expirado). Cada job enfileirado já dispara o worker na hora; um cron chama `/api/jobs/run` para cobrir retries e quedas:

```sql
-- No Supabase (extensões pg_cron e pg_net habilitadas):
select cron.schedule('forja-worker', '* * * * *', $$
  select net.http_post(
    url := 'https://<seu-dominio>/api/jobs/run',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
  );
$$);
```

### Claude API

`ANTHROPIC_API_KEY` no `.env.local`. O modelo pode ser trocado com `SPEC_MODEL`.

## Scripts

| Comando | O que faz |
|---|---|
| `npm run lint` | ESLint |
| `npm run typecheck` | Gera tipos de rota do Next e roda `tsc` |
| `npm test` | Vitest: schema do spec, parser JUnit, assinatura de webhook, JWT do App e migrations reais (fila, gate) em PGlite |
| `npm run build` | Build de produção |

## Como a validação funciona

| Tipo de critério | Coletor | Regra |
|---|---|---|
| `ci` | Webhook `workflow_run` + artifact `forja-report` (JUnit XML) | Testes com `[AC-x.y]` no nome; passa se todos passam no CI da branch padrão |
| `repository` | Webhook `push` | Commit na branch padrão citando `[AC-x.y]` |
| `deploy`, `acceptance_test`, `llm_review` | Manual (provisório) | Coletores nas fases F2/F3 |

O gate (`evaluate_milestone_gate`) considera a **evidência mais recente** de cada critério obrigatório: um CI vermelho depois de um verde reabre o critério.

## Limitações conhecidas

- Instalação do GitHub App só em conta pessoal (organizações ficam para depois).
- Critérios `ci` dependem de o dev marcar os testes com o código; a revisão por LLM (F2) vai checar se os testes realmente exercitam o critério.
- Diagramas Mermaid aparecem como código.
