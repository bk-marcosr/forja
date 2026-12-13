-- Forja F3: testes de aceite gerados pela plataforma, portfólio público
-- e fim da evidência manual.

-- ---------------------------------------------------------------------------
-- Planos de teste de aceite: 1 por critério acceptance_test, gerado pela LLM
-- a partir do Gherkin e do contrato da API. O dev não edita o plano; só pode
-- pedir uma nova geração com uma dica (limite na aplicação).
-- ---------------------------------------------------------------------------
create table public.acceptance_plans (
  criterion_id uuid primary key references public.acceptance_criteria (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  plan jsonb not null,
  model text not null,
  dev_hint text check (dev_hint is null or length(dev_hint) <= 1000),
  stale boolean not null default false,
  generation_count smallint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index acceptance_plans_project_idx on public.acceptance_plans (project_id);

create trigger acceptance_plans_updated_at before update on public.acceptance_plans
  for each row execute function public.set_updated_at();

alter table public.acceptance_plans enable row level security;

create policy "acceptance_plans: ler os próprios" on public.acceptance_plans
  for select to authenticated using (
    exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );

-- Cabeçalho de autenticação de uma conta de teste no deploy do dev (opcional).
-- Só o service role lê: sem policy, e o valor nunca volta para o cliente.
create table public.project_test_credentials (
  project_id uuid primary key references public.projects (id) on delete cascade,
  header_name text not null check (header_name ~ '^[A-Za-z0-9-]{1,64}$'),
  header_value text not null check (length(header_value) between 1 and 4096),
  updated_at timestamptz not null default now()
);

create trigger project_test_credentials_updated_at before update on public.project_test_credentials
  for each row execute function public.set_updated_at();

alter table public.project_test_credentials enable row level security;

-- ---------------------------------------------------------------------------
-- Fim da evidência manual: todos os tipos têm coletor automático.
-- Linhas antigas continuam (histórico), mas não contam no gate e não entram novas.
-- ---------------------------------------------------------------------------
alter table public.evidence add constraint evidence_no_manual check (kind <> 'manual') not valid;

create or replace function public.evaluate_milestone_gate(p_milestone_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_milestone public.milestones;
  v_pending integer;
  v_next uuid;
begin
  select * into v_milestone from public.milestones where id = p_milestone_id for update;
  if not found or v_milestone.status <> 'open' then
    return (select status::text from public.projects where id = v_milestone.project_id);
  end if;

  select count(*) into v_pending
    from public.acceptance_criteria c
   where c.milestone_id = p_milestone_id
     and c.required
     and coalesce((
       select e.passed from public.evidence e
        where e.criterion_id = c.id
          and e.kind <> 'manual'
        order by e.seq desc
        limit 1
     ), false) = false;

  if v_pending > 0 then
    return 'active';
  end if;

  update public.milestones set status = 'passed', passed_at = now() where id = p_milestone_id;

  update public.milestones set status = 'open'
   where project_id = v_milestone.project_id and position = v_milestone.position + 1
  returning id into v_next;

  if v_next is null then
    update public.projects set status = 'completed', completed_at = now()
     where id = v_milestone.project_id and status = 'active';
    return 'completed';
  end if;

  return 'active';
end;
$$;

revoke all on function public.evaluate_milestone_gate(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Perfil: o cliente só altera colunas de preferência. github_login é a âncora
-- de identidade usada para reivindicar a instalação do GitHub App e não pode
-- ser trocada pelo usuário.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column portfolio_public boolean not null default false,
  add column portfolio_bio text check (portfolio_bio is null or length(portfolio_bio) <= 280);

revoke update on public.profiles from anon, authenticated;
grant update (display_name, level, known_stacks, learning_goals, hours_per_week, onboarded_at, portfolio_public, portfolio_bio)
  on public.profiles to authenticated;

create index profiles_github_login_lower_idx on public.profiles (lower(github_login));

-- ---------------------------------------------------------------------------
-- Portfólio público: só projetos concluídos (passaram em todos os gates),
-- só de perfis que optaram por publicar. Exposto via RPC para não abrir as tabelas.
-- ---------------------------------------------------------------------------
create or replace function public.public_portfolio(p_login text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'login', pr.github_login,
    'displayName', pr.display_name,
    'bio', pr.portfolio_bio,
    'memberSince', pr.created_at,
    'projects', coalesce((
      select jsonb_agg(item order by (item ->> 'completedAt') desc)
        from (
          select jsonb_build_object(
            'id', p.id,
            'title', p.title,
            'summary', p.summary,
            'difficulty', p.difficulty,
            'acceptedAt', p.accepted_at,
            'completedAt', p.completed_at,
            'repo', rl.repo_full_name,
            'deployUrl', p.deploy_url,
            'stack', coalesce((
              select jsonb_agg(s ->> 'choice') from jsonb_array_elements(spec.spec -> 'stack') s
            ), '[]'::jsonb),
            'learningOutcomes', coalesce(spec.spec -> 'learningOutcomes', '[]'::jsonb),
            'milestones', (select count(*) from public.milestones m where m.project_id = p.id),
            'criteriaVerified', (
              select count(*)
                from public.acceptance_criteria c
                join public.milestones m on m.id = c.milestone_id
               where m.project_id = p.id
                 and exists (
                   select 1 from public.evidence e
                    where e.criterion_id = c.id and e.passed and e.kind <> 'manual'
                 )
            ),
            'evidenceKinds', coalesce((
              select jsonb_agg(distinct e.kind)
                from public.evidence e
                join public.acceptance_criteria c on c.id = e.criterion_id
                join public.milestones m on m.id = c.milestone_id
               where m.project_id = p.id and e.passed and e.kind <> 'manual'
            ), '[]'::jsonb)
          ) as item
            from public.projects p
            left join public.repo_links rl on rl.project_id = p.id
            left join lateral (
              select ps.spec from public.project_specs ps
               where ps.project_id = p.id
               order by ps.version desc
               limit 1
            ) spec on true
           where p.user_id = pr.id
             and p.status = 'completed'
        ) projects
    ), '[]'::jsonb)
  )
  from public.profiles pr
  where lower(pr.github_login) = lower(p_login)
    and pr.portfolio_public
  order by pr.created_at
  limit 1;
$$;

revoke all on function public.public_portfolio(text) from public;
grant execute on function public.public_portfolio(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Jobs que "cedem a vez": um handler pode pedir para voltar depois (ex.: esperar
-- um batch da Claude API) sem contar como falha, guardando estado entre execuções.
-- Mantém cada invocação curta (cabe no limite de 300 s do Vercel Hobby).
-- ---------------------------------------------------------------------------
alter table public.jobs
  add column state jsonb,
  add column yields integer not null default 0;

/** Reagenda o job sem consumir tentativa. Retorna true se estourou o limite e morreu. */
create or replace function public.reschedule_job(
  p_job_id bigint,
  p_delay_seconds integer,
  p_state jsonb,
  p_max_yields integer default 500
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs;
begin
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found then
    return true;
  end if;

  if v_job.yields >= p_max_yields then
    update public.jobs
       set status = 'failed', locked_at = null, finished_at = now(),
           last_error = 'limite de reagendamentos atingido'
     where id = p_job_id;
    return true;
  end if;

  update public.jobs
     set status = 'queued', locked_at = null, state = p_state, yields = v_job.yields + 1,
         attempts = greatest(v_job.attempts - 1, 0),
         run_after = now() + make_interval(secs => greatest(p_delay_seconds, 1))
   where id = p_job_id;
  return false;
end;
$$;

/** Igual à F1, mas uma nova tentativa recomeça do zero (descarta o estado salvo). */
create or replace function public.fail_job(p_job_id bigint, p_error text, p_retryable boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs;
begin
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found then
    return true;
  end if;

  if p_retryable and v_job.attempts < v_job.max_attempts then
    update public.jobs
       set status = 'queued', locked_at = null, last_error = p_error, state = null,
           run_after = now() + make_interval(mins => power(2, v_job.attempts - 1)::int)
     where id = p_job_id;
    return false;
  end if;

  update public.jobs
     set status = 'failed', locked_at = null, last_error = p_error, finished_at = now()
   where id = p_job_id;
  return true;
end;
$$;

revoke all on function public.reschedule_job(bigint, integer, jsonb, integer) from public, anon, authenticated;
revoke all on function public.fail_job(bigint, text, boolean) from public, anon, authenticated;
