#!/usr/bin/env node
/* Testes de regressão da aba "Registros" das RQs/documentos (v2.6.9), sem navegador:
   - rqLinkedRecords(docOrCode) é o agregador central que reúne registros reais de TODOS os
     módulos numa RQ: submissões do formulário, execuções de rotinas concluídas/parciais/não
     concluídas, histórico de manutenção/limpeza dos equipamentos (inclusive lançamentos via QR
     Code público), NCs/CAPAs, reclamações/recall, treinamentos, fornecedores, recebimentos e
     volumes, produção, mudanças, auditorias, FMEA, cópias controladas e revisões gerenciais.
   - RQ-022 (Registro de limpeza das máquinas) passa a listar o histórico real de limpeza das
     máquinas (ex.: 19 logs + 3 execuções no estado real de 30/12/2026) na tela e no PDF.
   - Deduplicação: log de manutenção gerado por submissão assinada (form_submission_id) e
     execução de rotina gerada pela mesma submissão (routine_execution_id) não aparecem duas vezes;
     execuções pendentes/atrasadas/ignoradas não contam como registro;
     equipamento de template single_tap de outra RQ (OV.003 → RQ-033) não entra na RQ-022.
   - NCs/CAPAs baixadas (voided) aparecem como histórico com baixa lógica, nunca como pendência.
   - Aba "Registros" em documento_detalhe, contadores em formulários/modo rápido e seção
     "Registros vinculados" no PDF do documento. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');
const api = new Function(
  src('vendor/qrcode.js') + '\n' + src('core.js') + '\n' + src('ui.js') + '\n' + src('pdf.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + '\n' + src('seed.js') + '\n' + src('domain.js') + `
; return { DB, defaultSettings, rqLinkedRecords, documentPDF, nowUTC };`
)();

function baseState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = [{ id: 'u1', email: 'alisson@moderat.test', full_name: 'Alisson RT', first_name: 'Alisson', role: 'RT', is_active: true }];
  const doc = (id, code, doc_type, title) => ({ id, code, doc_type, title, status: 'active', area: 'Produção' });
  st.documents = [
    doc('d-pop8', 'POP-008', 'POP', 'Limpeza de máquinas'), doc('d-021', 'RQ-021', 'RQ', 'Registro de limpeza geral'),
    doc('d-022', 'RQ-022', 'RQ', 'Registro de limpeza das máquinas'), doc('d-025', 'RQ-025', 'RQ', 'Registro de manutenção'),
    doc('d-033', 'RQ-033', 'RQ', 'Ajuste pós-venda'), doc('d-038', 'RQ-038', 'RQ', 'Registro de não conformidade'),
    doc('d-042', 'RQ-042', 'RQ', 'Lista de não conformidades'), doc('d-012', 'RQ-012', 'RQ', 'Controle de cópias'),
    doc('d-005', 'RQ-005', 'RQ', 'Registro de treinamento'), doc('d-009', 'RQ-009', 'RQ', 'Cadastro de fornecedores'),
    doc('d-010', 'RQ-010', 'RQ', 'Avaliação de fornecedores'), doc('d-045', 'RQ-045', 'RQ', 'Qualificação de fornecedores'),
    doc('d-026', 'RQ-026', 'RQ', 'Inspeção de recebimento'), doc('d-020', 'RQ-020', 'RQ', 'Ordem de produção'),
    doc('d-044', 'RQ-044', 'RQ', 'Monitoramento de produção'), doc('d-031', 'RQ-031', 'RQ', 'Controle de mudanças'),
    doc('d-032', 'RQ-032', 'RQ', 'Análise de mudanças'), doc('d-034', 'RQ-034', 'RQ', 'Reclamações'),
    doc('d-035', 'RQ-035', 'RQ', 'Reclamações de clientes'), doc('d-036', 'RQ-036', 'RQ', 'Ações de recall'),
    doc('d-037', 'RQ-037', 'RQ', 'Recolhimento de produtos'), doc('d-039', 'RQ-039', 'RQ', 'Plano de auditoria'),
    doc('d-040', 'RQ-040', 'RQ', 'Checklist de auditoria'), doc('d-041', 'RQ-041', 'RQ', 'Relatório de auditoria'),
    doc('d-006', 'RQ-006', 'RQ', 'FMEA de processo'), doc('d-007', 'RQ-007', 'RQ', 'FMEA de produto'),
    doc('d-008', 'RQ-008', 'RQ', 'Matriz de riscos'), doc('d-002', 'RQ-002', 'RQ', 'Revisão gerencial')
  ];
  st.document_versions = [
    { id: 'v-pop8', document_id: 'd-pop8', revision_code: 'R00', status: 'active', issue_date: '2026-01-01', expiry_date: '2028-01-01' },
    { id: 'v-022', document_id: 'd-022', revision_code: 'R00', status: 'active', issue_date: '2026-01-01', expiry_date: '2028-01-01', structured_steps_json: [{ type: 'p', text: 'Registrar a limpeza das máquinas por turno.' }] }
  ];
  st.form_templates = [
    { id: 't-022', document_id: 'd-022', name: 'Limpeza das máquinas', is_active: true, quick_mobile_mode: 'batch_grid', print_orientation: 'portrait', linked_equipment_ids: [], schema_json: { fields: [] } },
    { id: 't-033', document_id: 'd-033', name: 'Ajuste Pós-Venda', is_active: true, quick_mobile_mode: 'single_tap', print_orientation: 'portrait', linked_equipment_ids: ['eq-ov3'], schema_json: { fields: [] } }
  ];
  st.equipment = [
    { id: 'eq-maq3p4', tag_code: 'MAQ3P4', name: 'Máquina 3 Pontos', category: 'Máquina de Costura', status: 'Ativo', is_active: true },
    { id: 'eq-ov3', tag_code: 'OV.003', name: 'Overloque 03', category: 'Máquina de Costura', status: 'Ativo', is_active: true }
  ];
  st.equipment_maintenance_plans = [
    { id: 'p-daily', equipment_id: 'eq-maq3p4', maintenance_type: 'cleaning_daily', label: 'Limpeza Diária', interval_days: 1 },
    { id: 'p-weekly', equipment_id: 'eq-maq3p4', maintenance_type: 'cleaning_weekly', label: 'Limpeza Semanal', interval_days: 7 }
  ];
  st.equipment_maintenance_logs = [
    { id: 'l1', equipment_id: 'eq-maq3p4', plan_id: 'p-daily', maintenance_type: 'cleaning_daily', executed_date: '2026-12-30', executed_at: '2026-12-30T12:00:00Z', result_status: 'Conforme', via_qr: true, operator_name: 'Kayla', executed_by: null, signature_id: null, form_submission_id: null },
    { id: 'l2', equipment_id: 'eq-maq3p4', plan_id: 'p-daily', maintenance_type: 'cleaning_daily', executed_date: '2026-12-30', executed_at: '2026-12-30T13:00:00Z', result_status: 'Conforme', via_qr: false, operator_name: null, executed_by: 'u1', signature_id: 'sig-l2', form_submission_id: null },
    { id: 'l3', equipment_id: 'eq-maq3p4', plan_id: 'p-weekly', maintenance_type: 'cleaning_weekly', executed_date: '2026-12-29', executed_at: '2026-12-29T11:00:00Z', result_status: 'Conforme', via_qr: true, operator_name: 'Alisson', executed_by: null, signature_id: null, form_submission_id: null },
    { id: 'l4', equipment_id: 'eq-ov3', plan_id: null, maintenance_type: 'cleaning_daily', executed_date: '2026-12-30', executed_at: '2026-12-30T10:00:00Z', result_status: 'Conforme', via_qr: true, operator_name: 'Alisson', executed_by: null, signature_id: null, form_submission_id: null },
    { id: 'l5', equipment_id: 'eq-maq3p4', plan_id: null, maintenance_type: 'corrective', executed_date: '2026-12-30', executed_at: '2026-12-30T09:00:00Z', result_status: 'Conforme', os_number: 'OS-2026-0001', via_qr: true, operator_name: 'Alisson', executed_by: null, signature_id: null, form_submission_id: null },
    { id: 'l6', equipment_id: 'eq-maq3p4', plan_id: 'p-daily', maintenance_type: 'cleaning_daily', executed_date: '2026-12-30', executed_at: '2026-12-30T14:00:00Z', result_status: 'Conforme', via_qr: false, executed_by: 'u1', signature_id: 'sig-l6', form_submission_id: 'sub-1' }
  ];
  st.routines = [
    { id: 'r-021', title: 'Varrição geral', related_rq_codes: ['RQ-021'], source_version_id: 'v-pop8', target_department: 'Produção', is_active: true },
    { id: 'r-022', title: 'Limpeza diária das máquinas', related_rq_codes: ['RQ-022'], related_form_template_id: 't-022', target_department: 'Máquinas', is_active: true },
    { id: 'r-025', title: 'Troca de óleo anual', related_rq_codes: ['RQ-025'], target_department: '', is_active: true },
    { id: 'r-old', title: 'Limpeza diária das máquinas', related_rq_codes: ['RQ-025'], target_department: 'Máquinas', is_active: false }
  ];
  st.routine_executions = [
    { id: 'e1', routine_id: 'r-021', due_date: '2026-12-30', status: 'done', result: 'done', completed_at: '2026-12-30T15:00:00Z', completed_date: '2026-12-30', executed_by: 'u1', signature_id: 'sig-e1', form_submission_id: null },
    { id: 'e2', routine_id: 'r-022', due_date: '2026-12-30', status: 'done', result: 'done', completed_at: '2026-12-30T14:00:00Z', completed_date: '2026-12-30', executed_by: 'u1', signature_id: 'sig-sub1', form_submission_id: 'sub-1' },
    { id: 'e3', routine_id: 'r-022', due_date: '2026-12-30', status: 'done', result: 'done', completed_at: '2026-12-30T08:00:00Z', completed_date: '2026-12-30', executed_by: 'u1', signature_id: 'sig-e3', form_submission_id: null },
    { id: 'e4', routine_id: 'r-025', due_date: '2026-12-30', status: 'not_done', result: 'not_done', result_reason: 'Falta de óleo adequado em estoque', completed_at: '2026-12-30T16:00:00Z', completed_date: '2026-12-30', executed_by: 'u1', signature_id: 'sig-e4', form_submission_id: null },
    { id: 'e-old', routine_id: 'r-old', due_date: '2026-06-01', status: 'done', result: 'done', completed_at: '2026-06-01T10:00:00Z', completed_date: '2026-06-01', executed_by: 'u1', signature_id: 'sig-eold', form_submission_id: null },
    { id: 'e5', routine_id: 'r-022', due_date: '2026-12-31', status: 'pending', result: null, executed_by: null, signature_id: null, form_submission_id: null },
    { id: 'e6', routine_id: 'r-022', due_date: '2026-12-28', status: 'skipped', result: 'skipped', executed_by: 'u1', signature_id: 'sig-e6', form_submission_id: null }
  ];
  st.form_submissions = [
    { id: 'sub-1', form_template_id: 't-022', template_version: 1, submitted_by: 'u1', equipment_id: null, batch_id: null, data_json: { date: '2026-12-30', entries: [{ tag_code: 'MAQ3P4', status: 'C' }, { tag_code: 'OV.003', status: 'C' }] }, status: 'signed', signature_id: 'sig-sub1', sp_submitted_at: '2026-12-30T14:00:00Z' },
    { id: 'sub-2', form_template_id: 't-022', template_version: 1, submitted_by: 'u1', equipment_id: null, batch_id: null, data_json: { date: '2026-12-31' }, status: 'draft', signature_id: null, created_at: '2026-12-31T09:00:00Z' }
  ];
  st.electronic_signatures = ['sig-l2', 'sig-l6', 'sig-e1', 'sig-e3', 'sig-e4', 'sig-eold', 'sig-sub1'].map((id) => ({ id, target_entity: 'x', target_id: id, user_full_name: 'Alisson RT', signed_at: '2026-12-30T12:00:00Z', content_sha256: 'abc' }));
  st.non_conformities = [
    { id: 'nc1', code: 'NC-001/2026', status: 'open', opened_at: '2026-12-30T10:00:00Z', opened_by: 'u1', description: 'Desvio de costura', severity: 'Alta', equipment_id: 'eq-maq3p4' },
    { id: 'nc2', code: 'NC-002/2026', status: 'voided', opened_at: '2026-12-20T10:00:00Z', opened_by: 'u1', description: 'Automática de equipamento inativado', void_reason: 'Equipamento inativado', voided_by_name: 'Alisson RT', void_kind: 'auto_overdue_equipment_inactive', equipment_id: 'eq-ov3' }
  ];
  st.capas = [
    { id: 'c1', code: 'CAPA-001', nc_id: 'nc1', type: 'corrective', status: 'action', created_at: '2026-12-30T11:00:00Z', created_by: 'u1' },
    { id: 'c2', code: 'CAPA-002', nc_id: 'nc2', type: 'corrective', status: 'voided', created_at: '2026-12-20T11:00:00Z', created_by: 'u1', void_reason: 'Baixa lógica da NC', voided_at: '2026-12-29T10:00:00Z' }
  ];
  st.controlled_copies = [
    { id: 'cc1', document_id: 'd-022', version_id: null, number: 'CC-001', place: 'Produção', dest: 'Líder', issued_at: '2026-12-30T10:00:00Z', status: 'issued' },
    { id: 'cc2', document_id: 'd-038', version_id: null, number: 'CC-002', place: 'Qualidade', dest: 'RT', issued_at: '2026-12-29T10:00:00Z', status: 'collect' }
  ];
  st.training_acknowledgments = [
    { id: 'a1', document_version_id: 'v-pop8', user_id: 'u1', status: 'signed', acknowledged_at: '2026-12-30T17:00:00Z', signature_id: 'sig-a1' },
    { id: 'a2', document_version_id: 'v-pop8', user_id: 'u1', status: 'pending', due_date: '2027-01-05' }
  ];
  st.trainings = [{ id: 'tr1', topic: 'Higienização de máquinas', training_type: 'Reciclagem', instructor: 'Alisson RT', scheduled_date: '2026-12-28', hours: 2, efficacy_result: 'Eficaz', participants: [{ user_id: 'u1', signed: true }] }];
  st.suppliers = [{ id: 'sup1', name: 'Tecidos Alfa', cnpj: '00.000.000/0001-00', supplied_item: 'Tecido malha', criticality: 'Alta', qualification_status: 'qualified', is_active: true, updated_at: '2026-12-20T10:00:00Z' }];
  st.supplier_evaluations = [{ id: 'se1', supplier_id: 'sup1', score: 92, date: '2026-12-15', notes: 'Bom desempenho', created_at: '2026-12-15T10:00:00Z' }];
  st.receiving_inspections = [{ id: 'ri1', supplier_id: 'sup1', input_lot_id: null, date: '2026-12-18', result: 'Aprovado', notes: 'Conforme', created_at: '2026-12-18T10:00:00Z' }];
  st.material_receipts = [{ id: 'mr1', code: 'REC-001', supplier_name: 'Tecidos Alfa', material_name: 'Tecido malha', supplier_lot: 'L-77', received_at: '2026-12-18T09:00:00Z', volumes_count: 3, qty_per_volume: 10, unit: 'kg', notes: '' }];
  st.material_volumes = [{ id: 'mv1', code: 'VOL-001', receipt_code: 'REC-001', material_name: 'Tecido malha', supplier_name: 'Tecidos Alfa', supplier_lot: 'L-77', received_at: '2026-12-18T09:00:00Z', qty: 10, unit: 'kg', status: 'approved', approved_at: '2026-12-18T10:00:00Z', approved_by_name: 'Alisson RT' }];
  st.production_batches = [{ id: 'b1', batch_code: 'LOTE-2026-001', product_name: 'Sutiã básico', erp_op_number: 'OP-100', planned_qty: 100, produced_qty: 96, reworked_qty: 4, started_at: '2026-12-20T08:00:00Z', finished_at: '2026-12-22T17:00:00Z', status: 'released', released_by: 'u1' }];
  st.change_controls = [{ id: 'cm1', code: 'CM-001/2026', title: 'Troca de fornecedor de elástico', description: 'Avaliação de impacto', change_type: 'Fornecedor', requester: 'Qualidade', request_date: '2026-12-10', status: 'pending_approval', approvals: [], created_by: 'u1', created_at: '2026-12-10T10:00:00Z' }];
  st.complaints = [
    { id: 'cp1', code: 'REC-001/2026', received_at: '2026-12-12T10:00:00Z', channel: 'WhatsApp', product_name: 'Sutiã básico', batch_code: 'LOTE-2026-001', severity: 'Média', description: 'Costura solta', status: 'received', recall_triggered: false },
    { id: 'cp2', code: 'REC-002/2026', received_at: '2026-12-14T10:00:00Z', channel: 'Telefone', product_name: 'Calcinha', batch_code: 'LOTE-2026-002', severity: 'Alta', description: 'Risco de arame', status: 'recall', recall_triggered: true, recall_triggered_at: '2026-12-15T10:00:00Z' }
  ];
  st.audits = [{ id: 'au1', code: 'AUD-001/2026', title: 'Auditoria interna de processos', scope: 'Produção', audited_area: 'Costura', auditor_id: 'u1', planned_start: '2026-12-05', status: 'planned', checklist: [{ item: '1', result: 'NC' }], created_at: '2026-12-01T10:00:00Z' }];
  st.risk_assessments = [{ id: 'rk1', code: 'FMEA-001', title: 'FMEA de costura', process: 'Costura', matrix_json: [{ falha: 'A' }], status: 'active', updated_at: '2026-12-02T10:00:00Z' }];
  st.management_reviews = [{ id: 'mgr1', date: '2026-12-20', title: 'Revisão gerencial anual', status: 'closed', summary: 'Ata aprovada', items: [{ tema: 'Indicadores' }], created_at: '2026-12-20T10:00:00Z' }];
  return st;
}
function reset(st) { api.DB.state = st || baseState(); return api.DB.state; }
const ids = (recs) => recs.map((r) => r.id).sort();
const bySource = (recs, src) => recs.filter((r) => r.source === src);

let ok = 0; const fails = [];
function test(name, fn) { try { fn(); ok++; console.log('OK  ' + name); } catch (e) { fails.push({ name, msg: e.message }); console.log('FAIL ' + name + ' — ' + (e.message || e)); } }
const has = (hay, needle, msg) => { if (!hay.includes(needle)) throw new Error((msg || 'trecho ausente') + ': ' + needle.slice(0, 110)); };

test('RQ-022 reúne histórico real de limpeza (QR + manual assinado) + rotinas, sem duplicar submissão', () => {
  reset();
  const recs = api.rqLinkedRecords('RQ-022');
  assert.deepEqual(ids(recs), ['maint:l1', 'maint:l2', 'maint:l3', 'routine:e3', 'sub:sub-1', 'sub:sub-2']);
  const qr = bySource(recs, 'maintenance');
  assert.equal(qr.length, 3, 'três logs de limpeza das máquinas da RQ-022');
  assert.equal(qr.filter((r) => r.sourceLabel === 'Manutenção · QR público').length, 2);
  assert.equal(qr.filter((r) => r.sourceLabel === 'Histórico do equipamento').length, 1);
  const kayla = qr.find((r) => r.id === 'maint:l1');
  assert.equal(kayla.responsible, 'Kayla'); assert.equal(kayla.signature, 'QR · operador'); assert.equal(kayla.sigId, null);
  assert.equal(kayla.local, 'MAQ3P4 — Máquina 3 Pontos'); assert.equal(kayla.result, 'Conforme'); assert.equal(kayla.tone, 'green');
  assert.equal(kayla.href, '#/equipamentos/eq-maq3p4');
  const manual = qr.find((r) => r.id === 'maint:l2');
  assert.equal(manual.responsible, 'Alisson RT'); assert.equal(manual.signature, 'Eletrônica'); assert.equal(manual.sigEntity, 'equipment_maintenance_logs'); assert.equal(manual.sigId, 'sig-l2');
  assert.deepEqual(bySource(recs, 'routine').map((r) => r.entityId), ['e3'], 'execução da rotina ligada à submissão não duplica');
  assert.ok(!recs.some((r) => r.id === 'maint:l6'), 'log com form_submission_id da submissão assinada não duplica');
  assert.ok(!recs.some((r) => r.id === 'routine:e2'), 'execução com form_submission_id não duplica');
  assert.ok(!recs.some((r) => r.local.includes('OV.003')), 'OV.003 (single_tap da RQ-033) não entra na RQ-022');
  const sub = recs.find((r) => r.id === 'sub:sub-1');
  assert.equal(sub.sourceLabel, 'Formulário do RQ'); assert.equal(sub.result, 'Assinado'); assert.ok(sub.detail.includes('2 máquina(s): 2 C'));
  assert.equal(recs.find((r) => r.id === 'sub:sub-2').result, 'Rascunho');
  assert.equal(recs[0].id, 'sub:sub-2', 'ordenado do mais recente para o mais antigo');
  for (const x of recs) assert.ok(x.dedupe && x.date >= '2026-12-29', 'registro normalizado com dedupe/data');
});

test('Execuções pendentes, atrasadas e ignoradas não contam como registro', () => {
  reset();
  const recs = api.rqLinkedRecords('RQ-022');
  assert.ok(!recs.some((r) => ['e5', 'e6', 'e2'].includes(r.entityId)));
  reset();
  assert.deepEqual(api.rqLinkedRecords('RQ-021').map((r) => r.entityId), ['e1']);
});

test('RQ-025 (manutenção) recebe logs não-limpeza + rotinas, sem capturar a rotina antiga de limpeza', () => {
  reset();
  const recs = api.rqLinkedRecords('RQ-025');
  assert.deepEqual(ids(recs), ['maint:l5', 'routine:e-old', 'routine:e4']);
  const corr = recs.find((r) => r.id === 'maint:l5');
  assert.equal(corr.type, 'Manutenção Corretiva'); assert.ok(corr.detail.includes('OS OS-2026-0001'));
  const nd = recs.find((r) => r.id === 'routine:e4');
  assert.equal(nd.result, 'Não concluída'); assert.equal(nd.tone, 'red'); assert.ok(nd.detail.includes('Falta de óleo adequado em estoque'));
  assert.ok(!recs.some((r) => ['l1', 'l2', 'l3'].includes(r.entityId)), 'logs de limpeza pertencem à RQ-022');
  assert.ok(!api.rqLinkedRecords('RQ-022').some((r) => r.entityId === 'e-old'), 'rotina antiga (título igual, ligada à RQ-025) não vai para RQ-022');
});

test('RQ-033 (1 toque) recebe somente os logs de limpeza dos equipamentos vinculados ao seu template', () => {
  reset();
  const recs = api.rqLinkedRecords('RQ-033');
  assert.deepEqual(ids(recs), ['maint:l4']);
  assert.equal(recs[0].local, 'OV.003 — Overloque 03');
  assert.equal(api.rqLinkedRecords('RQ-038').length, 4);
});

test('NCs e CAPAs: RQ-038 e RQ-042 mostram baixadas como histórico neutro, sem pendência ativa', () => {
  reset();
  const r38 = api.rqLinkedRecords('RQ-038');
  assert.equal(r38.length, 4);
  assert.equal(bySource(r38, 'nc').length, 2); assert.equal(bySource(r38, 'capa').length, 2);
  const voidNc = r38.find((r) => r.id === 'nc:nc2'), voidCapa = r38.find((r) => r.id === 'capa:c2');
  for (const x of [voidNc, voidCapa]) { assert.equal(x.voided, true); assert.equal(x.tone, 'gray'); assert.equal(x.result, 'Baixada (cancelada)'); }
  assert.ok(voidNc.detail.includes('Equipamento inativado'));
  const openNc = r38.find((r) => r.id === 'nc:nc1'); assert.equal(openNc.voided, false); assert.equal(openNc.tone, 'red'); assert.equal(openNc.local, 'MAQ3P4 — Máquina 3 Pontos');
  const r42 = api.rqLinkedRecords('RQ-042');
  assert.equal(r42.length, 2); assert.equal(r42.filter((r) => r.voided).length, 1);
  assert.ok(r38.every((r) => !r.href || r.href.startsWith('#/nc-capas/')), 'links para a ficha da NC/CAPA');
});

test('Demografia de vínculos: cada RQ recebe apenas as fontes do seu escopo', () => {
  reset();
  const n = (c) => api.rqLinkedRecords(c).length;
  assert.equal(n('RQ-012'), 2, 'cópias controladas');
  assert.equal(n('RQ-005'), 1, 'treinamento (a ciência de revisão pertence à versão do POP-008)');
  assert.equal(n('POP-008'), 2, 'execução da rotina ligada à versão do POP + ciência assinada (a pendente não entra)');
  const ack = api.rqLinkedRecords('POP-008').find((r) => r.source === 'ack'); assert.equal(ack.responsible, 'Alisson RT'); assert.equal(ack.sigId, 'sig-a1');
  assert.equal(n('RQ-009'), 1); assert.equal(n('RQ-010'), 1);
  assert.equal(n('RQ-045'), 3, 'avaliação + inspeção + recebimento');
  assert.equal(n('RQ-026'), 2, 'inspeção + volume individual');
  assert.equal(n('RQ-020'), 1); assert.equal(n('RQ-044'), 1);
  assert.equal(n('RQ-031'), 1); assert.equal(n('RQ-032'), 1);
  assert.equal(n('RQ-034'), 2); assert.equal(n('RQ-035'), 2);
  assert.equal(n('RQ-036'), 1); assert.equal(n('RQ-037'), 1);
  for (const c of ['RQ-039', 'RQ-040', 'RQ-041']) assert.equal(n(c), 1, c + ' auditoria');
  for (const c of ['RQ-006', 'RQ-007', 'RQ-008']) assert.equal(n(c), 1, c + ' FMEA');
  assert.equal(n('RQ-002'), 1, 'revisão gerencial');
  assert.equal(n('RQ-021'), 1); assert.equal(n('RQ-001'), 0);
  const vol = api.rqLinkedRecords('RQ-026').find((r) => r.source === 'volume'); assert.equal(vol.result, 'Aprovado'); assert.equal(vol.href, '#/volumes/mv1');
  const se = api.rqLinkedRecords('RQ-010').find((r) => r.source === 'supplier_eval'); assert.ok(se.result.includes('92,0 / 100'));
});

test('Aceita objeto do documento e código; documento inexistente devolve lista vazia', () => {
  const st = reset();
  const d = st.documents.find((x) => x.code === 'RQ-022');
  assert.equal(api.rqLinkedRecords(d).length, api.rqLinkedRecords('RQ-022').length);
  assert.deepEqual(api.rqLinkedRecords('RQ-999'), []);
  assert.deepEqual(api.rqLinkedRecords(null), []);
});

test('PDF do documento (RQ-022): seção "Registros vinculados" com a contagem real e as máquinas', () => {
  const st = reset();
  const d = st.documents.find((x) => x.id === 'd-022');
  const pdf = api.documentPDF(d, 'consulta');
  const u8 = new Uint8Array(pdf); let bin = ''; for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  assert.ok(u8.length > 5000, 'PDF gerado');
  has(bin, 'Registros vinculados'); has(bin, '6 registro\\(s\\) vinculado\\(s\\)'); has(bin, 'MAQ3P4'); has(bin, 'Limpeza Di'); has(bin, 'Kayla'); has(bin, 'Conforme');
  has(src('domain.js'), "d.heading('Registros vinculados')"); has(src('domain.js'), 'rqLinkedRecords(doc)');
});

test('UI: aba "Registros" em documento_detalhe, contador real na lista/modo rápido e rota com ?tab=records', () => {
  const pd = src('page_documentos.js'), pf = src('page_formularios.js');
  has(pd, "{ id: 'records', label: 'Registros', count: linkedRecords.length || null }");
  has(pd, "else if (t === 'records') { b.innerHTML = rqRecordsTabHTML(linkedRecords, doc); rqRecordsTabMount(b, linkedRecords); }");
  has(pd, 'function rqRecordsTabHTML'); has(pd, 'function rqRecordsTabMount'); has(pd, 'baixa lógica · histórico');
  has(pd, 'if (q && q.tab && tabsL.some((x) => x.id === q.tab)) tabs.select(q.tab); else renderTab(\'content\');');
  has(pf, 'rqLinkedRecords(d).length'); has(pf, 'registro(s) vinculado(s)'); has(pf, 'Histórico vinculado a');
  has(pf, 'const todayN = () => { const recs = (d && typeof rqLinkedRecords === \'function\') ? rqLinkedRecords(d) : []; return recs.filter((r) => r.date === todayISO()).length; };');
});

test('Build e documentação: v2.6.9 nos fontes, bundle idêntico com o agregador e docs atualizados', () => {
  const ui = src('ui.js'), app = src('app.js');
  has(ui, 'v2.6.9 · ALCOA+'); has(app, 'v2.6.9 · ambiente');
  const idx = read('index.html'), bundle = read('SGQ-Moderat.html');
  if (idx !== bundle) throw new Error('index.html e SGQ-Moderat.html divergem — rode o build');
  for (const k of ['v2.6.9 · ALCOA+', 'v2.6.9 · ambiente', 'function rqLinkedRecords', 'RQ_MAINT_FALLBACK', "id: 'records', label: 'Registros'", 'Registros vinculados', 'rqRecordsTabHTML']) has(bundle, k, 'token ausente no bundle');
  has(read('README.md'), '2.6.9', 'README deve registrar a v2.6.9');
  has(read('ASSUMPTIONS.md'), '2.6.9', 'ASSUMPTIONS deve registrar a v2.6.9');
  has(read('tests/plano-testes.md'), '2.6.9', 'plano de testes deve registrar a v2.6.9');
});

console.log(`\n${ok} teste(s) OK, ${fails.length} falha(s).`);
if (fails.length) { for (const f of fails) console.log('  - ' + f.name + ': ' + f.msg); process.exit(1); }
