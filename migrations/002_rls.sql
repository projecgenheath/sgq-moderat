-- ============================================================================
--  SGQ MODERAT — 002_rls.sql — Migração 2/3: Row Level Security, trilha de
--  auditoria automática (ALCOA+), tabelas append-only e proibição de DELETE
--  físico em tabelas reguladas (CT-013). Executar após 001_schema.sql.
--  Modelo: cada política consulta app.has_perm(módulo, letra), que lê a matriz
--  de permissões da Seção 3.1 armazenada em roles.permissions (JSONB).
--  "anon" não recebe acesso algum; "authenticated" só opera dentro do perfil.
-- ============================================================================
begin;

-- Papéis de aplicação (existem por padrão no Supabase; criados aqui se faltarem)
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon noinherit nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated noinherit nologin; end if;
end $$;

-- Toda tabela com RLS habilitado
alter table roles enable row level security;
alter table users enable row level security;
alter table user_roles enable row level security;
alter table settings enable row level security;
alter table document_uploads enable row level security;
alter table extraction_jobs enable row level security;
alter table extracted_items enable row level security;
alter table extraction_approvals enable row level security;
alter table unresolved_references enable row level security;
alter table documents enable row level security;
alter table document_versions enable row level security;
alter table controlled_copies enable row level security;
alter table routines enable row level security;
alter table routine_executions enable row level security;
alter table event_triggers enable row level security;
alter table event_occurrences enable row level security;
alter table form_templates enable row level security;
alter table form_submissions enable row level security;
alter table equipment enable row level security;
alter table equipment_maintenance_plans enable row level security;
alter table equipment_maintenance_logs enable row level security;
alter table production_batches enable row level security;
alter table input_lots enable row level security;
alter table deliveries enable row level security;
alter table suppliers enable row level security;
alter table supplier_evaluations enable row level security;
alter table receiving_inspections enable row level security;
alter table trainings enable row level security;
alter table training_acknowledgments enable row level security;
alter table non_conformities enable row level security;
alter table capas enable row level security;
alter table change_controls enable row level security;
alter table complaints enable row level security;
alter table audits enable row level security;
alter table risk_assessments enable row level security;
alter table kpis enable row level security;
alter table kpi_measurements enable row level security;
alter table management_reviews enable row level security;
alter table electronic_signatures enable row level security;
alter table audit_logs enable row level security;
alter table notifications enable row level security;
alter table email_outbox enable row level security;
alter table ai_usage enable row level security;
alter table temp_access enable row level security;
alter table attachments enable row level security;
alter table comments enable row level security;

-- --------------------------------------------------------------------------
-- 1) Políticas padrão: leitura ampla (matriz concede V a todos os módulos),
--    escrita conforme C/E, nenhuma política de DELETE (RLS nega por padrão).
-- --------------------------------------------------------------------------

create policy document_uploads_sel on document_uploads for select to authenticated using (true);
create policy document_uploads_ins on document_uploads for insert to authenticated with check (app.has_perm('ingestao','C'));
create policy document_uploads_upd on document_uploads for update to authenticated using ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A'))) with check ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A')));

create policy extraction_jobs_sel on extraction_jobs for select to authenticated using (true);
create policy extraction_jobs_ins on extraction_jobs for insert to authenticated with check (app.has_perm('ingestao','C'));
create policy extraction_jobs_upd on extraction_jobs for update to authenticated using ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A'))) with check ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A')));

create policy extracted_items_sel on extracted_items for select to authenticated using (true);
create policy extracted_items_ins on extracted_items for insert to authenticated with check (app.has_perm('ingestao','C'));
create policy extracted_items_upd on extracted_items for update to authenticated using ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A'))) with check ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A')));

create policy unresolved_references_sel on unresolved_references for select to authenticated using (true);
create policy unresolved_references_ins on unresolved_references for insert to authenticated with check (app.has_perm('ingestao','C'));
create policy unresolved_references_upd on unresolved_references for update to authenticated using ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A'))) with check ((app.has_perm('ingestao','E') or app.has_perm('ingestao','A')));

create policy documents_ins on documents for insert to authenticated with check (app.has_perm('documentos','C'));

create policy document_versions_upd on document_versions for update to authenticated using ((app.has_perm('documentos','E') or app.has_perm('documentos','A'))) with check ((app.has_perm('documentos','E') or app.has_perm('documentos','A')));

create policy controlled_copies_sel on controlled_copies for select to authenticated using (true);
create policy controlled_copies_ins on controlled_copies for insert to authenticated with check (app.has_perm('documentos','C'));
create policy controlled_copies_upd on controlled_copies for update to authenticated using ((app.has_perm('documentos','E') or app.has_perm('documentos','A'))) with check ((app.has_perm('documentos','E') or app.has_perm('documentos','A')));

create policy routines_sel on routines for select to authenticated using (true);
create policy routines_ins on routines for insert to authenticated with check (app.has_perm('agenda','C'));
create policy routines_upd on routines for update to authenticated using ((app.has_perm('agenda','E') or app.has_perm('agenda','A'))) with check ((app.has_perm('agenda','E') or app.has_perm('agenda','A')));

create policy event_triggers_sel on event_triggers for select to authenticated using (true);
create policy event_triggers_ins on event_triggers for insert to authenticated with check (app.has_perm('agenda','C'));
create policy event_triggers_upd on event_triggers for update to authenticated using ((app.has_perm('agenda','E') or app.has_perm('agenda','A'))) with check ((app.has_perm('agenda','E') or app.has_perm('agenda','A')));

create policy form_templates_sel on form_templates for select to authenticated using (true);
create policy form_templates_ins on form_templates for insert to authenticated with check (app.has_perm('formularios','C'));
create policy form_templates_upd on form_templates for update to authenticated using ((app.has_perm('formularios','E') or app.has_perm('formularios','A'))) with check ((app.has_perm('formularios','E') or app.has_perm('formularios','A')));

create policy equipment_sel on equipment for select to authenticated using (true);
create policy equipment_ins on equipment for insert to authenticated with check (app.has_perm('equipamentos','C'));
create policy equipment_upd on equipment for update to authenticated using ((app.has_perm('equipamentos','E') or app.has_perm('equipamentos','A'))) with check ((app.has_perm('equipamentos','E') or app.has_perm('equipamentos','A')));

create policy equipment_maintenance_plans_sel on equipment_maintenance_plans for select to authenticated using (true);
create policy equipment_maintenance_plans_ins on equipment_maintenance_plans for insert to authenticated with check (app.has_perm('equipamentos','C'));
create policy equipment_maintenance_plans_upd on equipment_maintenance_plans for update to authenticated using ((app.has_perm('equipamentos','E') or app.has_perm('equipamentos','A'))) with check ((app.has_perm('equipamentos','E') or app.has_perm('equipamentos','A')));

create policy production_batches_sel on production_batches for select to authenticated using (true);
create policy production_batches_ins on production_batches for insert to authenticated with check (app.has_perm('producao','C'));
create policy production_batches_upd on production_batches for update to authenticated using ((app.has_perm('producao','E') or app.has_perm('producao','A'))) with check ((app.has_perm('producao','E') or app.has_perm('producao','A')));

create policy input_lots_sel on input_lots for select to authenticated using (true);
create policy input_lots_ins on input_lots for insert to authenticated with check (app.has_perm('producao','C'));
create policy input_lots_upd on input_lots for update to authenticated using ((app.has_perm('producao','E') or app.has_perm('producao','A'))) with check ((app.has_perm('producao','E') or app.has_perm('producao','A')));


create policy suppliers_sel on suppliers for select to authenticated using (true);
create policy suppliers_ins on suppliers for insert to authenticated with check (app.has_perm('fornecedores','C'));
create policy suppliers_upd on suppliers for update to authenticated using ((app.has_perm('fornecedores','E') or app.has_perm('fornecedores','A'))) with check ((app.has_perm('fornecedores','E') or app.has_perm('fornecedores','A')));

create policy supplier_evaluations_sel on supplier_evaluations for select to authenticated using (true);
create policy supplier_evaluations_ins on supplier_evaluations for insert to authenticated with check (app.has_perm('fornecedores','C'));
create policy supplier_evaluations_upd on supplier_evaluations for update to authenticated using ((app.has_perm('fornecedores','E') or app.has_perm('fornecedores','A'))) with check ((app.has_perm('fornecedores','E') or app.has_perm('fornecedores','A')));

create policy receiving_inspections_sel on receiving_inspections for select to authenticated using (true);
create policy receiving_inspections_ins on receiving_inspections for insert to authenticated with check (app.has_perm('fornecedores','C'));
create policy receiving_inspections_upd on receiving_inspections for update to authenticated using ((app.has_perm('fornecedores','E') or app.has_perm('fornecedores','A'))) with check ((app.has_perm('fornecedores','E') or app.has_perm('fornecedores','A')));

create policy trainings_sel on trainings for select to authenticated using (true);
create policy trainings_ins on trainings for insert to authenticated with check (app.has_perm('treinamentos','C'));
create policy trainings_upd on trainings for update to authenticated using ((app.has_perm('treinamentos','E') or app.has_perm('treinamentos','A'))) with check ((app.has_perm('treinamentos','E') or app.has_perm('treinamentos','A')));

create policy non_conformities_sel on non_conformities for select to authenticated using (true);
create policy non_conformities_ins on non_conformities for insert to authenticated with check (app.has_perm('nc_capa','C'));
create policy non_conformities_upd on non_conformities for update to authenticated using ((app.has_perm('nc_capa','E') or app.has_perm('nc_capa','A'))) with check ((app.has_perm('nc_capa','E') or app.has_perm('nc_capa','A')));

create policy capas_sel on capas for select to authenticated using (true);
create policy capas_ins on capas for insert to authenticated with check (app.has_perm('nc_capa','C'));
create policy capas_upd on capas for update to authenticated using ((app.has_perm('nc_capa','E') or app.has_perm('nc_capa','A'))) with check ((app.has_perm('nc_capa','E') or app.has_perm('nc_capa','A')));

create policy change_controls_sel on change_controls for select to authenticated using (true);
create policy change_controls_ins on change_controls for insert to authenticated with check (app.has_perm('nc_capa','C'));
create policy change_controls_upd on change_controls for update to authenticated using ((app.has_perm('nc_capa','E') or app.has_perm('nc_capa','A'))) with check ((app.has_perm('nc_capa','E') or app.has_perm('nc_capa','A')));

create policy complaints_sel on complaints for select to authenticated using (true);
create policy complaints_ins on complaints for insert to authenticated with check (app.has_perm('reclamacoes','C'));
create policy complaints_upd on complaints for update to authenticated using ((app.has_perm('reclamacoes','E') or app.has_perm('reclamacoes','A'))) with check ((app.has_perm('reclamacoes','E') or app.has_perm('reclamacoes','A')));

create policy audits_sel on audits for select to authenticated using (true);
create policy audits_ins on audits for insert to authenticated with check (app.has_perm('auditorias','C'));
create policy audits_upd on audits for update to authenticated using ((app.has_perm('auditorias','E') or app.has_perm('auditorias','A'))) with check ((app.has_perm('auditorias','E') or app.has_perm('auditorias','A')));

create policy risk_assessments_sel on risk_assessments for select to authenticated using (true);
create policy risk_assessments_ins on risk_assessments for insert to authenticated with check (app.has_perm('auditorias','C'));
create policy risk_assessments_upd on risk_assessments for update to authenticated using ((app.has_perm('auditorias','E') or app.has_perm('auditorias','A'))) with check ((app.has_perm('auditorias','E') or app.has_perm('auditorias','A')));

create policy kpis_sel on kpis for select to authenticated using (true);
create policy kpis_ins on kpis for insert to authenticated with check (app.has_perm('kpis','C'));
create policy kpis_upd on kpis for update to authenticated using ((app.has_perm('kpis','E') or app.has_perm('kpis','A'))) with check ((app.has_perm('kpis','E') or app.has_perm('kpis','A')));

create policy kpi_measurements_sel on kpi_measurements for select to authenticated using (true);
create policy kpi_measurements_ins on kpi_measurements for insert to authenticated with check (app.has_perm('kpis','C'));
create policy kpi_measurements_upd on kpi_measurements for update to authenticated using ((app.has_perm('kpis','E') or app.has_perm('kpis','A'))) with check ((app.has_perm('kpis','E') or app.has_perm('kpis','A')));

create policy management_reviews_sel on management_reviews for select to authenticated using (true);
create policy management_reviews_ins on management_reviews for insert to authenticated with check (app.has_perm('kpis','C'));
create policy management_reviews_upd on management_reviews for update to authenticated using ((app.has_perm('kpis','E') or app.has_perm('kpis','A'))) with check ((app.has_perm('kpis','E') or app.has_perm('kpis','A')));

-- Documentos: Operador/Auditor/Líder enxergam somente as revisões vigentes
drop policy if exists documents_sel on documents;
create policy documents_sel on documents for select to authenticated
  using (status = 'active' or app.current_role() in ('RT','DIRETORIA','GQ'));
drop policy if exists document_versions_sel on document_versions;
create policy document_versions_sel on document_versions for select to authenticated
  using (status = 'active' or app.current_role() in ('RT','DIRETORIA','GQ'));
-- Documentos são arquivados logicamente (X), nunca excluídos: update exige C/E e mantém o código
drop policy if exists documents_upd on documents;
create policy documents_upd on documents for update to authenticated
  using ((app.has_perm('documentos','E') or app.has_perm('documentos','A'))) with check ((app.has_perm('documentos','E') or app.has_perm('documentos','A')));

-- Revisões: só mudança de status (ativação/obsolescência) pelo fluxo de aprovação
create policy document_versions_ins on document_versions for insert to authenticated
  with check (app.has_perm('documentos','C') and status <> 'active' or app.has_perm('documentos','A'));

-- Aprovação de ingestão: ato formal do RT (A), nunca alterado nem excluído
create policy extraction_approvals_sel on extraction_approvals for select to authenticated using (true);
create policy extraction_approvals_ins on extraction_approvals for insert to authenticated
  with check (app.has_perm('ingestao','A') and approved_by = app.current_user_id());

-- Registros de rotina, formulários, manutenção e entregas: inserção do próprio usuário

create policy routine_executions_sel on routine_executions for select to authenticated using (true);
create policy form_submissions_sel on form_submissions for select to authenticated using (true);
create policy equipment_maintenance_logs_sel on equipment_maintenance_logs for select to authenticated using (true);
create policy deliveries_sel on deliveries for select to authenticated using (true);
create policy event_occurrences_sel on event_occurrences for select to authenticated using (true);
create policy routine_executions_ins on routine_executions for insert to authenticated with check (app.has_perm('agenda','E') or (app.has_perm('agenda','C') and executed_by = app.current_user_id()));
create policy routine_executions_upd on routine_executions for update to authenticated using ((app.has_perm('agenda','E') or app.has_perm('agenda','A')) or (app.has_perm('agenda','C') and executed_by = app.current_user_id())) with check ((app.has_perm('agenda','E') or app.has_perm('agenda','A')) or (app.has_perm('agenda','C') and executed_by = app.current_user_id()));
create policy form_submissions_ins on form_submissions for insert to authenticated with check (app.has_perm('formularios','C') and submitted_by = app.current_user_id());
-- Edição só em rascunho; linha assinada apenas recebe a marcação 'rectified' (gatilho form_submissions_guard protege o conteúdo)
create policy form_submissions_upd on form_submissions for update to authenticated
  using ((status = 'draft' or status = 'signed') and ((app.has_perm('formularios','E') or app.has_perm('formularios','A')) or submitted_by = app.current_user_id()))
  with check (status in ('draft','signed','rectified') and ((app.has_perm('formularios','E') or app.has_perm('formularios','A')) or submitted_by = app.current_user_id()));
create policy equipment_maintenance_logs_ins on equipment_maintenance_logs for insert to authenticated with check (app.has_perm('equipamentos','C') and executed_by = app.current_user_id());
create policy equipment_maintenance_logs_upd on equipment_maintenance_logs for update to authenticated using (false) with check (false);
create policy deliveries_ins on deliveries for insert to authenticated with check (app.has_perm('producao','E') or (app.has_perm('producao','C') and delivered_by = app.current_user_id()));
create policy deliveries_upd on deliveries for update to authenticated using ((app.has_perm('producao','E') or app.has_perm('producao','A')) or (app.has_perm('producao','C') and delivered_by = app.current_user_id())) with check ((app.has_perm('producao','E') or app.has_perm('producao','A')) or (app.has_perm('producao','C') and delivered_by = app.current_user_id()));
create policy event_occurrences_ins on event_occurrences for insert to authenticated with check (app.has_perm('agenda','C'));
create policy event_occurrences_upd on event_occurrences for update to authenticated using ((app.has_perm('agenda','E') or app.has_perm('agenda','A')) or occurred_by = app.current_user_id()) with check ((app.has_perm('agenda','E') or app.has_perm('agenda','A')) or occurred_by = app.current_user_id());

-- Ciência de documento: o próprio colaborador assina a si (A "ciência" do Operador)
create policy training_acknowledgments_sel on training_acknowledgments for select to authenticated using (true);
create policy training_acknowledgments_ins on training_acknowledgments for insert to authenticated with check (app.has_perm('treinamentos','C'));
create policy training_acknowledgments_upd on training_acknowledgments for update to authenticated
  using (app.has_perm('treinamentos','E') or (app.has_perm('treinamentos','A') and user_id = app.current_user_id()))
  with check (app.has_perm('treinamentos','E') or (app.has_perm('treinamentos','A') and user_id = app.current_user_id()));

-- Perfis, usuários e configurações (módulo Admin: exclusivo do RT)
create policy roles_sel on roles for select to authenticated using (true);
create policy roles_ins on roles for insert to authenticated with check (app.has_perm('admin','C'));
create policy roles_upd on roles for update to authenticated using (app.has_perm('admin','E')) with check (app.has_perm('admin','E'));

create policy users_sel on users for select to authenticated using (id = app.current_user_id() or app.has_perm('admin','V'));
create policy users_ins on users for insert to authenticated with check (app.has_perm('admin','C'));
create policy users_upd on users for update to authenticated
  using (id = app.current_user_id() or (app.has_perm('admin','E') or app.has_perm('admin','A')))
  with check (id = app.current_user_id() or (app.has_perm('admin','E') or app.has_perm('admin','A')));  -- gatilho users_guard protege campos sensíveis

create policy user_roles_sel on user_roles for select to authenticated using (app.has_perm('admin','V'));
create policy user_roles_ins on user_roles for insert to authenticated with check (app.has_perm('admin','C'));
create policy user_roles_upd on user_roles for update to authenticated using (app.has_perm('admin','E')) with check (app.has_perm('admin','E'));

create policy settings_sel on settings for select to authenticated using (true);
create policy settings_upd on settings for update to authenticated using (app.has_perm('admin','E')) with check (app.has_perm('admin','E'));

create policy email_outbox_sel on email_outbox for select to authenticated using (app.has_perm('admin','V'));
create policy ai_usage_sel on ai_usage for select to authenticated using (app.has_perm('admin','V'));
create policy ai_usage_ins on ai_usage for insert to authenticated with check (app.has_perm('admin','C'));
create policy temp_access_sel on temp_access for select to authenticated using (app.has_perm('admin','V'));
create policy temp_access_ins on temp_access for insert to authenticated with check (app.has_perm('admin','C'));
create policy temp_access_upd on temp_access for update to authenticated using (app.has_perm('admin','E')) with check (app.has_perm('admin','E'));
create policy audit_logs_sel on audit_logs for select to authenticated using (true);   -- trilha visível (V do módulo Dossiê/Trilha); inserção só por gatilho

-- Arquivos e comentários
create policy attachments_sel on attachments for select to authenticated using (true);
create policy attachments_ins on attachments for insert to authenticated with check (uploaded_by = app.current_user_id());
create policy comments_sel on comments for select to authenticated using (true);
create policy comments_ins on comments for insert to authenticated with check (author_id = app.current_user_id());
create policy comments_upd on comments for update to authenticated using (author_id = app.current_user_id()) with check (author_id = app.current_user_id());

create policy notifications_sel on notifications for select to authenticated using (user_id = app.current_user_id());
create policy notifications_ins on notifications for insert to authenticated with check (user_id = app.current_user_id());
create policy notifications_upd on notifications for update to authenticated using (user_id = app.current_user_id()) with check (user_id = app.current_user_id());

-- Assinatura eletrônica: qualquer perfil com permissão de assinar registra a própria assinatura
create policy electronic_signatures_sel on electronic_signatures for select to authenticated using (true);
create policy electronic_signatures_ins on electronic_signatures for insert to authenticated with check (user_id = app.current_user_id());

-- --------------------------------------------------------------------------
-- 2) Gatilhos de proteção (ALCOA+): tabelas append-only e imutabilidade
-- --------------------------------------------------------------------------
create or replace function app.block_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Tabela % é append-only: operação % não permitida (ALCOA+)', tg_table_name, tg_op;
end $$;

create or replace function app.block_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Exclusão física não permitida em % (RN-003): use arquivamento/inativação lógica', tg_table_name;
end $$;

create trigger audit_logs_immutable before update or delete on audit_logs for each row execute function app.block_mutation();
create trigger electronic_signatures_immutable before update or delete on electronic_signatures for each row execute function app.block_mutation();
create trigger equipment_maintenance_logs_immutable before update or delete on equipment_maintenance_logs for each row execute function app.block_mutation();
create trigger extraction_approvals_immutable before update or delete on extraction_approvals for each row execute function app.block_mutation();

create trigger roles_no_delete before delete on roles for each row execute function app.block_delete();
create trigger users_no_delete before delete on users for each row execute function app.block_delete();
create trigger user_roles_no_delete before delete on user_roles for each row execute function app.block_delete();
create trigger settings_no_delete before delete on settings for each row execute function app.block_delete();
create trigger document_uploads_no_delete before delete on document_uploads for each row execute function app.block_delete();
create trigger extraction_jobs_no_delete before delete on extraction_jobs for each row execute function app.block_delete();
create trigger extracted_items_no_delete before delete on extracted_items for each row execute function app.block_delete();
create trigger extraction_approvals_no_delete before delete on extraction_approvals for each row execute function app.block_delete();
create trigger unresolved_references_no_delete before delete on unresolved_references for each row execute function app.block_delete();
create trigger documents_no_delete before delete on documents for each row execute function app.block_delete();
create trigger document_versions_no_delete before delete on document_versions for each row execute function app.block_delete();
create trigger controlled_copies_no_delete before delete on controlled_copies for each row execute function app.block_delete();
create trigger routines_no_delete before delete on routines for each row execute function app.block_delete();
create trigger routine_executions_no_delete before delete on routine_executions for each row execute function app.block_delete();
create trigger event_triggers_no_delete before delete on event_triggers for each row execute function app.block_delete();
create trigger event_occurrences_no_delete before delete on event_occurrences for each row execute function app.block_delete();
create trigger form_templates_no_delete before delete on form_templates for each row execute function app.block_delete();
create trigger form_submissions_no_delete before delete on form_submissions for each row execute function app.block_delete();
create trigger equipment_no_delete before delete on equipment for each row execute function app.block_delete();
create trigger equipment_maintenance_plans_no_delete before delete on equipment_maintenance_plans for each row execute function app.block_delete();
create trigger equipment_maintenance_logs_no_delete before delete on equipment_maintenance_logs for each row execute function app.block_delete();
create trigger production_batches_no_delete before delete on production_batches for each row execute function app.block_delete();
create trigger input_lots_no_delete before delete on input_lots for each row execute function app.block_delete();
create trigger deliveries_no_delete before delete on deliveries for each row execute function app.block_delete();
create trigger suppliers_no_delete before delete on suppliers for each row execute function app.block_delete();
create trigger supplier_evaluations_no_delete before delete on supplier_evaluations for each row execute function app.block_delete();
create trigger receiving_inspections_no_delete before delete on receiving_inspections for each row execute function app.block_delete();
create trigger trainings_no_delete before delete on trainings for each row execute function app.block_delete();
create trigger training_acknowledgments_no_delete before delete on training_acknowledgments for each row execute function app.block_delete();
create trigger non_conformities_no_delete before delete on non_conformities for each row execute function app.block_delete();
create trigger capas_no_delete before delete on capas for each row execute function app.block_delete();
create trigger change_controls_no_delete before delete on change_controls for each row execute function app.block_delete();
create trigger complaints_no_delete before delete on complaints for each row execute function app.block_delete();
create trigger audits_no_delete before delete on audits for each row execute function app.block_delete();
create trigger risk_assessments_no_delete before delete on risk_assessments for each row execute function app.block_delete();
create trigger kpis_no_delete before delete on kpis for each row execute function app.block_delete();
create trigger kpi_measurements_no_delete before delete on kpi_measurements for each row execute function app.block_delete();
create trigger management_reviews_no_delete before delete on management_reviews for each row execute function app.block_delete();
create trigger electronic_signatures_no_delete before delete on electronic_signatures for each row execute function app.block_delete();
create trigger audit_logs_no_delete before delete on audit_logs for each row execute function app.block_delete();
create trigger ai_usage_no_delete before delete on ai_usage for each row execute function app.block_delete();
create trigger temp_access_no_delete before delete on temp_access for each row execute function app.block_delete();
create trigger attachments_no_delete before delete on attachments for each row execute function app.block_delete();

-- Registros de RQ: após assinados, só recebem marcação de "substituído por retificação" (CT-012)
create or replace function app.form_submissions_guard() returns trigger language plpgsql as $$
begin
  if old.status in ('signed','rectified') and (new.status, new.data_json, new.signature_id, new.template_version, new.submitted_by)
     is distinct from (old.status, old.data_json, old.signature_id, old.template_version, old.submitted_by)
     and new.status <> 'rectified' then
    raise exception 'RQ assinado não pode ser editado (ALCOA+): use retificação com registro vinculado';
  end if;
  return new;
end $$;
create trigger form_submissions_guard before update on form_submissions for each row execute function app.form_submissions_guard();

-- Usuário comum não altera campos sensíveis (perfil, acesso, e-mail, registro profissional)
create or replace function app.users_guard() returns trigger language plpgsql as $$
declare v_sensitive boolean;
begin
  if app.has_perm('admin','E') then return new; end if;   -- RT: edição completa
  -- Usuário comum só altera a própria senha/PIN; demais campos são do RT
  v_sensitive := (new.role_key, new.is_active, new.email, new.professional_registry, new.onboarding_pending, new.department, new.job_title)
             is distinct from (old.role_key, old.is_active, old.email, old.professional_registry, old.onboarding_pending, old.department, old.job_title);
  if v_sensitive or new.id <> old.id then
    raise exception 'Somente o RT altera perfil, acesso, e-mail ou registro profissional de usuários';
  end if;
  return new;
end $$;
create trigger users_guard before update on users for each row execute function app.users_guard();

-- Encerramentos que exigem poder de aprovação (A): CAPA, mudança, relatório de auditoria, qualificação de fornecedor
create or replace function app.capas_guard() returns trigger language plpgsql as $$
begin
  if new.status = 'closed' and old.status <> 'closed' and not app.has_perm('nc_capa','A') then
    raise exception 'Encerramento de CAPA exige assinatura do RT (RN-011)';
  end if;
  return new;
end $$;
create trigger capas_guard before update on capas for each row execute function app.capas_guard();

create or replace function app.suppliers_guard() returns trigger language plpgsql as $$
begin
  if new.qualification_status <> old.qualification_status and not app.has_perm('fornecedores','A') then
    raise exception 'Somente RT/Diretoria alteram a qualificação de fornecedores';
  end if;
  return new;
end $$;
create trigger suppliers_guard before update on suppliers for each row execute function app.suppliers_guard();

create or replace function app.audits_guard() returns trigger language plpgsql as $$
begin
  if new.report_signed is not null and old.report_signed is null and not app.has_perm('auditorias','A') then
    raise exception 'Relatório de auditoria exige assinatura de quem aprova';
  end if;
  return new;
end $$;
create trigger audits_guard before update on audits for each row execute function app.audits_guard();

-- Revisão Gerencial só é marcada "signed" com as duas assinaturas (RT + Diretoria)
create or replace function app.management_reviews_guard() returns trigger language plpgsql as $$
begin
  if new.status = 'signed' and not (new.signatures @> '[{"role":"RT"}]'::jsonb and new.signatures @> '[{"role":"DIRETORIA"}]'::jsonb) then
    raise exception 'Revisão Gerencial exige as assinaturas do RT e da Diretoria';
  end if;
  return new;
end $$;
create trigger management_reviews_guard before update on management_reviews for each row execute function app.management_reviews_guard();

-- --------------------------------------------------------------------------
-- 3) Trilha de auditoria automática: toda operação de escrita grava em audit_logs
-- --------------------------------------------------------------------------
create or replace function app.audit_trigger() returns trigger language plpgsql security definer set row_security = off as $$
declare
  v_old jsonb; v_new jsonb; v_action text; v_id uuid;
begin
  if tg_op = 'INSERT' then v_action := 'create'; v_old := null; v_new := to_jsonb(new);
  elsif tg_op = 'UPDATE' then v_action := 'update'; v_old := to_jsonb(old); v_new := to_jsonb(new);
  else v_action := 'delete'; v_old := to_jsonb(old); v_new := null;
  end if;
  begin  -- id só é uuid nas tabelas com chave simples; caso contrário fica nulo
    v_id := coalesce(v_new ->> 'id', v_old ->> 'id')::uuid;
  exception when others then v_id := null;
  end;
  insert into audit_logs (actor_user_id, actor_name, actor_role, action, entity_name, entity_id, before_json, after_json, reason, ip_address)
  values (app.current_user_id(), null, app.current_role(), v_action, tg_table_name, v_id, v_old, v_new, null, app.client_ip());
  return coalesce(new, old);
end $$;

create trigger roles_audit after insert or update or delete on roles for each row execute function app.audit_trigger();
create trigger users_audit after insert or update or delete on users for each row execute function app.audit_trigger();
create trigger user_roles_audit after insert or update or delete on user_roles for each row execute function app.audit_trigger();
create trigger settings_audit after insert or update or delete on settings for each row execute function app.audit_trigger();
create trigger document_uploads_audit after insert or update or delete on document_uploads for each row execute function app.audit_trigger();
create trigger extraction_jobs_audit after insert or update or delete on extraction_jobs for each row execute function app.audit_trigger();
create trigger extracted_items_audit after insert or update or delete on extracted_items for each row execute function app.audit_trigger();
create trigger extraction_approvals_audit after insert or update or delete on extraction_approvals for each row execute function app.audit_trigger();
create trigger unresolved_references_audit after insert or update or delete on unresolved_references for each row execute function app.audit_trigger();
create trigger documents_audit after insert or update or delete on documents for each row execute function app.audit_trigger();
create trigger document_versions_audit after insert or update or delete on document_versions for each row execute function app.audit_trigger();
create trigger controlled_copies_audit after insert or update or delete on controlled_copies for each row execute function app.audit_trigger();
create trigger routines_audit after insert or update or delete on routines for each row execute function app.audit_trigger();
create trigger routine_executions_audit after insert or update or delete on routine_executions for each row execute function app.audit_trigger();
create trigger event_triggers_audit after insert or update or delete on event_triggers for each row execute function app.audit_trigger();
create trigger event_occurrences_audit after insert or update or delete on event_occurrences for each row execute function app.audit_trigger();
create trigger form_templates_audit after insert or update or delete on form_templates for each row execute function app.audit_trigger();
create trigger form_submissions_audit after insert or update or delete on form_submissions for each row execute function app.audit_trigger();
create trigger equipment_audit after insert or update or delete on equipment for each row execute function app.audit_trigger();
create trigger equipment_maintenance_plans_audit after insert or update or delete on equipment_maintenance_plans for each row execute function app.audit_trigger();
create trigger equipment_maintenance_logs_audit after insert or update or delete on equipment_maintenance_logs for each row execute function app.audit_trigger();
create trigger production_batches_audit after insert or update or delete on production_batches for each row execute function app.audit_trigger();
create trigger input_lots_audit after insert or update or delete on input_lots for each row execute function app.audit_trigger();
create trigger deliveries_audit after insert or update or delete on deliveries for each row execute function app.audit_trigger();
create trigger suppliers_audit after insert or update or delete on suppliers for each row execute function app.audit_trigger();
create trigger supplier_evaluations_audit after insert or update or delete on supplier_evaluations for each row execute function app.audit_trigger();
create trigger receiving_inspections_audit after insert or update or delete on receiving_inspections for each row execute function app.audit_trigger();
create trigger trainings_audit after insert or update or delete on trainings for each row execute function app.audit_trigger();
create trigger training_acknowledgments_audit after insert or update or delete on training_acknowledgments for each row execute function app.audit_trigger();
create trigger non_conformities_audit after insert or update or delete on non_conformities for each row execute function app.audit_trigger();
create trigger capas_audit after insert or update or delete on capas for each row execute function app.audit_trigger();
create trigger change_controls_audit after insert or update or delete on change_controls for each row execute function app.audit_trigger();
create trigger complaints_audit after insert or update or delete on complaints for each row execute function app.audit_trigger();
create trigger audits_audit after insert or update or delete on audits for each row execute function app.audit_trigger();
create trigger risk_assessments_audit after insert or update or delete on risk_assessments for each row execute function app.audit_trigger();
create trigger kpis_audit after insert or update or delete on kpis for each row execute function app.audit_trigger();
create trigger kpi_measurements_audit after insert or update or delete on kpi_measurements for each row execute function app.audit_trigger();
create trigger management_reviews_audit after insert or update or delete on management_reviews for each row execute function app.audit_trigger();
create trigger electronic_signatures_audit after insert or update or delete on electronic_signatures for each row execute function app.audit_trigger();
create trigger ai_usage_audit after insert or update or delete on ai_usage for each row execute function app.audit_trigger();
create trigger temp_access_audit after insert or update or delete on temp_access for each row execute function app.audit_trigger();
create trigger attachments_audit after insert or update or delete on attachments for each row execute function app.audit_trigger();
create trigger comments_audit after insert or update or delete on comments for each row execute function app.audit_trigger();

-- --------------------------------------------------------------------------
-- 4) Privilégios: anon sem acesso; authenticated sem DELETE; ninguém cria objetos
-- --------------------------------------------------------------------------
-- authenticated: recebe SELECT/INSERT/UPDATE (o DELETE permanece revogado); as
-- políticas RLS acima decidem, linha a linha, o que cada perfil pode ler/gravar.
grant usage on schema public to authenticated;
grant select, insert, update on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke delete on all tables in schema public from authenticated;
revoke update, delete on audit_logs, electronic_signatures, equipment_maintenance_logs, extraction_approvals from authenticated;
revoke create on schema public from anon, authenticated;
grant usage on schema app to authenticated;
grant execute on all functions in schema app to authenticated;
grant usage, select on all sequences in schema public to authenticated;

commit;
