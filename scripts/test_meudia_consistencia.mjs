#!/usr/bin/env node
/* Testes de regressão do painel "Meu Dia" e da reconciliação de NCs/CAPAs (v2.6.8), sem navegador:
   - Rascunhos de IA e fluxo de ingestão usam a mesma regra da fila (ingestionQueue): apenas a última
     versão viva por upload; jobs ready_review antigos de uploads já aprovados não contam (0 fantasmas);
   - Equipamentos: equipamento Inativo (ou is_active === false) fica fora de contadores, alertas críticos
     e KPIs; contagem por equipamento distinto (não por plano) — 15 em breve, 0 atrasados no cenário real;
   - planStatus() do equipamento inativo continua igual para ficha/QR (histórico preservado);
   - NC/CAPA automáticas (auto_overdue) de equipamento inativado recebem baixa lógica idempotente
     (status "voided", SEM exclusão física), com trilha de auditoria append-only (ação "void"), motivo e
     vínculo; saem de abertas/críticas/KPIs, mas permanecem consultáveis no histórico;
   - inativar equipamento no futuro dispara a reconciliação; reativar com ordem ainda vencida permite nova
     NC automática (a baixada não bloqueia); nova inativação baixa a nova NC/CAPA — sempre idempotente;
   - verificação estática de UI/versão/build/documentação. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');
const api = new Function(
  src('core.js') + '\n' + src('ui.js') + '\n' + src('ingestion.js') + '\n' + src('seed.js') + '\n' + src('domain.js') + '\n' + src('page_meudia.js') + `
; return { DB, Auth, PERM, can, audit, defaultSettings, S, todayISO, addDays, nowUTC, uid, by, materializeRoutines,
  ingestionQueue, uploadIsLive, planStatus, equipmentCriticalAlerts, equipmentPlanSummary, equipmentIsActive, equipmentCell,
  reconcileAutoOverdueNCs, checkOverdueOrdersForNC, setEquipmentStatus, createNC, capasOpen, ncIsOpen, ncIsVoid, capaIsOpen, capaIsVoid,
  NC_VOID_STATUS, isAutoOverdueNC, compileManagementReview, Routes, STATUS_LABEL, NC_STAGES, fmtDate, fmtDateTime, humanAction, equipmentLogs, autoMetrics };`
)();

const TODAY = api.todayISO();
const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', first_name: 'Alisson', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true, department: 'Qualidade' },
  { id: 'u-op', email: 'op@moderat.test', full_name: 'Operador Teste', first_name: 'Operador', role: 'OPERADOR', role_name: 'Operador', is_active: true, department: 'Produção' }
];
let ok = 0; const fails = [];
async function test(name, fn) { try { await fn(); ok++; console.log('OK  ' + name); } catch (e) { fails.push({ name, msg: e.message }); console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(1, 5).join('\n')); } }

/* ---------- Fixture com os mesmos números do app_state de produção (30/12/2026) ---------- */
function buildProdLike() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = USERS.map((u) => ({ ...u }));
  st.meta = { version: 1, created_at: api.nowUTC(), seq: { nc: 35, capa: 35 } };
  const mkEq = (id, tag, status, extra = {}) => ({ id, tag_code: tag, name: 'Equipamento ' + tag, category: 'Máquina de Costura', department: 'Produção', status, is_active: true, critical_params_json: null, ...extra });
  const active = [], inactive = [];
  for (let i = 1; i <= 18; i++) { const e = mkEq('eq-a' + i, i === 16 ? 'MC1' : i === 17 ? 'MC2' : i === 18 ? 'MC3' : 'MAQ' + i, 'Ativo'); st.equipment.push(e); active.push(e); }
  const inTags = ['OV.001', 'OV.002', 'OV.003', '3.P.001', '3.P.002', 'Z.001', 'T.001', 'GA.001', 'MOD.001', 'INS.001'];
  for (let i = 0; i < 10; i++) {
    const extra = i === 8 ? { critical_params_json: { temp_min: 197, temp_max: 214, unit: '°C' }, name: 'Máquina de Overloque Térmica' } : i === 9 ? { category: 'Instrumento de Medição', name: 'Instrumento de Medição' } : {};
    const e = mkEq('eq-i' + (i + 1), inTags[i], 'Inativo', extra); st.equipment.push(e); inactive.push(e);
  }
  let pi = 0;
  const addPlan = (eqId, type, last, next, interval) => { const p = { id: 'pl-' + (++pi), equipment_id: eqId, maintenance_type: type, label: null, interval_days: interval, is_applicable: true, acceptable_range_json: null, last_done_at: last ?? null, next_due_at: next ?? null, source_version_id: null, created_at: api.nowUTC() }; st.equipment_maintenance_plans.push(p); return p; };
  /* Ativos: 15 com limpeza diária vencendo amanhã (warn) + 3 pendentes (MC1/MC2/MC3) + 31 pendentes extras = 49 */
  for (let i = 0; i < 15; i++) addPlan(active[i].id, 'cleaning_daily', api.addDays(TODAY, -1), api.addDays(TODAY, 1), 1);
  for (let i = 15; i < 18; i++) addPlan(active[i].id, 'preventive', null, TODAY, 180);
  for (let k = 0; k < 31; k++) addPlan(active[k % 11].id, 'oil_change_yearly', null, TODAY, 365);
  /* Inativos: 35 planos atrasados + 1 "vence em breve" = 36 (não podem aparecer nos agregados) */
  const latePlans = [];
  addPlan(inactive[0].id, 'preventive', api.addDays(TODAY, -5), api.addDays(TODAY, 2), 180); // warn em equipamento Inativo
  for (let k = 0; k < 4; k++) latePlans.push(addPlan(inactive[0].id, 'cleaning_weekly', null, api.addDays(TODAY, -1), 7));
  for (let i = 1; i <= 8; i++) for (let k = 0; k < 3; k++) latePlans.push(addPlan(inactive[i].id, k === 0 && i === 8 ? 'thermal_check' : 'cleaning_weekly', null, api.addDays(TODAY, -1), k === 0 && i === 8 ? 30 : 7));
  for (let k = 0; k < 7; k++) latePlans.push(addPlan(inactive[9].id, k === 0 ? 'calibration' : 'cleaning_daily', null, api.addDays(TODAY, -1), k === 0 ? 365 : 1));
  /* 35 NCs automáticas abertas + 35 CAPAs abertas (33 Alta + 2 Crítica), todas de equipamentos hoje Inativos */
  const t0 = '2026-12-30T14:42:18.000Z';
  latePlans.forEach((p, idx) => {
    const e = inactive.find((x) => x.id === p.equipment_id);
    const sev = (p.maintenance_type === 'calibration' || p.maintenance_type === 'thermal_check') ? 'Crítica' : 'Alta';
    const n = { id: 'nc-' + idx, code: 'NC-' + String(idx + 1).padStart(3, '0') + '/2026', notes: `auto_overdue:${p.id}:${p.next_due_at}`, photos: [], status: 'open', batch_id: null, severity: sev, closed_at: null, closed_by: null, opened_at: t0, opened_by: 'u-rt', root_cause: '', action_plan: [], containment: '', description: `Ordem de execução vencida: ${e.tag_code} (${e.name}) — ${p.maintenance_type} venceu em ${api.fmtDate(p.next_due_at)}.`, origin_type: 'Equipamento', complaint_id: null, equipment_id: e.id, efficacy_due_date: null, efficacy_evidence: '', root_cause_method: '5 Porquês', efficacy_verified_at: null };
    st.non_conformities.push(n);
    st.capas.push({ id: 'capa-' + idx, nc_id: n.id, code: 'CAPA-' + String(idx + 1).padStart(3, '0'), type: 'corrective', status: 'open', actions: [], efficacy_due_date: null, efficacy_verified_at: null, efficacy_evidence: '', created_at: t0 });
  });
  /* Ingestão: 29 uploads (22 aprovados vivos + 7 cancelados) e 58 jobs (23 aprovados, 25 ready_review antigos, 1 failed antigo, 9 cancelados) */
  const mkUp = (id, idx, status) => ({ id, original_filename: `DOC-${String(idx).padStart(3, '0')}.docx`, upload_status: status, sha256_hash: 'h' + idx, created_at: '2026-12-29T12:00:00.000Z' });
  const mkJob = (id, upId, v, status) => ({ id, upload_id: upId, job_version: v, status, created_at: `2026-12-29T12:00:0${v}.000Z`, created_by: 'u-rt' });
  for (let i = 1; i <= 22; i++) st.document_uploads.push(mkUp('up-' + i, i, 'approved'));
  for (let i = 1; i <= 7; i++) st.document_uploads.push(mkUp('up-c' + i, 100 + i, 'cancelled'));
  const addJob = (up, v, status) => st.extraction_jobs.push(mkJob(`job-${up}-v${v}-${status}`, up, v, status));
  for (const i of [1, 2]) { addJob('up-' + i, 1, 'ready_review'); addJob('up-' + i, 2, 'ready_review'); addJob('up-' + i, 3, 'approved'); }
  addJob('up-3', 1, 'ready_review'); addJob('up-3', 2, 'approved'); addJob('up-3', 3, 'approved');
  addJob('up-4', 1, 'ready_review'); addJob('up-4', 2, 'ready_review'); addJob('up-4', 3, 'approved');
  addJob('up-5', 1, 'ready_review'); addJob('up-5', 2, 'approved');
  addJob('up-6', 1, 'ready_review'); addJob('up-6', 2, 'failed'); addJob('up-6', 3, 'approved');
  for (let i = 7; i <= 22; i++) { addJob('up-' + i, 1, 'ready_review'); addJob('up-' + i, 2, 'approved'); }
  for (let i = 1; i <= 5; i++) addJob('up-c' + i, 1, 'cancelled');
  for (let i = 6; i <= 7; i++) { addJob('up-c' + i, 1, 'approved'); addJob('up-c' + i, 2, 'cancelled'); }
  /* Treinamentos: 7 ciências pendentes com vencimento futuro; sem reclamações nem documentos a vencer */
  for (let i = 0; i < 7; i++) st.training_acknowledgments.push({ id: 'ack-' + i, status: 'pending', user_id: 'u-rt', due_date: api.addDays(TODAY, 15), document_version_id: 'dv-' + i });
  return st;
}
function reset(st) {
  api.DB.state = st || buildProdLike(); api.DB._inTx = false;
  api.DB.persist = async () => {}; api.DB.save = async () => { await api.DB.persist(); };
  api.Auth.session = { user_id: 'u-rt' };
  return api.DB.state;
}
function mkMain() { return { innerHTML: '', querySelectorAll: () => [], querySelector: () => null }; }
const cardHtml = (label, val, sub) => `>${label}</div><div class="val">${val}</div><div class="sub">${sub}</div>`;

/* ---------- 1. Meu Dia: ingestão sem fantasmas, equipamentos e NC/CAPAs corretos ---------- */
await test('Meu Dia (cenário real): Rascunhos IA 0, sem ações de revisão IA, fluxo 22/0/0/22 e ciência 0/7', async () => {
  const st = reset();
  assert.equal(st.extraction_jobs.length, 58);
  assert.equal(st.document_uploads.length, 29);
  const main = mkMain(); await api.Routes.meu_dia.render({}, {}, main); const html = main.innerHTML;
  assert.ok(html.includes(cardHtml('Rascunhos de IA', 0, 'tudo revisado')), 'card Rascunhos de IA deve ser 0 / tudo revisado');
  assert.ok(!html.includes('para revisar'), 'não deve exibir "para revisar"');
  assert.ok(!html.includes('IA: revisar extração'), 'nenhuma ação fantasma de revisão de IA');
  assert.ok(!html.includes('Revisar</a>'), 'nenhum botão Revisar de IA');
  for (const step of ['Enviados', 'Extração IA', 'Revisão do RT', 'Ativados']) {
    const expected = { 'Enviados': 22, 'Extração IA': 0, 'Revisão do RT': 0, 'Ativados': 22 }[step];
    assert.ok(html.includes(`${step}<b style="margin-left:6px">${expected}</b>`), `fluxo ${step} deve ser ${expected}`);
  }
  assert.ok(html.includes('Ciência da equipe<b style="margin-left:6px">0/7</b>'), 'ciência da equipe 0/7');
  for (const ghost of ['>49<', '>26<', '>25<', '>23<']) assert.ok(!html.includes(ghost), 'número fantasma do fluxo: ' + ghost);
});

await test('Meu Dia (cenário real): Equipamentos 15 (0 atrasados · 15 em breve), NCs/CAPAs 0, sem itens críticos fixados', async () => {
  const st = reset();
  const main = mkMain(); await api.Routes.meu_dia.render({}, {}, main); const html = main.innerHTML;
  assert.ok(html.includes(cardHtml('Equipamentos', 15, '0 atrasado(s) · 15 vence(m) em breve')), 'card Equipamentos deve refletir 15 (0 atrasados · 15 em breve)');
  assert.ok(!html.includes('>51<'), 'não deve exibir 51');
  assert.ok(!html.includes('35 atrasado(s)'), 'não deve exibir 35 atrasados');
  assert.ok(html.includes(cardHtml('NCs / CAPAs abertas', 0, '0 crítica(s)')), 'NCs/CAPAs abertas deve ser 0');
  assert.ok(html.includes(cardHtml('Reclamações pendentes', 0, '0 grave(s) / notificável(is)')), 'Reclamações 0');
  assert.ok(html.includes(cardHtml('Documentos a vencer', 0, '0 vencido(s) · janela de 60 dias')), 'Documentos 0');
  assert.ok(html.includes(cardHtml('Treinamentos sem ciência', 7, '0 atrasada(s)')), 'Treinamentos 7 / 0 atrasadas');
  assert.ok(!html.includes('Itens críticos fixados'), 'nenhum box de itens críticos fixados');
  assert.ok(!html.includes('MOD.001') && !html.includes('INS.001'), 'equipamentos inativos não podem aparecer no painel');
  assert.equal(st.non_conformities.filter(api.ncIsOpen).length, 0, 'nenhuma NC aberta');
  assert.equal(st.capas.filter(api.capaIsOpen).length, 0, 'nenhuma CAPA aberta');
  assert.equal(api.capasOpen().length, 0, 'capasOpen() deve ser 0');
});

await test('Reconciliação na primeira carga do Meu Dia: 35 NCs + 35 CAPAs baixadas com trilha, sem exclusão física; 2ª carga idempotente', async () => {
  const st = reset();
  const before = st.audit_logs.length;
  const main = mkMain(); await api.Routes.meu_dia.render({}, {}, main);
  assert.equal(st.non_conformities.length, 35, 'nenhuma NC removida fisicamente');
  assert.equal(st.capas.length, 35, 'nenhuma CAPA removida fisicamente');
  assert.ok(st.non_conformities.every((n) => n.status === api.NC_VOID_STATUS), 'todas as NCs automáticas baixadas');
  assert.ok(st.capas.every((c) => c.status === api.NC_VOID_STATUS), 'todas as CAPAs automáticas baixadas');
  assert.ok(st.non_conformities.every((n) => n.voided_at && n.void_reason && n.void_kind === 'auto_overdue_equipment_inactive' && n.void_previous_status === 'open'), 'NC guarda dados da baixa');
  assert.ok(st.capas.every((c) => c.voided_at && c.void_reason && c.void_kind === 'auto_overdue_equipment_inactive' && c.void_previous_status === 'open'), 'CAPA guarda dados da baixa');
  const voids = st.audit_logs.slice(before);
  assert.equal(voids.length, 70, 'um evento de auditoria por NC e por CAPA');
  assert.equal(voids.filter((l) => l.entity_name === 'non_conformities').length, 35);
  assert.equal(voids.filter((l) => l.entity_name === 'capas').length, 35);
  assert.ok(voids.every((l) => l.action === 'void' && l.actor_role === 'SISTEMA' && l.actor_user_id === null && /Baixa lógica/.test(l.reason) && /RN-003/.test(l.reason)), 'trilha registra Sistema, motivo e RN-003');
  assert.ok(voids.some((l) => /MOD\.001/.test(l.reason)) && voids.some((l) => /INS\.001/.test(l.reason)), 'motivo cita a TAG do equipamento inativado');
  assert.ok(st.audit_logs.every((l, i, arr) => l.seq === i + 1), 'sequência da trilha append-only permanece contínua');
  /* 2ª carga: nada muda */
  const snap = JSON.stringify({ ncs: st.non_conformities, capas: st.capas, logs: st.audit_logs.length });
  const main2 = mkMain(); await api.Routes.meu_dia.render({}, {}, main2);
  assert.equal(st.audit_logs.length, before + 70, 'segunda carga não gera auditoria');
  assert.equal(JSON.stringify({ ncs: st.non_conformities, capas: st.capas, logs: st.audit_logs.length }), snap, 'segunda carga não altera nada');
  assert.ok(main2.innerHTML.includes(cardHtml('NCs / CAPAs abertas', 0, '0 crítica(s)')));
});

/* ---------- 2. Equipamentos inativos: agregados, alertas críticos e ficha ---------- */
await test('equipmentCriticalAlerts ignora equipamentos Inativo/is_active=false; alerta ativo continua aparecendo', async () => {
  const st = reset();
  assert.equal(api.equipmentCriticalAlerts().length, 0, 'nenhum alerta crítico vindo de MOD.001/INS.001 inativos');
  const inact = st.equipment.find((e) => e.tag_code === 'MOD.001');
  const pl = st.equipment_maintenance_plans.find((p) => p.equipment_id === inact.id && p.maintenance_type === 'thermal_check');
  assert.equal(api.planStatus(pl), 'late', 'planStatus do equipamento inativo permanece igual para ficha/QR');
  /* Equipamento ativo com parâmetro térmico e verificação vencida continua gerando alerta */
  const eqAt = { id: 'eq-crit', tag_code: 'MOD.ATIVO', name: 'Forno ativo', category: 'Máquina', department: 'Produção', status: 'Ativo', is_active: true, critical_params_json: { temp_min: 180, temp_max: 220, unit: '°C' } };
  st.equipment.push(eqAt);
  st.equipment_maintenance_plans.push({ id: 'pl-crit-1', equipment_id: 'eq-crit', maintenance_type: 'thermal_check', interval_days: 30, is_applicable: true, last_done_at: null, next_due_at: api.addDays(TODAY, -2), created_at: api.nowUTC() });
  const alerts = api.equipmentCriticalAlerts();
  assert.deepEqual(alerts.map((a) => a.eq.tag_code), ['MOD.ATIVO']);
  /* is_active === false também fica fora, mesmo com status textual "Ativo" */
  eqAt.is_active = false;
  assert.equal(api.equipmentCriticalAlerts().length, 0, 'is_active=false exclui do alerta crítico');
  assert.equal(api.equipmentIsActive(eqAt), false);
});

await test('equipmentPlanSummary: conta equipamentos ATIVOS distintos (não planos) e ignora Inativo/is_active=false', async () => {
  const st = reset();
  let sum = api.equipmentPlanSummary();
  assert.deepEqual({ late: sum.late, warn: sum.warn }, { late: 0, warn: 15 }, 'cenário real: 0 atrasados e 15 equipamentos em breve');
  assert.equal(sum.warnIds.length, 15); assert.equal(sum.lateIds.length, 0);
  /* Vários planos "warn" no mesmo equipamento continuam contando 1 equipamento */
  st.equipment_maintenance_plans.push({ id: 'pl-extra-warn', equipment_id: 'eq-a1', maintenance_type: 'cleaning_weekly', interval_days: 7, is_applicable: true, last_done_at: api.addDays(TODAY, -6), next_due_at: api.addDays(TODAY, 1), created_at: api.nowUTC() });
  st.equipment_maintenance_plans.push({ id: 'pl-extra-warn2', equipment_id: 'eq-a2', maintenance_type: 'cleaning_weekly', interval_days: 7, is_applicable: true, last_done_at: api.addDays(TODAY, -6), next_due_at: api.addDays(TODAY, 1), created_at: api.nowUTC() });
  sum = api.equipmentPlanSummary(); assert.deepEqual({ late: sum.late, warn: sum.warn }, { late: 0, warn: 15 }, 'planos extras não inflam a contagem');
  /* Plano atrasado em equipamento ativo conta como atrasado e tira o equipamento de "em breve" */
  st.equipment_maintenance_plans.push({ id: 'pl-late-a2', equipment_id: 'eq-a2', maintenance_type: 'preventive', interval_days: 180, is_applicable: true, last_done_at: null, next_due_at: api.addDays(TODAY, -3), created_at: api.nowUTC() });
  sum = api.equipmentPlanSummary(); assert.deepEqual({ late: sum.late, warn: sum.warn }, { late: 1, warn: 14 }, '1 equipamento atrasado e 14 em breve');
  /* Equipamento com is_active === false, mesmo "Ativo", não conta */
  st.equipment.push({ id: 'eq-off', tag_code: 'OFF.1', name: 'Removido', status: 'Ativo', is_active: false });
  st.equipment_maintenance_plans.push({ id: 'pl-off', equipment_id: 'eq-off', maintenance_type: 'preventive', interval_days: 180, is_applicable: true, last_done_at: null, next_due_at: api.addDays(TODAY, -3), created_at: api.nowUTC() });
  sum = api.equipmentPlanSummary(); assert.deepEqual({ late: sum.late, warn: sum.warn }, { late: 1, warn: 14 }, 'is_active=false fica fora do resumo');
  /* O plano continua 'late' na ficha do equipamento inativo (não mexe em planStatus) */
  assert.equal(api.planStatus(st.equipment_maintenance_plans.find((p) => p.id === 'pl-late-a2')), 'late');
});

await test('KPI de calibração ignora instrumentos inativos', async () => {
  const st = reset();
  /* INS.001 (Inativo) tem calibração atrasada; nenhum instrumento ativo => KPI fica sem denominador (null), não 0% */
  const kpi = api.autoMetrics(st).calibration_on_time.compute();
  assert.equal(kpi, null, 'instrumento inativo não entra no KPI de calibração');
  st.equipment.push({ id: 'eq-ins-at', tag_code: 'INS.AT', name: 'Instrumento ativo', category: 'Instrumento de Medição', status: 'Ativo', is_active: true });
  st.equipment_maintenance_plans.push({ id: 'pl-ins-at', equipment_id: 'eq-ins-at', maintenance_type: 'calibration', interval_days: 365, is_applicable: true, last_done_at: api.addDays(TODAY, -10), next_due_at: api.addDays(TODAY, 355), created_at: api.nowUTC() });
  const kpi2 = api.autoMetrics(st).calibration_on_time.compute();
  assert.equal(kpi2, 100, 'somente o instrumento ativo e em dia entra no KPI');
});

/* ---------- 3. Baixa lógica de NC/CAPA (RN-003) ---------- */
function smallState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings(); st.users = USERS.map((u) => ({ ...u }));
  st.equipment = [
    { id: 'eq-a', tag_code: 'MAQ-A', name: 'Ativa', status: 'Ativo', is_active: true },
    { id: 'eq-i', tag_code: 'OV.I', name: 'Inativa', status: 'Inativo', is_active: true },
    { id: 'eq-d', tag_code: 'Z.D', name: 'Removida', status: 'Ativo', is_active: false }
  ];
  st.equipment_maintenance_plans = ['eq-a', 'eq-i', 'eq-d'].map((eqId, i) => ({ id: 'pl-' + eqId, equipment_id: eqId, maintenance_type: 'cleaning_weekly', interval_days: 7, is_applicable: true, last_done_at: null, next_due_at: api.addDays(TODAY, -1), created_at: api.nowUTC() }));
  st.non_conformities = []; st.capas = [];
  return st;
}
function mkAutoNC(st, id, eqId, status = 'open', extra = {}) {
  const eq = api.by(st.equipment, eqId);
  const n = { id, code: 'NC-' + id, notes: `auto_overdue:pl-${eqId}:${api.addDays(TODAY, -1)}`, status, severity: 'Alta', origin_type: 'Equipamento', description: 'Ordem de execução vencida: ' + (eq ? eq.tag_code : '?') + ' — Limpeza Semanal.', equipment_id: eqId, opened_at: api.nowUTC(), opened_by: 'u-rt', photos: [], closed_at: null, closed_by: null, ...extra };
  st.non_conformities.push(n);
  const c = { id: 'capa-' + id, nc_id: id, code: 'CAPA-' + id, type: 'corrective', status: status === 'closed' ? 'closed' : 'open', actions: [], efficacy_due_date: null, efficacy_verified_at: null, efficacy_evidence: '', created_at: api.nowUTC() };
  st.capas.push(c); return { n, c };
}

await test('reconcileAutoOverdueNCs: baixa só NC/CAPA auto_overdue abertas de equipamento inativo/ausente; preserva manual, ativa e fechada', async () => {
  const st = reset(smallState());
  const a = mkAutoNC(st, 'n-ativa', 'eq-a');
  const i = mkAutoNC(st, 'n-inativa', 'eq-i');
  const d = mkAutoNC(st, 'n-removida', 'eq-d');
  const m = { id: 'n-manual', code: 'NC-MANUAL', notes: '', status: 'open', severity: 'Alta', origin_type: 'Equipamento', description: 'NC manual de equipamento inativado', equipment_id: 'eq-i', opened_at: api.nowUTC(), opened_by: 'u-rt' };
  st.non_conformities.push(m); st.capas.push({ id: 'capa-manual', nc_id: 'n-manual', code: 'CAPA-MANUAL', type: 'corrective', status: 'open', actions: [], created_at: api.nowUTC() });
  const f = mkAutoNC(st, 'n-fechada', 'eq-i', 'closed'); f.n.closed_at = api.nowUTC();
  const r1 = await api.reconcileAutoOverdueNCs();
  assert.equal(r1, 2, 'apenas as 2 NCs automáticas de equipamentos inativos/removidos');
  assert.equal(api.ncIsVoid(i.n), true); assert.equal(api.ncIsVoid(d.n), true); assert.equal(api.capaIsVoid(i.c), true); assert.equal(api.capaIsVoid(d.c), true);
  assert.equal(api.ncIsOpen(a.n), true, 'NC automática de equipamento ativo permanece aberta');
  assert.equal(api.capaIsOpen(a.c), true);
  assert.equal(api.ncIsOpen(m), true, 'NC manual não é tocada'); assert.equal(api.capaIsOpen(api.by(st.capas, 'capa-manual')), true);
  assert.equal(f.n.status, 'closed', 'NC fechada não é reclassificada'); assert.equal(f.c.status, 'closed');
  assert.equal(st.non_conformities.length, 5); assert.equal(st.capas.length, 5, 'nada é excluído fisicamente');
  assert.deepEqual(api.capasOpen().map((c) => c.id).sort(), ['capa-manual', 'capa-n-ativa']);
  assert.equal(st.audit_logs.length, 4, '2 NCs + 2 CAPAs auditadas');
  assert.ok(st.audit_logs.every((l) => l.action === 'void' && l.actor_name === 'Sistema (reconciliação automática)' && l.actor_role === 'SISTEMA'));
  const logNC = st.audit_logs.find((l) => l.entity_id === 'n-inativa');
  assert.ok(/OV\.I/.test(logNC.reason) && /Inativo/.test(logNC.reason) && /RN-003/.test(logNC.reason), 'motivo registra equipamento inativado e RN-003');
  assert.deepEqual(JSON.parse(logNC.before_json), { status: 'open', severity: 'Alta' });
  assert.equal(JSON.parse(logNC.after_json).status, 'voided');
  assert.equal(api.humanAction('void'), 'deu baixa lógica (cancelamento)');
  /* idempotência */
  const logs = st.audit_logs.length;
  assert.equal(await api.reconcileAutoOverdueNCs(), 0); assert.equal(st.audit_logs.length, logs, 'segunda execução não audita nada');
  assert.equal(i.n.status, 'voided'); assert.equal(i.c.status, 'voided');
  /* histórico continua consultável */
  assert.ok(st.non_conformities.some((n) => n.id === 'n-inativa' && n.status === 'voided'), 'NC baixada permanece no histórico');
  assert.ok(st.audit_logs.some((l) => l.entity_id === 'n-inativa'), 'trilha acessível');
  /* revisão gerencial (KPIs) não conta baixadas */
  const mr = api.compileManagementReview(TODAY.slice(0, 7));
  assert.equal(mr.ncs.length, 3, 'revisão gerencial: NCs abertas/manuais e a fechada do mês; baixadas ficam fora'); assert.equal(mr.capas.length, 2, 'revisão gerencial lista CAPAs abertas (baixadas e fechadas ficam fora)');
  assert.ok(!mr.ncs.some((n) => n.code === 'NC-n-inativa' || n.code === 'NC-n-removida'), 'NCs baixadas não entram na revisão gerencial');
});

await test('checkOverdueOrdersForNC: não abre para Inativo, não duplica para Ativo e reconcilia as existentes', async () => {
  const st = reset(smallState());
  const created = await api.checkOverdueOrdersForNC();
  assert.equal(created, 1, 'só o equipamento ativo gera NC automática');
  const ncA = st.non_conformities[0];
  assert.equal(ncA.equipment_id, 'eq-a'); assert.equal(api.ncIsOpen(ncA), true); assert.equal(st.capas.filter(api.capaIsOpen).length, 1);
  assert.equal(await api.checkOverdueOrdersForNC(), 0, 'idempotente: não duplica');
  assert.equal(st.non_conformities.length, 1);
  /* equipamento é inativado -> NC e CAPA automáticas recebem baixa lógica na hora */
  const eqA = api.by(st.equipment, 'eq-a');
  await api.setEquipmentStatus(eqA, 'Inativo', 'ATUALIZAÇÃO DE CADASTRO');
  assert.equal(ncA.status, 'voided'); assert.equal(api.capaIsVoid(st.capas[0]), true);
  assert.equal(api.capasOpen().length, 0);
  const voidLogs = st.audit_logs.filter((l) => l.action === 'void');
  assert.equal(voidLogs.length, 2, 'NC + CAPA auditadas na inativação');
  assert.ok(voidLogs.every((l) => /MAQ-A/.test(l.reason) && /RN-003/.test(l.reason)), 'motivo cita MAQ-A e RN-003');
  /* não recria enquanto Inativo */
  assert.equal(await api.checkOverdueOrdersForNC(), 0); assert.equal(st.non_conformities.length, 1);
  /* reativado com a ordem ainda vencida -> nova NC automática (a baixada não bloqueia) */
  await api.setEquipmentStatus(eqA, 'Ativo', 'Reativação autorizada');
  assert.equal(await api.checkOverdueOrdersForNC(), 1, 'nova NC automática após reativação com ordem vencida');
  assert.equal(st.non_conformities.length, 2);
  const ncNova = st.non_conformities.find((n) => n.id !== ncA.id);
  assert.equal(api.ncIsOpen(ncNova), true); assert.equal(ncNova.notes, ncA.notes);
  assert.equal(st.capas.filter(api.capaIsOpen).length, 1);
  /* nova inativação -> baixa a nova NC/CAPA, preservando a baixada anterior */
  await api.setEquipmentStatus(eqA, 'Inativo', 'Nova inativação');
  assert.equal(ncNova.status, 'voided'); assert.equal(st.capas.filter(api.capaIsOpen).length, 0);
  assert.equal(st.non_conformities.length, 2); assert.equal(st.capas.length, 2);
  assert.ok(st.non_conformities.every((n) => n.status === 'voided')); assert.ok(st.capas.every((c) => c.status === 'voided'));
  assert.equal(st.audit_logs.filter((l) => l.action === 'void').length, 4, '2 baixas = 4 eventos (2 NC + 2 CAPA)');
  assert.equal(await api.checkOverdueOrdersForNC(), 0, 'novamente idempotente');
  assert.equal(st.audit_logs.filter((l) => l.action === 'void').length, 4);
});

/* ---------- 4. Estático: UI, versão, build e documentação ---------- */
await test('UI/versão/build/documentação v2.6.8: Meu Dia e NC refletem as regras; bundles idênticos', () => {
  const meudia = src('page_meudia.js'), nc = src('page_nc.js'), domain = src('domain.js'), ui = src('ui.js'), app = src('app.js');
  for (const k of ['ingestionQueue()', 'equipmentPlanSummary()', 'reconcileAutoOverdueNCs()', 'ncIsOpen', 'capaIsOpen', 'flowCurrent.length']) assert.ok(meudia.includes(k), 'page_meudia.js deve conter ' + k);
  assert.ok(!meudia.includes('flowJobs'), 'fluxo antigo por tentativas deve ter sido removido');
  for (const k of ['reconcileAutoOverdueNCs', 'checkOverdueOrdersForNC', 'equipmentPlanSummary', 'equipmentCriticalAlerts', 'equipmentIsActive']) assert.ok(domain.includes(k), 'domain.js deve conter ' + k);
  for (const k of ['Mostrar baixadas', 'Baixada (cancelada)', 'NC baixada (cancelamento lógico)', 'Registro preservado para auditoria', 'capasOpen()', 'ncIsOpen']) assert.ok(nc.includes(k), 'page_nc.js deve conter ' + k);
  assert.ok(ui.includes('voided: \'Baixada (cancelada)\''), 'rótulo de status voided');
  assert.ok(ui.includes('void: \'deu baixa lógica (cancelamento)\''), 'humanAction void');
  assert.ok(ui.includes('v2.6.8 · ALCOA+') && app.includes('v2.6.8 · ambiente'), 'versão v2.6.8 nos fontes');
  const idx = read('index.html'), bundle = read('SGQ-Moderat.html');
  assert.equal(idx, bundle, 'index.html e SGQ-Moderat.html devem ser idênticos');
  for (const k of ['v2.6.8 · ALCOA+', 'v2.6.8 · ambiente', 'reconcileAutoOverdueNCs', 'equipmentPlanSummary', 'Mostrar baixadas', 'NC_VOID_STATUS']) assert.ok(bundle.includes(k), 'bundle deve conter ' + k);
  const docs = read('README.md');
  assert.ok(docs.includes('2.6.8'), 'README deve registrar a v2.6.8');
});

console.log(`\n${ok} teste(s) OK, ${fails.length} falha(s).`);
if (fails.length) { for (const f of fails) console.log(' - ' + f.name + ': ' + f.msg); process.exit(1); }
