-- Forja F0: perfis, projetos, specs, milestones, tarefas e critérios de aceite.
-- Regras de domínio no banco: 1 projeto em andamento por usuário (índice único parcial)
-- e RLS em todas as tabelas (cada usuário só enxerga o que é dele).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------------
create type public.skill_level as enum ('iniciante', 'intermediario', 'avancado');

create type public.project_status as enum (
  'generating',  -- spec sendo gerado pela LLM
  'proposed',    -- spec pronto, aguardando aceite
  'active',      -- em desenvolvimento
  'completed',   -- passou no gate final
  'abandoned',   -- desistência registrada
  'rejected',    -- proposta recusada (reroll)
  'failed'       -- geração falhou
);

create type public.milestone_status as enum ('locked', 'open', 'validating', 'passed');

create type public.evidence_kind as enum (
  'manual',         -- F0: confirmação manual, provisória
  'repository',     -- F1: commits/estrutura via GitHub App
  'ci',             -- F1: workflow de testes
  'deploy',         -- F2: health check / smoke test
  'acceptance_test',-- F3: testes de aceite gerados pela plataforma
  'llm_review'      -- F2: rubrica por LLM (nunca aprova sozinha)
);

-- ---------------------------------------------------------------------------
-- Perfis
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  github_login text,
  display_name text,
  level public.skill_level,
  known_stacks text[] not null default '{}',
  learning_goals text[] not null default '{}',
  hours_per_week smallint check (hours_per_week between 1 and 80),
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Projetos
-- ---------------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status public.project_status not null default 'generating',
  title text,
  summary text,
  difficulty smallint check (difficulty between 1 and 5),
  reroll_index smallint not null default 0 check (reroll_index between 0 and 2),
  generation_error text,
  generation_started_at timestamptz not null default now(),
  accepted_at timestamptz,
  completed_at timestamptz,
  abandoned_at timestamptz,
  abandon_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint abandon_requires_reason check (
    status <> 'abandoned' or (abandon_reason is not null and length(trim(abandon_reason)) >= 10)
  )
);

-- Regra central: no máximo 1 projeto "em aberto" por usuário.
create unique index projects_one_open_per_user
  on public.projects (user_id)
  where status in ('generating', 'proposed', 'active');

create index projects_user_created_idx on public.projects (user_id, created_at desc);

-- Spec completo, versionado. O jsonb guarda o documento validado por Zod na aplicação.
create table public.project_specs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  version smallint not null default 1,
  schema_version smallint not null default 1,
  model text not null,
  spec jsonb not null,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now(),
  unique (project_id, version)
);

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  position smallint not null,
  title text not null,
  goal text not null,
  status public.milestone_status not null default 'locked',
  passed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project_id, position)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references public.milestones (id) on delete cascade,
  position smallint not null,
  title text not null,
  description text not null,
  estimate_hours numeric(5, 1),
  done_at timestamptz,
  unique (milestone_id, position)
);

create table public.acceptance_criteria (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references public.milestones (id) on delete cascade,
  position smallint not null,
  description text not null,
  gherkin text,
  evidence_kind public.evidence_kind not null,
  required boolean not null default true,
  unique (milestone_id, position)
);

-- Evidências coletadas (F0 só grava 'manual'; F1+ recebe webhooks).
create table public.evidence (
  id uuid primary key default gen_random_uuid(),
  criterion_id uuid not null references public.acceptance_criteria (id) on delete cascade,
  kind public.evidence_kind not null,
  passed boolean not null,
  payload jsonb not null default '{}'::jsonb,
  source text not null,
  created_at timestamptz not null default now()
);

create index evidence_criterion_idx on public.evidence (criterion_id, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Perfil criado automaticamente no signup (login GitHub)
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, github_login, display_name)
  values (
    new.id,
    new.raw_user_meta_data ->> 'user_name',
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- RLS
-- Escrita de projetos/specs/milestones é feita pelo servidor com service role
-- (jobs de geração). O cliente só lê o que é dele e atualiza o próprio perfil.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_specs enable row level security;
alter table public.milestones enable row level security;
alter table public.tasks enable row level security;
alter table public.acceptance_criteria enable row level security;
alter table public.evidence enable row level security;

create policy "profiles: ler o próprio" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "profiles: atualizar o próprio" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "projects: ler os próprios" on public.projects
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "specs: ler os próprios" on public.project_specs
  for select to authenticated using (
    exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );

create policy "milestones: ler os próprios" on public.milestones
  for select to authenticated using (
    exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );

create policy "tasks: ler as próprias" on public.tasks
  for select to authenticated using (
    exists (
      select 1 from public.milestones m join public.projects p on p.id = m.project_id
      where m.id = milestone_id and p.user_id = (select auth.uid())
    )
  );

create policy "criteria: ler os próprios" on public.acceptance_criteria
  for select to authenticated using (
    exists (
      select 1 from public.milestones m join public.projects p on p.id = m.project_id
      where m.id = milestone_id and p.user_id = (select auth.uid())
    )
  );

create policy "evidence: ler as próprias" on public.evidence
  for select to authenticated using (
    exists (
      select 1 from public.acceptance_criteria c
      join public.milestones m on m.id = c.milestone_id
      join public.projects p on p.id = m.project_id
      where c.id = criterion_id and p.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- Persistência atômica do spec gerado (chamada pelo servidor com service role)
-- ---------------------------------------------------------------------------
create or replace function public.persist_generated_spec(
  p_project_id uuid,
  p_model text,
  p_spec jsonb,
  p_input_tokens integer,
  p_output_tokens integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_milestone jsonb;
  v_milestone_id uuid;
  v_m_pos smallint := 0;
  v_t_pos smallint;
  v_c_pos smallint;
  v_task jsonb;
  v_crit jsonb;
begin
  update public.projects
     set status = 'proposed',
         title = p_spec ->> 'title',
         summary = p_spec ->> 'pitch',
         difficulty = (p_spec ->> 'difficulty')::smallint,
         generation_error = null
   where id = p_project_id and status = 'generating';

  if not found then
    raise exception 'project % is not generating', p_project_id;
  end if;

  insert into public.project_specs (project_id, model, spec, input_tokens, output_tokens)
  values (p_project_id, p_model, p_spec, p_input_tokens, p_output_tokens);

  for v_milestone in select * from jsonb_array_elements(p_spec -> 'milestones') loop
    v_m_pos := v_m_pos + 1;
    insert into public.milestones (project_id, position, title, goal, status)
    values (
      p_project_id, v_m_pos, v_milestone ->> 'title', v_milestone ->> 'goal',
      case when v_m_pos = 1 then 'open'::public.milestone_status else 'locked'::public.milestone_status end
    )
    returning id into v_milestone_id;

    v_t_pos := 0;
    for v_task in select * from jsonb_array_elements(v_milestone -> 'tasks') loop
      v_t_pos := v_t_pos + 1;
      insert into public.tasks (milestone_id, position, title, description, estimate_hours)
      values (v_milestone_id, v_t_pos, v_task ->> 'title', v_task ->> 'description',
              (v_task ->> 'estimateHours')::numeric);
    end loop;

    v_c_pos := 0;
    for v_crit in select * from jsonb_array_elements(v_milestone -> 'acceptanceCriteria') loop
      v_c_pos := v_c_pos + 1;
      insert into public.acceptance_criteria (milestone_id, position, description, gherkin, evidence_kind, required)
      values (v_milestone_id, v_c_pos, v_crit ->> 'description', v_crit ->> 'gherkin',
              (v_crit ->> 'evidenceKind')::public.evidence_kind,
              coalesce((v_crit ->> 'required')::boolean, true));
    end loop;
  end loop;
end;
$$;

revoke all on function public.persist_generated_spec(uuid, text, jsonb, integer, integer) from public, anon, authenticated;
