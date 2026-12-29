-- ============================================================
-- SGQ MODERAT — INSTALAÇÃO DA PERSISTÊNCIA EM NUVEM (SUPABASE)
-- Execute UMA ÚNICA VEZ no SQL Editor do seu projeto Supabase.
--
-- O aplicativo de arquivo único (SGQ-Moderat.html) sincroniza o
-- workspace completo (estado JSON) com a tabela `public.app_state`.
-- A autenticação usa os próprios usuários do Supabase Auth
-- (mesmo e-mail/senha dos usuários do SGQ).
--
-- Segurança (RLS):
--   • anon: NENHUM acesso;
--   • authenticated: SELECT / INSERT / UPDATE da própria workspace;
--   • DELETE NEGADO (RN-003 — trilha imutável; nada é excluído).
-- ============================================================

create table if not exists public.app_state (
  workspace  text primary key,
  data       jsonb   not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table public.app_state enable row level security;

revoke all on public.app_state from anon, authenticated;
grant  select, insert, update on public.app_state to authenticated;

drop policy if exists "app_state_select_authenticated" on public.app_state;
create policy "app_state_select_authenticated" on public.app_state
  for select to authenticated using (true);

drop policy if exists "app_state_insert_authenticated" on public.app_state;
create policy "app_state_insert_authenticated" on public.app_state
  for insert to authenticated with check (true);

drop policy if exists "app_state_update_authenticated" on public.app_state;
create policy "app_state_update_authenticated" on public.app_state
  for update to authenticated using (true) with check (true);

-- Sem política de DELETE: exclusão negada mesmo a usuários autenticados (RN-003).

insert into public.app_state (workspace, data, updated_by)
values ('moderat', '{}'::jsonb, 'instalação')
on conflict (workspace) do nothing;

-- Índice para consultas de auditoria (opcional)
create index if not exists app_state_updated_at_idx on public.app_state (updated_at desc);

-- ============================================================
-- SINCRONIZAÇÃO EM TEMPO REAL (Supabase Realtime)
-- O workspace inteiro pode passar de 1 MB, acima do limite de 256 KB
-- das mensagens do Realtime. Por isso cada gravação em app_state gera
-- um evento leve em app_state_events; os clientes recebem o aviso pelo
-- WebSocket e buscam o estado completo pela API REST.
-- Bancos já existentes: execute apenas migrations/005_realtime_sync.sql.
-- ============================================================

create table if not exists public.app_state_events (
  id          bigint generated always as identity primary key,
  workspace   text        not null,
  updated_at  timestamptz not null,
  updated_by  text,
  created_at  timestamptz not null default now()
);

create index if not exists app_state_events_workspace_id_idx
  on public.app_state_events (workspace, id desc);

alter table public.app_state_events enable row level security;

revoke all on public.app_state_events from anon, authenticated;
grant select on public.app_state_events to authenticated;

drop policy if exists "app_state_events_select_authenticated" on public.app_state_events;
create policy "app_state_events_select_authenticated" on public.app_state_events
  for select to authenticated using (true);

create or replace function public.app_state_touch_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.app_state_events (workspace, updated_at, updated_by)
  values (new.workspace, new.updated_at, new.updated_by);
  return new;
end;
$$;

revoke all on function public.app_state_touch_event() from public, anon, authenticated;

drop trigger if exists app_state_touch_event on public.app_state;
create trigger app_state_touch_event
  after insert or update on public.app_state
  for each row execute function public.app_state_touch_event();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'app_state_events'
  ) then
    alter publication supabase_realtime add table public.app_state_events;
  end if;
end;
$$;
