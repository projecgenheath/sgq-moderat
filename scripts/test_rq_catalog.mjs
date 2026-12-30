#!/usr/bin/env node
/* Testes do catálogo RQ (v2.6.8, sem navegador):
   - catálogo embutido: 45 códigos RQ-001..RQ-045 únicos/sequenciais, 447 campos,
     chaves únicas por RQ, tipos/opções/faixas válidos, orientações e modos rápidos;
   - RQCatalog.ensure(st): cria documento RQ ativo + versão vigente R00 + formulário
     (form_template) ativo em estado existente (POPs/MAN), sem sobrescrever RQ já
     existente (RQ-022/RQ-033), preenchendo apenas vínculos nulos de rotinas/obrigações
     e resolvendo referências abertas de RQ; idempotente na segunda execução;
   - vínculos de equipamentos: RQ-033 resolve OV.003 na base real (mesmo Inativo) e
     usa fallback ativo de Pós-Venda/Ajuste quando OV.003 não existe; RQ-022 usa grade
     por categoria Máquina de Costura;
   - baseline RDC 665 preservado (126 C / 7 NC / 1 OBS / 12 NA; 94,0%), 146 itens;
   - 28 RQs do checklist e as 45 do catálogo abrem registro/formulário (rqTarget doc);
   - integração estática: boot/loadDemo chamam ensure, build inclui rq_catalog.js antes
     de seed.js, bundle index.html idêntico ao SGQ-Moderat.html e UI com tokens. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');
const api = new Function(
  src('vendor/qrcode.js') + '\n' + src('core.js') + '\n' + src('rq_catalog.js') + '\n' + src('rdc665_data.js') + '\n' + src('rdc665.js') + `
; return { DB, RQCatalog, RDC665, RDC665_SEED, nowUTC, uid, addDays, todayISO, defaultSettings };`
)();
const { RQCatalog, RDC665 } = api;

let ok = 0, fails = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log('OK  ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 8).join('\n')); }
}

const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true },
  { id: 'u-gq', email: 'ana@moderat.test', full_name: 'Ana GQ', role: 'GQ', role_name: 'Garantia da Qualidade', is_active: true }
];
const ACTOR = { id: 'u-rt', name: 'Alisson RT', role: 'RT' };
const EQUIPMENT = [
  { id: 'eq-ov3', tag_code: 'OV.003', name: 'Máquina Overloque 03', category: 'Máquina de Costura', department: 'Pós-Venda', status: 'Inativo', is_active: true, notes: 'OV = Overloque (dedicada a Ajustes Pós-Venda, alto volume diário)' },
  { id: 'eq-mqnpp', tag_code: 'MQNPP', name: 'Máquina de Costura Reta 01', category: 'Máquina de Costura', department: 'Produção', status: 'Ativo', is_active: true, notes: '' },
  { id: 'eq-maq3p4', tag_code: 'MAQ3P4', name: 'Máquina Três Pontos 04', category: 'Máquina de Costura', department: 'Produção', status: 'Ativo', is_active: true, notes: '' },
  { id: 'eq-mod1', tag_code: 'MOD.001', name: 'Pré-Moldador Metálico 01', category: 'Equipamento Auxiliar Crítico', department: 'Pré-moldagem', status: 'Ativo', is_active: true, notes: '' }
];

function baseState(opts = {}) {
  const st = api.DB.empty(); st.settings = api.defaultSettings(); st.users = USERS.map((u) => ({ ...u }));
  st.documents = [
    { id: 'doc-pop1', code: 'POP-001', doc_type: 'POP', title: 'Controle de documentos', area: 'Qualidade', responsible: 'Ana GQ', status: 'active', current_version_id: 'ver-pop1', created_at: api.nowUTC() },
    { id: 'doc-man1', code: 'MAN-001', doc_type: 'MAN', title: 'Manual da Qualidade', area: 'Qualidade', responsible: 'Alisson RT', status: 'active', current_version_id: 'ver-man1', created_at: api.nowUTC() }
  ];
  st.document_versions = [
    { id: 'ver-pop1', document_id: 'doc-pop1', revision_code: 'R03', status: 'active', issue_date: '2026-12-28', expiry_date: '2028-12-28', structured_json: {}, structured_steps_json: [], activated_at: api.nowUTC() },
    { id: 'ver-man1', document_id: 'doc-man1', revision_code: 'R02', status: 'active', issue_date: '2026-12-28', expiry_date: '2028-12-28', structured_json: {}, structured_steps_json: [], activated_at: api.nowUTC() }
  ];
  st.equipment = (opts.equipment || EQUIPMENT).map((e) => ({ ...e }));
  st.routines = opts.routines || [
    { id: 'r-ok', title: 'Limpeza diária das máquinas', is_active: true, related_rq_codes: ['RQ-022'], related_form_template_id: null },
    { id: 'r-keep', title: 'Treinamento existente', is_active: true, related_rq_codes: ['RQ-005'], related_form_template_id: 'tpl-existente' },
    { id: 'r-off', title: 'Rotina inativa', is_active: false, related_rq_codes: ['RQ-005'], related_form_template_id: null },
    { id: 'r-none', title: 'Sem RQ', is_active: true, related_rq_codes: [], related_form_template_id: null },
    { id: 'r-multi', title: 'Fornecedores', is_active: true, related_rq_codes: ['RQ-999', 'RQ-009'], related_form_template_id: null }
  ];
  st.event_triggers = opts.event_triggers || [
    { id: 't-ok', trigger_event: 'Ajuste pós-venda', is_active: true, related_rq_codes: ['RQ-033'], related_form_template_id: null },
    { id: 't-keep', trigger_event: 'Já vinculado', is_active: true, related_rq_codes: ['RQ-010'], related_form_template_id: 'tpl-trigger-existente' },
    { id: 't-off', trigger_event: 'Obrigação inativa', is_active: false, related_rq_codes: ['RQ-033'], related_form_template_id: null },
    { id: 't-unknown', trigger_event: 'Sem catálogo', is_active: true, related_rq_codes: ['RQ-999'], related_form_template_id: null }
  ];
  st.unresolved_references = opts.refs || [
    { id: 'ref-open-rq10', status: 'open', referenced_code: 'RQ-010', referenced_context: 'POP-001' },
    { id: 'ref-done-rq10', status: 'resolved', referenced_code: 'RQ-010', resolved_document_id: 'doc-antigo', resolved_at: '2026-12-01T10:00:00Z' },
    { id: 'ref-pop', status: 'open', referenced_code: 'POP-999' },
    { id: 'ref-rq999', status: 'open', referenced_code: 'RQ-999' },
    { id: 'ref-open-rq33', status: 'open', referenced_code: 'RQ-033', referenced_context: 'POP-001' }
  ];
  st.audit_logs = opts.audit_logs || [
    { id: 'audit-0', seq: 772, actor_user_id: 'u-rt', actor_name: 'Alisson RT', actor_role: 'RT', action: 'import', entity_name: 'documents', entity_id: 'doc-pop1', before_json: null, after_json: '{}', reason: 'Histórico', created_at: '2026-12-28T10:00:00Z', sp_time: '2026-12-28T07:00:00-03:00', ip_address: 'local' }
  ];
  RDC665.ensure(st);
  return st;
}

function expectedFields(rq) {
  return (rq.fields || []).map((f) => ({ key: f.key, label: f.label, type: f.type, required: !!f.required, unit: f.unit ?? null, min: f.min ?? null, max: f.max ?? null, options: Array.isArray(f.options) ? f.options.slice() : [] }));
}

/* ---------- 1. catálogo embutido ---------- */
await check('Catálogo: 45 códigos RQ-001..RQ-045 únicos e sequenciais, metadados e 447 campos válidos', async () => {
  assert.equal(RQCatalog.rqs.length, 45);
  assert.equal(RQCatalog.codes.length, 45);
  const expected = Array.from({ length: 45 }, (_, i) => 'RQ-' + String(i + 1).padStart(3, '0'));
  assert.deepEqual(RQCatalog.codes, expected);
  assert.equal(new Set(RQCatalog.codes).size, 45);
  assert.equal(RQCatalog.meta.version, '1.0');
  const VALID_TYPES = new Set(['text', 'longtext', 'number', 'date', 'time', 'boolean', 'single_select', 'multi_select', 'checklist', 'signature']);
  let totalFields = 0;
  RQCatalog.rqs.forEach((rq, idx) => {
    assert.equal(rq.code, expected[idx]);
    assert.equal(rq.doc_type, 'RQ');
    assert.ok(String(rq.title || '').trim().length >= 3, rq.code + ': título vazio');
    assert.ok(String(rq.area || '').trim().length > 0, rq.code + ': área vazia');
    assert.ok(String(rq.responsible || '').trim().length > 0, rq.code + ': responsável vazio');
    assert.equal(rq.revision_suggested, 'R00');
    assert.ok(['portrait', 'landscape'].includes(rq.print_orientation), rq.code + ': orientação inválida');
    assert.ok(['none', 'batch_grid', 'single_tap'].includes(rq.quick_mobile_mode), rq.code + ': modo rápido inválido');
    assert.ok(Array.isArray(rq.source_docs) && rq.source_docs.every((x) => typeof x === 'string' && x.trim()), rq.code + ': source_docs inválido');
    assert.ok(Array.isArray(rq.rdc_items) && rq.rdc_items.every((n) => Number.isInteger(n) && n >= 1 && n <= 146), rq.code + ': rdc_items inválido');
    assert.ok(Array.isArray(rq.rdc_chapters) && rq.rdc_chapters.every((x) => typeof x === 'string'), rq.code + ': rdc_chapters inválido');
    assert.ok(Array.isArray(rq.fields) && rq.fields.length > 0, rq.code + ': sem campos');
    totalFields += rq.fields.length;
    const keys = new Set();
    rq.fields.forEach((f) => {
      assert.match(f.key, /^[a-z][a-z0-9_]*$/, rq.code + ': chave inválida ' + f.key);
      assert.ok(!keys.has(f.key), rq.code + ': chave repetida ' + f.key); keys.add(f.key);
      assert.ok(String(f.label || '').trim().length > 0, rq.code + '.' + f.key + ': rótulo vazio');
      assert.ok(VALID_TYPES.has(f.type), rq.code + '.' + f.key + ': tipo inválido ' + f.type);
      assert.equal(typeof f.required, 'boolean', rq.code + '.' + f.key + ': required não booleano');
      assert.ok(f.unit == null || typeof f.unit === 'string', rq.code + '.' + f.key + ': unidade inválida');
      if (f.min != null) assert.equal(typeof f.min, 'number', rq.code + '.' + f.key + ': min inválido');
      if (f.max != null) assert.equal(typeof f.max, 'number', rq.code + '.' + f.key + ': max inválido');
      if (f.min != null && f.max != null) assert.ok(f.min <= f.max, rq.code + '.' + f.key + ': min > max');
      assert.ok(Array.isArray(f.options), rq.code + '.' + f.key + ': options não é lista');
      if (['single_select', 'multi_select', 'checklist'].includes(f.type)) {
        assert.ok(f.options.length > 0, rq.code + '.' + f.key + ': select sem opções');
        assert.equal(new Set(f.options).size, f.options.length, rq.code + '.' + f.key + ': opções repetidas');
        assert.ok(f.options.every((o) => typeof o === 'string' && o.trim()), rq.code + '.' + f.key + ': opção inválida');
      } else {
        assert.equal(f.options.length, 0, rq.code + '.' + f.key + ': opções em campo não-select');
      }
    });
    const rg = rq.grid;
    if (rq.code === 'RQ-022') {
      assert.equal(rq.quick_mobile_mode, 'batch_grid'); assert.equal(rq.print_orientation, 'landscape');
      assert.equal(rq.grid_category, 'Máquina de Costura');
      assert.ok(rg && Array.isArray(rg.legend) && rg.legend.join(',') === 'C,NA,R' && rg.days === 31 && rg.description, 'RQ-022: grade inválida');
    } else {
      assert.ok(!rg && !rq.grid_category, rq.code + ': grade/categoria inesperada');
    }
    if (rq.code === 'RQ-038') { const fv = rq.fields.find((x) => x.key === 'requisito_violado'); assert.ok(fv, 'RQ-038: campo requisito_violado ausente'); assert.equal(fv.label, 'Requisito / procedimento violado', 'RQ-038: rótulo do catálogo deve estar sem o typo'); }
    if (rq.code === 'RQ-033') {
      assert.equal(rq.quick_mobile_mode, 'single_tap'); assert.equal(rq.rows_per_page, 32);
      assert.deepEqual(rq.linked_equipment_tags, ['OV.003']);
    } else {
      assert.ok(!rq.linked_equipment_tags, rq.code + ': tag de equipamento inesperada');
    }
  });
  assert.equal(totalFields, 447, 'catálogo deve ter 447 campos');
  assert.equal(RQCatalog.rqs.filter((r) => r.quick_mobile_mode === 'batch_grid').map((r) => r.code).join(','), 'RQ-022');
  assert.equal(RQCatalog.rqs.filter((r) => r.quick_mobile_mode === 'single_tap').map((r) => r.code).join(','), 'RQ-033');
});

/* ---------- 2. ensure em estado existente ---------- */
await check('ensure em estado existente (POPs/MAN): cria 45 documentos RQ ativos, 45 versões R00 e 45 formulários ativos vinculados', async () => {
  const st = baseState();
  const nDocs = st.documents.length, nVers = st.document_versions.length, nTpl = st.form_templates.length;
  const sum = RQCatalog.ensure(st, { actor: ACTOR, now: '2026-12-30T18:30:00.000Z' });
  assert.equal(sum.created_docs, 45); assert.equal(sum.created_versions, 45); assert.equal(sum.created_templates, 45);
  assert.equal(sum.existing_docs, 0); assert.equal(sum.changed, true);
  assert.equal(st.documents.length, nDocs + 45); assert.equal(st.document_versions.length, nVers + 45); assert.equal(st.form_templates.length, nTpl + 45);
  // preservou POP/MAN existentes
  assert.equal(st.documents.find((d) => d.code === 'POP-001').current_version_id, 'ver-pop1');
  RQCatalog.rqs.forEach((rq) => {
    const docs = st.documents.filter((d) => d.code === rq.code);
    assert.equal(docs.length, 1, rq.code + ': documento duplicado/ausente');
    const doc = docs[0];
    assert.equal(doc.doc_type, 'RQ'); assert.equal(doc.status, 'active'); assert.equal(doc.title, rq.title);
    assert.equal(doc.area, rq.area); assert.equal(doc.responsible, rq.responsible);
    const vers = st.document_versions.filter((v) => v.document_id === doc.id);
    assert.equal(vers.length, 1, rq.code + ': versão ausente/duplicada');
    const ver = vers[0];
    assert.equal(doc.current_version_id, ver.id); assert.equal(ver.status, 'active');
    assert.equal(ver.revision_code, 'R00'); assert.equal(ver.issue_date, '2026-12-28'); assert.equal(ver.expiry_date, '2028-12-28');
    assert.equal(ver.structured_json.document_metadata.code, rq.code);
    assert.equal(ver.structured_json.document_metadata.doc_type, 'RQ');
    assert.deepEqual(ver.structured_json.document_metadata.source_docs, rq.source_docs);
    assert.deepEqual(ver.structured_json.document_metadata.rdc_items, rq.rdc_items);
    assert.ok(Array.isArray(ver.structured_steps_json) && ver.structured_steps_json.length >= 2, rq.code + ': passos ausentes');
    assert.deepEqual(ver.structured_json.form_template.fields, expectedFields(rq));
    const tpls = st.form_templates.filter((t) => t.document_id === doc.id);
    assert.equal(tpls.length, 1, rq.code + ': formulário ausente/duplicado');
    const t = tpls[0];
    assert.equal(t.is_active, true); assert.equal(t.name, rq.title); assert.equal(t.document_version_id, ver.id);
    assert.equal(t.print_orientation, rq.print_orientation); assert.equal(t.rows_per_page, rq.rows_per_page);
    assert.equal(t.quick_mobile_mode, rq.quick_mobile_mode);
    assert.deepEqual(t.schema_json.fields, expectedFields(rq));
    assert.equal(t.schema_json.name, rq.title);
    if (rq.grid) assert.deepEqual(t.schema_json.grid, rq.grid);
    if (rq.code === 'RQ-022') { assert.equal(t.grid_category, 'Máquina de Costura'); assert.deepEqual(t.linked_equipment_ids, []); }
    if (rq.code === 'RQ-038') { const fv = rq.fields.find((x) => x.key === 'requisito_violado'); assert.ok(fv, 'RQ-038: campo requisito_violado ausente'); assert.equal(fv.label, 'Requisito / procedimento violado', 'RQ-038: rótulo do catálogo deve estar sem o typo'); }
    if (rq.code === 'RQ-033') { assert.deepEqual(t.linked_equipment_ids, ['eq-ov3']); }
  });
  // ids determinísticos (idempotência entre dispositivos)
  assert.equal(st.documents.find((d) => d.code === 'RQ-001').id, RQCatalog._seedId('doc', 'RQ-001'));
  assert.equal(st.form_templates.find((t) => t.document_id === st.documents.find((d) => d.code === 'RQ-001').id).id, RQCatalog._seedId('tpl', 'RQ-001'));
});

/* ---------- 3. vínculos e referências ---------- */
await check('ensure preenche apenas vínculos nulos: rotinas/obrigações ativas e referências abertas de RQ; trilha append-only', async () => {
  const st = baseState();
  const logBefore = st.audit_logs.length; const firstLog = JSON.stringify(st.audit_logs[0]);
  const sum = RQCatalog.ensure(st, { actor: ACTOR, now: '2026-12-30T18:30:00.000Z' });
  const tpl = (code) => { const d = st.documents.find((x) => x.code === code); return st.form_templates.find((t) => t.document_id === d.id && t.is_active).id; };
  assert.equal(st.routines.find((r) => r.id === 'r-ok').related_form_template_id, tpl('RQ-022'));
  assert.equal(st.routines.find((r) => r.id === 'r-keep').related_form_template_id, 'tpl-existente', 'vínculo não nulo não pode ser sobrescrito');
  assert.equal(st.routines.find((r) => r.id === 'r-off').related_form_template_id, null, 'rotina inativa não recebe vínculo');
  assert.equal(st.routines.find((r) => r.id === 'r-none').related_form_template_id, null);
  assert.equal(st.routines.find((r) => r.id === 'r-multi').related_form_template_id, tpl('RQ-009'));
  assert.equal(st.event_triggers.find((t) => t.id === 't-ok').related_form_template_id, tpl('RQ-033'));
  assert.equal(st.event_triggers.find((t) => t.id === 't-keep').related_form_template_id, 'tpl-trigger-existente');
  assert.equal(st.event_triggers.find((t) => t.id === 't-off').related_form_template_id, null);
  assert.equal(st.event_triggers.find((t) => t.id === 't-unknown').related_form_template_id, null);
  assert.equal(sum.linked_routines, 2); assert.equal(sum.linked_triggers, 1);
  const doc10 = st.documents.find((d) => d.code === 'RQ-010'); const doc33 = st.documents.find((d) => d.code === 'RQ-033');
  const r1 = st.unresolved_references.find((r) => r.id === 'ref-open-rq10');
  assert.equal(r1.status, 'resolved'); assert.equal(r1.resolved_document_id, doc10.id); assert.equal(r1.resolved_at, '2026-12-30T18:30:00.000Z');
  const r2 = st.unresolved_references.find((r) => r.id === 'ref-done-rq10');
  assert.equal(r2.resolved_document_id, 'doc-antigo'); assert.equal(r2.resolved_at, '2026-12-01T10:00:00Z');
  assert.equal(st.unresolved_references.find((r) => r.id === 'ref-pop').status, 'open');
  assert.equal(st.unresolved_references.find((r) => r.id === 'ref-rq999').status, 'open');
  assert.equal(st.unresolved_references.find((r) => r.id === 'ref-open-rq33').resolved_document_id, doc33.id);
  assert.equal(sum.resolved_refs, 2);
  assert.equal(st.audit_logs[0].id, 'audit-0'); assert.equal(JSON.stringify(st.audit_logs[0]), firstLog, 'log existing deve permanecer intacto');
  // 45 docs + 45 templates + 2 refs resolvidas = 92 entradas novas
  assert.equal(st.audit_logs.length, logBefore + 92);
  const seqs = st.audit_logs.map((l) => Number(l.seq));
  assert.equal(Math.max(...seqs), 772 + 92); assert.equal(new Set(seqs).size, seqs.length, 'seq de auditoria deve ser único');
  const last = st.audit_logs[st.audit_logs.length - 1];
  assert.equal(last.actor_name, 'Alisson RT'); assert.equal(last.entity_name, 'unresolved_references'); assert.equal(last.action, 'status');
  const auditRef = st.audit_logs.find((l) => l.id === 'rqseed-audit-ref-ref-open-rq10');
  assert.ok(auditRef, 'auditoria determinística da referência resolvida ausente');
});

/* ---------- 4. idempotência ---------- */
await check('ensure idempotente: segunda execução não altera nada e retorna tudo zerado', async () => {
  const st = baseState();
  const s1 = RQCatalog.ensure(st, { actor: ACTOR, now: '2026-12-30T18:30:00.000Z' });
  assert.equal(s1.changed, true);
  const snap = JSON.stringify(st);
  const counts = { docs: st.documents.length, vers: st.document_versions.length, tpls: st.form_templates.length, logs: st.audit_logs.length };
  const s2 = RQCatalog.ensure(st, { actor: ACTOR, now: '2026-12-31T09:00:00.000Z' });
  assert.equal(s2.created_docs, 0); assert.equal(s2.created_versions, 0); assert.equal(s2.created_templates, 0);
  assert.equal(s2.linked_routines, 0); assert.equal(s2.linked_triggers, 0); assert.equal(s2.resolved_refs, 0);
  assert.equal(s2.existing_docs, 45); assert.equal(s2.changed, false);
  assert.equal(JSON.stringify(st), snap, 'segunda execução alterou o estado');
  assert.equal(st.documents.length, counts.docs); assert.equal(st.document_versions.length, counts.vers);
  assert.equal(st.form_templates.length, counts.tpls); assert.equal(st.audit_logs.length, counts.logs);
  assert.equal(s2.codes_created.length, 0); assert.equal(s2.codes_existing.length, 45);
});

/* ---------- 5. preservação de RQ existente (loadDemo) ---------- */
await check('Preserva RQ existente: RQ-022 (doc/versão/formulário/submissões) intacto e RQ-033 sem formulário recebe apenas o template ativo', async () => {
  const st = baseState();
  // RQ-022 existente como no loadDemo, com formulário customizado e submissões
  const d22 = { id: 'demo-rq22-doc', code: 'RQ-022', doc_type: 'RQ', title: 'Limpeza diária das máquinas (demo)', area: 'Produção', responsible: 'Operador', status: 'active', current_version_id: 'demo-rq22-v2', created_at: '2026-12-01T10:00:00Z' };
  const v22 = { id: 'demo-rq22-v2', document_id: d22.id, revision_code: 'R02', status: 'active', issue_date: '2026-12-01', expiry_date: '2027-12-01', structured_json: { form_template: { fields: [{ key: 'mes_ano', label: 'Mês/ano', type: 'text' }], grid: { days: 31, legend: ['C', 'NA', 'R'], description: 'Demo' } } }, structured_steps_json: [{ id: 'p1', type: 'p', text: 'Demo' }], activated_at: '2026-12-01T10:05:00Z' };
  const t22 = { id: 'demo-rq22-tpl', document_id: d22.id, document_version_id: v22.id, name: 'Limpeza diária das máquinas (demo)', schema_json: { name: 'Limpeza diária das máquinas (demo)', print_orientation: 'landscape', rows_per_page: null, quick_mobile_mode: 'batch_grid', grid: { days: 31, legend: ['C', 'NA', 'R'] }, fields: [{ key: 'mes_ano', label: 'Mês/ano', type: 'text', required: true }] }, print_orientation: 'landscape', rows_per_page: null, quick_mobile_mode: 'batch_grid', linked_equipment_ids: [], grid_category: 'Máquina de Costura', is_active: true, created_at: '2026-12-01T10:05:00Z' };
  const sub22 = { id: 'demo-sub-1', form_template_id: t22.id, template_version: 1, submitted_by: 'u-gq', equipment_id: null, data_json: { mes_ano: '2026-12', date: '2026-12-29', entries: [{ tag_code: 'MQNPP', status: 'C' }] }, status: 'signed', signature_id: 'sig-1', created_at: '2026-12-29T11:00:00Z' };
  st.documents.push(d22);
  st.document_versions.push(v22, { id: 'demo-rq22-v1', document_id: d22.id, revision_code: 'R01', status: 'obsolete', issue_date: '2026-11-01', structured_json: {} });
  st.form_templates.push(t22);
  st.form_submissions.push(sub22);
  // RQ-033 existente sem template ativo (versão R01 ativa)
  const d33 = { id: 'demo-rq33-doc', code: 'RQ-033', doc_type: 'RQ', title: 'Ajuste Pós-Venda (demo)', area: 'Pós-Venda', responsible: 'Carla', status: 'active', current_version_id: 'demo-rq33-v1', created_at: '2026-12-01T10:00:00Z' };
  const v33 = { id: 'demo-rq33-v1', document_id: d33.id, revision_code: 'R01', status: 'active', issue_date: '2026-12-01', structured_json: {}, structured_steps_json: [{ id: 'p1', type: 'p', text: 'Demo 33' }] };
  st.documents.push(d33); st.document_versions.push(v33);
  const snapD22 = JSON.stringify(d22), snapV22 = JSON.stringify(v22), snapT22 = JSON.stringify(t22), snapSub22 = JSON.stringify(sub22), snapD33 = JSON.stringify(d33), snapV33 = JSON.stringify(v33);
  const logsBefore = st.audit_logs.length;
  const sum = RQCatalog.ensure(st, { actor: ACTOR, now: '2026-12-30T18:30:00.000Z' });
  assert.equal(sum.existing_docs, 2); assert.equal(sum.created_docs, 43); assert.equal(sum.created_versions, 43); assert.equal(sum.created_templates, 44);
  assert.equal(st.documents.filter((d) => d.code === 'RQ-022').length, 1);
  assert.equal(st.documents.filter((d) => d.code === 'RQ-033').length, 1);
  assert.equal(st.documents.find((d) => d.code === 'RQ-022').title, d22.title);
  assert.equal(JSON.stringify(st.documents.find((d) => d.id === d22.id)), snapD22, 'doc RQ-022 existente foi alterado');
  assert.equal(JSON.stringify(st.document_versions.find((v) => v.id === v22.id)), snapV22, 'versão RQ-022 existente foi alterada');
  assert.equal(JSON.stringify(st.form_templates.find((t) => t.id === t22.id)), snapT22, 'template RQ-022 existente foi alterado');
  assert.equal(JSON.stringify(st.form_submissions.find((s) => s.id === sub22.id)), snapSub22, 'submissão existente foi alterada');
  assert.equal(JSON.stringify(st.documents.find((d) => d.id === d33.id)), snapD33, 'doc RQ-033 existente foi alterado');
  assert.equal(JSON.stringify(st.document_versions.find((v) => v.id === v33.id)), snapV33, 'versão RQ-033 existente foi alterada');
  const tpl33 = st.form_templates.filter((t) => t.document_id === d33.id);
  assert.equal(tpl33.length, 1); assert.equal(tpl33[0].is_active, true); assert.equal(tpl33[0].document_version_id, v33.id);
  assert.equal(tpl33[0].name, RQCatalog.byCode('RQ-033').title);
  assert.deepEqual(tpl33[0].schema_json.fields, expectedFields(RQCatalog.byCode('RQ-033')));
  assert.equal(st.form_templates.filter((t) => t.is_active).length, 45);
  // novas entradas de auditoria: 43 docs + 44 templates + 2 refs = 89
  assert.equal(st.audit_logs.length, logsBefore + 89);
  const snap = JSON.stringify(st);
  const s2 = RQCatalog.ensure(st, { actor: ACTOR });
  assert.equal(s2.changed, false); assert.equal(JSON.stringify(st), snap);
});

/* ---------- 6. RQ-033 fallback de equipamento ---------- */
await check('RQ-033: sem OV.003 usa equipamento ativo de Pós-Venda/Ajuste; sem correspondência fica sem vínculo e não falha', async () => {
  const stFb = baseState({ equipment: [
    { id: 'eq-fallback', tag_code: 'AJ.001', name: 'Máquina de Ajuste 01', category: 'Máquina de Costura', department: 'Pós-Venda', status: 'Ativo', is_active: true, notes: 'Ajustes pós-venda' },
    { id: 'eq-prod', tag_code: 'MQNPP', name: 'Máquina Reta', category: 'Máquina de Costura', department: 'Produção', status: 'Ativo', is_active: true, notes: '' }
  ] });
  RQCatalog.ensure(stFb, { actor: ACTOR });
  const d33 = stFb.documents.find((d) => d.code === 'RQ-033');
  const t33 = stFb.form_templates.find((t) => t.document_id === d33.id && t.is_active);
  assert.deepEqual(t33.linked_equipment_ids, ['eq-fallback']);
  const stNone = baseState({ equipment: [
    { id: 'eq-prod', tag_code: 'MQNPP', name: 'Máquina Reta', category: 'Máquina de Costura', department: 'Produção', status: 'Ativo', is_active: true, notes: '' },
    { id: 'eq-off', tag_code: 'OV.099', name: 'Ajuste inativo', category: 'Máquina de Costura', department: 'Pós-Venda', status: 'Inativo', is_active: true, notes: 'Ajuste' }
  ] });
  RQCatalog.ensure(stNone, { actor: ACTOR });
  const t33n = stNone.form_templates.find((t) => t.document_id === stNone.documents.find((d) => d.code === 'RQ-033').id && t.is_active);
  assert.deepEqual(t33n.linked_equipment_ids, []);
});

/* ---------- 6b. correção conservadora do typo conhecido da RQ-038 ---------- */
await check('RQ-038: ensure corrige o typo conhecido apenas com match exato do rótulo antigo (template ativo + cópia na versão), preserva outros campos/submissões e audita uma única vez', async () => {
  const mk = (oldLabel) => {
    const st = baseState();
    const d = { id: 'demo-rq38-doc', code: 'RQ-038', doc_type: 'RQ', title: 'Registro de não conformidades (existente)', area: 'Qualidade', responsible: 'Qualidade / RT', status: 'active', current_version_id: 'demo-rq38-v1', created_at: '2026-12-01T10:00:00Z' };
    const otherField = { key: 'numero_nc', label: 'Nº da não conformidade', type: 'text', required: true, unit: null, min: null, max: null, options: [] };
    const target = { key: 'requisito_violado', label: oldLabel, type: 'text', required: false, unit: null, min: null, max: null, options: [] };
    const v = { id: 'demo-rq38-v1', document_id: d.id, revision_code: 'R02', status: 'active', issue_date: '2026-12-01', expiry_date: '2027-12-01', structured_json: { form_template: { name: 'RQ-038 existente', fields: [otherField, { ...target }] } }, structured_steps_json: [{ id: 'p1', type: 'p', text: 'Existente' }], activated_at: '2026-12-01T10:05:00Z' };
    const t = { id: 'demo-rq38-tpl', document_id: d.id, document_version_id: v.id, name: 'RQ-038 existente', schema_json: { name: 'RQ-038 existente', print_orientation: 'portrait', rows_per_page: null, quick_mobile_mode: 'none', fields: [{ ...otherField }, { ...target }] }, print_orientation: 'portrait', rows_per_page: null, quick_mobile_mode: 'none', linked_equipment_ids: [], grid_category: null, is_active: true, created_at: '2026-12-01T10:05:00Z' };
    const sub = { id: 'demo-sub-38', form_template_id: t.id, template_version: 1, submitted_by: 'u-gq', equipment_id: null, data_json: { numero_nc: 'NC-001', requisito_violado: 'POP-019 item 5.2' }, status: 'signed', signature_id: 'sig-38', created_at: '2026-12-29T11:00:00Z' };
    st.documents.push(d); st.document_versions.push(v); st.form_templates.push(t); st.form_submissions.push(sub);
    return { st, d, v, t, sub, otherField: JSON.stringify(t.schema_json.fields[0]), subSnap: JSON.stringify(sub) };
  };
  // A) match exato do rótulo antigo: corrige só o label do campo, no template e na cópia da versão vigente
  const a = mk('Requisito / procedimentoviolado');
  const logsBefore = a.st.audit_logs.length;
  const s1 = RQCatalog.ensure(a.st, { actor: ACTOR, now: '2026-12-30T19:00:00.000Z' });
  assert.equal(s1.existing_docs, 1); assert.equal(s1.created_docs, 44); assert.equal(s1.fixed_labels, 1); assert.equal(s1.changed, true);
  assert.equal(a.t.schema_json.fields.find((f) => f.key === 'requisito_violado').label, 'Requisito / procedimento violado');
  assert.equal(a.v.structured_json.form_template.fields.find((f) => f.key === 'requisito_violado').label, 'Requisito / procedimento violado');
  assert.equal(JSON.stringify(a.t.schema_json.fields[0]), a.otherField, 'outro campo do template não pode mudar');
  assert.equal(JSON.stringify(a.t.schema_json.fields.find((f) => f.key === 'requisito_violado').options), '[]');
  assert.equal(a.t.schema_json.fields.find((f) => f.key === 'requisito_violado').type, 'text');
  assert.equal(JSON.stringify(a.st.form_submissions.find((x) => x.id === a.sub.id)), a.subSnap, 'submissão existente não pode mudar');
  assert.equal(a.st.documents.find((d) => d.code === 'RQ-038').title, 'Registro de não conformidades (existente)', 'documento existente não pode ser sobrescrito');
  assert.equal(a.st.form_templates.filter((t) => t.document_id === a.d.id).length, 1, 'não pode duplicar template existente');
  assert.equal(a.st.audit_logs.length, logsBefore + 44 + 44 + 2 + 1, 'auditoria: 44 docs + 44 templates + 2 refs + 1 correção de rótulo');
  const fixLogs = a.st.audit_logs.filter((l) => l.id === 'rqseed-audit-fix-RQ-038-demo-rq38-tpl');
  assert.equal(fixLogs.length, 1); assert.equal(fixLogs[0].action, 'update'); assert.equal(fixLogs[0].entity_name, 'form_templates'); assert.equal(fixLogs[0].entity_id, 'demo-rq38-tpl');
  assert.deepEqual(JSON.parse(fixLogs[0].before_json), { key: 'requisito_violado', label: 'Requisito / procedimentoviolado' });
  assert.deepEqual(JSON.parse(fixLogs[0].after_json), { key: 'requisito_violado', label: 'Requisito / procedimento violado' });
  const snapA = JSON.stringify(a.st);
  const s2 = RQCatalog.ensure(a.st, { actor: ACTOR, now: '2026-12-31T09:00:00.000Z' });
  assert.equal(s2.fixed_labels, 0); assert.equal(s2.changed, false); assert.equal(JSON.stringify(a.st), snapA, 'segunda execução não pode alterar nem auditar de novo');
  // B) rótulo parecido (espaço no fim) não é corrigido: match precisa ser exato
  const b = mk('Requisito / procedimentoviolado ');
  const logsB = b.st.audit_logs.length;
  const sb = RQCatalog.ensure(b.st, { actor: ACTOR, now: '2026-12-30T19:00:00.000Z' });
  assert.equal(sb.fixed_labels, 0);
  assert.equal(b.t.schema_json.fields.find((f) => f.key === 'requisito_violado').label, 'Requisito / procedimentoviolado ');
  assert.equal(b.v.structured_json.form_template.fields.find((f) => f.key === 'requisito_violado').label, 'Requisito / procedimentoviolado ');
  assert.equal(b.st.audit_logs.length, logsB + 44 + 44 + 2, 'sem correção não pode haver log de correção');
  // C) RQ-038 criada pelo catálogo já nasce com o rótulo corrigido
  const c = baseState();
  RQCatalog.ensure(c, { actor: ACTOR });
  const t38 = c.form_templates.find((t) => t.document_id === c.documents.find((d) => d.code === 'RQ-038').id);
  assert.equal(t38.schema_json.fields.find((f) => f.key === 'requisito_violado').label, 'Requisito / procedimento violado');
  assert.ok(!JSON.stringify(c.form_templates).includes('procedimentoviolado'));
});

/* ---------- 7. baseline RDC 665 e chips/registros ---------- */
await check('Baseline histórico RDC 665 intacto (146 itens; 126 C / 7 NC / 1 OBS / 12 NA; 94,0%), situação atual toda Pendente (não avaliada) e todas as RQs do checklist/catálogo abrem registro', async () => {
  const st = baseState();
  const before = RDC665.stats(st.rdc_requirements);
  assert.equal(before.total, 146);
  assert.equal(before.baseline.C, 126); assert.equal(before.baseline.NC, 7); assert.equal(before.baseline.OBS, 1); assert.equal(before.baseline.NA, 12);
  assert.equal(before.baseline.pct.toFixed(1), '94.0');
  // o baseline é histórico: a situação atual nasce Pendente e não cria planos
  assert.equal(before.C, 0); assert.equal(before.NC, 0); assert.equal(before.OBS, 0); assert.equal(before.NA, 0); assert.equal(before.Pendente, 146); assert.equal(before.pct, null);
  assert.equal(st.rdc_actions.length, 0);
  const reqSnap = JSON.stringify(st.rdc_requirements); const actSnap = JSON.stringify(st.rdc_actions);
  RQCatalog.ensure(st, { actor: ACTOR });
  const after = RDC665.stats(st.rdc_requirements);
  assert.deepEqual(after.baseline, before.baseline);
  assert.equal(after.total, 146); assert.equal(after.C, 0); assert.equal(after.NC, 0); assert.equal(after.OBS, 0); assert.equal(after.NA, 0); assert.equal(after.Pendente, 146); assert.equal(after.pct, null);
  assert.equal(JSON.stringify(st.rdc_requirements), reqSnap, 'rdc_requirements foi alterado pelo ensure');
  assert.equal(JSON.stringify(st.rdc_actions), actSnap, 'rdc_actions foi alterado pelo ensure');
  // 28 RQs do checklist oficial
  const checklistRqs = new Set();
  api.RDC665_SEED.forEach((it) => (it.rq_codes || []).forEach((c) => checklistRqs.add(c)));
  assert.equal(checklistRqs.size, 28);
  checklistRqs.forEach((code) => {
    const t = RDC665.rqTarget(code, st);
    assert.equal(t.kind, 'doc', code + ': deveria abrir documento ativo, não pendente');
    assert.equal(t.doc.code, code); assert.ok(t.template && t.template.is_active, code + ': template ativo ausente');
    assert.equal(t.href, '#/registros/rapido/' + t.template.id);
    assert.ok(t.href.startsWith('#/registros/rapido/'));
  });
  // todas as 45 RQs disponíveis para registro (não apenas as 28 do checklist)
  RQCatalog.codes.forEach((code) => {
    const t = RDC665.rqTarget(code, st);
    assert.equal(t.kind, 'doc', code + ': RQ não abre registro');
    assert.ok(t.template && t.template.is_active, code + ': sem formulário ativo');
    assert.ok(t.href.startsWith('#/registros/rapido/'), code + ': href inválido ' + t.href);
    assert.equal(t.label, 'Documento ativo ' + code);
  });
});

/* ---------- 8. integração no app/build/UI e documentação ---------- */
await check('Integração: boot e loadDemo chamam RQCatalog.ensure; build inclui rq_catalog.js; bundle idêntico com catálogo/tokens; docs v2.6.8', async () => {
  const app = src('app.js'), seed = src('seed.js'), core = src('core.js'), form = src('page_formularios.js'), conf = src('page_conformidade_rdc.js');
  const build = src('../scripts/build.mjs');
  assert.ok(/if \(!DB\.state\.users\.length\) await seedInitial\(\);[\s\S]{0,700}RQCatalog\.ensure\(DB\.state/.test(app), 'boot deve chamar RQCatalog.ensure em estado carregado');
  assert.ok(/rqSum && rqSum\.changed\) await DB\.save\(\)/.test(app), 'boot deve persistir quando criar algo');
  const fnBlock = (txt, head) => { const i = txt.indexOf(head); if (i < 0) return ''; let depth = 0; for (let k = txt.indexOf('{', i); k < txt.length; k++) { if (txt[k] === '{') depth++; else if (txt[k] === '}' && --depth === 0) return txt.slice(i, k + 1); } return ''; };
  const mfSrc = fnBlock(core, 'function migrateSettings(st)');
  assert.ok(mfSrc.length > 50 && !/RQCatalog\.ensure/.test(mfSrc), 'migrateSettings não deve rodar o catálogo (evita poluir testes e merge da nuvem)');
  const ld = fnBlock(seed, 'async function loadDemo()');
  assert.ok(ld.length > 100, 'loadDemo não encontrado em seed.js');
  const iEnsure = ld.indexOf('RQCatalog.ensure(s'); const iSave = ld.lastIndexOf('await DB.save(); return true;');
  assert.ok(iEnsure > 0 && iSave > iEnsure, 'loadDemo deve chamar RQCatalog.ensure antes de DB.save');
  const iOrder = build.indexOf('const ORDER = ['); const orderBlock = build.slice(iOrder, build.indexOf('];', iOrder));
  const names = [...orderBlock.matchAll(/'([^']+\.js)'/g)].map((m) => m[1]);
  assert.ok(names.includes('rq_catalog.js'), 'rq_catalog.js ausente no ORDER');
  assert.ok(names.indexOf('rq_catalog.js') > names.indexOf('core.js'), 'rq_catalog.js deve vir depois de core.js');
  assert.ok(names.indexOf('rq_catalog.js') < names.indexOf('seed.js'), 'rq_catalog.js deve vir antes de seed.js');
  assert.ok(conf.includes("if (typeof RQCatalog !== 'undefined') RQCatalog.codes.forEach((c) => set.add(c));"), 'datalist de RQ deve incluir o catálogo');
  assert.ok(/const tpls = s\.form_templates\.filter\(\(t\) => t\.is_active\)\.sort\(/.test(form), 'Registros (RQs) deve ordenar por código do documento');
  const idx = read('index.html'), bundle = read('SGQ-Moderat.html');
  assert.equal(idx, bundle, 'index.html e SGQ-Moderat.html divergem — rode o build');
  for (const k of ['const RQCatalog', 'RQCatalog.ensure', 'RQ-001', 'RQ-022', 'RQ-033', 'RQ-045', '"grid_category":"Máquina de Costura"', 'linked_equipment_ids', 'v2.7.0 · ALCOA+', 'v2.7.0 · ambiente']) assert.ok(bundle.includes(k), 'token ausente no bundle: ' + k);
  const readme = read('README.md'), assump = read('ASSUMPTIONS.md'), plano = read('tests/plano-testes.md');
  for (const [n, txt] of [['README.md', readme], ['ASSUMPTIONS.md', assump], ['tests/plano-testes.md', plano]]) {
    assert.ok(txt.includes('2.6.8'), n + ': versão 2.6.8 ausente');
    assert.ok(txt.includes('test_rq_catalog.mjs'), n + ': test_rq_catalog.mjs ausente');
  }
});

console.log(`\n${ok} teste(s) OK, ${fails} falha(s).`);
if (fails) process.exit(1);
