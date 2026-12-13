# Setup da Forja (do zero à produção)

O código está completo (F0 a F3). Falta só criar a infraestrutura e ligar as chaves. Siga na ordem: cada etapa usa valores da anterior.

Tempo estimado: 40 a 60 min.

| # | Etapa | Onde | Resultado |
|---|---|---|---|
| 1 | Banco | Supabase | URL + chaves, schema aplicado |
| 2 | Login com GitHub | GitHub OAuth App + Supabase Auth | Login funcionando |
| 3 | Claude API | Claude Console | `ANTHROPIC_API_KEY` |
| 4 | Deploy | Vercel | Domínio público |
| 5 | Validação automática | GitHub App | Webhooks de CI e push |
| 6 | Worker periódico | Supabase (pg_cron + pg_net) | Fila processada a cada minuto |
| 7 | Teste de ponta a ponta | App | Tudo verde |

---

## 1. Supabase (banco, auth, RLS)

1. Crie um projeto em [supabase.com/dashboard](https://supabase.com/dashboard). Região recomendada: **South America (São Paulo)**. Guarde a senha do banco.
2. Aplique as migrations em ordem. Use uma das duas opções:
   - **CLI (recomendado)**:
     ```bash
     npx supabase login
     npx supabase link --project-ref <project-ref>
     npx supabase db push
     ```
   - **SQL Editor**: cole e rode cada arquivo de `supabase/migrations/` em ordem de nome:
     1. `20261208000000_init.sql`: perfis, projetos, spec, milestones, critérios, evidências, RLS.
     2. `20261209000000_f1_validacao_automatica.sql`: fila de jobs, GitHub App, gate no banco.
     3. `20261214000000_f2_acompanhamento.sql`: deploy, revisões, check-ins, jobs periódicos.
     4. `20261215000000_f3_aceite_portfolio.sql`: testes de aceite, portfólio, jobs que cedem a vez.
3. Em **Database > Extensions**, habilite **pg_cron** e **pg_net**. O Vault já vem habilitado.
4. Em **Project Settings > API Keys**, copie:
   - `NEXT_PUBLIC_SUPABASE_URL`: `https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: `sb_publishable_...`
   - `SUPABASE_SECRET_KEY`: `sb_secret_...`. Fica só no servidor. Nunca vai para o cliente nem para o git.
5. Confira em **Advisors > Security Advisor** que não há tabela sem RLS. Todas as tabelas têm RLS, e as que não têm policy só são acessíveis pelo servidor.

## 2. Login com GitHub

1. Crie um OAuth App em GitHub > **Settings > Developer settings > OAuth Apps > New OAuth App**:
   - **Homepage URL**: o domínio do Vercel (pode ajustar depois da etapa 4).
   - **Authorization callback URL**: `https://<project-ref>.supabase.co/auth/v1/callback`
2. Gere um **Client secret**.
3. No Supabase, em **Authentication > Sign In / Providers > GitHub**, habilite e cole o Client ID e o Client secret.
4. Em **Authentication > URL Configuration**:
   - **Site URL**: `https://<seu-dominio>`
   - **Redirect URLs**: `https://<seu-dominio>/auth/callback` e `http://localhost:3000/auth/callback`

> Este OAuth App serve só para o login. O GitHub App da etapa 5 é outro registro, para ler CI e commits.

## 3. Claude API

1. Em [platform.claude.com](https://platform.claude.com), crie uma API key (`ANTHROPIC_API_KEY`).
2. Defina um limite de gasto mensal em **Settings > Limits**. Uso típico por projeto:
   - **Spec**: 1 geração com Opus 5.5 em effort alto, via Batches (50% de desconto).
   - **Revisão**: 1 por CI verde, deduplicada por projeto, máximo de 10 por dia, via Batches.
   - **Check-in**: 1 por dia, effort baixo.
   - **Plano de aceite**: 1 por critério, até 3 gerações.
3. Opcional: troque modelos por tarefa com `SPEC_MODEL`, `REVIEW_MODEL` e `CHECKIN_MODEL`. O padrão é `claude-opus-5-5` em todos.

## 4. Vercel

1. Em [vercel.com/new](https://vercel.com/new), importe `bk-marcosr/forja` no time **MarcosBKode**. O framework é detectado como Next.js; não mude os comandos.
2. Em **Settings > Environment Variables** (Production e Preview), cadastre:

   | Variável | Valor | Obrigatória |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | etapa 1 | sim |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | etapa 1 | sim |
   | `SUPABASE_SECRET_KEY` | etapa 1 | sim |
   | `ANTHROPIC_API_KEY` | etapa 3 | sim |
   | `CRON_SECRET` | `openssl rand -hex 32` | sim |
   | `GITHUB_APP_ID` | etapa 5 | para validação automática |
   | `GITHUB_APP_SLUG` | etapa 5 | para validação automática |
   | `GITHUB_APP_PRIVATE_KEY` | etapa 5, conteúdo do `.pem` | para validação automática |
   | `GITHUB_WEBHOOK_SECRET` | `openssl rand -hex 32` | para validação automática |
   | `APP_TIMEZONE` | `America/Belem` (padrão) | não |
   | `SPEC_MODEL` / `REVIEW_MODEL` / `CHECKIN_MODEL` | `claude-opus-5-5` (padrão) | não |

3. Faça o deploy e anote o domínio (ex.: `forja-xxx.vercel.app`). Volte na etapa 2 e ajuste Homepage URL, Site URL e Redirect URLs para ele.

> **Plano Hobby funciona.** Toda função tem `maxDuration = 300` (o máximo do Hobby). As chamadas longas (spec e revisão) vão pela Message Batches API: o job envia, sai e volta a cada 30 s para buscar o resultado. Os demais jobs são cortados para caber nesse limite.

## 5. GitHub App (validação automática)

1. Em GitHub > **Settings > Developer settings > GitHub Apps > New GitHub App**:
   - **GitHub App name**: ex.: `forja-marcos`. O *slug* (nome na URL) vira `GITHUB_APP_SLUG`.
   - **Homepage URL**: `https://<seu-dominio>`
   - **Setup URL**: `https://<seu-dominio>/api/github/setup`. Marque **Redirect on update**.
   - **Webhook**: ativo, **URL** `https://<seu-dominio>/api/github/webhook`, **Secret** = `GITHUB_WEBHOOK_SECRET`.
   - **Repository permissions**, todas só leitura:
     - **Actions**: ler runs e baixar o artifact `forja-report`.
     - **Contents**: commits e zipball para a revisão.
     - **Metadata**: obrigatória.
   - **Subscribe to events**: **Push** e **Workflow run**.
   - **Where can this GitHub App be installed?**: *Any account*. Ou *Only on this account*, se o app for só seu.
2. Depois de criar:
   - **App ID** vira `GITHUB_APP_ID`.
   - **Generate a private key** baixa um `.pem`. Cole o conteúdo inteiro em `GITHUB_APP_PRIVATE_KEY`; quebras de linha como `\n` literais também funcionam.
3. No Vercel, cadastre as 4 variáveis `GITHUB_*` e faça **Redeploy**.
4. Teste em **Advanced > Recent Deliveries** do App: o `ping` precisa voltar **200**. Assinatura inválida volta 401.

## 6. Worker periódico (pg_cron)

O worker processa a fila em `/api/jobs/run`, protegido por `Authorization: Bearer <CRON_SECRET>`. A cada chamada ele também agenda os jobs periódicos:
- health check do deploy a cada 30 min;
- check-in diário a partir das 8h no `APP_TIMEZONE`.

No **SQL Editor** do Supabase:

```sql
-- Guarda o segredo no Vault (uma vez). Use o mesmo valor do CRON_SECRET do Vercel.
select vault.create_secret('<CRON_SECRET>', 'forja_cron_secret');

-- Chama o worker a cada minuto.
select cron.schedule('forja-worker', '* * * * *', $$
  select net.http_post(
    url := 'https://<seu-dominio>/api/jobs/run',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'forja_cron_secret'),
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 290000
  );
$$);
```

Para conferir:

```sql
select jobname, schedule, active from cron.job;
select status_code, created from net._http_response order by created desc limit 5;  -- espere 200
select kind, status, attempts, yields, last_error from public.jobs order by id desc limit 20;
```

Para trocar o segredo, use `select vault.update_secret((select id from vault.secrets where name = 'forja_cron_secret'), '<novo>');` e atualize o `CRON_SECRET` no Vercel.

> O Vercel Cron no plano Hobby só roda 1 vez por dia, por isso o agendamento fica no pg_cron.

## 7. Teste de ponta a ponta

1. Abra o domínio, entre com GitHub e preencha o perfil.
2. Clique em **Gerar meu próximo projeto**. A página atualiza sozinha. Por Batches costuma levar alguns minutos (limite de 3 h).
   - Em `public.jobs`, o `generate_spec` alterna entre `queued` e `running`, com `yields` subindo, até `done`.
3. Aceite a proposta. No card **Repositório**, instale o GitHub App no repositório do projeto e vincule.
4. No repositório do projeto, crie o workflow do card (artifact `forja-report` com JUnit) e um teste `it("[AC-1.x] ...")`. Faça push na `main`.
   - CI verde marca os critérios `ci` e agenda a revisão por LLM.
   - Um commit citando `[AC-1.y]` marca os critérios `repository`.
5. Informe a URL do deploy no card **Deploy**. O health check roda na hora e depois a cada 30 min.
6. Se o milestone tiver critérios de teste de aceite, clique em **Rodar testes de aceite**. Se a API exige login, configure antes o cabeçalho de uma conta de teste.
7. Em **Portfólio** (`/settings`), publique o perfil. Projetos concluídos aparecem em `/u/<seu-login>`.

## Desenvolvimento local

```bash
cp .env.example .env.local   # preencha com as chaves acima
npm install
npm run dev                  # http://localhost:3000
npm test                     # 125+ testes, incluindo as migrations reais em PGlite (sem banco)
```

Para webhooks locais, aponte temporariamente a Webhook URL do GitHub App para um túnel (`npx smee-client` ou `cloudflared tunnel`). Para o worker local:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/jobs/run
```

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Login volta para `/login` | Redirect URL ausente no Supabase (etapa 2.4) ou callback do OAuth App errado |
| Card Repositório diz "integração não configurada" | Falta alguma variável `GITHUB_*`, ou o deploy não foi refeito |
| `Instale o app na sua conta pessoal` | App instalado numa organização; por enquanto só conta pessoal |
| Projeto fica em "Gerando" | Cron não está chamando o worker: veja `net._http_response`, e `last_error` em `jobs` |
| `jobs/run` responde 401 | `CRON_SECRET` do Vault diferente do Vercel |
| Health check sempre falha | URL não é https/443, resolve para IP privado, ou a raiz responde 4xx/5xx |
| Critério de CI não marca | Artifact não se chama `forja-report`, o teste não tem `[AC-x.y]` no nome, ou o CI não rodou na branch padrão |
