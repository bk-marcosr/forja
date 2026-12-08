-- Forja F1: fila durável de jobs, integração GitHub App, códigos de critério
-- e gate de milestone avaliado no banco (fonte única para evidência manual e automática).

-- ---------------------------------------------------------------------------
-- Códigos estáveis de critério ("1.2" = milestone 1, critério 2).
-- O dev referencia o código nos testes ("[AC-1.2]") e nos commits.
-- ---------------------------------------------------------------------------
alter table public.acceptance_criteria add column code text;

update public.acceptance_criteria c
   set code = m.position || '.' || c.position
  from public.milestones m
 where m.id = c.milestone_id;

alter table public.acceptance_criteria alter column code set not null;

create or replace function public.set_criterion_code()
returns trigger language plpgsql as $$
begin
  select m.position || '.' || new.position into new.code
    from public.milestones m where m.id = new.milestone_id;
  return new;
end;
$$;

create trigger acceptance_criteria_code
  before insert or update of position, milestone_id on public.acceptance_criteria
  for each row execute function public.set_criterion_code();

-- Ordem total de evidências (created_at empata dentro da mesma transação).
alter table public.evidence add column seq bigint generated always as identity;

-- Coleta idempotente: o mesmo evento (run, commit) nunca gera evidência duplicada.
create unique index evidence_criterion_source_uidx on public.evidence (criterion_id, source);

-- ---------------------------------------------------------------------------
-- GitHub App
-- ---------------------------------------------------------------------------
create table public.github_installations (
  installation_id bigint primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_login text not null,
  created_at timestamptz not null default now()
);

create index github_installations_user_idx on public.github_installations (user_id);

create table public.repo_links (
  project_id uuid primary key references public.projects (id) on delete cascade,
  installation_id bigint not null references public.github_installations (installation_id) on delete cascade,
  repo_id bigint not null,
  repo_full_name text not null,
  default_branch text not null,
  linked_at timestamptz not null default now()
);

create index repo_links_repo_idx on public.repo_links (repo_id);

-- Idempotência de webhooks (GitHub reentrega com o mesmo X-GitHub-Delivery).
create table public.webhook_deliveries (
  delivery_id text primary key,
  event text not null,
  received_at timestamptz not null default now()
);

alter table public.github_installations enable row level security;
alter table public.repo_links enable row level security;
alter table public.webhook_deliveries enable row level security;

create policy "installations: ler as próprias" on public.github_installations
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "repo_links: ler os próprios" on public.repo_links
  for select to authenticated using (
    exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );
-- webhook_deliveries: sem policy, só service role.

-- ---------------------------------------------------------------------------
-- Fila de jobs (Postgres como fila: FOR UPDATE SKIP LOCKED)
-- ---------------------------------------------------------------------------
create type public.job_status as enum ('queued', 'running', 'done', 'failed');

create table public.jobs (
  id bigint generated always as identity primary key,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status public.job_status not null default 'queued',
  attempts smallint not null default 0,
  max_attempts smallint not null default 3,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index jobs_ready_idx on public.jobs (run_after) where status = 'queued';
create index jobs_running_idx on public.jobs (locked_at) where status = 'running';

alter table public.jobs enable row level security;
-- sem policy: só service role.

/**
 * Reserva até p_limit jobs prontos. Jobs 'running' travados há mais de
 * p_lock_timeout (processo morreu) voltam para a fila.
 */
create or replace function public.claim_jobs(p_limit integer, p_lock_timeout interval default interval '20 minutes')
returns setof public.jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.jobs
     set status = 'queued', locked_at = null,
         last_error = coalesce(last_error, 'lock expirado')
   where status = 'running' and locked_at < now() - p_lock_timeout;

  return query
  update public.jobs j
     set status = 'running', locked_at = now(), attempts = j.attempts + 1
   where j.id in (
     select id from public.jobs
      where status = 'queued' and run_after <= now()
      order by run_after, id
      limit p_limit
      for update skip locked
   )
  returning j.*;
end;
$$;

create or replace function public.complete_job(p_job_id bigint)
returns void language sql security definer set search_path = '' as $$
  update public.jobs set status = 'done', finished_at = now(), locked_at = null where id = p_job_id;
$$;

/** Falha com backoff exponencial (1, 2, 4... min). Retorna true se o job morreu de vez. */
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
       set status = 'queued', locked_at = null, last_error = p_error,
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

-- ---------------------------------------------------------------------------
-- Gate de milestone no banco.
-- Regra: todo critério obrigatório precisa que a evidência MAIS RECENTE seja aprovada
-- (um CI vermelho depois de um verde reabre o critério).
-- Retorna o novo status do projeto ('active' ou 'completed').
-- ---------------------------------------------------------------------------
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

revoke all on function public.claim_jobs(integer, interval) from public, anon, authenticated;
revoke all on function public.complete_job(bigint) from public, anon, authenticated;
revoke all on function public.fail_job(bigint, text, boolean) from public, anon, authenticated;
revoke all on function public.evaluate_milestone_gate(uuid) from public, anon, authenticated;
