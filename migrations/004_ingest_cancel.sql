-- ============================================================================
-- 004 — Exclusão lógica da fila de ingestão (RN-003 / CT-013)
-- Para bancos JÁ existentes: instalações novas já recebem tudo em 001_schema.sql.
-- Reexecutável (idempotente). Não há DELETE físico: cancelar = status 'cancelled'
-- em extraction_jobs/document_uploads + auditoria; itens extraídos, aprovações,
-- consumo de tokens e trilha permanecem. O hash SHA-256 só é único entre envios
-- vivos, permitindo reenviar o mesmo arquivo depois de excluí-lo da fila.
-- ============================================================================
begin;

alter table document_uploads add column if not exists cancelled_at  timestamptz;
alter table document_uploads add column if not exists cancelled_by  uuid references users(id);
alter table document_uploads add column if not exists cancel_reason text;
alter table extraction_jobs  add column if not exists cancelled_at  timestamptz;
alter table extraction_jobs  add column if not exists cancelled_by  uuid references users(id);
alter table extraction_jobs  add column if not exists cancel_reason text;

-- document_uploads: libera status 'cancelled' e troca o UNIQUE do hash por índice único parcial
alter table document_uploads drop constraint if exists document_uploads_upload_status_check;
alter table document_uploads add constraint document_uploads_upload_status_check
  check (upload_status in ('queued','processing','ready_review','approved','failed','cancelled'));
alter table document_uploads drop constraint if exists document_uploads_sha256_hash_key;
create unique index if not exists document_uploads_sha256_live_unique
  on document_uploads (sha256_hash) where upload_status <> 'cancelled';

-- extraction_jobs: libera status 'cancelled'
alter table extraction_jobs drop constraint if exists extraction_jobs_status_check;
alter table extraction_jobs add constraint extraction_jobs_status_check
  check (status in ('queued','processing','ready_review','failed','approved','cancelled'));

commit;
