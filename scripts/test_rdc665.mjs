#!/usr/bin/env node
/* Testes do módulo Conformidade RDC 665/2022 (sem navegador):
   seed idempotente dos 146 itens (baseline out/2023), planos de ação das 7 NCs + 1 OBS,
   edição/validações/histórico/persistência, filtros, vínculos com POP/MAN/RQ,
   cobertura por documento, permissões (RBAC + auditor temporário), avaliações internas
   (sem apagar o baseline), exportação CSV/PDF, integração com o Assistente IA e ausência
   de regressão nas chaves do estado. */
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
  api.DB.state = makeState(); api.DB._inTx = false; api.DB._inTx = false;
  persisted = null; api.DB.persist = async () => { persisted = JSON.stringify(api.DB.state); }; api.DB.save = async () => { await api.DB.persist(); };
  asUser('u-rt'); toasts.length = 0; lastCsv = null; lastPdf = null;
}

let ok = 0, fails = 0;
async function check(name, fn) {
  reset();
  try { await fn(); ok++; console.log('OK  ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 8).join('\n')); }
}
const rejectsWith = async (p, re, code) => { await assert.rejects(p, (e) => (!re || re.test(e.message || '')) && (code == null || e.code === code), 'deveria falhar com ' + (re || code)); };
const S = () => api.DB.state;

/* ---------- 1. seed e baseline ---------- */
await check('seed idempotente: 146 itens únicos, baseline 126 C / 7 NC / 1 OBS / 12 NA, NCs/OBS/NA exatos', async () => {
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
  // situação atual inicial = baseline, histórico inicial único
  assert.equal(st.C, 126); assert.equal(st.NC, 7); assert.equal(st.OBS, 1); assert.equal(st.NA, 12); assert.equal(st.Pendente, 0); assert.equal(st.changed, 0);
  assert.equal(st.pct, 100 * 126 / 134); assert.equal(st.baseline.pct, 100 * 126 / 134);
  assert.ok(reqs.every((r) => r.history.length === 1 && r.history[0].type === 'baseline' && r.history[0].to === r.baseline.status));
  // chamadas repetidas não duplicam nada
  api.RDC665.ensure(s); api.RDC665.ensure(s); api.migrateSettings(s);
  assert.equal(s.rdc_requirements.length, 146); assert.equal(s.rdc_actions.length, 8); assert.equal(s.rdc_evaluations.length, 0);
  assert.ok(s.rdc_requirements.every((r) => r.history.length === 1));
  assert.equal(s.meta.rdc665.baseline_items, 146); assert.equal(s.meta.rdc665.baseline_date, '2023-10-25');
});

await check('ensure remove duplicatas do mesmo id (mantém a versão mais recente) e faz backfill sem sobrescrever edição', async () => {
  reset(); const s = S();
  // simula edição local já existente
  await api.RDC665.saveRequirement('rdc665-req-022', { responsible: 'Qualidade / Compras', action_plan: 'Plano editado localmente', due_date: api.addDays(api.todayISO(), 20), note: 'edição local' });
  const cur = JSON.parse(JSON.stringify(api.RDC665.req(22)));
  // duplicata antiga do mesmo id
  const old = JSON.parse(JSON.stringify(cur)); old.updated_at = '2020-01-01T00:00:00Z'; old.current.responsible = 'antigo';
  s.rdc_requirements.push(old);
  // item legado sem current/baseline
  s.rdc_requirements.push({ id: 'rdc665-req-001', number: 1, updated_at: '2020-01-01T00:00:00Z' });
  api.RDC665.ensure(s);
  assert.equal(s.rdc_requirements.length, 146);
  const r22 = api.RDC665.req(22, s);
  assert.equal(r22.current.responsible, 'Qualidade / Compras'); assert.equal(r22.current.action_plan, 'Plano editado localmente'); assert.equal(r22.baseline.status, 'NC');
  assert.ok(r22.history.some((h) => h.type === 'prazo') && r22.history.some((h) => h.type === 'plano')); // histórico preservado
  assert.equal(r22.current.status, 'NC'); assert.match(r22.history.find((h) => h.type === 'prazo').note, /edição local/);
  const r1 = api.RDC665.req(1, s); assert.equal(r1.baseline.status, 'C'); assert.equal(r1.current.status, 'C'); assert.ok(r1.history.length >= 1);
  assert.equal(s.rdc_actions.length, 8);
});

await check('migrateSettings cria coleções e baseline em estado antigo (sem chaves rdc_*)', async () => {
  const st = api.DB.empty(); st.settings = api.defaultSettings(); st.users = USERS.map((u) => ({ ...u }));
  delete st.rdc_requirements; delete st.rdc_actions; delete st.rdc_evaluations;
  api.migrateSettings(st);
  assert.equal(st.rdc_requirements.length, 146); assert.equal(st.rdc_actions.length, 8); assert.equal(st.rdc_evaluations.length, 0);
  assert.equal(api.RDC665.stats(st).baseline.NC, 7);
});

/* ---------- 2. planos de ação das 7 NCs + 1 OBS ---------- */
await check('7 NCs + 1 OBS viram 8 planos rastreáveis (PA-665-nnn) com sugestões do seed', async () => {
  reset(); const s = S(); const rows = api.RDC665.actionRows(s);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.map((x) => x.number), [14, 22, 24, 25, 26, 39, 76, 86]);
  assert.deepEqual(rows.map((x) => x.code), ['PA-665-014', 'PA-665-022', 'PA-665-024', 'PA-665-025', 'PA-665-026', 'PA-665-039', 'PA-665-076', 'PA-665-086']);
  for (const row of rows) {
    const r = row.req; const seed = api.RDC665_SEED.find((x) => x.number === row.number);
    assert.ok(seed.suggested_action && seed.suggested_responsible, 'seed deve ter sugestão para #' + row.number);
    assert.equal(r.current.responsible, seed.suggested_responsible); assert.equal(r.current.action_plan, seed.suggested_action); assert.equal(r.current.action_status, 'Aberta');
    assert.equal(row.origin, seed.baseline_status); assert.equal(row.occurrence, seed.baseline_occurrence); assert.equal(row.action_status, 'Aberta');
    assert.equal(row.status, seed.baseline_status); assert.equal(row.overdue, false);
    assert.ok(s.rdc_actions.some((a) => a.id === 'rdc665-act-' + String(row.number).padStart(3, '0') && a.requirement_id === r.id && a.source === 'seed' && a.opened_at));
  }
  // item conforme não tem plano
  assert.equal(api.RDC665.actionFor('rdc665-req-001', s), null);
  // baseline continua intacto
  assert.equal(api.RDC665.stats(s).baseline.NC, 7); assert.equal(api.RDC665.req(22).baseline.status, 'NC');
});

/* ---------- 3. edição, validações, histórico, persistência ---------- */
await check('saveRequirement valida NC/OBS/Pendente (responsável e plano obrigatórios) e status/prazo inválidos', async () => {
  const id = 'rdc665-req-001'; const before = S().audit_logs.length;
  await rejectsWith(() => api.RDC665.saveRequirement(id, { status: 'NC' }), /responsável/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { status: 'NC', responsible: 'GQ' }), /plano de ação/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { status: 'XPTO' }), /Status inválido/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement(id, { due_date: '31/12/2026' }), /Prazo inválido/i, 400);
  await rejectsWith(() => api.RDC665.saveRequirement('nao-existe', { status: 'C' }), /não encontrado/i, 404);
  assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal(api.RDC665.actionFor(id), null);
  // nada foi persistido/auditado nas tentativas inválidas
  assert.equal(S().audit_logs.length, before);
});

await check('salvar NC com responsável, prazo, evidência e plano: persiste, cria plano automático, histórico e auditoria', async () => {
  const id = 'rdc665-req-001'; const s = S();
  const r = await api.RDC665.saveRequirement(id, { status: 'NC', responsible: 'Qualidade / Compras', due_date: '2026-12-31', evidence: 'Evidência atual: registro RQ-010 assinado', observation: 'Aberta NC na reavaliação interna', action_plan: 'Revisar o procedimento e retreinar a equipe.', note: 'reavaliação interna 2026' });
  assert.equal(r.current.status, 'NC'); assert.equal(r.current.responsible, 'Qualidade / Compras'); assert.equal(r.current.due_date, '2026-12-31'); assert.equal(r.current.action_plan, 'Revisar o procedimento e retreinar a equipe.');
  assert.equal(r.current.action_status, 'Aberta'); assert.equal(r.current.evidence, 'Evidência atual: registro RQ-010 assinado'); assert.equal(r.current.observation, 'Aberta NC na reavaliação interna');
  assert.equal(r.baseline.status, 'C', 'baseline nunca muda');
  const act = api.RDC665.actionFor(id, s); assert.ok(act, 'plano automático criado para item que virou NC'); assert.equal(act.source, 'requisito'); assert.equal(act.origin, 'NC'); assert.equal(act.id, 'rdc665-act-001');
  assert.equal(s.rdc_actions.length, 9);
  const types = r.history.map((h) => h.type); for (const t of ['baseline', 'status', 'prazo', 'plano', 'evidencia', 'observacao']) assert.ok(types.includes(t), 'histórico sem tipo ' + t);
  const hs = r.history.find((h) => h.type === 'status'); assert.equal(hs.from, 'C'); assert.equal(hs.to, 'NC'); assert.equal(hs.by, 'u-rt'); assert.equal(hs.by_name, 'Alisson RT'); assert.ok(hs.at);
  assert.ok(s.audit_logs.some((l) => l.entity_name === 'rdc_requirements' && l.entity_id === id && l.action === 'update' && l.actor_name === 'Alisson RT' && /reavaliação interna 2026/.test(l.reason || '')));
  // persistiu no "IndexedDB" (stub) e recarrega mantendo tudo
  assert.ok(persisted); const saved = JSON.parse(persisted);
  api.DB.state = saved; api.migrateSettings(api.DB.state);
  const r2 = api.RDC665.req(1); assert.equal(r2.current.status, 'NC'); assert.equal(r2.current.responsible, 'Qualidade / Compras'); assert.equal(r2.current.due_date, '2026-12-31'); assert.equal(r2.current.action_plan, 'Revisar o procedimento e retreinar a equipe.'); assert.equal(r2.baseline.status, 'C'); assert.equal(r2.history.length, r.history.length); assert.equal(api.RDC665.actionFor(id).source, 'requisito');
  // voltar para C mantém o plano como registro histórico
  await api.RDC665.saveRequirement(id, { status: 'C' });
  assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal(api.RDC665.actionRows().length, 9);
});

await check('tratamento do plano: Concluída/Validada exigem evidência de eficácia; validar exige perfil Aprovar (RT/Diretoria)', async () => {
  const id = 'rdc665-req-022'; const s = S();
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
await check('filtros: status, capítulo, seção, responsável, texto livre, somente NCs/OBS/NA e documento', async () => {
  const s = S(); const all = api.RDC665.requirements(s); const F = (f) => api.RDC665.filter(all, f);
  assert.equal(F({}).length, 146);
  assert.equal(F({ status: 'NC' }).length, 7); assert.equal(F({ only: 'nc' }).length, 7); assert.equal(F({ only: 'obs' }).length, 1); assert.equal(F({ only: 'na' }).length, 12);
  assert.deepEqual(F({ only: 'obs' }).map((r) => r.number), [14]); assert.deepEqual(F({ only: 'nc' }).map((r) => r.number), [22, 24, 25, 26, 39, 76, 86]);
  assert.equal(F({ only: 'open' }).length, 8); assert.equal(F({ only: 'demand' }).length, 8); assert.equal(F({ only: 'pend' }).length, 0);
  const chapters = api.RDC665.chapterStats(all); assert.equal(chapters.length, 8); assert.equal(chapters.reduce((a, c) => a + c.total, 0), 146);
  const ch = chapters[0].chapter; assert.equal(F({ chapter: ch }).length, chapters[0].total); assert.ok(api.RDC665.chapterStats(F({ chapter: ch })).length === 1);
  const chObj = api.RDC665.chapterStats(all).find((c) => c.chapter === api.RDC665.req(22).chapter); const chNc = all.filter((r) => r.chapter === chObj.chapter && r.current.status === 'NC').length; assert.equal(chObj.NC, chNc); assert.ok(chNc >= 1 ? chObj.NC === chNc : true); assert.equal(F({ chapter: chObj.chapter, status: 'NC' }).length, chNc);
  const secs = api.RDC665.sectionOptions(all, chObj.chapter); assert.ok(secs.length >= 1); const sec0 = api.RDC665.req(22).section; assert.ok(F({ chapter: chObj.chapter, section: sec0 }).every((r) => r.chapter === chObj.chapter && r.section === sec0));
  assert.ok(F({ responsible: api.RDC665.req(22).current.responsible }).some((r) => r.number === 22));
  assert.equal(F({ responsible: '__none__' }).length, 146 - 8);
  assert.ok(api.RDC665.responsibleOptions(all).length >= 1);
  const ncs = F({ only: 'nc' }); assert.ok(ncs.every((r) => r.current.status === 'NC'));
  // texto livre: nº do item, ocorrência, documento e acento-insensível
  assert.deepEqual(F({ q: '#22' }).map((r) => r.number).includes(22), true);
  assert.ok(F({ q: 'item 22' }).some((r) => r.number === 22));
  const occ = api.RDC665.req(22).baseline.occurrence.split(' ')[0]; assert.ok(F({ q: occ }).length >= 1);
  const byDoc = F({ doc: 'pop-004' }); const pop4 = F({ q: 'POP-004' }); assert.ok(byDoc.length > 0 && pop4.length > 0); assert.ok(byDoc.every((r) => r.doc_codes.includes('POP-004'))); assert.ok(byDoc.every((r) => pop4.includes(r)), 'filtro por documento deve ser subconjunto da busca por texto');
  assert.equal(F({ doc: 'POP-004' }).length, all.filter((r) => (r.doc_codes || []).includes('POP-004')).length);
  assert.equal(F({ doc: 'POP-004', chapter: 'Capítulo inexistente' }).length, 0);
  // busca com aliases: "ncs abertas" encontra os itens NC
  assert.equal(F({ q: 'ncs abertas rdc 665' }).length, 7);
  // após mudanças os filtros refletem a situação atual
  asUser('u-rt'); await api.RDC665.saveRequirement('rdc665-req-003', { status: 'Pendente', responsible: 'GQ', action_plan: 'Coletar evidência', observation: 'aguardando registro' });
  const all2 = api.RDC665.requirements(S());
  assert.equal(api.RDC665.filter(all2, { only: 'pend' }).length, 1); assert.equal(api.RDC665.filter(all2, { status: 'Pendente' })[0].number, 3); assert.equal(api.RDC665.stats(all2).Pendente, 1);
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
  // remover vínculo
  const r2 = await api.RDC665.setLinks('rdc665-req-001', { doc_codes: r.doc_codes.filter((c) => c !== 'POP-999') }, { note: 'remoção' });
  assert.ok(!r2.doc_codes.includes('POP-999')); assert.ok(r2.doc_codes.includes('POP-004')); assert.match(r2.history[r2.history.length - 1].note, /removido\(s\) POP-999/);
  // sem alteração não gera histórico
  const hLen = r2.history.length; await api.RDC665.setLinks('rdc665-req-001', { doc_codes: r2.doc_codes }); assert.equal(r2.history.length, hLen);
  // cobertura do POP-004 inclui o item 1
  const cov = api.RDC665.docCoverage('POP-004', s); assert.ok(cov.requirements.some((x) => x.number === 1)); assert.equal(cov.linked, cov.requirements.length); assert.ok(cov.total === 146);
  assert.equal(api.RDC665.docCoverage('POP-021', s).linked, 0); assert.equal(api.RDC665.docCoverage('POP-021', s).pct, null);
  await rejectsWith(() => api.RDC665.setLinks('nao-existe', {}), /não encontrado/i, 404);
});

await check('cobertura por documento: ativos POP/MAN + códigos citados, documento sem vínculo com — e botões/indicadores', async () => {
  const s = S(); await api.RDC665.setLinks('rdc665-req-001', { doc_codes: ['POP-001', 'POP-999'] }, { note: 'vínculo com código citado sem documento ativo' });
  const covs = api.RDC665.coverageByDoc(s); const pop4 = covs.find((c) => c.code === 'POP-004'); const pop21 = covs.find((c) => c.code === 'POP-021');
  assert.ok(pop4 && pop4.doc && pop4.linked > 0); assert.ok(pop4.C + pop4.NC + pop4.OBS + pop4.NA + pop4.Pendente + pop4['Em análise'] === pop4.linked);
  assert.ok(pop21 && pop21.doc && pop21.linked === 0 && pop21.pct == null);
  assert.ok(covs.some((c) => c.code === 'MAN-001')); assert.ok(covs.some((c) => c.code === 'POP-999' && !c.doc)); // citado sem documento ativo
  assert.ok(covs.every((c) => c.total === 146)); const somaLinks = covs.reduce((a, c) => a + c.linked, 0); const totalLinks = api.RDC665.requirements(s).reduce((a, r) => a + (r.doc_codes || []).length, 0); assert.equal(somaLinks, totalLinks);
});

/* ---------- 6. RQs / registros esperados ---------- */
await check('rqTarget: RQ sem documento ativo = registro esperado/pendente; com rotina aponta para Agenda; com RQ ativo/template abre registro', async () => {
  const s = S(); const anyRq = (api.RDC665_SEED.flatMap((x) => x.rq_codes || [])[0]) || 'RQ-010'; assert.match(anyRq, /^RQ-\d{3}$/);
  let t = api.RDC665.rqTarget(anyRq, s); assert.equal(t.kind, 'pending'); assert.equal(t.href, '#/formularios'); assert.equal(t.label, 'Registro esperado (pendente)'); assert.equal(t.routines.length, 0);
  s.routines.push({ id: 'rot-1', title: 'Rotina que gera ' + anyRq, frequency_type: 'weekly', interval_days: 7, responsible_role: 'GQ', related_rq_codes: [anyRq], is_active: true, start_at: api.todayISO(), source_version_id: null });
  t = api.RDC665.rqTarget(anyRq, s); assert.equal(t.kind, 'pending'); assert.equal(t.href, '#/agenda'); assert.equal(t.routines.length, 1);
  s.routines[0].is_active = false; assert.equal(api.RDC665.rqTarget(anyRq, s).routines.length, 0);
  // RQ ativo com template publicado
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
  // operador: só visualiza → editar, criar avaliação e exportar negados (403 + auditoria access.denied)
  asUser('u-op'); const deniedBefore = S().audit_logs.filter((l) => l.action === 'access.denied').length;
  await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-001', { status: 'C' }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.setLinks('rdc665-req-001', { doc_codes: ['POP-004'] }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.createEvaluation({}), /Acesso negado \(403\)/i, 403);
  await rejectsWith(async () => api.RDC665.exportCSV(), /Acesso negado \(403\)/i, 403);
  await rejectsWith(async () => api.RDC665.exportPDF(), /Acesso negado \(403\)/i, 403);
  assert.equal(S().audit_logs.filter((l) => l.action === 'access.denied').length, deniedBefore + 5);
  // líder: só V (nem exportar)
  asUser('u-lid'); await rejectsWith(async () => api.RDC665.exportCSV(), /Acesso negado \(403\)/i, 403);
  // auditor externo (role AUDITOR): V + R, sem E/C/A
  asUser('u-aud'); assert.equal(api.can('conformidade_rdc', 'R'), true); await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-001', { status: 'C' }), /Acesso negado \(403\)/i, 403);
  // auditor TEMPORÁRIO: só V/R mesmo com perfil base RT
  asUser('u-rt'); api.Auth.session = { temp: true, temp_id: 'temp-1' }; assert.equal(api.can('conformidade_rdc', 'V'), true); assert.equal(api.can('conformidade_rdc', 'R'), true); assert.equal(api.can('conformidade_rdc', 'E'), false); assert.equal(api.can('conformidade_rdc', 'C'), false); assert.equal(api.can('conformidade_rdc', 'A'), false);
  await rejectsWith(() => api.RDC665.saveRequirement('rdc665-req-001', { status: 'C' }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(() => api.RDC665.createEvaluation({}), /Acesso negado \(403\)/i, 403);
  const name = await api.RDC665.exportCSV(); assert.match(name, /^conformidade_rdc665_.*\.csv$/); assert.ok(lastCsv && lastCsv.blob);
  // módulo registrado no menu e rota
  assert.ok(api.MODULES.some((m) => m[0] === 'conformidade_rdc' && /RDC 665/.test(m[1]))); assert.ok(api.Routes.conformidade_rdc && api.Routes.conformidade_rdc.module === 'conformidade_rdc');
  assert.equal(api.routeFor('conformidade_rdc'), 'conformidade-rdc');
});

/* ---------- 8. avaliações internas ---------- */
await check('avaliação interna: 146 resultados por item, aplicar atualiza status atual/histórico/plano e NUNCA altera baseline; não reaplica', async () => {
  const s = S(); const base22 = JSON.stringify(api.RDC665.req(22).baseline); const base1 = JSON.stringify(api.RDC665.req(1).baseline);
  await rejectsWith(() => api.RDC665.createEvaluation({ date: 'data-ruim' }), /Data da avaliação inválida/i, 400);
  await rejectsWith(() => api.RDC665.createEvaluation({ results: [{ number: 1, result: 'ZZZ' }] }), /Resultado inválido/i, 400);
  asUser('u-gq');
  const ev = await api.RDC665.createEvaluation({ date: api.todayISO(), type: 'Auditoria interna', title: '1º ciclo de reavaliação RDC 665', auditor: 'Ana GQ', notes: 'Escopo completo', results: [{ number: 22, result: 'C', note: 'Evidência de compra regularizada' }, { number: 1, result: 'Pendente', note: 'Aguardando POP revisado' }, { number: 14, result: 'OBS', note: 'Mantida observação' }] });
  assert.match(ev.code, /^AV-RDC-\d{4}-001$/); assert.equal(ev.status, 'Registrada'); assert.equal(ev.results.length, 146); assert.equal(ev.results.find((x) => x.number === 22).result, 'C'); assert.equal(ev.results.find((x) => x.number === 22).note, 'Evidência de compra regularizada'); assert.equal(ev.results.find((x) => x.number === 2).result, 'C'); // não informado = status atual
  assert.equal(api.RDC665.evalCounts(ev).C, 126); assert.equal(api.RDC665.evalCounts(ev).NC, 6); assert.equal(api.RDC665.evalCounts(ev).Pendente, 1); assert.equal(api.RDC665.evalCounts(ev).OBS, 1); assert.equal(api.RDC665.evalCounts(ev).NA, 12);
  // antes de aplicar nada muda
  assert.equal(api.RDC665.req(22).current.status, 'NC'); assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal((s.rdc_evaluations || []).length, 1);
  /* aplicar item #1 (C, sem responsável/plano) como Pendente deve ser bloqueado sem alterar nada */
  await rejectsWith(() => api.RDC665.applyEvaluation(ev.id), /#1 \(responsável e plano de ação\).*Nada foi alterado/i, 400);
  assert.equal(ev.status, 'Registrada'); assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal(api.RDC665.req(22).current.status, 'NC'); assert.equal(api.RDC665.req(22).current.last_evaluation, null); assert.equal(api.RDC665.actionFor('rdc665-req-001', s), null);
  /* prepara o item #1 com responsável e plano (ainda conforme) e aplica */
  asUser('u-gq'); await api.RDC665.saveRequirement('rdc665-req-001', { responsible: 'GQ', action_plan: 'Coletar evidência do POP revisado' });
  const res = await api.RDC665.applyEvaluation(ev.id); assert.equal(res.changed, 2);
  const r22 = api.RDC665.req(22); assert.equal(r22.current.status, 'C'); assert.equal(r22.current.last_evaluation.code, ev.code); assert.equal(r22.current.last_evaluation.result, 'C');
  const h22 = r22.history[r22.history.length - 1]; assert.equal(h22.type, 'avaliacao'); assert.equal(h22.from, 'NC'); assert.equal(h22.to, 'C'); assert.match(h22.note, /1º ciclo de reavaliação RDC 665.*Evidência de compra regularizada/);
  assert.equal(JSON.stringify(r22.baseline), base22, 'baseline do item 22 intacto'); assert.equal(JSON.stringify(api.RDC665.req(1).baseline), base1);
  const r1 = api.RDC665.req(1); assert.equal(r1.current.status, 'Pendente'); assert.ok(r1.current.action_status === 'Aberta' && r1.current.action_plan === 'Coletar evidência do POP revisado' && r1.current.responsible === 'GQ'); // plano automático para pendência
  const act1 = api.RDC665.actionFor(r1.id, S()); assert.ok(act1); assert.equal(act1.source, 'requisito'); // S() = estado atual (tx com erro restaura DB.state)
  const evNow = S().rdc_evaluations.find((x) => x.id === ev.id); assert.equal((S().rdc_evaluations || []).length, 1); assert.equal(evNow.status, 'Aplicada'); assert.ok(evNow.applied_at && evNow.applied_by_name === 'Ana GQ');
  assert.ok(S().audit_logs.some((l) => l.entity_name === 'rdc_evaluations' && l.entity_id === ev.id && l.action === 'create'));
  assert.ok(S().audit_logs.some((l) => l.entity_name === 'rdc_evaluations' && l.entity_id === ev.id && l.action === 'update' && /aplicados/i.test(l.reason || '')));
  // não pode aplicar de novo
  await rejectsWith(() => api.RDC665.applyEvaluation(ev.id), /já foi aplicada/i, 409);
  // 2º ciclo: cria e aplica na criação (apply:true); histórico de ciclos preservado (2 avaliações)
  const ev2 = await api.RDC665.createEvaluation({ date: api.addDays(api.todayISO(), 1), type: 'Reavaliação', title: '2º ciclo', results: { 22: 'NC', 1: 'C' } }, { apply: true });
  assert.match(ev2.code, /^AV-RDC-\d{4}-002$/); assert.equal(ev2.status, 'Aplicada');
  assert.equal(api.RDC665.req(22).current.status, 'NC'); assert.equal(api.RDC665.req(1).current.status, 'C'); assert.equal(api.RDC665.req(22).current.last_evaluation.code, ev2.code);
  assert.equal(S().rdc_evaluations.length, 2); assert.equal(api.RDC665.req(22).history.filter((h) => h.type === 'avaliacao').length, 2);
  assert.equal(api.RDC665.req(22).baseline.status, 'NC'); assert.equal(api.RDC665.req(22).baseline.date, '2023-10-25');
});

/* ---------- 9. exportação CSV / PDF ---------- */
await check('exportação CSV (BOM, ;, 146 linhas + cabeçalho, baseline e atual) e PDF (%PDF, resumo, capítulos, planos) sem DOM', async () => {
  reset();
  const csv = api.RDC665.csv(); const lines = csv.split('\r\n'); assert.equal(lines.length, 147);
  const head = lines[0].split(';'); for (const col of ['Nº', 'Requisito', 'Status atual', 'Status baseline', 'Ocorrência/NC baseline', 'Evidência 2023', 'Responsável atual', 'Prazo', 'Plano de ação', 'Status do tratamento', 'Evidência de eficácia', 'Documentos vinculados', 'RQs vinculados']) assert.ok(head.includes(col), 'coluna ausente: ' + col);
  assert.ok(lines[22].startsWith('22;')); const c22 = lines[22].split(';'); assert.ok(c22.some((x) => /Não conforme \(NC\)/.test(x))); assert.ok(lines[1].includes('Conforme (C)'));
  assert.equal(lines.filter((l) => l.includes('Não conforme (NC)')).length, 7);
  // exportação via UI (stub de download): CSV com BOM e nome
  const nameCsv = await api.RDC665.exportCSV(); assert.match(nameCsv, /^conformidade_rdc665_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.ok(lastCsv && lastCsv.blob && lastCsv.name === nameCsv); const bytesCsv = new Uint8Array(await lastCsv.blob.arrayBuffer()); assert.deepEqual([...bytesCsv.slice(0, 3)], [0xEF, 0xBB, 0xBF], 'BOM UTF-8 no início do arquivo'); const textCsv = await lastCsv.blob.text(); assert.ok(textCsv.split('\r\n').length === 147); assert.ok(textCsv.includes('\r\n'));
  // filtrado
  api.setDownloadBlob((blob, name) => { lastCsv = { blob, name }; });
  const nameF = await api.RDC665.exportCSV(api.RDC665.filter(api.RDC665.requirements(), { only: 'nc' }), { suffix: 'filtrado' }); assert.match(nameF, /_filtrado\.csv$/);
  const txtF = await lastCsv.blob.text(); assert.equal(txtF.split('\r\n').length, 8); // cabeçalho + 7 NCs
  // PDF puro
  const buf = api.RDC665.pdfBuffer(); assert.ok(buf instanceof ArrayBuffer, 'PDFDoc.build devolve ArrayBuffer'); const ub = new Uint8Array(buf); assert.ok(ub.length > 5000);
  const headTxt = Buffer.from(ub.slice(0, 8)).toString('latin1'); assert.match(headTxt, /^%PDF-/);
  const raw = Buffer.from(ub).toString('latin1'); assert.match(raw, /%%EOF/);
  // exportação via UI (stub savePDF)
  const namePdf = await api.RDC665.exportPDF(undefined, { filterNote: 'somente NCs' }); assert.match(namePdf, /^Conformidade_RDC665_\d{4}-\d{2}-\d{2}\.pdf$/); assert.ok(lastPdf && lastPdf.buf && lastPdf.name === namePdf && lastPdf.buf instanceof ArrayBuffer);
  // pacote usado pelo Dossiê (07_Conformidade_RDC_665)
  const rep = api.RDC665.buildDocCoverageReport(); assert.ok(rep.pdf instanceof ArrayBuffer && rep.pdf.byteLength > 5000); assert.equal(rep.csv.charCodeAt(0), 0xFEFF); assert.equal(rep.csv.split('\r\n').length, 147);
});

/* ---------- 10. Assistente IA (contexto, totais, busca, prompt) ---------- */
await check('Assistente IA: seções rdc665_actions/rdc665_requirements/rdc665_doc_coverage, totais e ranking para NCs abertas, POP-004 e capítulos', async () => {
  reset();
  const ctxNc = api.AssistantContext.build('Quais NCs da RDC 665 estão abertas?', { maxChars: 60000 });
  for (const k of ['rdc665_actions', 'rdc665_requirements', 'rdc665_doc_coverage']) assert.ok(Array.isArray(ctxNc.data.sections[k]), 'seção ausente: ' + k);
  // o orçamento de caracteres trunca as seções, mas os itens mais relevantes (NCs) vêm primeiro no ranking
  assert.ok(ctxNc.data.sections.rdc665_actions.length >= 5, 'planos RDC listados: ' + ctxNc.data.sections.rdc665_actions.length);
  assert.ok(ctxNc.data.sections.rdc665_requirements.length >= 5, 'requisitos RDC listados: ' + ctxNc.data.sections.rdc665_requirements.length);
  assert.ok(ctxNc.data.sections.rdc665_doc_coverage.length >= 2);
  assert.ok(ctxNc.data.omitted.rdc665_requirements > 0, 'deve registrar truncamento da seção de requisitos');
  const t = ctxNc.data.totals.rdc665; assert.equal(t.total, 146); assert.equal(t.NC, 7); assert.equal(t.C, 126); assert.equal(t.OBS, 1); assert.equal(t.NA, 12); assert.equal(t.pct, 100 * 126 / 134); assert.equal(t.baseline.NC, 7); assert.equal(t.baseline.C, 126); assert.equal(t.baseline.date, '2023-10-25'); assert.equal(t.actions_total, 8); assert.equal(t.actions_open, 8); assert.equal(t.evaluations, 0);
  assert.equal(ctxNc.data.totals.rdc665_NC, 7); assert.equal(ctxNc.data.totals.rdc665_total, 146); assert.equal(ctxNc.data.totals.rdc665_actions, 8); assert.equal(ctxNc.data.totals.rdc665_requirements, 146);
  assert.equal(t.chapters.length, 8); assert.equal(t.chapters.reduce((a, c) => a + c.total, 0), 146); assert.ok(t.doc_coverage.some((c) => c.code === 'POP-004'));
  const topActs = ctxNc.data.sections.rdc665_actions.slice(0, Math.min(6, ctxNc.data.sections.rdc665_actions.length)); assert.ok(topActs.every((a) => a.current_status === 'NC' && ['Aberta', 'Em andamento'].includes(a.action_status)), 'planos de NCs abertas deveriam liderar o ranking');
  const topReqs = ctxNc.data.sections.rdc665_requirements.slice(0, Math.min(5, ctxNc.data.sections.rdc665_requirements.length)); assert.ok(topReqs.every((r) => r.current_status === 'NC'), 'itens NC deveriam liderar o ranking de NCs abertas');
  assert.ok(ctxNc.data.pending.counts.rdc665_nc === 7 && ctxNc.data.pending.counts.rdc665_obs === 1 && ctxNc.data.pending.counts.rdc665_plans_open === 8);
  assert.ok(ctxNc.data.pending.highlights.some((h) => /RDC 665/.test(h)));
  assert.ok(!/password_hash|CHAVE_SECRETA/.test(ctxNc.text));
  // POP-004
  const ctxPop = api.AssistantContext.build('O que o POP-004 cobre da RDC 665?', { maxChars: 60000 });
  const cov4 = ctxPop.data.totals.rdc665.doc_coverage.find((c) => c.code === 'POP-004'); assert.ok(cov4 && cov4.linked > 0 && cov4.linked === api.RDC665.docCoverage('POP-004').linked);
  assert.equal(ctxPop.data.sections.rdc665_doc_coverage[0].code, 'POP-004'); assert.ok(ctxPop.data.sections.rdc665_doc_coverage[0].requirements.length === cov4.linked);
  const top = ctxPop.data.sections.rdc665_requirements[0]; assert.ok(top.doc_codes.includes('POP-004'), 'requisito do POP-004 deve liderar: ' + JSON.stringify(top.doc_codes));
  const listed = ctxPop.data.sections.rdc665_requirements.filter((r) => r.doc_codes.includes('POP-004')); assert.ok(listed.length > 0);
  // capítulos
  const ctxCap = api.AssistantContext.build('Como está a conformidade por capítulo?', { maxChars: 60000 });
  const chs = ctxCap.data.totals.rdc665.chapters; assert.equal(chs.length, 8); assert.ok(chs.every((c) => typeof c.chapter === 'string' && c.total > 0 && (c.pct === null || (c.pct >= 0 && c.pct <= 100)))); assert.ok(ctxCap.data.sections.rdc665_requirements.length > 0);
  // cenário com plano em andamento/validado e avaliação
  asUser('u-rt'); await api.RDC665.setActionStatus('rdc665-req-022', 'Em andamento'); await api.RDC665.saveRequirement('rdc665-req-022', { action_status: 'Concluída', efficacy_evidence: 'Verificado em auditoria' }); await api.RDC665.setActionStatus('rdc665-req-022', 'Validada'); await api.RDC665.saveRequirement('rdc665-req-024', { status: 'C' });
  await api.RDC665.createEvaluation({ date: api.todayISO(), title: 'Ciclo 1', results: [{ number: 25, result: 'C' }] }, { apply: true });
  const ctx2 = api.AssistantContext.build('Quais NCs da RDC 665 estão abertas?', { maxChars: 60000 }); const t2 = ctx2.data.totals.rdc665;
  assert.equal(t2.NC, 5); assert.equal(t2.C, 128); assert.equal(t2.baseline.NC, 7, 'baseline preservado nos totais'); assert.equal(t2.evaluations, 1); assert.equal(t2.actions_open, 7); // 8 planos − 1 validado (item 22)
  assert.equal(ctx2.data.sections.rdc665_requirements[0].current_status, 'NC'); assert.ok(ctx2.data.sections.rdc665_actions[0].current_status === 'NC'); assert.ok(!['Concluída', 'Validada'].includes(ctx2.data.sections.rdc665_actions[0].action_status), 'plano validado não deve liderar a lista de pendências');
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
  const hitsNc = api.AssistantContext.search('NC RDC 665', 40); assert.ok(hitsNc.some((h) => h.group === 'RDC 665' && h.href === '#/conformidade-rdc?tab=planos')); assert.ok(hitsNc.some((h) => h.href === '#/conformidade-rdc?item=22')); assert.ok(hitsNc.filter((h) => h.href === '#/conformidade-rdc?item=22').length === 1);
  const hitsRdc = api.AssistantContext.search('conformidade rdc 665'); assert.ok(hitsRdc.some((h) => h.href === '#/conformidade-rdc')); assert.equal(hitsRdc[0].href, '#/conformidade-rdc');
  api.Auth.session = { temp: true, temp_id: 'temp-1' }; const hitsTemp = api.AssistantContext.search('O que o POP-004 cobre da RDC 665?', 10); assert.ok(hitsTemp.some((h) => h.group === 'RDC 665') && hitsTemp[0].href.startsWith('#/conformidade-rdc'));
  // prompt
  api.Auth.session = { user_id: 'u-rt' }; const ctx = api.AssistantContext.build('Quais NCs da RDC 665 estão abertas?', { maxChars: 60000 }); const prompt = api.asstSystemPrompt(api.DB.state.settings.ai, ctx);
  assert.ok(prompt.includes('#/conformidade-rdc') && prompt.includes('#/conformidade-rdc?item={numero}') && prompt.includes('#/conformidade-rdc?tab=planos') && prompt.includes('#/conformidade-rdc?tab=checklist&doc={codigo}'));
  assert.ok(prompt.includes('rdc665_actions') && prompt.includes('rdc665_requirements') && prompt.includes('rdc665_doc_coverage') && prompt.includes('totals.rdc665'));
});

/* ---------- 11. não regressão estrutural ---------- */
await check('sem regressão: DB.empty mantém todas as chaves originais + novas coleções e defaults intactos', async () => {
  const st = api.DB.empty(); for (const k of SEQ_KEYS) assert.ok(k in st, 'chave ausente em DB.empty: ' + k);
  for (const k of ['rdc_requirements', 'rdc_actions', 'rdc_evaluations']) { assert.ok(Array.isArray(st[k]) && st[k].length === 0, 'coleção nova ausente/vazia esperada: ' + k); }
  assert.equal(st.users.length, 0); assert.equal(st.documents.length, 0); assert.equal(st.settings, null); assert.ok(st.meta && st.meta.version === 1 && typeof st.meta.seq === 'object');
  // defaults de settings preservados após migrateSettings
  const s2 = api.DB.empty(); s2.settings = api.defaultSettings(); s2.settings.ai.provider = 'cloud'; s2.settings.ai.api_key = 'NAO_PODE_SOBREVIVER'; api.migrateSettings(s2); assert.equal(s2.settings.ai.api_key, ''); assert.equal(s2.settings.ai.model, 'deepseek-v4.1-flash-1214'); assert.ok(s2.rdc_requirements.length === 146);
  // hash/rota do módulo
  assert.equal(api.routeFor('conformidade_rdc'), 'conformidade-rdc'); assert.ok(api.Routes.conformidade_rdc && typeof api.Routes.conformidade_rdc.render === 'function');
  // helpers de apresentação
  assert.equal(api.rdcChapterShort('CAPÍTULO II REQUISITOS GERAIS'), 'Cap. II — Requisitos Gerais'); assert.ok(api.rdcTitleCase('BOAS PRÁTICAS').startsWith('Boas'));
  assert.deepEqual(Object.keys(api.RDC_STATUS), ['C', 'NC', 'OBS', 'NA', 'Pendente', 'Em análise']); assert.deepEqual(api.RDC_ACTION_STATUS, ['Aberta', 'Em andamento', 'Concluída', 'Validada']);
  assert.ok(api.rdcSearchAliases({ current: { status: 'NC' } }).includes('ncs'));
});

console.log(`\n${ok} teste(s) OK, ${fails} falha(s).`);
if (fails) process.exit(1);
