#!/usr/bin/env node
/* Testes de regressão da Agenda e Rotinas — aba "Lista" limpa por padrão (v2.6.3), sem navegador:
   - padrão "Abertas (pendentes e atrasadas)": somente status pending + overdue, ordenados por vencimento;
   - concluídas (total/parcial), não concluídas e ignoradas/não aplicáveis NÃO aparecem na lista padrão;
   - filtro "Situação" alterna para o histórico: Concluídas (total/parcial), Não concluídas,
     Ignoradas / não aplicáveis e Todas (mantendo setor, POP e período);
   - executar (concluída, parcial, não concluída ou ignorada) remove da lista aberta e o registro
     aparece no filtro de histórico correspondente; contadores/abas refletem as abertas;
   - persistência: após salvar/recarregar o estado, a lista padrão continua limpa e o histórico presente;
   - filtros existentes (setor, POP, período, rotinas inativas) e calendário/visão anual/obrigações sob demanda;
   - verificações estáticas de UI, atalho "Ver histórico" no toast, versão, build e documentação. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');
const api = new Function(
  src('core.js') + '\n' + src('ui.js') + '\n' + src('domain.js') + '\n' + src('page_agenda.js') + '\n' + src('page_formularios.js') + `
; return { DB, Auth, PERM, can, require, audit, defaultSettings, ESIGN_MEANINGS, ROUTINE_RESULT, routineResultOf, skipExecution, completeExecution,
  materializeRoutines, routineOf, popOfRoutine, todayISO, addDays, nowUTC, uid,
  AGENDA_SITUATIONS, AGENDA_HISTORY_SITUATION, agendaSituationOf, agendaHistorySituation, agendaFilterExecs, agendaHistoryHash };`
)();

const TODAY = api.todayISO(); const addDays = api.addDays; const nowUTC = api.nowUTC;
const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', first_name: 'Alisson', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true },
  { id: 'u-gq', email: 'gq@moderat.test', full_name: 'Ana GQ', first_name: 'Ana', role: 'GQ', role_name: 'Garantia da Qualidade', is_active: true }
];
const asUser = (id) => { api.Auth.session = { user_id: id }; };

let persisted = null; let sigSeq = 0;
function baseState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = USERS.map((u) => ({ ...u }));
  st.documents = [
    { id: 'doc-pop10', code: 'POP-010', title: 'Controle de temperatura', doc_type: 'POP', status: 'active', current_version_id: 'dv-pop10' },
    { id: 'doc-pop20', code: 'POP-020', title: 'Limpeza de máquinas', doc_type: 'POP', status: 'active', current_version_id: 'dv-pop20' }
  ];
  st.document_versions = [
    { id: 'dv-pop10', document_id: 'doc-pop10', revision_code: '02', status: 'active' },
    { id: 'dv-pop20', document_id: 'doc-pop20', revision_code: '01', status: 'active' }
  ];
  st.routines = [
    { id: 'r-1', title: 'Conferir temperatura da sala', frequency_type: 'daily', interval_days: 1, responsible_role: 'RT', target_department: 'Qualidade', start_at: TODAY, related_rq_codes: [], related_form_template_id: null, exact_rule: 'Conferir a temperatura.', source_version_id: 'dv-pop10', is_active: true },
    { id: 'r-2', title: 'Limpeza diária das máquinas', frequency_type: 'daily_business', interval_days: 1, responsible_role: 'Líder de Produção', target_department: 'Produção', start_at: TODAY, related_rq_codes: [], related_form_template_id: null, exact_rule: 'Limpar as máquinas ativas.', source_version_id: 'dv-pop20', is_active: true },
    { id: 'r-old', title: 'Rotina de rotina antiga (inativa)', frequency_type: 'monthly', interval_days: 30, responsible_role: 'RT', target_department: 'Qualidade', start_at: addDays(TODAY, -60), related_rq_codes: [], related_form_template_id: null, exact_rule: 'Rotina inativa.', source_version_id: 'dv-pop10', is_active: false }
  ];
  const mk = (id, routine_id, due, status, extra = {}) => ({ id, routine_id, due_date: due, completed_at: null, executed_by: null, status, result: null, form_submission_id: null, evidence_attachment_id: null, notes: '', source_version_id: routine_id === 'r-2' ? 'dv-pop20' : 'dv-pop10', reminded: false, created_at: nowUTC(), ...extra });
  st.routine_executions = [
    mk('open-pending-near', 'r-1', addDays(TODAY, 5), 'pending'),
    mk('open-overdue-recent', 'r-2', addDays(TODAY, -3), 'overdue'),
    mk('open-pending-week', 'r-1', addDays(TODAY, 1), 'pending'),
    mk('done-total', 'r-1', addDays(TODAY, -1), 'done', { result: 'done', completed_at: nowUTC(), executed_by: 'u-rt' }),
    mk('done-partial', 'r-2', addDays(TODAY, -2), 'done', { result: 'partial', completed_at: nowUTC(), executed_by: 'u-gq', notes: 'Faltou etapa 2' }),
    mk('legacy-done', 'r-1', addDays(TODAY, -4), 'done', { completed_at: nowUTC(), executed_by: 'u-rt' }),
    mk('notdone-1', 'r-1', addDays(TODAY, -6), 'not_done', { result: 'not_done', result_reason: 'Equipamento em manutenção', notes: 'Equipamento em manutenção', completed_at: nowUTC(), executed_by: 'u-rt' }),
    mk('skipped-1', 'r-2', addDays(TODAY, -7), 'skipped', { result: 'skipped', notes: 'Feriado — não aplicável', recorded_at: nowUTC(), executed_by: 'u-rt' }),
    mk('skipped-legacy', 'r-1', addDays(TODAY, -8), 'skipped', { notes: 'Não aplicável ao período', recorded_at: nowUTC() }),
    mk('inactive-skipped', 'r-old', addDays(TODAY, -1), 'skipped', { result: 'skipped', notes: 'Ocorrência de rotina inativa', recorded_at: nowUTC() }),
    mk('inactive-done', 'r-old', addDays(TODAY, -1), 'done', { result: 'done', completed_at: nowUTC(), executed_by: 'u-rt' }),
    mk('old-overdue', 'r-1', addDays(TODAY, -60), 'overdue'),
    mk('future-40', 'r-2', addDays(TODAY, 40), 'pending'),
    mk('far-old-skipped', 'r-1', addDays(TODAY, -50), 'skipped', { notes: 'Fora da janela padrão', recorded_at: nowUTC() })
  ];
  // Massa de registros antigos ignorados (como os 271 da captura): não podem poluir a lista padrão.
  for (let i = 0; i < 120; i++) st.routine_executions.push(mk('bulk-skipped-' + i, i % 2 ? 'r-1' : 'r-2', addDays(TODAY, -(i % 10)), 'skipped', { result: 'skipped', notes: 'Não aplicável (lote histórico ' + i + ')', recorded_at: nowUTC(), executed_by: 'u-rt' }));
  return st;
}
function reset() {
  api.DB.state = baseState(); api.DB._inTx = false; persisted = null; sigSeq = 0;
  api.DB.persist = async () => { persisted = JSON.stringify(api.DB.state); }; api.DB.save = async () => { await api.DB.persist(); };
  asUser('u-rt');
}
const S = () => api.DB.state;
const E = (id) => S().routine_executions.find((e) => e.id === id);
const ids = (list) => list.map((e) => e.id);
const openIds = (list) => ids(list.filter((e) => ['pending', 'overdue'].includes(e.status)));
const defaultList = (over = {}) => api.agendaFilterExecs(S().routine_executions, { period: '30', ...over });
function sign(execId, userId = 'u-rt') {
  const u = USERS.find((x) => x.id === userId);
  const sig = { id: 'sig-' + (++sigSeq), user_id: userId, user_full_name: u.full_name, user_role: u.role, user_role_name: u.role_name, user_registry: '', meaning: api.ESIGN_MEANINGS.sign_routine, auth_method: 'pin', target_entity: 'routine_executions', target_id: execId, content_sha256: 'a'.repeat(64), signed_at: api.nowUTC(), sp_signed_at: TODAY + 'T10:00:00-03:00', ip_address: 'local' };
  S().electronic_signatures.push(sig); return sig;
}
let ok = 0, fails = 0;
async function check(name, fn) {
  reset();
  try { await fn(); ok++; console.log('OK  ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 8).join('\n')); }
}
const qs = (hash) => new URLSearchParams(hash.slice(hash.indexOf('?') + 1));

/* ---------- 1. Situação padrão e opções do filtro ---------- */
await check('Padrão da Agenda é "Abertas" (pending + overdue); filtro Situação oferece as opções de histórico exigidas', async () => {
  assert.equal(api.agendaSituationOf(undefined), 'open'); assert.equal(api.agendaSituationOf(''), 'open'); assert.equal(api.agendaSituationOf(null), 'open');
  assert.equal(api.agendaSituationOf('pending'), 'open', 'URL legada com status=pending cai no padrão abertas'); assert.equal(api.agendaSituationOf('overdue'), 'open');
  assert.equal(api.agendaSituationOf('inexistente'), 'open'); assert.equal(api.agendaSituationOf('constructor'), 'open');
  assert.deepEqual(api.AGENDA_SITUATIONS.open.statuses, ['pending', 'overdue']);
  assert.equal(api.AGENDA_SITUATIONS.open.label, 'Abertas (pendentes e atrasadas)');
  assert.equal(api.AGENDA_SITUATIONS.done.label, 'Concluídas (total/parcial)'); assert.deepEqual(api.AGENDA_SITUATIONS.done.statuses, ['done']);
  assert.equal(api.AGENDA_SITUATIONS.not_done.label, 'Não concluídas'); assert.deepEqual(api.AGENDA_SITUATIONS.not_done.statuses, ['not_done']);
  assert.equal(api.AGENDA_SITUATIONS.skipped.label, 'Ignoradas / não aplicáveis'); assert.deepEqual(api.AGENDA_SITUATIONS.skipped.statuses, ['skipped']);
  assert.equal(api.AGENDA_SITUATIONS.all.label, 'Todas'); assert.deepEqual(api.AGENDA_SITUATIONS.all.statuses, ['pending', 'overdue', 'done', 'not_done', 'skipped']);
  assert.deepEqual(Object.keys(api.AGENDA_SITUATIONS), ['open', 'done', 'not_done', 'skipped', 'all']);
});

/* ---------- 2. Lista padrão: somente abertas, ordenadas por vencimento ---------- */
await check('Lista padrão mostra somente tarefas abertas (pending + overdue), ordenadas por vencimento, sem concluídas/parciais/não concluídas/ignoradas', async () => {
  const list = defaultList();
  assert.deepEqual(ids(list), ['open-overdue-recent', 'open-pending-week', 'open-pending-near'], 'ordem crescente de vencimento e nada de histórico');
  assert.ok(list.every((e) => ['pending', 'overdue'].includes(e.status)));
  for (const id of ['done-total', 'done-partial', 'legacy-done', 'notdone-1', 'skipped-1', 'skipped-legacy', 'inactive-skipped', 'inactive-done', 'far-old-skipped']) assert.ok(!ids(list).includes(id), 'não deveria listar ' + id);
  assert.ok(!ids(list).some((id) => id.startsWith('bulk-skipped-')), 'nenhum ignorado da massa histórica na lista padrão');
  assert.equal(list.length, 3, 'mesmo com 120+ ignorados antigos, a lista padrão fica limpa');
  assert.ok(defaultList({ status: 'open' }).length === 3);
  // ordenação explícita por vencimento
  const dues = list.map((e) => e.due_date); assert.deepEqual(dues, [...dues].sort());
});

/* ---------- 3. Alternar para Situação = histórico ---------- */
await check('Histórico: Concluídas (total/parcial), Não concluídas, Ignoradas / não aplicáveis e Todas', async () => {
  const done = defaultList({ status: 'done' });
  assert.deepEqual(ids(done), ['legacy-done', 'done-partial', 'done-total', 'inactive-done'].sort((a, b) => E(a).due_date.localeCompare(E(b).due_date)), 'concluídas total, parciais e legadas (inclusive de rotina inativa)');
  assert.ok(done.every((e) => e.status === 'done'));
  assert.ok(api.routineResultOf(E('done-partial')) === 'partial' && api.routineResultOf(E('done-total')) === 'done');
  const notDone = defaultList({ status: 'not_done' });
  assert.deepEqual(ids(notDone), ['notdone-1']); assert.ok(notDone.every((e) => e.status === 'not_done'));
  const skipped = defaultList({ status: 'skipped' });
  assert.ok(ids(skipped).includes('skipped-1') && ids(skipped).includes('skipped-legacy'));
  assert.equal(ids(skipped).filter((id) => id.startsWith('bulk-skipped-')).length, 120, 'todos os ignorados dentro do período aparecem no histórico');
  assert.ok(skipped.every((e) => e.status === 'skipped'));
  assert.ok(!ids(skipped).includes('inactive-skipped'), 'ignoradas de rotina inativa continuam ocultas');
  assert.ok(!ids(skipped).includes('far-old-skipped'), 'fora do período padrão (±30 dias)');
  const all = defaultList({ status: 'all' });
  assert.equal(all.length, 3 + 4 + 1 + 2 + 120, 'Todas reúne abertas + histórico do período'); assert.ok(all.every((e) => e.status !== 'inactive-skipped'));
  assert.ok(!ids(all).includes('inactive-skipped')); assert.ok(ids(all).includes('inactive-done'));
  assert.ok(!ids(all).includes('old-overdue') && !ids(all).includes('future-40'), 'período padrão ±30 dias mantido');
  const allPeriod = defaultList({ status: 'all', period: 'all' });
  assert.ok(ids(allPeriod).includes('old-overdue') && ids(allPeriod).includes('future-40') && ids(allPeriod).includes('far-old-skipped'));
});

/* ---------- 4. Filtros existentes preservados ---------- */
await check('Filtros existentes preservados: setor, POP de origem, período e rotinas inativas', async () => {
  assert.deepEqual(ids(defaultList({ dept: 'Produção' })), ['open-overdue-recent']);
  assert.deepEqual(ids(defaultList({ pop: 'POP-010' })), ['open-pending-week', 'open-pending-near']);
  assert.deepEqual(ids(defaultList({ pop: 'POP-999' })), []);
  assert.deepEqual(ids(defaultList({ status: 'skipped', dept: 'Qualidade' })).filter((id) => !id.startsWith('bulk-skipped-')), ['skipped-legacy']);
  assert.deepEqual(ids(defaultList({ status: 'done', pop: 'POP-020' })), ['done-partial']);
  assert.ok(ids(defaultList({ period: 'all' })).includes('old-overdue') && ids(defaultList({ period: 'all' })).includes('future-40'));
  assert.ok(!ids(defaultList({ period: '30' })).includes('old-overdue'));
  assert.ok(ids(defaultList({ status: 'all', period: '90' })).includes('old-overdue'), '±90 dias inclui o atrasado de 60 dias');
  assert.ok(ids(defaultList({ status: 'done' })).includes('inactive-done'));
  // ocorrência de rotina inexistente é ignorada
  S().routine_executions.push({ id: 'orphan', routine_id: 'r-ghost', due_date: TODAY, status: 'pending' });
  assert.ok(!ids(defaultList()).includes('orphan'));
});

/* ---------- 5. Executar remove da lista padrão e aparece no histórico ---------- */
await check('Concluir rotina: some da lista aberta, aparece em Concluídas e reduz o contador de abertas', async () => {
  const before = defaultList(); assert.ok(ids(before).includes('open-pending-near'));
  const totalBefore = defaultList({ status: 'all' }).length;
  await api.completeExecution(E('open-pending-near'), { result: 'done', notes: 'Conferida a temperatura: 22 °C', signature_id: sign('open-pending-near').id, index_evidence: false });
  const after = defaultList();
  assert.ok(!ids(after).includes('open-pending-near'), 'não deve mais aparecer na lista padrão de abertas');
  assert.equal(after.length, before.length - 1, 'contador de abertas diminui em 1');
  assert.ok(ids(defaultList({ status: 'done' })).includes('open-pending-near'), 'aparece no filtro Concluídas');
  assert.ok(!ids(defaultList({ status: 'not_done' })).includes('open-pending-near'));
  assert.ok(!ids(defaultList({ status: 'skipped' })).includes('open-pending-near'));
  assert.equal(defaultList({ status: 'all' }).length, totalBefore, 'em Todas o registro continua (mudou de situação)');
  assert.equal(E('open-pending-near').status, 'done'); assert.equal(E('open-pending-near').result, 'done');
  assert.match(persisted, /"id":"open-pending-near"[^}]*"status":"done"/);
  // concluir parcialmente também sai da lista aberta e entra em Concluídas (total/parcial)
  await api.completeExecution(E('open-pending-week'), { result: 'partial', notes: 'Faltou a etapa final', signature_id: sign('open-pending-week').id });
  assert.deepEqual(ids(defaultList()), ['open-overdue-recent'], 'abertas restantes');
  const histDone = ids(defaultList({ status: 'done' }));
  assert.ok(histDone.includes('open-pending-week') && histDone.includes('open-pending-near'));
  assert.equal(E('open-pending-week').result, 'partial');
});

await check('Não concluir rotina: some da lista aberta e fica disponível em Não concluídas (não em Concluídas/Ignoradas)', async () => {
  const before = defaultList(); assert.ok(ids(before).includes('open-overdue-recent'));
  await api.completeExecution(E('open-overdue-recent'), { result: 'not_done', notes: 'Máquina parada para manutenção corretiva', signature_id: sign('open-overdue-recent').id });
  assert.ok(!ids(defaultList()).includes('open-overdue-recent'), 'some da lista padrão de abertas');
  assert.equal(defaultList().length, before.length - 1);
  assert.ok(ids(defaultList({ status: 'not_done' })).includes('open-overdue-recent'));
  assert.ok(!ids(defaultList({ status: 'done' })).includes('open-overdue-recent'));
  assert.ok(!ids(defaultList({ status: 'skipped' })).includes('open-overdue-recent'));
  assert.ok(E('open-overdue-recent').result === 'not_done' && E('open-overdue-recent').status === 'not_done');
});

await check('Ignorar / não aplicável: some da lista aberta e fica disponível em Ignoradas / não aplicáveis', async () => {
  const before = defaultList(); assert.ok(ids(before).includes('open-pending-near'));
  await api.skipExecution(E('open-pending-near'), 'Equipamento desativado — rotina não aplicável neste período');
  assert.ok(!ids(defaultList()).includes('open-pending-near'), 'some da lista padrão de abertas');
  assert.equal(defaultList().length, before.length - 1);
  assert.ok(ids(defaultList({ status: 'skipped' })).includes('open-pending-near'));
  assert.ok(!ids(defaultList({ status: 'done' })).includes('open-pending-near'));
  assert.ok(!ids(defaultList({ status: 'not_done' })).includes('open-pending-near'));
  // ignorar o atrasado via completeExecution({result:'skipped'}) também funciona
  await api.completeExecution(E('open-overdue-recent'), { result: 'skipped', notes: 'Não se aplica: setor interditado para reforma' });
  assert.deepEqual(ids(defaultList()), ['open-pending-week']);
  assert.ok(ids(defaultList({ status: 'skipped' })).includes('open-overdue-recent'));
});

/* ---------- 6. Persistência após recarregar ---------- */
await check('Persistência: após salvar e recarregar o estado, a lista padrão continua sem as registradas e o histórico as contém', async () => {
  await api.completeExecution(E('open-pending-near'), { result: 'done', signature_id: sign('open-pending-near').id });
  await api.completeExecution(E('open-overdue-recent'), { result: 'not_done', notes: 'Sem insumo', signature_id: sign('open-overdue-recent').id });
  await api.skipExecution(E('open-pending-week'), 'Não aplicável por interdição temporária');
  assert.deepEqual(ids(defaultList()), [], 'nenhuma aberta restante');
  assert.ok(typeof persisted === 'string' && persisted.length > 100);
  const restored = JSON.parse(persisted); api.DB.state = restored;
  assert.deepEqual(ids(defaultList()), [], 'lista padrão limpa após recarregar');
  const done = ids(defaultList({ status: 'done' })); assert.ok(done.includes('done-total') && done.includes('done-partial') && done.includes('open-pending-near'));
  assert.ok(ids(defaultList({ status: 'not_done' })).includes('open-overdue-recent'));
  const sk = ids(defaultList({ status: 'skipped' })); assert.ok(sk.includes('open-pending-week') && sk.includes('skipped-1'));
  assert.ok(ids(defaultList({ status: 'all' })).includes('open-overdue-recent'));
  // recorrência não recria nem reverte as registradas
  const count = S().routine_executions.length; api.materializeRoutines(S(), 0);
  assert.ok(S().routine_executions.length >= count);
  assert.equal(E('open-pending-near').status, 'done'); assert.equal(E('open-overdue-recent').status, 'not_done'); assert.equal(E('open-pending-week').status, 'skipped');
});

/* ---------- 7. Atalho "Ver histórico" (hash do filtro correspondente) ---------- */
await check('Atalho "Ver histórico": hash aponta para o filtro de histórico do resultado, mantendo filtros e sem reabrir o modal (exec)', async () => {
  assert.equal(api.agendaHistorySituation('done'), 'done'); assert.equal(api.agendaHistorySituation('partial'), 'done');
  assert.equal(api.agendaHistorySituation('not_done'), 'not_done'); assert.equal(api.agendaHistorySituation('skipped'), 'skipped'); assert.equal(api.agendaHistorySituation('qualquer'), 'all');
  let p = qs(api.agendaHistoryHash('done')); assert.equal(p.get('tab'), 'lista'); assert.equal(p.get('status'), 'done'); assert.equal(p.get('exec'), null);
  p = qs(api.agendaHistoryHash('partial', { tab: 'lista', status: 'open', dept: 'Qualidade', pop: 'POP-010', period: '90', exec: 'ex-1' }));
  assert.equal(p.get('tab'), 'lista'); assert.equal(p.get('status'), 'done'); assert.equal(p.get('dept'), 'Qualidade'); assert.equal(p.get('pop'), 'POP-010'); assert.equal(p.get('period'), '90'); assert.equal(p.get('exec'), null, 'não deve reabrir o modal de execução');
  p = qs(api.agendaHistoryHash('not_done', { status: 'all' })); assert.equal(p.get('status'), 'not_done');
  p = qs(api.agendaHistoryHash('skipped', { status: 'all' })); assert.equal(p.get('status'), 'skipped');
  // vindo do Meu Dia (#/agenda?exec=...) com vencimento fora de ±30 dias: amplia o período para o registro aparecer
  p = qs(api.agendaHistoryHash('done', { exec: 'ex-antigo' }, { due_date: addDays(TODAY, -60) }));
  assert.equal(p.get('status'), 'done'); assert.equal(p.get('period'), 'all'); assert.equal(p.get('exec'), null);
  p = qs(api.agendaHistoryHash('done', { exec: 'ex-recente' }, { due_date: addDays(TODAY, 2) }));
  assert.equal(p.get('period'), null, 'dentro do período padrão mantém o padrão');
  // o hash gerado, aplicado como filtro, mostra a ocorrência executada
  const h = api.agendaHistoryHash('done', null, { due_date: addDays(TODAY, -60) }); const pp = qs(h);
  const list = api.agendaFilterExecs(S().routine_executions, { status: pp.get('status'), period: pp.get('period') || '30' });
  assert.ok(list.length > 0 && list.every((e) => e.status === 'done'));
});

/* ---------- 8. Verificações estáticas (UI, contadores, toast, calendário/visão anual/eventos, build/docs) ---------- */
const agenda = src('page_agenda.js'); const form = src('page_formularios.js');
function staticCheck(name, fn) { try { fn(); ok++; console.log('OK  ' + name); } catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); } }
const has = (hay, needle, msg) => { if (!hay.includes(needle)) throw new Error((msg || 'trecho ausente') + ': ' + String(needle).slice(0, 110)); };
const not = (hay, needle, msg) => { if (hay.includes(needle)) throw new Error((msg || 'trecho inesperado') + ': ' + String(needle).slice(0, 110)); };

staticCheck('UI (filtro Situação e lista): padrão Abertas, opções de histórico, contador da aba = abertas, banner e voltar às abertas', () => {
  has(agenda, "open: { label: 'Abertas (pendentes e atrasadas)'");
  has(agenda, "done: { label: 'Concluídas (total/parcial)'");
  has(agenda, "not_done: { label: 'Não concluídas'");
  has(agenda, "skipped: { label: 'Ignoradas / não aplicáveis'");
  has(agenda, "all: { label: 'Todas'");
  has(agenda, 'const situation = agendaSituationOf(q.status)');
  has(agenda, "const filter = { dept: q.dept || '', status: situation, pop: q.pop || '', period: q.period || '30' }");
  has(agenda, 'const execs = agendaFilterExecs(s.routine_executions, filter)');
  has(agenda, "const openExecs = baseExecs.filter((e) => AGENDA_SITUATIONS.open.statuses.includes(e.status))");
  has(agenda, "{ id: 'lista', label: 'Lista', count: openExecs.length }");
  has(agenda, '<select id="f-status"');
  has(agenda, 'Object.entries(AGENDA_SITUATIONS).map(([k, v]) => `<option value="${k}" ${situation === k ? \'selected\' : \'\'}>${esc(v.label)}</option>`)');
  has(agenda, 'Histórico: exibindo');
  has(agenda, 'Voltar às abertas');
  has(agenda, "const bo = b.querySelector('#back-open'); if (bo) bo.onclick = () => setQ('status', 'open');");
  has(agenda, "new DataTable('#alist', { columns: cols, rows: execs, pageSize: 25, searchPlaceholder: 'Buscar rotina…', csv: can('agenda', 'R'), empty: sit.empty })");
  not(agenda, 'Todos os status', 'filtro antigo "Todos os status" deveria ter sido substituído');
  not(agenda, 'fStatLbl', 'rótulos antigos do filtro único deveriam ter saído');
  has(agenda, "main.querySelector('#f-status').onchange = (e) => setQ('status', e.target.value)");
  has(agenda, 'data-view="${e.id}"'); has(agenda, 'Ver histórico');
  has(agenda, "b.querySelectorAll('[data-view]').forEach((x) => (x.onclick = () => executionModal(s.routine_executions.find((e) => e.id === x.dataset.view))))");
});

staticCheck('UI (toast e execução): após executar, atualiza a tela sem reabrir modal e oferece "Ver histórico" no toast', () => {
  has(agenda, "const histHash = agendaHistoryHash(result, null, exec);");
  has(agenda, "toast(message, 'ok', 8000, { label: 'Ver histórico', fn: () => { if (typeof location !== 'undefined') location.hash = histHash; } });");
  has(agenda, "if (/[?&]exec=/.test(h))");
  has(agenda, "params.delete('exec')");
  has(agenda, "agendaRefreshAfterExecution('skipped', 'Ocorrência ignorada com justificativa registrada.', exec)");
  has(agenda, "agendaRefreshAfterExecution('skipped', 'Ocorrência registrada como não aplicável/ignorada.', exec)");
  has(agenda, 'agendaRefreshAfterExecution(res, res === \'done\'');
  not(agenda, "toast('Ocorrência ignorada com justificativa registrada.', 'ok'); route();", 'toast antigo sem atalho de histórico reapareceu');
  not(agenda, "toast('Ocorrência registrada como não aplicável/ignorada.', 'ok'); route();", 'toast antigo sem atalho de histórico reapareceu');
  // o toast global suporta ação (botão) — base do atalho "Ver histórico"
  has(src('ui.js'), "action && action.label ? ` <button class=\"btn xs\" style=\"margin-left:10px\">${esc(action.label)}</button>`");
});

staticCheck('Sem quebra de calendário/visão anual/obrigações sob demanda e contadores de abertas', () => {
  has(agenda, 'const byDay = {}; openExecs.forEach((e) => (byDay[e.due_date] = byDay[e.due_date] || []).push(e));');
  has(agenda, 'const all = s.routine_executions.filter((e) => e.due_date.startsWith(year));');
  has(agenda, 's.event_triggers.filter((t) => t.is_active)');
  has(agenda, 'As ocorrências abertas mostradas respeitam setor, POP e período selecionados.');
  has(agenda, 'const openAll = s.routine_executions.filter((e) => AGENDA_SITUATIONS.open.statuses.includes(e.status)).filter((e) => { const r = routineOf(e); return r && r.is_active; });');
  has(agenda, "const overdue = openAll.filter((e) => e.status === 'overdue').length; const todayN = openAll.filter((e) => e.status === 'pending' && e.due_date === today).length; const weekN = openAll.filter((e) => e.status === 'pending' && e.due_date > today && e.due_date <= addDays(today, 7)).length;");
  // o filtro de histórico atua somente na aba Lista (execs); o calendário usa openExecs (abertas)
  has(agenda, 'const byDay = {}; openExecs.forEach((e) => (byDay[e.due_date] = byDay[e.due_date] || []).push(e));');
});

staticCheck('Versão/build/documentação: v2.6.8 nos fontes, bundle idêntico com o filtro e docs atualizados', () => {
  has(src('ui.js'), 'v2.6.8 · ALCOA+'); has(src('app.js'), 'v2.6.8 · ambiente');
  const idx = read('index.html'); const bundle = read('SGQ-Moderat.html');
  if (idx !== bundle) throw new Error('index.html e SGQ-Moderat.html divergem — rode o build');
  for (const k of ['v2.6.8 · ALCOA+', 'v2.6.8 · ambiente', 'AGENDA_SITUATIONS', 'Abertas (pendentes e atrasadas)', 'Concluídas (total/parcial)', 'Não concluídas', 'Ignoradas / não aplicáveis', 'Histórico: exibindo', 'Voltar às abertas', "label: 'Ver histórico'"]) has(bundle, k, 'token ausente no bundle');
  const readme = read('README.md'); const assump = read('ASSUMPTIONS.md'); const plano = read('tests/plano-testes.md');
  has(readme, '3.19'); has(readme, 'v2.6.3'); has(readme, 'test_agenda_filtros.mjs'); has(readme, 'Abertas (pendentes e atrasadas)');
  has(assump, 'v2.6.3'); has(assump, 'G21'); has(assump, 'test_agenda_filtros.mjs');
  has(plano, 'test_agenda_filtros.mjs'); has(plano, 'v2.6.3');
});

console.log(`\n${ok} teste(s) OK, ${fails} falha(s).`);
if (fails) process.exit(1);
