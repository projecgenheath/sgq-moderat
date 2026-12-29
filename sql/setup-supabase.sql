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
