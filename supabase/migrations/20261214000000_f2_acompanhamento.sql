-- Forja F2: deploy monitorado, revisão de código por LLM, check-in diário
-- e jobs periódicos com deduplicação.

-- ---------------------------------------------------------------------------
-- Deduplicação de jobs: no máximo 1 job pendente/rodando por chave.
-- ---------------------------------------------------------------------------
alter table public.jobs add column dedupe_key text;

create unique index jobs_dedupe_pending_uidx on public.jobs (dedupe_key)
  where dedupe_key is not null and status in ('queued', 'running');

-- ---------------------------------------------------------------------------
-- Deploy
-- ---------------------------------------------------------------------------
alter table public.projects
  add column deploy_url text check (deploy_url is null or deploy_url ~ '^https://[^/\s]+(/\S*)?$'),
  add column deploy_checked_at timestamptz,
  add column deploy_healthy boolean,
  add column deploy_last_result jsonb;

-- ---------------------------------------------------------------------------
-- Revisões de código por LLM
-- ---------------------------------------------------------------------------
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  milestone_id uuid not null references public.milestones (id) on delete cascade,
  head_sha text not null,
  model text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  unique (milestone_id, head_sha)
);

create index reviews_project_created_idx on public.reviews (project_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Check-in diário (1 por projeto por dia, no fuso configurado; padrão Belém)
-- ---------------------------------------------------------------------------
create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  day date not null,
  user_note text check (user_note is null or length(user_note) <= 2000),
  result jsonb,
  model text,
  -- Gerações no dia (automática + reprocessamentos pedidos ao salvar nota). Limite na aplicação.
  generation_count smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, day)
);

create trigger checkins_updated_at before update on public.checkins
  for each row execute function public.set_updated_at();

alter table public.reviews enable row level security;
alter table public.checkins enable row level security;

create policy "reviews: ler as próprias" on public.reviews
  for select to authenticated using (
    exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );

create policy "checkins: ler os próprios" on public.checkins
  for select to authenticated using (
    exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- Jobs periódicos (chamado pelo cron antes do worker)
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_periodic_jobs(
  p_deploy_interval interval default interval '30 minutes',
  p_timezone text default 'America/Belem',
  p_checkin_hour integer default 8
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_rows integer;
  v_local_now timestamp := now() at time zone p_timezone;
begin
  -- Health check do deploy
  insert into public.jobs (kind, payload, max_attempts, dedupe_key)
  select 'check_deploy', jsonb_build_object('projectId', p.id), 2, 'check_deploy:' || p.id
    from public.projects p
   where p.status = 'active'
     and p.deploy_url is not null
     and (p.deploy_checked_at is null or p.deploy_checked_at < now() - p_deploy_interval)
  on conflict (dedupe_key) where dedupe_key is not null and status in ('queued', 'running') do nothing;
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  -- Check-in diário a partir da hora configurada no fuso local
  if extract(hour from v_local_now) >= p_checkin_hour then
    insert into public.jobs (kind, payload, max_attempts, dedupe_key)
    select 'daily_checkin',
           jsonb_build_object('projectId', p.id, 'day', v_local_now::date::text, 'reason', 'scheduled'),
           3,
           'daily_checkin:' || p.id || ':' || v_local_now::date
      from public.projects p
     where p.status = 'active'
       and not exists (
         select 1 from public.checkins c
          where c.project_id = p.id and c.day = v_local_now::date and c.result is not null
       )
       -- Não insiste em loop se a geração falhou de vez há pouco.
       and not exists (
         select 1 from public.jobs j
          where j.dedupe_key = 'daily_checkin:' || p.id || ':' || v_local_now::date
            and j.status = 'failed' and j.finished_at > now() - interval '6 hours'
       )
    on conflict (dedupe_key) where dedupe_key is not null and status in ('queued', 'running') do nothing;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end if;

  return v_count;
end;
$$;

revoke all on function public.enqueue_periodic_jobs(interval, text, integer) from public, anon, authenticated;
