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
| F0 | Login GitHub, onboarding, geração do spec, página do projeto, milestones com gate (evidência manual provisória) | Este PR |
| F1 | GitHub App + webhooks, evidência automática de commits e CI | Próxima |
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

### Claude API

`ANTHROPIC_API_KEY` no `.env.local`. O modelo pode ser trocado com `SPEC_MODEL`.

## Scripts

| Comando | O que faz |
|---|---|
| `npm run lint` | ESLint |
| `npm run typecheck` | Gera tipos de rota do Next e roda `tsc` |
| `npm test` | Vitest: schema do spec + migrations reais rodando em PGlite |
| `npm run build` | Build de produção |

## Limitações conhecidas da F0

- A geração roda em `after()` (best-effort). Se o processo cair, o projeto é marcado como falho após 15 min e pode ser gerado de novo. Na F1 isso vai para uma fila durável.
- Evidência de critério é registrada manualmente e fica marcada como `manual`. A coleta automática entra na F1.
- Diagramas Mermaid aparecem como código; renderização visual fica para depois.
