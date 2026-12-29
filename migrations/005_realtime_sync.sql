-- ============================================================
-- SGQ MODERAT - SINCRONIZACAO EM TEMPO REAL (SUPABASE REALTIME)
-- Execute UMA VEZ em bancos ja existentes (o script setup-supabase.sql
-- de instalacao nova ja inclui este bloco).
--
-- Por que uma tabela de eventos?
--   O workspace inteiro (public.app_state.data) pode passar de 1 MB.
--   O Realtime entrega mudancas de tabela via WAL, mas a mensagem tem
--   limite de 256 KB. Em vez de trafegar o JSON inteiro, um gatilho grava
--   um evento leve (workspace, data/hora e autor). Os clientes recebem o
--   aviso em tempo real e buscam o estado completo pela API REST.
--
-- Seguranca (RLS):
--   anon: NENHUM acesso;
--   authenticated: apenas SELECT nos eventos (sem INSERT/UPDATE/DELETE
--   diretos; os eventos sao criados somente pelo gatilho);
--   a tabela original app_state continua append-only/negando DELETE.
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

-- Gatilho: cada gravacao bem-sucedida em app_state gera um evento leve.
-- Security definer para inserir mesmo sem permissao de INSERT para authenticated.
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

-- Publicacao do Realtime (idempotente).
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

-- Conferencia rapida (deve retornar app_state_events):
-- select tablename from pg_publication_tables where pubname = 'supabase_realtime';
