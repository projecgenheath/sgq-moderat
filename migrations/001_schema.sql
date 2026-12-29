-- ============================================================================
--  SGQ MODERAT — Sistema Web de Gestão da Qualidade (RDC Anvisa 665/2022)
--  001_schema.sql — Migração 1/3: extensões, funções auxiliares e tabelas
--  Modelo de dados da Seção 8 do PRD (8.1 ingestão por IA + 8.2 operacional).
--  Banco: PostgreSQL 15+ (Supabase/Postgres). Executar na ordem:
--    001_schema.sql → 002_rls.sql → 003_seed.sql
--  Nenhum prazo legal, artigo de norma ou regra de aprovação é criado aqui:
--  tudo o que é configurável fica na tabela settings (ver ASSUMPTIONS.md).
-- ============================================================================
begin;

-- pgcrypto só é necessário se o backend optar por criptografia no banco; os UUIDs
-- usam gen_random_uuid() (núcleo do PostgreSQL 13+). Indisponibilidade não bloqueia.
do $$ begin
  create extension if not exists pgcrypto;
exception when others then
  raise notice 'pgcrypto indisponível nesta instância (%)', sqlerrm;
end $$;

-- Fila de jobs assígnados ao worker de ingestão (opcional; ignorado se a
-- extensão pgmq não existir na instância).
do $$ begin
  create extension if not exists pgmq;
  select pgmq.create('ingestion_jobs');
exception when others then
  raise notice 'pgmq indisponível: a fila ingestion_jobs não foi criada (%)', sqlerrm;
end $$;

-- --------------------------------------------------------------------------
-- Schema utilitário "app": funções com SECURITY DEFINER (ignoram RLS) para
-- evitar recursão de políticas que consultam users/roles.
-- --------------------------------------------------------------------------
create schema if not exists app;

create or replace function app.current_user_id() returns uuid
language sql stable as $$
  select nullif(coalesce(
    current_setting('request.jwt.claim.sub', true),
    (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')
  ), '')::uuid
$$;

create or replace function app.client_ip() returns text
language plpgsql stable as $$
declare v text;
begin
  v := nullif(current_setting('request.headers', true), '');
  if v is null or v = '' then return null; end if;
  return coalesce(v::jsonb ->> 'x-forwarded-for', v::jsonb ->> 'x-real-ip');
exception when others then return null;
end $$;

-- app.current_role() e app.has_perm() são criados no fim deste arquivo (dependem de users/roles).

-- RN-002: apenas uma revisão vigente por documento (reforço em banco; o
-- aplicativo também aplica a regra na ativação).
-- --------------------------------------------------------------------------
-- 8.2 Perfis e usuários (Seção 3)
-- --------------------------------------------------------------------------
create table if not exists roles (
  key          text primary key check (key in ('RT','DIRETORIA','GQ','LIDER','OPERADOR','AUDITOR')),
  name         text not null,
  who          text,
  permissions   jsonb not null,            -- {"ingestao":"VCEAX", ...} Seção 3.1
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists users (
  id                    uuid primary key default gen_random_uuid(),
  full_name             text not null,
  first_name            text,
  email                 text not null,
  professional_registry text,                 -- ex.: CRBM3-23578 (RT)
  job_title             text,
  department            text,
  role_key              text not null references roles(key),
  auth_id               uuid unique,             -- vínculo com o provedor de autenticação (ex.: auth.users no Supabase)
  salt                  text,                  -- hash de senha/PIN calculados no servidor (ver ASSUMPTIONS.md)
  password_hash         text,
  pin_hash               text,                  -- PIN de 6 dígitos (operadores; Decisão 2)
  has_pin               boolean not null default false,
  is_active             boolean not null default true,
  onboarding_pending    boolean not null default false,  -- RN-010 trilha de integração
  must_change_password  boolean not null default false,
  last_login_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create unique index if not exists users_email_unique on users (lower(email));

create table if not exists user_roles (
  user_id     uuid not null references users(id) on delete cascade,
  role_key    text not null references roles(key),
  granted_by  uuid references users(id),
  granted_at  timestamptz not null default now(),
  primary key (user_id, role_key)
);

create table if not exists settings (
  id                     boolean primary key default true check (id),
  env                    text not null default 'desenvolvimento' check (env in ('desenvolvimento','homologacao','producao')),
  notivisa_rule_days     int check (notivisa_rule_days is null or notivisa_rule_days > 0),  -- vazio = regra não configurada (nunca inventada)
  supplier_target_score  numeric(5,2) check (supplier_target_score between 0 and 100),
  efficacy_days          int not null default 30 check (efficacy_days > 0),
  doc_alert_days         int[] not null default array[60,30,15],
  due_soon_days          int not null default 15 check (due_soon_days > 0),
  ack_due_days           int not null default 15 check (ack_due_days > 0),
  horizon_days           int not null default 90 check (horizon_days > 0),
  session_timeout_min    int not null default 30 check (session_timeout_min >= 5),
  fmea_bands             jsonb not null default '{"medium":100,"high":200}'::jsonb,  -- faixas ilustrativas (ASSUMPTIONS.md)
  upload                 jsonb not null default '{"max_mb":25,"max_pages":100,"max_batch":20}'::jsonb,
  ai                     jsonb not null default '{"provider":"local","model":"local-rules","temperature":0,"mask_pii":true,"no_training":false,"monthly_token_limit":500000}'::jsonb,
  ai_api_key_ref         text,                 -- referência ao cofre de segredos; a chave nunca é armazenada em texto claro
  qr_base_url            text,
  updated_by             uuid references users(id),
  updated_at             timestamptz not null default now()
);

-- --------------------------------------------------------------------------
-- 8.1 Motor de Ingestão Inteligente com IA
-- --------------------------------------------------------------------------
create table if not exists document_uploads (
  id                 uuid primary key default gen_random_uuid(),
  uploaded_by        uuid references users(id),
  original_filename  text not null,
  mime_type          text not null,
  file_size_bytes    bigint not null check (file_size_bytes >= 0),
  storage_path       text not null,
  sha256_hash        text not null,            -- Etapa 1: duplicidade bloqueada por hash (índice único parcial abaixo); liberado quando o envio é cancelado (RN-003)
  upload_status      text not null default 'queued' check (upload_status in ('queued','processing','ready_review','approved','failed','cancelled')),
  detected_doc_code  text,
  demo               boolean not null default false,
  cancelled_at       timestamptz,              -- exclusão lógica da fila: quando o envio foi cancelado
  cancelled_by       uuid references users(id),
  cancel_reason      text,
  created_at         timestamptz not null default now()
);
-- Reenvio do mesmo arquivo após exclusão lógica (cancelamento): o hash só é único entre envios vivos.
create unique index if not exists document_uploads_sha256_live_unique on document_uploads (sha256_hash) where upload_status <> 'cancelled';

create table if not exists extraction_jobs (
  id                      uuid primary key default gen_random_uuid(),
  upload_id               uuid not null references document_uploads(id),
  job_version             int not null default 1 check (job_version >= 1),  -- CT-007: reprocessamento versionado
  ai_provider             text,
  ai_model                text,
  ocr_used                boolean not null default false,
  ocr_quality_score       numeric(4,3),
  low_pages               int[],
  status                  text not null default 'queued' check (status in ('queued','processing','ready_review','failed','approved','cancelled')),
  progress_pct            int not null default 0 check (progress_pct between 0 and 100),
  step                    text,
  input_tokens            int not null default 0,
  output_tokens           int not null default 0,
  attempts                int not null default 1,
  pages                   int,
  raw_extracted_text_path text,
  raw_blocks              jsonb,                -- blocos ancorados [id|página] enviados ao provedor
  structured_output_json  jsonb,               -- saída validada pelo contrato schemas/ingestion.schema.json
  diff_mode               boolean not null default false,
  existing_document_id    uuid,
  previous_version_id      uuid,
  item_stats              jsonb,
  warnings                jsonb,
  masked_types            text[],               -- tipos de dados mascarados (LGPD) — nunca o dado original
  error_message           text,
  started_at              timestamptz,
  finished_at             timestamptz,
  cancelled_at            timestamptz,          -- exclusão lógica da fila (RN-003/CT-013): job não ativado cancelado, sem DELETE físico
  cancelled_by            uuid references users(id),
  cancel_reason           text,
  created_at              timestamptz not null default now(),
  constraint extraction_jobs_version_unique unique (upload_id, job_version)
);
create index if not exists extraction_jobs_status_idx on extraction_jobs (status, created_at desc);

create table if not exists extracted_items (
  id                   uuid primary key default gen_random_uuid(),
  job_id               uuid not null references extraction_jobs(id),
  upload_id            uuid not null references document_uploads(id),
  item_type            text not null check (item_type in ('metadata','routine','event_trigger','form_template','form_template_field','equipment_plan','cross_reference','training','kpi')),
  key_text             text not null default '',
  proposed_payload_json jsonb not null,
  edited_payload_json  jsonb,
  diff_type            text not null default 'new' check (diff_type in ('new','added','modified','removed','unchanged')),
  existing_entity_id   uuid,
  confidence_score     numeric(4,3) not null check (confidence_score between 0 and 1),
  source_anchor_json   jsonb not null,         -- âncora exata (block_id, página, trecho literal)
  review_status        text not null default 'pending' check (review_status in ('pending','approved','edited','rejected')),
  checked              boolean not null default false,   -- conferência manual obrigatória p/ confiança < 0,60
  review_note          text,
  reviewed_by          uuid references users(id),
  reviewed_at          timestamptz,
  created_at           timestamptz not null default now()
);
create index if not exists extracted_items_job_idx on extracted_items (job_id, review_status);

create table if not exists extraction_approvals (   -- append-only (ato formal assinado)
  id                      uuid primary key default gen_random_uuid(),
  job_id                  uuid not null references extraction_jobs(id),
  upload_id               uuid not null references document_uploads(id),
  approved_by             uuid not null references users(id),
  signature_id            uuid not null,
  summary_diff_json       jsonb,
  activated_entities_json jsonb,
  notes                   text,
  approved_at             timestamptz not null default now()
);

create table if not exists unresolved_references (  -- CT-006: referência cruzada pendente
  id                    uuid primary key default gen_random_uuid(),
  source_document_id    uuid not null,
  source_version_id     uuid,
  referenced_code       text not null,
  relation_type         text not null check (relation_type in ('requires_record','related_procedure','references_manual')),
  status                text not null default 'open' check (status in ('open','resolved')),
  resolved_document_id uuid,
  created_at            timestamptz not null default now(),
  resolved_at           timestamptz,
  constraint unresolved_references_unique unique (source_document_id, referenced_code, relation_type)
);
create index if not exists unresolved_references_open_idx on unresolved_references (referenced_code) where status = 'open';

-- --------------------------------------------------------------------------
-- 8.2 Controle de Documentos e Lista Mestra
-- --------------------------------------------------------------------------
create table if not exists documents (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique check (code ~ '^(MAN|POP|RQ)-[0-9]{3}$'),
  doc_type           text not null check (doc_type in ('MAN','POP','RQ')),
  title              text not null,
  area               text,
  current_version_id  uuid,
  status             text not null default 'active' check (status in ('draft','active','archived')),
  responsible        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint documents_type_matches check (doc_type = split_part(code, '-', 1))
);

create table if not exists document_versions (   -- RN-002/RN-003: nunca excluídas
  id                      uuid primary key default gen_random_uuid(),
  document_id             uuid not null references documents(id),
  revision_code           text not null check (revision_code ~ '^R[0-9]{2,3}$'),
  status                  text not null default 'draft' check (status in ('draft','active','obsolete')),
  issue_date              date not null,
  expiry_date             date,
  source_upload_id        uuid references document_uploads(id),
  approval_signature_id   uuid,
  structured_steps_json   jsonb,
  structured_json         jsonb,
  file_path               text,
  original_filename       text,
  applicable_areas        text[] not null default '{}',
  responsible_roles       text[] not null default '{}',
  activated_at           timestamptz,
  obsoleted_at            timestamptz,
  obsoleted_by_version_id uuid references document_versions(id),
  created_at              timestamptz not null default now()
);
create unique index if not exists document_versions_one_active on document_versions (document_id) where status = 'active';
create unique index if not exists document_versions_revision_unique on document_versions (document_id, revision_code);

create table if not exists controlled_copies (   -- cópias controladas: rastreio e recolhimento
  id           uuid primary key default gen_random_uuid(),
  version_id   uuid not null references document_versions(id),
  copy_number  int not null check (copy_number > 0),
  location     text not null,
  holder       text not null,
  status       text not null default 'issued' check (status in ('issued','collect','collected')),
  issued_at    timestamptz not null default now(),
  collected_at timestamptz,
  constraint controlled_copies_number_unique unique (version_id, copy_number)
);

-- --------------------------------------------------------------------------
-- 8.2 Agenda de rotinas e obrigações sob demanda
-- --------------------------------------------------------------------------
create table if not exists routines (
  id                      uuid primary key default gen_random_uuid(),
  source_version_id       uuid references document_versions(id),
  title                   text not null,
  frequency_type          text not null check (frequency_type in ('daily_business','daily','weekly','biweekly','monthly','bimonthly','quarterly','semiannual','yearly','interval_days')),
  interval_days           int check (interval_days is null or interval_days >= 1),
  responsible_role        text,
  target_department       text,
  related_rq_codes        text[] not null default '{}',
  related_form_template_id uuid,
  exact_rule              text,                  -- regra literal extraída do documento (nunca inventada)
  start_at                date,
  is_active               boolean not null default true,
  created_at              timestamptz not null default now(),
  deactivated_at          timestamptz
);

create table if not exists routine_executions (  -- RN-004: geração em lote apenas para o futuro
  id                      uuid primary key default gen_random_uuid(),
  routine_id              uuid not null references routines(id),
  due_date                date not null,
  completed_at            timestamptz,
  executed_by             uuid references users(id),
  status                  text not null default 'pending' check (status in ('pending','done','overdue','skipped')),
  form_submission_id       uuid,
  evidence_attachment_id  uuid,
  reminded                boolean not null default false,
  notes                   text,
  source_version_id       uuid references document_versions(id),
  created_at              timestamptz not null default now(),
  constraint routine_executions_unique unique (routine_id, due_date)
);
create index if not exists routine_executions_due_idx on routine_executions (status, due_date);

create table if not exists event_triggers (
  id                       uuid primary key default gen_random_uuid(),
  source_version_id        uuid references document_versions(id),
  trigger_event            text not null,
  mandatory_action         text not null,
  regulatory_deadline_rule text,                -- preenchido só quando consta literalmente no documento
  responsible_role         text,
  related_rq_codes         text[] not null default '{}',
  related_form_template_id uuid,
  is_active                boolean not null default true,
  created_at               timestamptz not null default now()
);

create table if not exists event_occurrences (   -- registro de um evento disparador (admissão, quebra…)
  id                 uuid primary key default gen_random_uuid(),
  trigger_id         uuid not null references event_triggers(id),
  occurred_at       timestamptz not null default now(),
  occurred_by       uuid references users(id),
  form_submission_id uuid,
  status             text not null default 'open' check (status in ('open','done')),
  notes              text
);

-- --------------------------------------------------------------------------
-- 8.2 Formulários digitais dinâmicos (RQs) — renderizador + lançamento rápido
-- --------------------------------------------------------------------------
create table if not exists form_templates (
  id                   uuid primary key default gen_random_uuid(),
  document_id          uuid not null references documents(id),
  document_version_id  uuid references document_versions(id),
  name                 text not null,
  schema_json          jsonb not null,           -- campos/tipos/obrigatoriedade (CT-002)
  print_orientation    text not null default 'portrait' check (print_orientation in ('portrait','landscape')),
  rows_per_page        int,
  quick_mobile_mode    text not null default 'none' check (quick_mobile_mode in ('none','batch_grid','single_tap')),
  linked_equipment_ids uuid[] not null default '{}',
  grid_category        text,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now()
);
create unique index if not exists form_templates_one_active on form_templates (document_id) where is_active;

create table if not exists form_submissions (    -- bloqueado após assinatura (CT-012)
  id                    uuid primary key default gen_random_uuid(),
  form_template_id      uuid not null references form_templates(id),
  template_version      uuid references document_versions(id),
  submitted_by          uuid not null references users(id),
  equipment_id uuid,
  batch_id uuid,
  data_json             jsonb not null,
  status                text not null default 'draft' check (status in ('draft','signed','rectified')),
  signature_id          uuid,
  parent_submission_id  uuid references form_submissions(id),
  rectify_reason        text,
  submitted_at          timestamptz not null default now()
);
create index if not exists form_submissions_tpl_idx on form_submissions (form_template_id, submitted_at desc);

-- --------------------------------------------------------------------------
-- 8.2 Equipamentos: 1 linha por máquina, manutenções independentes, QR Code
-- --------------------------------------------------------------------------
create table if not exists equipment (
  id                   uuid primary key default gen_random_uuid(),
  tag_code             text not null unique,     -- OV.001, 3.P.001, MOD.001… (Seção 6.4.2)
  name                 text not null,
  category             text,
  brand_model          text,
  serial_number        text,
  department           text,
  status               text not null default 'Ativo' check (status in ('Ativo','Manutenção','Interditado','Inativo')),
  critical_params_json jsonb,                   -- ex.: MOD.001 {"temp_min_c":197,"temp_max_c":214}
  qr_token             text not null unique default replace(gen_random_uuid()::text, '-', ''),
  photo_path           text,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now()
);

create table if not exists equipment_maintenance_plans (  -- um plano por tipo; RN-005 recalcula só o plano executado
  id                    uuid primary key default gen_random_uuid(),
  equipment_id          uuid not null references equipment(id),
  maintenance_type      text not null check (maintenance_type in ('cleaning_daily','cleaning_weekly','oil_change_yearly','preventive','calibration','thermal_check','corrective')),
  interval_days         int check (interval_days is null or interval_days >= 1),
  is_applicable         boolean not null default true,
  acceptable_range_json jsonb,                  -- {"min":197,"max":214,"unit":"°C"}
  last_done_at          date,
  next_due_at           date,
  source_version_id    uuid references document_versions(id),
  created_at           timestamptz not null default now(),
  constraint equipment_plans_type_unique unique (equipment_id, maintenance_type)
);

create table if not exists equipment_maintenance_logs (   -- append-only, imutável (CT-009)
  id               uuid primary key default gen_random_uuid(),
  equipment_id     uuid not null references equipment(id),
  plan_id           uuid references equipment_maintenance_plans(id),
  maintenance_type text not null,
  executed_at      timestamptz not null default now(),
  executed_by      uuid not null references users(id),
  result_status    text not null default 'Dentro da faixa' check (result_status in ('Dentro da faixa','Fora da faixa','Concluído','Reprovado')),
  measured_value   numeric(12,3),
  unit             text,
  os_number        text,
  certificate_path text,
  notes            text,
  signature_id     uuid,
  created_at       timestamptz not null default now()
);
create index if not exists equipment_maintenance_logs_eq_idx on equipment_maintenance_logs (equipment_id, maintenance_type, executed_at desc);

-- --------------------------------------------------------------------------
-- 8.2 Produção, rastreabilidade de lote (DHR) e FEFO
-- --------------------------------------------------------------------------
create table if not exists production_batches (
  id                    uuid primary key default gen_random_uuid(),
  batch_code            text not null unique,
  product_name          text not null,
  erp_op_number         text,                    -- Decisão 3: importação de OPs do ERP SGC Litos
  planned_qty           numeric(12,2) not null default 0 check (planned_qty >= 0),
  produced_qty          numeric(12,2) not null default 0 check (produced_qty >= 0),
  status                text not null default 'em_producao' check (status in ('em_producao','liberado','bloqueado','encerrado')),
  inputs_json           jsonb not null default '[]'::jsonb,
  released_by           uuid references users(id),
  release_signature_id  uuid,   -- RN-008: liberação assinada
  produced_at           timestamptz,
  released_at           timestamptz,
  created_at            timestamptz not null default now()
);

create table if not exists input_lots (          -- insumos com validade (FEFO)
  id           uuid primary key default gen_random_uuid(),
  lot_code     text not null unique,
  supplier_id  uuid,
  input_name   text not null,
  received_at  date not null,
  expiry_date  date not null,
  qty          numeric(12,2) not null default 0 check (qty >= 0),
  unit         text,
  status       text not null default 'disponivel' check (status in ('disponivel','consumido','vencido','bloqueado')),
  created_at   timestamptz not null default now()
);

create table if not exists deliveries (          -- consumo de insumo em lote (FEFO; CT-015)
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references production_batches(id),
  input_lot_id  uuid not null references input_lots(id),
  qty           numeric(12,2) not null check (qty > 0),
  delivered_at  timestamptz not null default now(),
  delivered_by  uuid references users(id),
  blocked       boolean not null default false,  -- insumo vencido ou fora da ordem FEFO
  block_reason  text
);

-- --------------------------------------------------------------------------
-- 8.2 Fornecedores e compras (RN-009)
-- --------------------------------------------------------------------------
create table if not exists suppliers (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  cnpj                  text,
  supplied_item         text,
  criticality           text check (criticality in ('Alta','Média','Baixa')),
  license_name          text,
  license_expiry        date,
  qualification_status  text not null default 'Em qualificação' check (qualification_status in ('Qualificado','Em qualificação','Bloqueado')),
  annual_score          numeric(5,2) check (annual_score between 0 and 100),
  is_active             boolean not null default true,
  notes                 text,
  created_at            timestamptz not null default now()
);
create table if not exists supplier_evaluations (
  id           uuid primary key default gen_random_uuid(),
  supplier_id  uuid not null references suppliers(id),
  score        numeric(5,2) not null check (score between 0 and 100),
  date         date not null,
  notes        text,
  created_at   timestamptz not null default now()
);
create table if not exists receiving_inspections ( -- RF-028: reprovação abre NC automática
  id            uuid primary key default gen_random_uuid(),
  supplier_id   uuid not null references suppliers(id),
  input_lot_id  uuid references input_lots(id),
  date          date not null,
  result        text not null check (result in ('Aprovado','Reprovado')),
  notes         text,
  nc_id         uuid,
  created_at    timestamptz not null default now()
);

-- --------------------------------------------------------------------------
-- 8.2 Treinamentos e ciência de documentos (RF-029/030, RN-010)
-- --------------------------------------------------------------------------
create table if not exists trainings (
  id               uuid primary key default gen_random_uuid(),
  topic            text not null,
  training_type    text,
  instructor       text,
  scheduled_date   date,
  hours            text,
  participants     jsonb not null default '[]'::jsonb,  -- [{user_id, attended, signed, signature_id}]
  efficacy_result   text,
  created_at        timestamptz not null default now()
);
create table if not exists training_acknowledgments ( -- gerada automaticamente ao aprovar nova revisão
  id                   uuid primary key default gen_random_uuid(),
  document_version_id  uuid not null references document_versions(id),
  user_id              uuid not null references users(id),
  status               text not null default 'pending' check (status in ('pending','signed','cancelled')),
  due_date             date not null,
  acknowledged_at     timestamptz,
  signature_id         uuid,
  created_at           timestamptz not null default now()
);
create unique index if not exists training_acks_open_unique on training_acknowledgments (document_version_id, user_id) where status <> 'cancelled';

-- --------------------------------------------------------------------------
-- 8.2 Não conformidades, CAPA e Controle de Mudanças (RN-011)
-- --------------------------------------------------------------------------
create table if not exists non_conformities (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique,     -- ex.: NC-001/2026
  origin_type           text not null,
  description           text not null,
  severity              text not null check (severity in ('Baixa','Média','Alta','Crítica')),
  status                text not null default 'open' check (status in ('open','contained','investigating','action','executing','verifying','closed')),
  containment           text,
  root_cause            text,
  root_cause_method     text not null default '5 Porquês',
  action_plan           jsonb not null default '[]'::jsonb,
  efficacy_due_date     date,
  efficacy_verified_at  timestamptz,
  efficacy_evidence      text,
  equipment_id          uuid references equipment(id),
  batch_id              uuid references production_batches(id),
  complaint_id           uuid,
  audit_id              uuid,
  opened_by             uuid references users(id),
  opened_at             timestamptz not null default now(),
  closed_by             uuid references users(id),
  closed_at             timestamptz,
  notes                 text,
  created_at            timestamptz not null default now()
);
create table if not exists capas (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null unique,     -- ex.: CAPA-001
  nc_id                uuid not null references non_conformities(id),
  type                 text not null default 'corrective' check (type in ('corrective','preventive')),
  status               text not null default 'open' check (status in ('open','executing','verifying','closed')),
  actions              jsonb not null default '[]'::jsonb,  -- [{what,who,due,done,done_at}]
  efficacy_due_date    date,
  efficacy_verified_at timestamptz,
  efficacy_evidence    text,                    -- RN-011: obrigatória para encerrar (CT-016)
  closed_signature_id  uuid,
  created_at           timestamptz not null default now(),
  closed_at            timestamptz,
  constraint capas_efficacy_required check (status <> 'closed' or (efficacy_evidence is not null and efficacy_evidence <> ''))
);
create table if not exists change_controls (      -- aprovação do RT e da Diretoria (RF-034)
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null unique,
  title                text not null,
  description          text not null,
  change_type          text check (change_type in ('Produto','Processo','Material','Equipamento','Software','Documento crítico')),
  requester            text not null,
  request_date         date not null,
  status               text not null default 'pending_approval' check (status in ('pending_approval','approved','rejected','closed')),
  impact               jsonb not null default '{}'::jsonb,
  approvals            jsonb not null default '[]'::jsonb,  -- [{user_id, role, approved, at, signature_id}]
  actions              jsonb not null default '[]'::jsonb,
  created_by           uuid references users(id),
  close_signature_id   uuid,
  created_at           timestamptz not null default now(),
  closed_at            timestamptz
);

-- --------------------------------------------------------------------------
-- 8.2 Reclamações, tecnovigilância e recolhimento (RN-012)
-- --------------------------------------------------------------------------
create table if not exists complaints (
  id                     uuid primary key default gen_random_uuid(),
  code                   text not null unique,
  received_at            timestamptz not null default now(),
  channel                text,
  customer_info          text,
  product_name          text,
  batch_id               uuid references production_batches(id),
  batch_code             text,
  severity               text not null check (severity in ('Baixa','Média','Grave')),
  description            text not null,
  is_notivisa_reportable boolean not null default false,
  notivisa_deadline      date,                   -- calculada só com a regra configurada em settings (nunca inventada)
  notivisa_protocol      text not null default '',
  triage                 jsonb not null default '[]'::jsonb,
  recall_triggered       boolean not null default false,
  status                 text not null default 'received' check (status in ('received','triage','investigating','answered','recall','recall_done')),
  response               text,
  responded_at           timestamptz,
  attachments            jsonb not null default '[]'::jsonb,
  notes                  text
);

-- --------------------------------------------------------------------------
-- 8.2 Auditorias internas, FMEA, KPIs e Revisão Gerencial
-- --------------------------------------------------------------------------
create table if not exists audits (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique,
  title                 text not null,
  scope                 text,
  audited_area          text,
  auditor_id            uuid references users(id),
  planned_start          date,
  planned_end           date,
  checklist             jsonb not null default '[]'::jsonb,  -- [{requirement,status,evidence,evidence_ref}]
  status                text not null default 'planned' check (status in ('planned','in_progress','reported')),
  report_signed         uuid,
  independence_warning  text,                   -- auditor não audita o próprio setor
  notes                 text,
  created_at            timestamptz not null default now()
);
create table if not exists risk_assessments (   -- FMEA: RPN = S×O×D antes e depois
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  title       text not null,
  process     text,
  status      text not null default 'active',
  matrix_json jsonb not null default '[]'::jsonb,
  notes       text,
  created_at  timestamptz not null default now()
);
create table if not exists kpis (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,
  name             text not null,
  source           text not null check (source in ('automatic','ingested','manual')),
  target_value     numeric(14,4),
  unit             text not null default '%',
  measure_rule     text,
  frequency        text not null default 'monthly',
  auto_key         text,                         -- métrica automática (ex.: complaints_on_time)
  lower_is_better  boolean not null default false,
  source_rq_codes  text[] not null default '{}',
  source_version_id uuid references document_versions(id),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now()
);
create table if not exists kpi_measurements (
  id          uuid primary key default gen_random_uuid(),
  kpi_id      uuid not null references kpis(id),
  period      text not null,                    -- AAAA-MM
  value       numeric(14,4) not null,
  created_by  uuid references users(id),
  created_at  timestamptz not null default now(),
  constraint kpi_measurements_period_unique unique (kpi_id, period)
);
create table if not exists management_reviews (  -- RF-043: compilação automática + 2 assinaturas
  id         uuid primary key default gen_random_uuid(),
  period     text not null check (period ~ '^[0-9]{4}-[0-9]{2}$'),
  data       jsonb not null,                    -- {kpis, audits, ncs, capas, complaints, changes, suppliers, trainings}
  decisions  text not null default '',
  status     text not null default 'draft' check (status in ('draft','signed')),
  signatures jsonb not null default '[]'::jsonb,  -- [{user_id, role, at, signature_id}] — RT + Diretoria
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  constraint management_reviews_period_unique unique (period)
);

-- --------------------------------------------------------------------------
-- Assinatura eletrônica, trilha de auditoria (ALCOA+), notificações e apoio
-- --------------------------------------------------------------------------
create table if not exists electronic_signatures ( -- append-only; prova criptográfica (RF-007)
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users(id),
  user_full_name  text not null,
  user_role       text not null,
  user_role_name  text,
  user_registry   text,
  meaning         text not null,                -- significado legal da assinatura
  auth_method     text not null check (auth_method in ('password','pin')),
  target_entity   text not null,
  target_id       uuid not null,
  content_sha256  text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  signed_at       timestamptz not null default now(),
  sp_signed_at    timestamptz,
  ip_address      text
);
create index if not exists electronic_signatures_target_idx on electronic_signatures (target_entity, target_id, signed_at desc);

create table if not exists audit_logs (          -- append-only: UPDATE e DELETE bloqueados por gatilho
  seq           bigint generated always as identity primary key,
  id            uuid not null default gen_random_uuid() unique,
  actor_user_id uuid references users(id),
  actor_name    text,
  actor_role    text,
  action        text not null,                  -- create/update/approve/reject/esign/esign.failed/access.denied/export/…
  entity_name   text not null,
  entity_id     uuid,
  before_json   jsonb,
  after_json    jsonb,
  reason        text,
  ip_address    text,
  created_at    timestamptz not null default now()
);
create index if not exists audit_logs_entity_idx on audit_logs (entity_name, entity_id, seq desc);
create index if not exists audit_logs_actor_idx on audit_logs (actor_user_id, created_at desc);

create table if not exists notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id),
  title      text not null,
  body       text,
  severity   text not null default 'info' check (severity in ('info','warn','critical')),
  link       text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, read_at, created_at desc);

create table if not exists email_outbox (          -- Decisão 1: canal e-mail (SMTP/Resend) enviado por worker
  id         uuid primary key default gen_random_uuid(),
  to_email   text not null,
  subject    text not null,
  body       text not null,
  status     text not null default 'queued_local' check (status in ('queued_local','queued','sent','failed')),
  attempts   int not null default 0,
  sent_at    timestamptz,
  error      text,
  created_at timestamptz not null default now()
);

create table if not exists ai_usage (             -- 5.8: controle de consumo mensal de tokens
  id            uuid primary key default gen_random_uuid(),
  month         text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  provider      text not null,
  model         text not null,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  documents     int not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists ai_usage_month_idx on ai_usage (month);

create table if not exists temp_access (          -- acesso temporário de auditor, com validade (CT-046)
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,
  name         text not null,
  registry     text,
  expires_at   timestamptz not null,
  active       boolean not null default true,
  created_by   uuid references users(id),
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);

create table if not exists attachments (
  id           uuid primary key default gen_random_uuid(),
  owner_entity text not null,
  owner_id     uuid not null,
  file_name    text not null,
  mime_type    text not null,
  size_bytes   bigint not null,
  storage_path text not null,
  sha256_hash  text,
  uploaded_by  uuid references users(id),
  created_at   timestamptz not null default now()
);
create index if not exists attachments_owner_idx on attachments (owner_entity, owner_id);

create table if not exists comments (
  id         uuid primary key default gen_random_uuid(),
  entity     text not null,
  entity_id  uuid not null,
  author_id  uuid references users(id),
  body       text not null,
  created_at timestamptz not null default now()
);
create index if not exists comments_entity_idx on comments (entity, entity_id);

-- --------------------------------------------------------------------------
-- Vínculos de chave estrangeira que dependem de tabelas criadas depois
-- --------------------------------------------------------------------------
alter table documents         add constraint documents_current_version_fk foreign key (current_version_id) references document_versions(id);
alter table document_versions add constraint document_versions_obsoleted_by_fk foreign key (obsoleted_by_version_id) references document_versions(id);
alter table extraction_jobs add constraint extraction_jobs_existing_document_id_fk foreign key (existing_document_id) references documents(id);
alter table extraction_jobs add constraint extraction_jobs_previous_version_id_fk foreign key (previous_version_id) references document_versions(id);
alter table extraction_approvals add constraint extraction_approvals_signature_id_fk foreign key (signature_id) references electronic_signatures(id);
alter table unresolved_references add constraint unresolved_references_source_document_id_fk foreign key (source_document_id) references documents(id);
alter table unresolved_references add constraint unresolved_references_source_version_id_fk foreign key (source_version_id) references document_versions(id);
alter table document_versions add constraint document_versions_approval_signature_id_fk foreign key (approval_signature_id) references electronic_signatures(id);
alter table routines add constraint routines_related_form_template_id_fk foreign key (related_form_template_id) references form_templates(id);
alter table routine_executions add constraint routine_executions_form_submission_id_fk foreign key (form_submission_id) references form_submissions(id);
alter table event_triggers add constraint event_triggers_related_form_template_id_fk foreign key (related_form_template_id) references form_templates(id);
alter table event_occurrences add constraint event_occurrences_form_submission_id_fk foreign key (form_submission_id) references form_submissions(id);
alter table form_submissions add constraint form_submissions_signature_id_fk foreign key (signature_id) references electronic_signatures(id);
alter table equipment_maintenance_logs add constraint equipment_maintenance_logs_signature_id_fk foreign key (signature_id) references electronic_signatures(id);
alter table production_batches add constraint production_batches_release_signature_id_fk foreign key (release_signature_id) references electronic_signatures(id);
alter table input_lots add constraint input_lots_supplier_id_fk foreign key (supplier_id) references suppliers(id);
alter table receiving_inspections add constraint receiving_inspections_nc_id_fk foreign key (nc_id) references non_conformities(id);
alter table training_acknowledgments add constraint training_acknowledgments_signature_id_fk foreign key (signature_id) references electronic_signatures(id);
alter table non_conformities add constraint non_conformities_complaint_id_fk foreign key (complaint_id) references complaints(id);
alter table non_conformities add constraint non_conformities_audit_id_fk foreign key (audit_id) references audits(id);
alter table capas add constraint capas_closed_signature_id_fk foreign key (closed_signature_id) references electronic_signatures(id);
alter table change_controls add constraint change_controls_close_signature_id_fk foreign key (close_signature_id) references electronic_signatures(id);
alter table audits add constraint audits_report_signed_fk foreign key (report_signed) references electronic_signatures(id);
alter table routine_executions add constraint routine_executions_attachment_fk foreign key (evidence_attachment_id) references attachments(id);

-- Updated_at automático
create or replace function app.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger users_touch before update on users for each row execute function app.touch_updated_at();
create trigger roles_touch before update on roles for each row execute function app.touch_updated_at();
create trigger settings_touch before update on settings for each row execute function app.touch_updated_at();
create trigger documents_touch before update on documents for each row execute function app.touch_updated_at();


-- --------------------------------------------------------------------------
-- Funções de permissão (dependem de users e roles já existirem)
-- --------------------------------------------------------------------------
-- Papel (perfil RBAC) do usuário da sessão. SECURITY DEFINER + row_security=off
-- para não sofrer recursão com as políticas de users.
create or replace function app.current_role() returns text
language sql stable security definer set row_security = off as $$
  select u.role_key from users u where u.id = app.current_user_id() and u.is_active
$$;

-- app.has_perm('modulo','letra') — letra em V,C,E,A,X,R (matriz da Seção 3.1).
create or replace function app.has_perm(p_module text, p_letter text) returns boolean
language sql stable security definer set row_security = off as $$
  select exists (
    select 1 from users u join roles r on r.key = u.role_key
    where u.id = app.current_user_id() and u.is_active
      and position(p_letter in coalesce(r.permissions ->> p_module, '')) > 0
  )
$$;

alter table unresolved_references add constraint unresolved_references_resolved_document_id_fk foreign key (resolved_document_id) references documents(id);
alter table form_submissions add constraint form_submissions_equipment_id_fk foreign key (equipment_id) references equipment(id);
alter table form_submissions add constraint form_submissions_batch_id_fk foreign key (batch_id) references production_batches(id);
commit;
