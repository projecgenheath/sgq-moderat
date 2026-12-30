#!/usr/bin/env node
/* Testes do módulo Conformidade RDC 665/2022 (sem navegador):
   seed idempotente dos 146 itens (baseline histórico out/2023), situação atual nasce Pendente,
   migração idempotente de estados legados (baseline copiado -> Pendente + reanálise, sem tocar
   edições reais), planos atuais somente para NC/OBS atuais, validações/histórico/persistência,
   filtros, vínculos POP/MAN/RQ, cobertura documental (não é conformidade), permissões,
   avaliações internas (sem apagar o baseline), UI honesta sem DOM, exportação CSV/PDF,
   Assistente IA e ausência de regressão nas chaves do estado. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const api = new Function(
  src('vendor/qrcode.js') + '\n' + src('core.js') + '\n' + src('ui.js') + '\n' + src('pdf.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + '\n' +
  src('domain.js') + '\n' + src('rdc665_data.js') + '\n' + src('rdc665.js') + '\n' + src('assistant_context.js') + '\n' + src('assistant_ai.js') + '\n' + src('page_conformidade_rdc.js') + `
; return { DB, Auth, PERM, MODULES, can, require, audit, migrateSettings, defaultSettings, RDC665, RDC665_SEED, RDC665_META, RDC_STATUS_ORDER, RDC_ACTION_STATUS, RDC_STATUS, rdcSearchAliases, rdcChapterShort, rdcTitleCase, AssistantContext, ASSISTANT_SUGGESTIONS, asstSystemPrompt, Routes, routeFor, parseHash, todayISO, addDays, fmtDate, nowUTC, uid,
  rdcDashboardHtml, rdcDiagHtml, rdcDiagnostics, rdcDocCoverageBadge, rdcDetailHtml, rdcRowHtml, rdcPlanosTabHtml, rdcDocsTabHtml, rdcStatusBadge,
  setToast: (fn) => { toast = fn; }, setDownloadBlob: (fn) => { downloadBlob = fn; }, setSavePDF: (fn) => { savePDF = fn; } };`
)();

const toasts = [];
api.setToast((msg, type) => { toasts.push({ msg, type }); });
let lastCsv = null; let lastPdf = null;
api.setDownloadBlob((blob, name) => { lastCsv = { blob, name }; });
api.setSavePDF((buf, name) => { lastPdf = { buf, name }; });

const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true },
  { id: 'u-dir', email: 'kessia@moderat.test', full_name: 'Kessia Diretoria', role: 'DIRETORIA', role_name: 'Diretoria / Representante Legal', is_active: true },
  { id: 'u-gq', email: 'ana@moderat.test', full_name: 'Ana GQ', role: 'GQ', role_name: 'Garantia da Qualidade', is_active: true },
  { id: 'u-lid', email: 'lider@moderat.test', full_name: 'Líder Produção', role: 'LIDER', role_name: 'Gerente / Líder de Produção', is_active: true },
  { id: 'u-op', email: 'joao@moderat.test', full_name: 'João Operador', role: 'OPERADOR', role_name: 'Operador / Costureira / Pós-Venda', is_active: true },
  { id: 'u-aud', email: 'auditor@moderat.test', full_name: 'Auditor Externo', role: 'AUDITOR', role_name: 'Auditor Externo / Inspetor Sanitário', is_active: true }
];
const asUser = (id) => { api.Auth.session = { user_id: id }; };
const SEQ_KEYS = ['meta', 'roles', 'users', 'documents', 'document_versions', 'routines', 'routine_executions', 'event_triggers', 'form_templates', 'form_submissions', 'equipment', 'equipment_maintenance_plans', 'equipment_maintenance_logs', 'production_batches', 'suppliers', 'supplier_evaluations', 'receiving_inspections', 'trainings', 'training_acknowledgments', 'non_conformities', 'capas', 'change_controls', 'complaints', 'audits', 'risk_assessments', 'kpis', 'management_reviews', 'input_lots', 'deliveries', 'electronic_signatures', 'audit_logs', 'notifications', 'email_outbox', 'comments', 'attachments', 'document_uploads', 'extraction_jobs', 'extracted_items', 'extraction_approvals', 'unresolved_references', 'ai_usage', 'temp_access', 'controlled_copies', 'event_occurrences', 'settings'];

let persisted = null;
function makeState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = USERS.map((u) => ({ ...u }));
  st.temp_access = [{ id: 'temp-1', name: 'Auditor Externo', code: 'AUD-1', active: true, expires_at: api.addDays(api.todayISO(), 2) + 'T23:59:59Z' }];
  const pop = (n, title, status = 'active') => ({ id: 'doc-pop' + n, code: 'POP-' + String(n).padStart(3, '0'), doc_type: 'POP', title, area: 'Qualidade', responsible: 'Ana GQ', status, current_version_id: 'ver-pop' + n, created_at: api.nowUTC() });
  st.documents = [pop(1, 'Procedimento de Limpeza'), pop(2, 'Controle de Documentos'), pop(4, 'Controle de Fornecedores'), pop(21, 'Procedimento sem vínculo RDC'), { id: 'doc-man1', code: 'MAN-001', doc_type: 'MAN', title: 'Manual da Qualidade', area: 'Qualidade', responsible: 'Alisson RT', status: 'active', current_version_id: 'ver-man1', created_at: api.nowUTC() }];
  st.document_versions = st.documents.map((d) => ({ id: 'ver-' + d.code.toLowerCase().replace('-', ''), document_id: d.id, revision_code: 'R01', status: 'active', issue_date: api.addDays(api.todayISO(), -30), expiry_date: null, structured_steps_json: [], structured_json: {}, activated_at: api.nowUTC() }));
  st.routines = [];
  st.audit_logs = [];
  api.RDC665.ensure(st);
  return st;
}
function reset() {
  api.DB.state = makeState(); api.DB._inTx = false;
  persisted = null; api.DB.persist = async () => { persisted = JSON.stringify(api.DB.state); }; api.DB.save = async () => { await api.DB.persist(); };
  asUser('u-rt'); toasts.length = 0; lastCsv = null; lastPdf = null;
}
/* Reconstrói o formato do seed legado v2.5/v2.6.8: situação atual copiando o baseline + 8 planos seed. */
function makeLegacyState() {
  reset(); const s = api.DB.state;
  const seedByNum = new Map(api.RDC665_SEED.map((it) => [it.number, it]));
  s.rdc_requirements.forEach((r) => {
    const it = seedByNum.get(r.number); const demand = ['NC', 'OBS'].includes(r.baseline.status);
    r.current = { status: r.baseline.status, responsible: demand ? (it.suggested_responsible || '') : '', due_date: null, evidence: '', observation: '', action_plan: demand ? (it.suggested_action || '') : '', action_status: demand ? 'Aberta' : '', efficacy_evidence: '', last_evaluation: null };
    r.history = [{ id: 'rdc665-hist-seed-' + String(r.number).padStart(3, '0'), at: '2026-12-30T14:22:32.664Z', by: null, by_name: 'Sistema', type: 'baseline', from: null, to: r.baseline.status, note: 'Baseline da auditoria de outubro/2023 importada do checklist oficial' }];
    r.updated_at = '2026-12-30T14:22:32.664Z'; r.updated_by = 'Sistema';
  });
  s.rdc_actions = [14, 22, 24, 25, 26, 39, 76, 86].map((n) => { const r = api.RDC665.req(n, s); return { id: 'rdc665-act-' + String(n).padStart(3, '0'), requirement_id: r.id, requirement_number: n, origin: r.baseline.status, occurrence: r.baseline.occurrence || '', title: r.current.action_plan || r.requirement, opened_at: '2026-12-30T14:22:32.664Z', opened_by: null, opened_by_name: 'Sistema', source: 'seed', origin_cycle_id: null }; });
  s.meta = s.meta || {}; s.meta.rdc665 = { seed_version: '2023-10-25.1', baseline_date: '2023-10-25', baseline_items: 146, initialized_at: '2026-12-30T14:22:32.664Z', updated_at: '2026-12-30T14:22:32.664Z' };
  return s;
}

let ok = 0, fails = 0;
async function check(name, fn) {
  reset();
  try { await fn(); ok++; console.log('OK  ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 8).join('\n')); }
}
const rejectsWith = async (p, re, code) => { await assert.rejects(p, (e) => (!re || re.test(e.message || '')) && (code == null || e.code === code), 'deveria falhar com ' + (re || code)); };
const S = () => api.DB.state;
const NC22 = { status: 'NC', responsible: 'Qualidade / Compras', action_plan: 'Regularizar avaliação do fornecedor e manter registro arquivado.', evidence: 'RQ-010 regularizado em 2026' };
const OBS14 = { status: 'OBS', responsible: 'Qualidade / Compras', action_plan: 'Melhorar registro de calibração.', evidence: 'Plano registrado em 2026' };

/* ---------- 1. seed e baseline ---------- */
await check('seed idempotente: 146 itens, baseline histórico 126 C / 7 NC / 1 OBS / 12 NA (94,0%), situação atual toda Pendente', async () => {
  reset();
  const s = S(); const reqs = api.RDC665.requirements(s);
  assert.equal(reqs.length, 146); assert.equal(new Set(reqs.map((r) => r.id)).size, 146); assert.equal(new Set(reqs.map((r) => r.number)).size, 146);
  assert.deepEqual(reqs.map((r) => r.number), Array.from({ length: 146 }, (_, i) => i + 1));
  assert.equal(reqs[0].id, 'rdc665-req-001'); assert.equal(reqs[145].id, 'rdc665-req-146');
  const st = api.RDC665.stats(s);
  assert.equal(st.baseline.C, 126); assert.equal(st.baseline.NC, 7); assert.equal(st.baseline.OBS, 1); assert.equal(st.baseline.NA, 12);
  assert.deepEqual(reqs.filter((r) => r.baseline.status === 'NC').map((r) => r.number), [22, 24, 25, 26, 39, 76, 86]);
  assert.deepEqual(reqs.filter((r) => r.baseline.status === 'OBS').map((r) => r.number), [14]);
  assert.deepEqual(reqs.filter((r) => r.baseline.status === 'NA').map((r) => r.number), [35, 55, 57, 75, 80, 82, 137, 138, 139, 140, 141, 142]);
  for (const n of [137, 138, 139, 140, 141, 142]) { const r = api.RDC665.req(n); assert.deepEqual(r.baseline.doc_codes, []); assert.deepEqual(r.doc_codes, []); assert.deepEqual(r.rq_codes, []); }
  assert.equal(reqs.filter((r) => r.baseline.status === 'C').length, 126);
  // situação atual inicial: NÃO copia o baseline — todo item nasce Pendente, sem plano, sem evidência
  assert.equal(st.C, 0); assert.equal(st.NC, 0); assert.equal(st.OBS, 0); assert.equal(st.NA, 0); assert.equal(st.Pendente, 146); assert.equal(st['Em análise'], 0);
  assert.equal(st.evaluated, 0); assert.equal(st.pct, null); assert.equal(st.pending, 146); assert.equal(st.changed, 146);
  assert.equal(st.baseline.pct.toFixed(1), '94.0'); assert.equal(st.baseline.pct, 100 * 126 / 134);
  assert.equal(s.rdc_actions.length, 0); assert.equal(s.rdc_evaluations.length, 0);
  for (const r of reqs) {
    assert.equal(r.current.status, 'Pendente'); assert.equal(r.current.responsible, ''); assert.equal(r.current.action_plan, ''); assert.equal(r.current.action_status, '');
    assert.equal(r.current.evidence, ''); assert.equal(r.current.observation, ''); assert.equal(r.current.due_date, null); assert.equal(r.current.efficacy_evidence, ''); assert.equal(r.current.last_evaluation, null);
    assert.equal(r.history.length, 1); assert.equal(r.history[0].type, 'baseline'); assert.equal(r.history[0].to, r.baseline.status);
  }
  // chamadas repetidas não duplicam nada
  const snap = JSON.stringify(reqs);
  api.RDC665.ensure(s); api.RDC665.ensure(s); api.migrateSettings(s);
  assert.equal(s.rdc_requirements.length, 146); assert.equal(s.rdc_actions.length, 0); assert.equal(s.rdc_evaluations.length, 0);
  assert.deepEqual(s.rdc_requirements.slice().sort((a, b) => a.number - b.number), JSON.parse(snap));
  assert.equal(s.meta.rdc665.baseline_items, 146); assert.equal(s.meta.rdc665.baseline_date, '2023-10-25');
  assert.equal(s.meta.rdc665.reanalysis_version, api.RDC665_META.reanalysis_version);
});

await check('migração legada idempotente: baseline copiado vira Pendente + histórico de reanálise e remove planos seed; nunca toca edição/avaliação/evidência/histórico real', async () => {
  reset(); let s = makeLegacyState();
  assert.equal(api.RDC665.stats(s.rdc_requirements).NC, 7); assert.equal(s.rdc_actions.length, 8);
  const base22 = JSON.stringify(api.RDC665.req(22, s).baseline);
  api.RDC665.ensure(s);
  const st = api.RDC665.stats(s.rdc_requirements);
  assert.equal(st.C, 0); assert.equal(st.NC, 0); assert.equal(st.OBS, 0); assert.equal(st.NA, 0); assert.equal(st.Pendente, 146); assert.equal(st.pct, null);
  assert.equal(st.baseline.C, 126); assert.equal(st.baseline.NC, 7); assert.equal(st.baseline.OBS, 1); assert.equal(st.baseline.NA, 12);
  assert.equal(s.rdc_actions.length, 0);
  for (const r of api.RDC665.requirements(s)) {
    assert.equal(r.current.status, 'Pendente'); assert.equal(r.current.responsible, ''); assert.equal(r.current.action_plan, ''); assert.equal(r.current.action_status, '');
    assert.equal(r.current.evidence, ''); assert.equal(r.current.due_date, null); assert.equal(r.current.efficacy_evidence, ''); assert.equal(r.current.last_evaluation, null);
    assert.equal(r.history.length, 2); assert.equal(r.history[0].type, 'baseline'); assert.equal(r.history[1].type, 'reanalise');
    assert.equal(r.history[1].from, r.baseline.status); assert.equal(r.history[1].to, 'Pendente'); assert.equal(r.history[1].by_name, 'Sistema');
    assert.match(r.history[1].note, /Reanálise 30\/12\/2026/); assert.match(r.history[1].note, /baseline histórico/);
  }
  assert.equal(JSON.stringify(api.RDC665.req(22, s).baseline), base22, 'baseline nunca muda');
  assert.equal(s.meta.rdc665.reanalysis_version, api.RDC665_META.reanalysis_version); assert.equal(s.meta.rdc665.reanalysis_items, 146);
  // idempotência: novas chamadas não duplicam histórico nem recriam planos
  const histSnap = JSON.stringify(s.rdc_requirements.map((r) => r.history));
  api.RDC665.ensure(s); api.RDC665.ensure(s); api.migrateSettings(s);
  assert.equal(JSON.stringify(s.rdc_requirements.map((r) => r.history)), histSnap);
  assert.equal(s.rdc_actions.length, 0);

  // proteção de itens com edição real: só o item puro (#5) é migrado
  s = makeLegacyState();
  const r22 = api.RDC665.req(22, s); r22.current.responsible = 'Responsável real'; r22.current.action_plan = 'Plano real atual'; r22.history.push({ id: 'h-edit', at: api.nowUTC(), by: 'u-rt', by_name: 'Alisson RT', type: 'plano', from: '', to: 'Plano real atual', note: 'edição real' });
  const r1 = api.RDC665.req(1, s); r1.current.evidence = 'Evidência atual registrada';
  const r2 = api.RDC665.req(2, s); r2.current.last_evaluation = { code: 'AV-RDC-2026-001', date: api.todayISO(), result: 'C', at: api.nowUTC() };
  const r3 = api.RDC665.req(3, s); r3.history.push({ id: 'h-vinc', at: api.nowUTC(), by: 'u-rt', by_name: 'Alisson RT', type: 'vinculo', from: 'POP-001', to: 'POP-001, POP-004', note: 'vínculo manual' });
  const r4 = api.RDC665.req(4, s); r4.current.observation = 'observação real da Qualidade';
  s.rdc_actions.push({ id: 'rdc665-act-001', requirement_id: r1.id, requirement_number: 1, origin: 'NC', occurrence: '', title: 'Plano atual do item 1', opened_at: api.nowUTC(), opened_by: 'u-rt', opened_by_name: 'Alisson RT', source: 'requisito', origin_cycle_id: null });
  asUser('u-rt'); api.RDC665.ensure(s);
  assert.equal(api.RDC665.req(22, s).current.status, 'NC'); assert.equal(api.RDC665.req(22, s).current.responsible, 'Responsável real'); assert.ok(!api.RDC665.req(22, s).history.some((h) => h.type === 'reanalise'));
  assert.equal(api.RDC665.req(1, s).current.status, 'C'); assert.equal(api.RDC665.req(1, s).current.evidence, 'Evidência atual registrada'); assert.ok(!api.RDC665.req(1, s).history.some((h) => h.type === 'reanalise'));
  assert.equal(api.RDC665.req(2, s).current.status, 'C'); assert.ok(api.RDC665.req(2, s).current.last_evaluation); assert.ok(!api.RDC665.req(2, s).history.some((h) => h.type === 'reanalise'));
  assert.equal(api.RDC665.req(3, s).current.status, 'C'); assert.ok(api.RDC665.req(3, s).history.some((h) => h.type === 'vinculo')); assert.ok(!api.RDC665.req(3, s).history.some((h) => h.type === 'reanalise'));
  assert.equal(api.RDC665.req(4, s).current.status, 'C'); assert.equal(api.RDC665.req(4, s).current.observation, 'observação real da Qualidade'); assert.ok(!api.RDC665.req(4, s).history.some((h) => h.type === 'reanalise'));
  assert.equal(api.RDC665.req(5, s).current.status, 'Pendente'); assert.equal(api.RDC665.req(5, s).history.length, 2); assert.equal(api.RDC665.req(5, s).history[1].type, 'reanalise');
  assert.equal(s.meta.rdc665.reanalysis_items, 141, '146 itens menos os 5 protegidos com edição/evidência/avaliação/observação');
  // plano seed do item 22 removido; plano atual do item 1 mantido; item 22 (NC atual) gera plano atual source=requisito
  assert.ok(s.rdc_actions.some((a) => a.requirement_id === r1.id && a.source === 'requisito' && a.opened_by_name === 'Alisson RT'));
  assert.ok(!s.rdc_actions.some((a) => a.source === 'seed'), 'nenhum plano seed deve sobrar');
  const act22 = api.RDC665.actionFor(r22.id, s); assert.ok(act22); assert.equal(act22.source, 'requisito'); assert.equal(act22.origin, 'NC'); assert.equal(act22.opened_by_name, 'Alisson RT');
});

await check('ensure remove duplicatas do mesmo id (mantém a versão mais recente) e faz backfill Pendente sem sobrescrever edição', async () => {
  reset(); const s = S();
  await api.RDC665.saveRequirement('rdc665-req-022', Object.assign({ due_date: api.addDays(api.todayISO(), 20), note: 'edição local' }, NC22));
  const cur = JSON.parse(JSON.stringify(api.RDC665.req(22)));
  const old = JSON.parse(JSON.stringify(cur)); old.updated_at = '2020-01-01T00:00:00Z'; old.current.responsible = 'antigo';
  s.rdc_requirements.push(old);
  s.rdc_requirements.push({ id: 'rdc665-req-001', number: 1, updated_at: '2020-01-01T00:00:00Z' });
  api.RDC665.ensure(s);
  assert.equal(s.rdc_requirements.length, 146);
  const r22 = api.RDC665.req(22, s);
  assert.equal(r22.current.responsible, 'Qualidade / Compras'); assert.equal(r22.current.action_plan, NC22.action_plan); assert.equal(r22.baseline.status, 'NC');
  assert.ok(r22.history.some((h) => h.type === 'prazo') && r22.history.some((h) => h.type === 'plano')); // histórico preservado
  assert.equal(r22.current.status, 'NC'); assert.match(r22.history.find((h) => h.type === 'prazo').note, /edição local/);
  const r1 = api.RDC665.req(1, s); assert.equal(r1.baseline.status, 'C'); assert.equal(r1.current.status, 'Pendente'); assert.ok(r1.history.length >= 1);
  assert.equal(s.rdc_actions.length, 1); assert.equal(api.RDC665.actionFor(r22.id, s).source, 'requisito');
});

await check('migrateSettings cria coleções e baseline em estado antigo (sem chaves rdc_*) já com situação Pendente e 0 planos', async () => {
  const st = api.DB.empty(); st.settings = api.defaultSettings(); st.users = USERS.map((u) => ({ ...u }));
  delete st.rdc_requirements; delete st.rdc_actions; delete st.rdc_evaluations;
  api.migrateSettings(st);
  assert.equal(st.rdc_requirements.length, 146); assert.equal(st.rdc_actions.length, 0); assert.equal(st.rdc_evaluations.length, 0);
  const sum = api.RDC665.stats(st.rdc_requirements); assert.equal(sum.baseline.NC, 7); assert.equal(sum.Pendente, 146); assert.equal(sum.NC, 0); assert.equal(sum.pct, null);
});

/* ---------- 2. planos atuais somente para NC/OBS atuais e validações ---------- */
await check('saveRequirement valida só NC/OBS (responsável e plano obrigatórios); Pendente/Em análise não exigem plano nem geram plano', async () => {
  const id = 'rdc665-req-001'; const before = S().audit_logs.length;
  await rejectsWith(() => api.RDC665.saveRequirement(id, { status: 'NC' }), /responsável/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { status: 'NC', responsible: 'GQ' }), /plano de ação/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-014', { status: 'OBS', responsible: 'GQ' }), /plano de ação/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { status: 'XPTO' }), /Status inválido/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { due_date: '31/12/2026' }), /Prazo inválido/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement('nao-existe', { status: 'C' }), /não encontrado/i, 404);
  assert.equal(api.RDC665.req(1).current.status, 'Pendente'); assert.equal(api.RDC665.actionFor(id), null);
  assert.equal(S().audit_logs.length, before); // nada persistido/auditado nas tentativas inválidas
  // Pendente e Em análise NÃO exigem responsável/plano e não criam plano
  const r1 = await api.RDC665.saveRequirement(id, { status: 'Pendente', observation: 'Aguardando evidência do POP revisado' });
  assert.equal(r1.current.status, 'Pendente'); assert.equal(r1.current.responsible, ''); assert.equal(r1.current.action_plan, ''); assert.equal(r1.current.action_status, ''); assert.equal(api.RDC665.actionFor(id), null);
  const r2 = await api.RDC665.saveRequirement('rdc665-req-002', { status: 'Em análise', observation: 'Em análise pela Qualidade' });
  assert.equal(r2.current.status, 'Em análise'); assert.equal(api.RDC665.actionFor(r2.id, S()), null);
  assert.equal((S().rdc_actions || []).length, 0);
  // OBS atual gera plano atual com ator/now e origem atual (source requisito, nunca seed)
  const r14 = await api.RDC665.saveRequirement('rdc665-req-014', OBS14);
  const act = api.RDC665.actionFor(r14.id, S()); assert.ok(act, 'plano atual criado para OBS atual');
  assert.equal(act.source, 'requisito'); assert.equal(act.origin, 'OBS'); assert.equal(act.occurrence, ''); assert.equal(act.id, 'rdc665-act-014');
  assert.equal(act.opened_by, 'u-rt'); assert.equal(act.opened_by_name, 'Alisson RT'); assert.ok(act.opened_at);
  assert.equal(S().rdc_actions.length, 1);
  const sum = api.RDC665.stats(S().rdc_requirements); assert.equal(sum.Pendente, 144); assert.equal(sum['Em análise'], 1); assert.equal(sum.OBS, 1); assert.equal(sum.pending, 145);
  assert.equal(api.RDC665.req(14).baseline.status, 'OBS');
});

await check('salvar NC com responsável, prazo, evidência e plano: persiste, cria plano automático, histórico e auditoria', async () => {
  const id = 'rdc665-req-001'; const s = S();
  const r = await api.RDC665.saveRequirement(id, Object.assign({ due_date: '2026-12-31', observation: 'Aberta NC na reavaliação interna', note: 'reavaliação interna 2026' }, NC22));
  assert.equal(r.current.status, 'NC'); assert.equal(r.current.responsible, 'Qualidade / Compras'); assert.equal(r.current.due_date, '2026-12-31'); assert.equal(r.current.action_plan, NC22.action_plan);
  assert.equal(r.current.action_status, 'Aberta'); assert.equal(r.current.evidence, NC22.evidence); assert.equal(r.current.observation, 'Aberta NC na reavaliação interna');
  assert.equal(r.baseline.status, 'C', 'baseline nunca muda');
  const act = api.RDC665.actionFor(id, s); assert.ok(act, 'plano automático criado para item que virou NC'); assert.equal(act.source, 'requisito'); assert.equal(act.origin, 'NC'); assert.equal(act.id, 'rdc665-act-001');
  assert.equal(act.opened_by_name, 'Alisson RT'); assert.equal(act.occurrence, '');
  assert.equal(s.rdc_actions.length, 1);
  const types = r.history.map((h) => h.type); for (const t of ['baseline', 'status', 'prazo', 'plano', 'evidencia', 'observacao']) assert.ok(types.includes(t), 'histórico sem tipo ' + t);
  const hs = r.history.find((h) => h.type === 'status'); assert.equal(hs.from, 'Pendente'); assert.equal(hs.to, 'NC'); assert.equal(hs.by, 'u-rt'); assert.equal(hs.by_name, 'Alisson RT'); assert.ok(hs.at);
  assert.ok(s.audit_logs.some((l) => l.entity_name === 'rdc_requirements' && l.entity_id === id && l.action === 'update' && l.actor_name === 'Alisson RT' && /reavaliação interna 2026/.test(l.reason || '')));
  // persistiu no "IndexedDB" (stub) e recarrega mantendo tudo
  assert.ok(persisted); const saved = JSON.parse(persisted);
  api.DB.state = saved; api.migrateSettings(api.DB.state);
  const r2 = api.RDC665.req(1); assert.equal(r2.current.status, 'NC'); assert.equal(r2.current.responsible, 'Qualidade / Compras'); assert.equal(r2.current.due_date, '2026-12-31'); assert.equal(r2.current.action_plan, NC22.action_plan); assert.equal(r2.baseline.status, 'C'); assert.equal(r2.history.length, r.history.length); assert.equal(api.RDC665.actionFor(id).source, 'requisito');
  // voltar para Conforme mantém o plano como registro histórico
  await api.RDC665.saveRequirement(id, { status: 'C' });
  assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal(api.RDC665.actionRows().length, 1);
  // itens do baseline (7 NC + 1 OBS) seguem sem plano enquanto Pendentes
  assert.equal(api.RDC665.actionRows().filter((x) => x.action.requirement_id !== id).length, 0);
});

await check('7 NCs + 1 OBS do baseline NÃO viram planos automáticos; apenas NC/OBS atuais entram em actionRows (PA-665-nnn)', async () => {
  reset(); const s = S(); assert.equal(api.RDC665.actionRows(s).length, 0);
  await api.RDC665.saveRequirement('rdc665-req-022', NC22);
  await api.RDC665.saveRequirement('rdc665-req-014', OBS14);
  const rows = api.RDC665.actionRows(s);
  assert.equal(rows.length, 2); assert.deepEqual(rows.map((x) => x.number), [14, 22]);
  assert.deepEqual(rows.map((x) => x.code), ['PA-665-014', 'PA-665-022']);
  for (const row of rows) {
    assert.equal(row.action.source, 'requisito'); assert.equal(row.action.opened_by_name, 'Alisson RT'); assert.equal(row.action_status, 'Aberta'); assert.equal(row.overdue, false);
    assert.equal(row.origin, row.req.current.status); assert.equal(row.occurrence, ''); assert.equal(row.status, row.req.current.status);
  }
  assert.equal(api.RDC665.actionFor('rdc665-req-001', s), null);
  assert.equal(api.RDC665.stats(s).baseline.NC, 7); assert.equal(api.RDC665.req(22).baseline.status, 'NC');
});

await check('tratamento do plano: Concluída/Validada exigem evidência de eficácia; validar exige perfil Aprovar (RT/Diretoria)', async () => {
  reset(); const id = 'rdc665-req-022'; const s = S();
  await api.RDC665.saveRequirement(id, NC22);
  // Em andamento não exige eficácia
  let r = await api.RDC665.setActionStatus(id, 'Em andamento'); assert.equal(r.current.action_status, 'Em andamento');
  await rejectsWith(() => api.RDC665.setActionStatus(id, 'Concluída'), /evidência de eficácia/i, 400);
  await rejectsWith(() => api.RDC665.setActionStatus(id, 'Validada'), /evidência de eficácia/i, 400);
  r = await api.RDC665.saveRequirement(id, { action_status: 'Concluída', efficacy_evidence: 'Auditoria de verificação em 2026-12-15 sem recorrência.' });
  assert.equal(r.current.action_status, 'Concluída'); assert.ok(r.history.some((h) => h.type === 'eficacia')); assert.ok(r.history.some((h) => h.type === 'tratamento' && h.to === 'Concluída'));
  // GQ pode editar (E) mas não validar (sem A)
  asUser('u-gq'); assert.equal(api.can('conformidade_rdc', 'A'), false); assert.equal(api.can('conformidade_rdc', 'E'), true);
  await rejectsWith(() => api.RDC665.setActionStatus(id, 'Validada'), /Acesso negado \(403\)/i, 403);
  assert.equal(api.RDC665.req(22).current.action_status, 'Concluída');
  const rq = await api.RDC665.saveRequirement(id, { responsible: 'GQ / Compras' }); assert.equal(rq.current.responsible, 'GQ / Compras');
  // Diretoria tem A (sem E): pode validar o plano concluído e apenas isso
  asUser('u-dir'); assert.equal(api.can('conformidade_rdc', 'A'), true); assert.equal(api.can('conformidade_rdc', 'E'), false);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { responsible: 'Outro' }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { action_status: 'Em andamento' }), /Acesso negado \(403\)/i, 403);
  const rv = await api.RDC665.setActionStatus(id, 'Validada');
  assert.equal(rv.current.action_status, 'Validada'); assert.equal(rv.history.find((h) => h.type === 'tratamento' && h.to === 'Validada').by_name, 'Kessia Diretoria');
  assert.ok(s.audit_logs.some((l) => l.entity_name === 'rdc_requirements' && l.entity_id === id && l.actor_role === 'DIRETORIA' && /Validada/.test(l.reason || '')));
  assert.equal(api.RDC665.req(22).baseline.status, 'NC');
  // RT valida plano de item que virou NC fora do seed
  asUser('u-rt'); await api.RDC665.saveRequirement('rdc665-req-002', { status: 'NC', responsible: 'GQ', action_plan: 'Ação corretiva', efficacy_evidence: 'Sem recorrência em 30 dias.' });
  const r2 = await api.RDC665.setActionStatus('rdc665-req-002', 'Validada'); assert.equal(r2.current.action_status, 'Validada');
});

/* ---------- 4. filtros ---------- */
await check('filtros refletem a situação atual (Pendente por padrão) e viram NC/OBS/NA só após avaliação', async () => {
  const s = S(); const all = api.RDC665.requirements(s); const F = (f) => api.RDC665.filter(all, f);
  assert.equal(F({}).length, 146);
  assert.equal(F({ status: 'NC' }).length, 0); assert.equal(F({ only: 'nc' }).length, 0); assert.equal(F({ only: 'obs' }).length, 0); assert.equal(F({ only: 'na' }).length, 0);
  assert.equal(F({ only: 'open' }).length, 146); assert.equal(F({ only: 'demand' }).length, 0); assert.equal(F({ only: 'pend' }).length, 146);
  const chapters = api.RDC665.chapterStats(all); assert.equal(chapters.length, 8); assert.equal(chapters.reduce((a, c) => a + c.total, 0), 146);
  assert.ok(chapters.every((c) => c.pct == null && c.Pendente === c.total && (c.baseline.pct != null || c.baseline.NA === c.total)));
  const ch = chapters[0].chapter; assert.equal(F({ chapter: ch }).length, chapters[0].total); assert.ok(api.RDC665.chapterStats(F({ chapter: ch })).length === 1);
  assert.equal(F({ responsible: '__none__' }).length, 146);
  assert.ok(api.RDC665.responsibleOptions(all).length >= 1);
  // texto livre continua encontrando pelo nº, item, ocorrência baseline, documento e acento-insensível
  assert.deepEqual(F({ q: '#22' }).map((r) => r.number).includes(22), true);
  assert.ok(F({ q: 'item 22' }).some((r) => r.number === 22));
  const occ = api.RDC665.req(22).baseline.occurrence.split(' ')[0]; assert.ok(F({ q: occ }).length >= 1);
  const byDoc = F({ doc: 'pop-004' }); const pop4 = F({ q: 'POP-004' }); assert.ok(byDoc.length > 0 && pop4.length > 0); assert.ok(byDoc.every((r) => r.doc_codes.includes('POP-004'))); assert.ok(byDoc.every((r) => pop4.includes(r)), 'filtro por documento deve ser subconjunto da busca por texto');
  assert.equal(F({ doc: 'POP-004' }).length, all.filter((r) => (r.doc_codes || []).includes('POP-004')).length);
  assert.equal(F({ doc: 'POP-004', chapter: 'Capítulo inexistente' }).length, 0);
  assert.equal(F({ q: 'ncs abertas rdc 665' }).length, 0);
  // após avaliação: item 22 NC, item 14 OBS, item 3 Pendente com observação
  asUser('u-rt'); await api.RDC665.saveRequirement('rdc665-req-022', NC22); await api.RDC665.saveRequirement('rdc665-req-014', OBS14); await api.RDC665.saveRequirement('rdc665-req-003', { status: 'Pendente', observation: 'aguardando registro' });
  const all2 = api.RDC665.requirements(S()); const F2 = (f) => api.RDC665.filter(all2, f);
  assert.equal(F2({ only: 'pend' }).length, 144); assert.equal(F2({ status: 'Pendente' })[0].number, 1); assert.equal(api.RDC665.stats(all2).Pendente, 144);
  assert.deepEqual(F2({ only: 'nc' }).map((r) => r.number), [22]); assert.deepEqual(F2({ only: 'obs' }).map((r) => r.number), [14]);
  assert.equal(F2({ only: 'open' }).length, 146); assert.equal(F2({ only: 'demand' }).length, 2); assert.equal(F2({ only: 'na' }).length, 0);
  assert.ok(F2({ responsible: 'Qualidade / Compras' }).some((r) => r.number === 22)); assert.equal(F2({ responsible: '__none__' }).length, 144);
  assert.equal(F2({ q: 'ncs abertas rdc 665' }).length, 1);
  const chObj = api.RDC665.chapterStats(all2).find((c) => c.chapter === api.RDC665.req(22).chapter); assert.equal(chObj.NC, 1); assert.equal(F2({ chapter: chObj.chapter, status: 'NC' }).length, 1);
  const sec0 = api.RDC665.req(22).section; assert.ok(F2({ chapter: chObj.chapter, section: sec0 }).every((r) => r.chapter === chObj.chapter && r.section === sec0));
});

/* ---------- 5. vínculos e cobertura ---------- */
await check('vínculos editáveis POP/MAN/RQ: adicionar/remover, histórico, auditoria, baseline preservado, validação de código', async () => {
  const s = S(); const r1 = api.RDC665.req(1); const baseDocs = r1.baseline.doc_codes.slice(); const baseRqs = r1.baseline.rq_codes.slice();
  const before = s.audit_logs.length;
  await rejectsWith(() => api.RDC665.setLinks('rdc665-req-001', { doc_codes: ['XYZ-1'] }), /Código de documento inválido/i, 400);
  await rejectsWith(() => api.RDC665.setLinks('rdc665-req-001', { rq_codes: ['POP-001'] }), /Código de RQ inválido/i, 400);
  assert.equal(s.audit_logs.length, before);
  const r = await api.RDC665.setLinks('rdc665-req-001', { doc_codes: [...r1.doc_codes, 'POP-004', 'POP-999'], rq_codes: [...r1.rq_codes, 'RQ-999'] }, { note: 'vínculo manual' });
  assert.ok(r.doc_codes.includes('POP-004') && r.doc_codes.includes('POP-999')); assert.ok(r.rq_codes.includes('RQ-999'));
  assert.deepEqual(r.baseline.doc_codes, baseDocs); assert.deepEqual(r.baseline.rq_codes, baseRqs);
  const hv = r.history[r.history.length - 1]; assert.equal(hv.type, 'vinculo'); assert.match(hv.note, /adicionado\(s\) POP-004, POP-999, RQ-999/); assert.match(hv.note, /vínculo manual/);
  assert.ok(s.audit_logs.some((l) => l.entity_name === 'rdc_requirements' && l.entity_id === r.id && /vínculos atualizados/.test(l.reason || '')));
  const r2 = await api.RDC665.setLinks('rdc665-req-001', { doc_codes: r.doc_codes.filter((c) => c !== 'POP-999') }, { note: 'remoção' });
  assert.ok(!r2.doc_codes.includes('POP-999')); assert.ok(r2.doc_codes.includes('POP-004')); assert.match(r2.history[r2.history.length - 1].note, /removido\(s\) POP-999/);
  const hLen = r2.history.length; await api.RDC665.setLinks('rdc665-req-001', { doc_codes: r2.doc_codes }); assert.equal(r2.history.length, hLen);
  const cov = api.RDC665.docCoverage('POP-004', s); assert.ok(cov.requirements.some((x) => x.number === 1)); assert.equal(cov.linked, cov.requirements.length); assert.ok(cov.total === 146);
  assert.equal(cov.pct, null); assert.equal(cov.evaluated, 0); assert.equal(cov.Pendente, cov.linked);
  assert.equal(api.RDC665.docCoverage('POP-021', s).linked, 0); assert.equal(api.RDC665.docCoverage('POP-021', s).pct, null);
  await rejectsWith(() => api.RDC665.setLinks('nao-existe', {}), /não encontrado/i, 404);
});

await check('cobertura por documento: vínculo é cobertura documental (não conformidade); sem avaliação fica pct=null/pendente', async () => {
  const s = S(); await api.RDC665.setLinks('rdc665-req-001', { doc_codes: ['POP-001', 'POP-999'] }, { note: 'vínculo com código citado sem documento ativo' });
  const covs = api.RDC665.coverageByDoc(s); const pop4 = covs.find((c) => c.code === 'POP-004'); const pop21 = covs.find((c) => c.code === 'POP-021');
  assert.ok(pop4 && pop4.doc && pop4.linked > 0); assert.ok(pop4.C + pop4.NC + pop4.OBS + pop4.NA + pop4.Pendente + pop4['Em análise'] === pop4.linked);
  assert.equal(pop4.pct, null); assert.equal(pop4.Pendente, pop4.linked);
  assert.ok(pop21 && pop21.doc && pop21.linked === 0 && pop21.pct == null);
  assert.ok(covs.some((c) => c.code === 'MAN-001')); assert.ok(covs.some((c) => c.code === 'POP-999' && !c.doc)); // citado sem documento ativo
  assert.ok(covs.every((c) => c.total === 146)); assert.ok(covs.every((c) => c.pct == null), 'nenhum documento tem conformidade atual sem reavaliação');
  const somaLinks = covs.reduce((a, c) => a + c.linked, 0); const totalLinks = api.RDC665.requirements(s).reduce((a, r) => a + (r.doc_codes || []).length, 0); assert.equal(somaLinks, totalLinks);
});

/* ---------- 6. RQs / registros esperados ---------- */
await check('rqTarget: RQ sem documento ativo = registro esperado/pendente; com rotina aponta para Agenda; com RQ ativo/template abre registro', async () => {
  const s = S(); const anyRq = (api.RDC665_SEED.flatMap((x) => x.rq_codes || [])[0]) || 'RQ-010'; assert.match(anyRq, /^RQ-\d{3}$/);
  let t = api.RDC665.rqTarget(anyRq, s); assert.equal(t.kind, 'pending'); assert.equal(t.href, '#/formularios'); assert.equal(t.label, 'Registro esperado (pendente)'); assert.equal(t.routines.length, 0);
  s.routines.push({ id: 'rot-1', title: 'Rotina que gera ' + anyRq, frequency_type: 'weekly', interval_days: 7, responsible_role: 'GQ', related_rq_codes: [anyRq], is_active: true, start_at: api.todayISO(), source_version_id: null });
  t = api.RDC665.rqTarget(anyRq, s); assert.equal(t.kind, 'pending'); assert.equal(t.href, '#/agenda'); assert.equal(t.routines.length, 1);
  s.routines[0].is_active = false; assert.equal(api.RDC665.rqTarget(anyRq, s).routines.length, 0);
  s.documents.push({ id: 'doc-rq10', code: 'RQ-010', doc_type: 'RQ', title: 'Registro de Limpeza', status: 'active', current_version_id: 'v-rq10', created_at: api.nowUTC() });
  s.form_templates.push({ id: 'tpl-rq10', document_id: 'doc-rq10', name: 'Registro de Limpeza', is_active: true, schema_json: {} });
  t = api.RDC665.rqTarget('RQ-010', s); assert.equal(t.kind, 'doc'); assert.equal(t.href, '#/registros/rapido/tpl-rq10'); assert.ok(t.doc && t.template);
  s.form_templates[0].is_active = false; t = api.RDC665.rqTarget('RQ-010', s); assert.equal(t.kind, 'doc'); assert.equal(t.href, '#/documentos/doc-rq10');
});

/* ---------- 7. permissões ---------- */
await check('matriz de permissões conformidade_rdc: RT/DIRETORIA/GQ/LIDER/OPERADOR/AUDITOR e auditor temporário', async () => {
  const P = api.PERM.conformidade_rdc; assert.ok(P);
  for (const role of ['RT', 'DIRETORIA', 'GQ', 'LIDER', 'OPERADOR', 'AUDITOR']) { assert.equal(typeof P[role], 'string'); assert.ok(!P[role].includes('X')); assert.ok(P[role].includes('V')); }
  assert.equal(P.RT, 'VCEAR'); assert.equal(P.DIRETORIA, 'VAR'); assert.equal(P.GQ, 'VCER'); assert.equal(P.LIDER, 'V'); assert.equal(P.OPERADOR, 'V'); assert.equal(P.AUDITOR, 'VR');
  const expect = { 'u-rt': { V: 1, C: 1, E: 1, A: 1, R: 1 }, 'u-dir': { V: 1, C: 0, E: 0, A: 1, R: 1 }, 'u-gq': { V: 1, C: 1, E: 1, A: 0, R: 1 }, 'u-lid': { V: 1, C: 0, E: 0, A: 0, R: 0 }, 'u-op': { V: 1, C: 0, E: 0, A: 0, R: 0 }, 'u-aud': { V: 1, C: 0, E: 0, A: 0, R: 1 } };
  for (const [uid, m] of Object.entries(expect)) { asUser(uid); for (const [l, v] of Object.entries(m)) assert.equal(api.can('conformidade_rdc', l), !!v, uid + ' ' + l); }
  asUser('u-op'); const deniedBefore = S().audit_logs.filter((l) => l.action === 'access.denied').length;
  await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-001', { status: 'C' }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.setLinks('rdc665-req-001', { doc_codes: ['POP-004'] }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.createEvaluation({}), /Acesso negado \(403\)/i, 403);
  await rejectsWith(async () => api.RDC665.exportCSV(), /Acesso negado \(403\)/i, 403);
  await rejectsWith(async () => api.RDC665.exportPDF(), /Acesso negado \(403\)/i, 403);
  assert.equal(S().audit_logs.filter((l) => l.action === 'access.denied').length, deniedBefore + 5);
  asUser('u-lid'); await rejectsWith(async () => api.RDC665.exportCSV(), /Acesso negado \(403\)/i, 403);
  asUser('u-aud'); assert.equal(api.can('conformidade_rdc', 'R'), true); await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-001', { status: 'C' }), /Acesso negado \(403\)/i, 403);
  asUser('u-rt'); api.Auth.session = { temp: true, temp_id: 'temp-1' }; assert.equal(api.can('conformidade_rdc', 'V'), true); assert.equal(api.can('conformidade_rdc', 'R'), true); assert.equal(api.can('conformidade_rdc', 'E'), false); assert.equal(api.can('conformidade_rdc', 'C'), false); assert.equal(api.can('conformidade_rdc', 'A'), false);
  await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-001', { status: 'C' }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.createEvaluation({}), /Acesso negado \(403\)/i, 403);
  const name = await api.RDC665.exportCSV(); assert.match(name, /^conformidade_rdc665_.*\.csv$/); assert.ok(lastCsv && lastCsv.blob);
  assert.ok(api.MODULES.some((m) => m[0] === 'conformidade_rdc' && /RDC 665/.test(m[1]))); assert.ok(api.Routes.conformidade_rdc && api.Routes.conformidade_rdc.module === 'conformidade_rdc');
  assert.equal(api.routeFor('conformidade_rdc'), 'conformidade-rdc');
});

/* ---------- 8. avaliações internas ---------- */
await check('avaliação interna: resultado NC/OBS exige responsável/plano atuais (sem fallback do seed); Pendente não exige; aplicar atualiza situação/histórico e NUNCA altera baseline', async () => {
  const s = S(); const base22 = JSON.stringify(api.RDC665.req(22).baseline); const base1 = JSON.stringify(api.RDC665.req(1).baseline); const base2 = JSON.stringify(api.RDC665.req(2).baseline);
  await rejectsWith(() => api.RDC665.createEvaluation({ date: 'data-ruim' }), /Data da avaliação inválida/i, 400);
  await rejectsWith(() => api.RDC665.createEvaluation({ results: [{ number: 1, result: 'ZZZ' }] }), /Resultado inválido/i, 400);
  asUser('u-gq');
  const ev = await api.RDC665.createEvaluation({ date: api.todayISO(), type: 'Auditoria interna', title: '1º ciclo de reavaliação RDC 665', auditor: 'Ana GQ', notes: 'Escopo completo', results: [{ number: 22, result: 'C', note: 'Evidência de compra regularizada' }, { number: 2, result: 'NC', note: 'Sem responsável ainda' }, { number: 14, result: 'OBS', note: 'Mantida observação' }, { number: 1, result: 'Pendente', note: 'Aguardando POP revisado' }] });
  assert.match(ev.code, /^AV-RDC-\d{4}-001$/); assert.equal(ev.status, 'Registrada'); assert.equal(ev.results.length, 146);
  assert.equal(ev.results.find((x) => x.number === 22).result, 'C'); assert.equal(ev.results.find((x) => x.number === 22).note, 'Evidência de compra regularizada');
  assert.equal(ev.results.find((x) => x.number === 2).result, 'NC'); assert.equal(ev.results.find((x) => x.number === 1).result, 'Pendente'); assert.equal(ev.results.find((x) => x.number === 3).result, 'Pendente'); // não informado = status atual
  const cnt = api.RDC665.evalCounts(ev); assert.equal(cnt.C, 1); assert.equal(cnt.NC, 1); assert.equal(cnt.OBS, 1); assert.equal(cnt.Pendente, 143); assert.equal(cnt.NA, 0);
  // antes de aplicar nada muda
  assert.equal(api.RDC665.req(22).current.status, 'Pendente'); assert.equal(api.RDC665.req(1).current.status, 'Pendente'); assert.equal((s.rdc_evaluations || []).length, 1);
  // aplicar com NC/OBS sem responsável/plano deve ser bloqueado sem alterar nada (inclusive não usa sugestões do seed)
  await rejectsWith(() => api.RDC665.applyEvaluation(ev.id), /#2 \(responsável e plano de ação\), #14 \(responsável e plano de ação\)/, 400);
  await assert.rejects(() => api.RDC665.applyEvaluation(ev.id), /resultado NC\/OBS.*Nada foi alterado/i);
  assert.equal(ev.status, 'Registrada'); assert.equal(api.RDC665.req(1).current.status, 'Pendente'); assert.equal(api.RDC665.req(22).current.status, 'Pendente'); assert.equal(api.RDC665.req(22).current.last_evaluation, null); assert.equal(api.RDC665.actionFor('rdc665-req-001', s), null); assert.equal(api.RDC665.actionFor('rdc665-req-002', s), null); assert.equal(api.RDC665.actionFor('rdc665-req-014', s), null);
  // prepara itens #2 e #14 com responsável e plano atuais (ainda Pendentes — não gera plano por si só)
  asUser('u-gq');
  await api.RDC665.saveRequirement('rdc665-req-002', { responsible: 'GQ', action_plan: 'Ação para NC do item 2' });
  await api.RDC665.saveRequirement('rdc665-req-014', { responsible: 'GQ', action_plan: 'Ação para OBS do item 14' });
  assert.equal(api.RDC665.req(2).current.status, 'Pendente'); assert.equal(api.RDC665.actionFor('rdc665-req-002', S()), null);
  const res = await api.RDC665.applyEvaluation(ev.id); assert.equal(res.changed, 3); // #22 P->C, #2 P->NC, #14 P->OBS; #1 continua Pendente
  const r22 = api.RDC665.req(22); assert.equal(r22.current.status, 'C'); assert.equal(r22.current.last_evaluation.code, ev.code); assert.equal(r22.current.last_evaluation.result, 'C');
  const h22 = r22.history[r22.history.length - 1]; assert.equal(h22.type, 'avaliacao'); assert.equal(h22.from, 'Pendente'); assert.equal(h22.to, 'C'); assert.match(h22.note, /1º ciclo de reavaliação RDC 665.*Evidência de compra regularizada/);
  assert.equal(JSON.stringify(r22.baseline), base22, 'baseline do item 22 intacto'); assert.equal(JSON.stringify(api.RDC665.req(1).baseline), base1); assert.equal(JSON.stringify(api.RDC665.req(2).baseline), base2);
  const r2 = api.RDC665.req(2); assert.equal(r2.current.status, 'NC'); assert.equal(r2.current.action_status, 'Aberta'); const act2 = api.RDC665.actionFor(r2.id, S()); assert.ok(act2); assert.equal(act2.source, 'requisito'); assert.equal(act2.origin, 'NC'); assert.equal(act2.opened_by_name, 'Ana GQ');
  const r14 = api.RDC665.req(14); assert.equal(r14.current.status, 'OBS'); const act14 = api.RDC665.actionFor(r14.id, S()); assert.ok(act14); assert.equal(act14.origin, 'OBS'); assert.equal(act14.source, 'requisito');
  const r1 = api.RDC665.req(1); assert.equal(r1.current.status, 'Pendente'); assert.equal(r1.current.last_evaluation.code, ev.code); assert.equal(api.RDC665.actionFor(r1.id, S()), null); // Pendente não gera plano
  const evNow = S().rdc_evaluations.find((x) => x.id === ev.id); assert.equal((S().rdc_evaluations || []).length, 1); assert.equal(evNow.status, 'Aplicada'); assert.ok(evNow.applied_at && evNow.applied_by_name === 'Ana GQ');
  assert.ok(S().audit_logs.some((l) => l.entity_name === 'rdc_evaluations' && l.entity_id === ev.id && l.action === 'create'));
  assert.ok(S().audit_logs.some((l) => l.entity_name === 'rdc_evaluations' && l.entity_id === ev.id && l.action === 'update' && /aplicados/i.test(l.reason || '')));
  await rejectsWith(() => api.RDC665.applyEvaluation(ev.id), /já foi aplicada/i, 409);
  // 2º ciclo: item 22 vira NC mas está sem responsável/plano -> bloqueia e não persiste a avaliação (rollback da transação)
  await rejectsWith(() => api.RDC665.createEvaluation({ date: api.addDays(api.todayISO(), 1), type: 'Reavaliação', title: '2º ciclo', results: { 22: 'NC', 2: 'C', 14: 'Pendente', 1: 'C' } }, { apply: true }), /#22 \(responsável e plano de ação\)/, 400);
  assert.equal(S().rdc_evaluations.length, 1); assert.equal(api.RDC665.req(22).current.status, 'C');
  await api.RDC665.saveRequirement('rdc665-req-022', { responsible: 'Qualidade / Compras', action_plan: 'Plano atual do item 22' });
  const ev2 = await api.RDC665.createEvaluation({ date: api.addDays(api.todayISO(), 1), type: 'Reavaliação', title: '2º ciclo', results: { 22: 'NC', 2: 'C', 14: 'Pendente', 1: 'C' } }, { apply: true });
  assert.match(ev2.code, /^AV-RDC-\d{4}-002$/); assert.equal(ev2.status, 'Aplicada');
  assert.equal(api.RDC665.req(22).current.status, 'NC'); assert.equal(api.RDC665.req(2).current.status, 'C'); assert.equal(api.RDC665.req(14).current.status, 'Pendente'); assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal(api.RDC665.req(22).current.last_evaluation.code, ev2.code);
  const act22 = api.RDC665.actionFor('rdc665-req-022', S()); assert.ok(act22); assert.equal(act22.source, 'requisito'); assert.equal(act22.origin, 'NC');
  assert.equal(S().rdc_evaluations.length, 2); assert.equal(api.RDC665.req(22).history.filter((h) => h.type === 'avaliacao').length, 2);
  assert.equal(api.RDC665.req(22).baseline.status, 'NC'); assert.equal(api.RDC665.req(22).baseline.date, '2023-10-25');
});

/* ---------- 9. UI honesta (helpers sem DOM) ---------- */
await check('UI: dashboard mostra "Não avaliada" e baseline histórico (não conformidade atual); badge de documento e cobertura não viram conformidade', async () => {
  reset(); const s = S();
  const dash = api.rdcDashboardHtml(s);
  for (const k of ['% Conformidade atual', 'Não avaliada', '0 de 146 reavaliados', 'baseline out/2023 (histórico)', 'não é conformidade atual', 'Situação atual ainda não avaliada', 'histórico, não é a situação atual', 'Planos de ação em aberto', 'Avaliações internas']) assert.ok(dash.includes(k), 'dashboard sem: ' + k);
  assert.ok(!dash.includes('C / (C + NC + OBS) · baseline out/2023:'));
  assert.ok(!/baseline out\/2023: <b>94,0%<\/b>/.test(dash), 'baseline não pode aparecer como % atual');
  // badge no documento: vínculos = cobertura documental + estado de avaliação separado
  const badge = api.rdcDocCoverageBadge({ code: 'POP-004' });
  assert.ok(badge.includes('requisito(s) vinculado(s)'), badge); assert.ok(badge.includes('pendente de reavaliação'), badge); assert.ok(!badge.includes('badge green'), 'cobertura não pode parecer conformidade comprovada');
  const badgeVisible = badge.replace(/<[^>]+>/g, ' ');
  assert.ok(!/conformidade|%/i.test(badgeVisible), 'texto visível do badge não deve sugerir conformidade: ' + badgeVisible);
  assert.ok(api.rdcDocCoverageBadge({ code: 'POP-021' }).includes('sem requisitos vinculados'));
  const linkedPop4 = api.RDC665.requirements(s).find((r) => (r.doc_codes || []).includes('POP-004'));
  assert.ok(linkedPop4, 'deve existir requisito vinculado ao POP-004');
  await api.RDC665.saveRequirement(linkedPop4.id, { status: 'C', evidence: 'POP-004 revisado e treinado' });
  const badge2 = api.rdcDocCoverageBadge({ code: 'POP-004' });
  assert.ok(badge2.includes('avaliação atual: 1 C · 0 NC · 0 OBS'), badge2); assert.ok(!badge2.includes('pendente de reavaliação'));
  // aba Cobertura por documento
  const docs = api.rdcDocsTabHtml(s);
  for (const k of ['Cobertura documental', 'não é conformidade', 'pendente de reavaliação', 'Avaliação atual', 'pendente de reavaliação']) assert.ok(docs.includes(k), 'docs sem: ' + k);
  assert.ok(!docs.includes('% Conformidade do documento'));
  // linha e detalhe do item Pendente
  const row = api.rdcRowHtml(api.RDC665.req(22, s)); assert.ok(row.includes('Pendente') && row.includes('baseline: NC') && row.includes('somente baseline 2023'), row.slice(0, 400));
  const det = api.rdcDetailHtml(api.RDC665.req(22, s), { canE: true, canA: true });
  for (const k of ['situação atual diferente do baseline', 'não reavaliado na situação atual', 'Baseline oficial out/2023', 'histórico', 'Responsável (obrigatório para NC / OBS)', 'Plano de ação (obrigatório para NC / OBS)', 'Situação atual considera somente itens avaliados com evidência; o baseline de out/2023 é histórico.']) assert.ok(det.includes(k), 'detalhe sem: ' + k);
  assert.ok(!det.includes('NC / OBS / Pendente')); assert.ok(!det.includes('baseline mantido'));
  // datas do módulo e textos-fonte
  const pageSrc = src('page_conformidade_rdc.js');
  for (const k of ['0 de ${sum.total} reavaliados', 'Diagnóstico de registros do SGQ', 'Nenhum item foi declarado conforme automaticamente; a avaliação é do RT/auditor.', 'As <b>7 NCs</b> e a <b>1 OBS</b> do baseline de outubro/2023 são <b>histórico</b>', 'Planos de ação atuais']) assert.ok(pageSrc.includes(k), 'fonte da página sem: ' + k);
  assert.ok(!pageSrc.includes('foram transformadas em planos de ação rastreáveis')); assert.ok(!pageSrc.includes('baseline mantido')); assert.ok(!pageSrc.includes('Cobertura RDC = requisitos do checklist vinculados ao documento · % Conformidade'));
});

await check('UI: painel "Diagnóstico de registros do SGQ" conta registros reais e avisa que avaliação é do RT/auditor; aba Planos vazia é honesta', async () => {
  reset(); const s = S();
  s.form_submissions.push({ id: 'fs-1' }); s.audits.push({ id: 'au-1' }); s.trainings.push({ id: 'tr-1' }); s.suppliers.push({ id: 'sup-1' }); s.supplier_evaluations.push({ id: 'se-1' });
  s.risk_assessments.push({ id: 'r-1' }); s.management_reviews.push({ id: 'mr-1' }); s.production_batches.push({ id: 'pb-1' }); s.receiving_inspections.push({ id: 'ri-1' });
  s.non_conformities.push({ id: 'n-1', status: 'voided', voided: true }, { id: 'n-2', status: 'open' });
  s.capas.push({ id: 'c-1', status: 'voided', voided: true }, { id: 'c-2', status: 'open' });
  s.routine_executions.push({ id: 're-1', status: 'done' }, { id: 're-2', status: 'done', form_submission_id: 'fs-1' }, { id: 're-3', status: 'done', evidence_attachment_id: 'at-1' }, { id: 're-4', status: 'done' }, { id: 're-5', status: 'pending' });
  const d = api.rdcDiagnostics(s);
  assert.equal(d.form_submissions, 1); assert.equal(d.pop_man_active, 5); assert.equal(d.rdc_evaluations, 0); assert.equal(d.audits, 1); assert.equal(d.trainings, 1);
  assert.equal(d.non_conformities_valid, 1); assert.equal(d.non_conformities_voided, 1); assert.equal(d.capas_valid, 1); assert.equal(d.capas_voided, 1);
  assert.equal(d.suppliers, 1); assert.equal(d.supplier_evaluations, 1); assert.equal(d.risk_assessments, 1); assert.equal(d.management_reviews, 1); assert.equal(d.production_batches, 1); assert.equal(d.receiving_inspections, 1);
  assert.equal(d.routine_done, 4); assert.equal(d.routine_done_without_record, 2);
  const diag = api.rdcDiagHtml(s);
  for (const k of ['Diagnóstico de registros do SGQ', 'Formulários preenchidos (form_submissions)', 'POP/MAN ativos', 'Avaliações internas', 'Auditorias', 'Treinamentos', 'NCs válidas (não anuladas)', 'CAPAs válidas (não anuladas)', 'Fornecedores / avaliações', 'Riscos (avaliações de risco)', 'Revisões gerenciais', 'Lotes de produção', 'Inspeções de recebimento', 'Rotinas concluídas sem formulário/evidência', 'Nenhum item foi declarado conforme automaticamente; a avaliação é do RT/auditor.']) assert.ok(diag.includes(k), 'diagnóstico sem: ' + k);
  // aba Planos sem planos atuais
  const plans = api.rdcPlanosTabHtml(S(), { canE: true, canA: true });
  for (const k of ['Nenhum plano de ação atual', 'são <b>histórico</b>', 'não foram transformadas automaticamente em planos atuais', '146</b> item(ns) pendente(s) de reavaliação', 'Planos de ação atuais']) assert.ok(plans.includes(k), 'planos sem: ' + k);
  assert.ok(!plans.includes('foram transformadas em planos de ação rastreáveis'));
  await api.RDC665.saveRequirement('rdc665-req-022', NC22);
  const plans2 = api.rdcPlanosTabHtml(S(), { canE: true, canA: true });
  assert.ok(plans2.includes('PA-665-022') && plans2.includes('Planos de ação atuais') && !plans2.includes('Nenhum plano de ação atual'));
});

/* ---------- 10. exportação CSV / PDF ---------- */
await check('exportação CSV (BOM, ;, 146 linhas + cabeçalho; baseline histórico separado da situação atual) e PDF sem DOM', async () => {
  reset();
  const csv = api.RDC665.csv(); const lines = csv.split('\r\n'); assert.equal(lines.length, 147);
  const head = lines[0].split(';'); for (const col of ['Nº', 'Requisito', 'Status atual', 'Status baseline (histórico)', 'Ocorrência/NC baseline (histórico)', 'Evidência 2023 (baseline)', 'Responsável atual', 'Prazo', 'Plano de ação', 'Status do tratamento', 'Evidência de eficácia', 'Documentos vinculados', 'RQs vinculados']) assert.ok(head.includes(col), 'coluna ausente: ' + col);
  assert.ok(lines[22].startsWith('22;')); const c22 = lines[22].split(';'); assert.equal(c22[5], 'Pendente (Pendente)'); assert.equal(c22[6], 'Não conforme (NC)'); // atual Pendente, baseline NC histórico
  const c1 = lines[1].split(';'); assert.equal(c1[5], 'Pendente (Pendente)'); assert.equal(c1[6], 'Conforme (C)');
  assert.equal(lines.filter((l) => l.includes('Não conforme (NC)')).length, 7); assert.equal(lines.filter((l) => l.includes('Pendente (Pendente)')).length, 146);
  assert.equal(lines.filter((l) => /\bAberta;/.test(l)).length, 0, 'nenhum plano atual no CSV vazio');
  // exportação via UI (stub de download): CSV com BOM e nome
  const nameCsv = await api.RDC665.exportCSV(); assert.match(nameCsv, /^conformidade_rdc665_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.ok(lastCsv && lastCsv.blob && lastCsv.name === nameCsv); const bytesCsv = new Uint8Array(await lastCsv.blob.arrayBuffer()); assert.deepEqual([...bytesCsv.slice(0, 3)], [0xEF, 0xBB, 0xBF], 'BOM UTF-8 no início do arquivo'); const textCsv = await lastCsv.blob.text(); assert.ok(textCsv.split('\r\n').length === 147); assert.ok(textCsv.includes('\r\n'));
  // filtrado (após marcar item 22 como NC atual)
  await api.RDC665.saveRequirement('rdc665-req-022', NC22);
  const nameF = await api.RDC665.exportCSV(api.RDC665.filter(api.RDC665.requirements(), { only: 'nc' }), { suffix: 'filtrado' }); assert.match(nameF, /_filtrado\.csv$/);
  const txtF = await lastCsv.blob.text(); assert.equal(txtF.split('\r\n').length, 2); // cabeçalho + 1 NC atual
  assert.ok(txtF.split('\r\n')[1].startsWith('22;'));
  // PDF puro (situação Pendente / mista)
  const buf = api.RDC665.pdfBuffer(); assert.ok(buf instanceof ArrayBuffer, 'PDFDoc.build devolve ArrayBuffer'); const ub = new Uint8Array(buf); assert.ok(ub.length > 5000);
  const headTxt = Buffer.from(ub.slice(0, 8)).toString('latin1'); assert.match(headTxt, /^%PDF-/);
  const raw = Buffer.from(ub).toString('latin1'); assert.match(raw, /%%EOF/);
  // exportação via UI (stub savePDF)
  const namePdf = await api.RDC665.exportPDF(undefined, { filterNote: 'somente NCs' }); assert.match(namePdf, /^Conformidade_RDC665_\d{4}-\d{2}-\d{2}\.pdf$/); assert.ok(lastPdf && lastPdf.buf && lastPdf.name === namePdf && lastPdf.buf instanceof ArrayBuffer);
  // pacote usado pelo Dossiê (07_Conformidade_RDC_665)
  const rep = api.RDC665.buildDocCoverageReport(); assert.ok(rep.pdf instanceof ArrayBuffer && rep.pdf.byteLength > 5000); assert.equal(rep.csv.charCodeAt(0), 0xFEFF); assert.equal(rep.csv.split('\r\n').length, 147);
  // textos do PDF/CSV deixam claro baseline histórico x situação atual
  const modSrc = src('rdc665.js');
  for (const k of ['NÃO representa conformidade atual', 'Situação atual ainda NÃO AVALIADA', 'Planos de ação atuais — NC / OBS', 'Baseline = resultado HISTÓRICO', 'NÃO representa a situação atual', 'Status baseline (histórico)']) assert.ok(modSrc.includes(k), 'rdc665.js sem texto: ' + k);
  assert.ok(!modSrc.includes('7 NCs + 1 OBS do baseline entram na carga inicial'));
});

/* ---------- 11. Assistente IA (contexto, totais, busca, prompt) ---------- */
await check('Assistente IA: totais iniciais honestos (C=0, NC=0, OBS=0, NA=0, Pendente=146, pct=null, baseline histórico intacto, actions=0); cenário com NC/OBS e avaliação', async () => {
  reset();
  const ctxNc = api.AssistantContext.build('Quais NCs da RDC 665 estão abertas?', { maxChars: 60000 });
  for (const k of ['rdc665_actions', 'rdc665_requirements', 'rdc665_doc_coverage']) assert.ok(Array.isArray(ctxNc.data.sections[k]), 'seção ausente: ' + k);
  assert.equal(ctxNc.data.sections.rdc665_actions.length, 0, 'sem planos atuais no estado inicial');
  assert.ok(ctxNc.data.sections.rdc665_requirements.length >= 5, 'requisitos RDC listados: ' + ctxNc.data.sections.rdc665_requirements.length);
  assert.ok(ctxNc.data.sections.rdc665_doc_coverage.length >= 2);
  assert.ok(ctxNc.data.omitted.rdc665_requirements > 0, 'deve registrar truncamento da seção de requisitos');
  const t = ctxNc.data.totals.rdc665; assert.equal(t.total, 146); assert.equal(t.C, 0); assert.equal(t.NC, 0); assert.equal(t.OBS, 0); assert.equal(t.NA, 0); assert.equal(t.pendente, 146); assert.equal(t.em_analise, 0); assert.equal(t.evaluated, 0); assert.equal(t.pct, null); assert.equal(t.baseline.C, 126); assert.equal(t.baseline.NC, 7); assert.equal(t.baseline.OBS, 1); assert.equal(t.baseline.NA, 12); assert.equal(t.baseline.date, '2023-10-25'); assert.equal(t.baseline.pct.toFixed(1), '94.0'); assert.equal(t.baseline_historical, true); assert.equal(t.actions_total, 0); assert.equal(t.actions_open, 0); assert.equal(t.evaluations, 0); assert.match(t.percent_rule, /baseline out\/2023 e historico/i);
  assert.equal(ctxNc.data.totals.rdc665_NC, 0); assert.equal(ctxNc.data.totals.rdc665_total, 146); assert.equal(ctxNc.data.totals.rdc665_actions, 0); assert.equal(ctxNc.data.totals.rdc665_requirements, 146); assert.equal(ctxNc.data.totals.rdc665_pct, null); assert.equal(ctxNc.data.totals.rdc665_pendente, 146); assert.equal(ctxNc.data.totals.rdc665_baseline_C, 126); assert.equal(ctxNc.data.totals.rdc665_baseline_NC, 7);
  assert.equal(t.chapters.length, 8); assert.equal(t.chapters.reduce((a, c) => a + c.total, 0), 146); assert.ok(t.chapters.every((c) => c.pct === null && c.pending === c.total && c.C === 0 && c.NC === 0)); assert.ok(t.doc_coverage.some((c) => c.code === 'POP-004' && c.pct === null));
  assert.equal(t.open_ncs.length, 0); assert.equal(t.open_obs.length, 0); assert.equal(t.pending_items.length, 30); assert.equal(t.pending_items[0].number, 1);
  assert.ok(ctxNc.data.pending.counts.rdc665_nc === 0 && ctxNc.data.pending.counts.rdc665_obs === 0 && ctxNc.data.pending.counts.rdc665_pending === 146 && ctxNc.data.pending.counts.rdc665_plans_open === 0);
  assert.ok(ctxNc.data.pending.highlights.some((h) => /RDC 665/.test(h) && /não avaliada|pendente/i.test(h)));
  assert.ok(!/password_hash|CHAVE_SECRETA/.test(ctxNc.text));
  // POP-004
  const ctxPop = api.AssistantContext.build('O que o POP-004 cobre da RDC 665?', { maxChars: 60000 });
  const cov4 = ctxPop.data.totals.rdc665.doc_coverage.find((c) => c.code === 'POP-004'); assert.ok(cov4 && cov4.linked > 0 && cov4.linked === api.RDC665.docCoverage('POP-004').linked);
  assert.equal(ctxPop.data.sections.rdc665_doc_coverage[0].code, 'POP-004'); assert.ok(ctxPop.data.sections.rdc665_doc_coverage[0].requirements.length === cov4.linked);
  const top = ctxPop.data.sections.rdc665_requirements[0]; assert.ok(top.doc_codes.includes('POP-004'), 'requisito do POP-004 deve liderar: ' + JSON.stringify(top.doc_codes));
  const listed = ctxPop.data.sections.rdc665_requirements.filter((r) => r.doc_codes.includes('POP-004')); assert.ok(listed.length > 0);
  // capítulos (todos pendentes -> pct null)
  const ctxCap = api.AssistantContext.build('Como está a conformidade por capítulo?', { maxChars: 60000 });
  const chs = ctxCap.data.totals.rdc665.chapters; assert.equal(chs.length, 8); assert.ok(chs.every((c) => typeof c.chapter === 'string' && c.total > 0 && c.pct === null)); assert.ok(ctxCap.data.sections.rdc665_requirements.length > 0);
  // cenário com NC/OBS atuais e avaliação aplicada
  asUser('u-rt'); await api.RDC665.saveRequirement('rdc665-req-022', NC22); await api.RDC665.saveRequirement('rdc665-req-014', OBS14);
  await api.RDC665.createEvaluation({ date: api.todayISO(), title: 'Ciclo 1', results: [{ number: 25, result: 'C', note: 'POP-025 revisado e equipe treinada' }] }, { apply: true });
  const ctx2 = api.AssistantContext.build('Quais NCs da RDC 665 estão abertas?', { maxChars: 60000 }); const t2 = ctx2.data.totals.rdc665;
  assert.equal(t2.NC, 1); assert.equal(t2.OBS, 1); assert.equal(t2.C, 1); assert.equal(t2.pendente, 143); assert.equal(t2.evaluated, 3); assert.ok(Math.abs(t2.pct - 100 / 3) < 1e-9);
  assert.equal(t2.baseline.NC, 7, 'baseline histórico preservado nos totais'); assert.equal(t2.baseline.C, 126); assert.equal(t2.evaluations, 1); assert.equal(t2.actions_total, 2); assert.equal(t2.actions_open, 2);
  assert.equal(ctx2.data.sections.rdc665_requirements[0].current_status, 'NC'); assert.equal(ctx2.data.sections.rdc665_requirements[0].number, 22);
  assert.equal(ctx2.data.sections.rdc665_actions[0].current_status, 'NC'); assert.equal(ctx2.data.sections.rdc665_actions[0].number, 22); assert.equal(ctx2.data.sections.rdc665_actions[0].action_status, 'Aberta');
  // busca local reflete o cenário (plano atual do item 22)
  const hitsNc = api.AssistantContext.search('NC RDC 665', 40); assert.ok(hitsNc.some((h) => h.group === 'RDC 665' && h.href === '#/conformidade-rdc?tab=planos')); assert.ok(hitsNc.some((h) => h.href === '#/conformidade-rdc?item=22')); assert.equal(hitsNc.filter((h) => h.href === '#/conformidade-rdc?item=22').length, 1);
  // RBAC: auditor temporário recebe as seções RDC (V) e read_only
  api.Auth.session = { temp: true, temp_id: 'temp-1' }; const ctxT = api.AssistantContext.build('NCs RDC 665', { maxChars: 30000 }); assert.ok(Array.isArray(ctxT.data.sections.rdc665_actions)); assert.equal(ctxT.data.user.read_only, true);
  // estado sem RDC (ex.: testes legados) não quebra e não cria seções
  api.Auth.session = { user_id: 'u-rt' }; const s2 = api.DB.empty(); s2.rdc_requirements = []; const saved = api.DB.state; api.DB.state = Object.assign(s2, { settings: api.defaultSettings(), users: USERS.map((u) => ({ ...u })) }); const ctxNo = api.AssistantContext.build('oi', { maxChars: 30000 }); assert.equal(ctxNo.data.sections.rdc665_actions, undefined); assert.equal(ctxNo.data.totals.rdc665, undefined); api.DB.state = saved;
});

await check('Assistente IA: sugestões RDC, busca local com deep links, prompt com links e orientação de uso', async () => {
  reset();
  for (const q of ['Quais NCs da RDC 665 estão abertas?', 'O que o POP-004 cobre da RDC 665?', 'Como está a conformidade por capítulo?']) assert.ok(api.ASSISTANT_SUGGESTIONS.includes(q), 'sugestão ausente: ' + q);
  const hitsPop = api.AssistantContext.search('POP-004 RDC 665', 30); assert.ok(hitsPop.some((h) => h.group === 'RDC 665' && /#\/conformidade-rdc\?item=\d+/.test(h.href)));
  const item22 = api.AssistantContext.search('item 22', 30); assert.ok(item22.some((h) => h.href === '#/conformidade-rdc?item=22' && h.group === 'RDC 665'));
  const hitsRdc = api.AssistantContext.search('conformidade rdc 665'); assert.ok(hitsRdc.some((h) => h.href === '#/conformidade-rdc')); assert.equal(hitsRdc[0].href, '#/conformidade-rdc');
  assert.ok(hitsRdc[0].sub.includes('não avaliada') && hitsRdc[0].sub.includes('baseline histórico'), hitsRdc[0].sub); // não mostra 94,0% como conformidade atual
  api.Auth.session = { temp: true, temp_id: 'temp-1' }; const hitsTemp = api.AssistantContext.search('O que o POP-004 cobre da RDC 665?', 10); assert.ok(hitsTemp.some((h) => h.group === 'RDC 665') && hitsTemp[0].href.startsWith('#/conformidade-rdc'));
  // prompt
  api.Auth.session = { user_id: 'u-rt' }; const ctx = api.AssistantContext.build('Quais NCs da RDC 665 estão abertas?', { maxChars: 60000 }); const prompt = api.asstSystemPrompt(api.DB.state.settings.ai, ctx);
  assert.ok(prompt.includes('#/conformidade-rdc') && prompt.includes('#/conformidade-rdc?item={numero}') && prompt.includes('#/conformidade-rdc?tab=planos') && prompt.includes('#/conformidade-rdc?tab=checklist&doc={codigo}'));
  assert.ok(prompt.includes('rdc665_actions') && prompt.includes('rdc665_requirements') && prompt.includes('rdc665_doc_coverage') && prompt.includes('totals.rdc665'));
  assert.ok(prompt.includes('HISTORICO') && prompt.includes('Nunca apresente o baseline de out/2023'), 'prompt deve orientar que baseline é histórico e não é conformidade atual');
});

/* ---------- 12. não regressão estrutural ---------- */
await check('sem regressão: DB.empty mantém todas as chaves originais + novas coleções e defaults intactos', async () => {
  const st = api.DB.empty(); for (const k of SEQ_KEYS) assert.ok(k in st, 'chave ausente em DB.empty: ' + k);
  for (const k of ['rdc_requirements', 'rdc_actions', 'rdc_evaluations']) { assert.ok(Array.isArray(st[k]) && st[k].length === 0, 'coleção nova ausente/vazia esperada: ' + k); }
  assert.equal(st.users.length, 0); assert.equal(st.documents.length, 0); assert.equal(st.settings, null); assert.ok(st.meta && st.meta.version === 1 && typeof st.meta.seq === 'object');
  const s2 = api.DB.empty(); s2.settings = api.defaultSettings(); s2.settings.ai.provider = 'cloud'; s2.settings.ai.api_key = 'NAO_PODE_SOBREVIVER'; api.migrateSettings(s2); assert.equal(s2.settings.ai.api_key, ''); assert.equal(s2.settings.ai.model, 'deepseek-v4.1-flash-1214'); assert.ok(s2.rdc_requirements.length === 146); assert.equal(s2.rdc_actions.length, 0);
  assert.equal(api.routeFor('conformidade_rdc'), 'conformidade-rdc'); assert.ok(api.Routes.conformidade_rdc && typeof api.Routes.conformidade_rdc.render === 'function');
  assert.equal(api.rdcChapterShort('CAPÍTULO II REQUISITOS GERAIS'), 'Cap. II — Requisitos Gerais'); assert.ok(api.rdcTitleCase('BOAS PRÁTICAS').startsWith('Boas'));
  assert.deepEqual(Object.keys(api.RDC_STATUS), ['C', 'NC', 'OBS', 'NA', 'Pendente', 'Em análise']); assert.deepEqual(api.RDC_ACTION_STATUS, ['Aberta', 'Em andamento', 'Concluída', 'Validada']);
  assert.deepEqual(api.RDC665.DEMAND_STATUSES, ['NC', 'OBS']); assert.match(api.RDC_STATUS.Pendente.help, /não exige plano de ação/i);
  assert.ok(api.rdcSearchAliases({ current: { status: 'NC' } }).includes('ncs'));
});

console.log(`\n${ok} teste(s) OK, ${fails} falha(s).`);
if (fails) process.exit(1);
