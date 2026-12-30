#!/usr/bin/env node
/* Testes de regressão da periodicidade dos planos de equipamento (v2.6.5), sem navegador:
   - Causa do erro "Limpeza Diária por evento / Próxima prevista —" em MAQ3P4: planos de tipos
     conhecidos criados pelo formulário manual com o campo "Intervalo (dias)" em branco
     (interval_days = null). O QR registrava o histórico, mas não tinha intervalo para calcular
     a próxima data nem o status.
   - normalizarEquipmentPlans()/migrateSettings() aplica a periodicidade padrão (POP-010/RDC 665):
     limpeza diária=1, semanal=7, óleo anual=365, preventiva=180, calibração=365, térmica=30;
     recalcula next_due_at (a partir de last_done_at ou hoje, se nunca executado), é idempotente,
     mantém corretiva e tipos personalizados como "por evento".
   - registerMaintenance() também se protege caso o plano legado chegue sem intervalo e preenche
     a próxima data em registro repetido no mesmo dia.
   - Formulário de equipamento pré-preenche o intervalo padrão, atualiza ao trocar o tipo e salva
     com fallback seguro; build e documentação registram a v2.6.5. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');
const api = new Function(
  src('vendor/qrcode.js') + '\n' + src('core.js') + '\n' + src('ui.js') + '\n' + src('pdf.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + '\n' + src('seed.js') + '\n' + src('domain.js') + `
; return { DB, Auth, PERM, can, require, audit, migrateSettings, defaultSettings, MT_LABEL, MAINT_DEFAULT_INTERVAL,
  defaultIntervalForMaintenance, normalizeEquipmentPlans, planStatus, registerMaintenance, ensureCorrectivePlan,
  equipmentCell, makeEquipment, todayISO, addDays, nowUTC, uid, fmtDate };`
)();

const TODAY = api.todayISO();
const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', first_name: 'Alisson', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true }
];
function baseState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = USERS.map((u) => ({ ...u }));
  st.equipment = [{ id: 'eq-maq3p4', tag_code: 'MAQ3P4', name: 'Máquina 3 Pontos', category: 'Máquina de Costura', status: 'Ativo', is_active: true }];
  const mk = (id, type, label, extra = {}) => ({ id, equipment_id: 'eq-maq3p4', maintenance_type: type, label, interval_days: null, is_applicable: true, acceptable_range_json: null, last_done_at: null, next_due_at: null, source_version_id: null, created_at: api.nowUTC(), ...extra });
  st.equipment_maintenance_plans = [
    mk('pl-daily', 'cleaning_daily', 'Limpeza Diária', { last_done_at: TODAY }),
    mk('pl-weekly', 'cleaning_weekly', 'Limpeza Semanal'),
    mk('pl-oil', 'oil_change_yearly', 'Troca de Óleo Anual')
  ];
  return st;
}
function reset(st) {
  api.DB.state = st || baseState(); api.DB._inTx = false;
  api.DB.persist = async () => {}; api.DB.save = async () => { await api.DB.persist(); };
  api.Auth.session = { user_id: 'u-rt' };
  return api.DB.state;
}

let ok = 0; const fails = [];
async function test(name, fn) { try { await fn(); ok++; console.log('OK  ' + name); } catch (e) { fails.push({ name, msg: e.message }); console.log('FAIL ' + name + ' — ' + (e.message || e)); } }
const has = (hay, needle, msg) => { if (!hay.includes(needle)) throw new Error((msg || 'trecho ausente') + ': ' + needle.slice(0, 100)); };

await test('Padrões por tipo: diária=1, semanal=7, óleo=365, preventiva=180, calibração=365, térmica=30; corretiva/personalizado sem padrão', () => {
  assert.deepEqual(api.MAINT_DEFAULT_INTERVAL, { cleaning_daily: 1, cleaning_weekly: 7, oil_change_yearly: 365, preventive: 180, calibration: 365, thermal_check: 30 });
  assert.equal(api.defaultIntervalForMaintenance('cleaning_daily'), 1);
  assert.equal(api.defaultIntervalForMaintenance('cleaning_weekly'), 7);
  assert.equal(api.defaultIntervalForMaintenance('oil_change_yearly'), 365);
  assert.equal(api.defaultIntervalForMaintenance('preventive'), 180);
  assert.equal(api.defaultIntervalForMaintenance('calibration'), 365);
  assert.equal(api.defaultIntervalForMaintenance('thermal_check'), 30);
  assert.equal(api.defaultIntervalForMaintenance('corrective'), null);
  assert.equal(api.defaultIntervalForMaintenance('custom_x'), null);
});

await test('Migração corrige MAQ3P4: três planos conhecidos sem intervalo ganham periodicidade e próxima data', () => {
  const st = reset();
  api.migrateSettings(st);
  const byId = (id) => st.equipment_maintenance_plans.find((p) => p.id === id);
  assert.equal(byId('pl-daily').interval_days, 1);
  assert.equal(byId('pl-daily').next_due_at, api.addDays(TODAY, 1));
  assert.equal(byId('pl-daily').last_done_at, TODAY);
  assert.equal(api.planStatus(byId('pl-daily')), 'warn');
  assert.equal(byId('pl-weekly').interval_days, 7);
  assert.equal(byId('pl-weekly').next_due_at, TODAY);
  assert.equal(api.planStatus(byId('pl-weekly')), 'pend');
  assert.equal(byId('pl-oil').interval_days, 365);
  assert.equal(byId('pl-oil').next_due_at, TODAY);
  assert.equal(api.planStatus(byId('pl-oil')), 'pend');
  assert.ok(st.equipment_maintenance_plans.every((p) => p.interval_days > 0), 'nenhum plano conhecido deve continuar "por evento"');
});

await test('Migração é idempotente: segunda execução não altera datas nem intervalos', () => {
  const st = reset();
  api.migrateSettings(st);
  const snap = JSON.stringify(st.equipment_maintenance_plans);
  assert.equal(api.normalizeEquipmentPlans(st), false);
  api.migrateSettings(st);
  assert.equal(JSON.stringify(st.equipment_maintenance_plans), snap);
});

await test('Corretiva permanece por evento; tipo personalizado não é alterado', () => {
  const st = reset();
  st.equipment_maintenance_plans = [
    { id: 'p-corr', equipment_id: 'eq-maq3p4', maintenance_type: 'corrective', label: 'Manutenção Corretiva', interval_days: 30, next_due_at: TODAY, is_applicable: true },
    { id: 'p-custom', equipment_id: 'eq-maq3p4', maintenance_type: 'custom_lubrificacao', label: 'Lubrificação especial', interval_days: null, next_due_at: null, is_applicable: true }
  ];
  api.migrateSettings(st);
  const corr = st.equipment_maintenance_plans.find((p) => p.id === 'p-corr');
  const custom = st.equipment_maintenance_plans.find((p) => p.id === 'p-custom');
  assert.equal(corr.interval_days, null); assert.equal(corr.next_due_at, null);
  assert.equal(custom.interval_days, null); assert.equal(custom.next_due_at, null);
});

await test('registerMaintenance protege plano legado sem intervalo e calcula a próxima data', async () => {
  const st = reset();
  const plan = st.equipment_maintenance_plans.find((p) => p.id === 'pl-daily');
  plan.interval_days = null; plan.next_due_at = null;
  await api.registerMaintenance({ equipment: 'eq-maq3p4', maintenance_type: 'cleaning_daily', executed_date: TODAY, executed_time: '10:00:00', result_status: 'Conforme' });
  assert.equal(plan.interval_days, 1);
  assert.equal(plan.last_done_at, TODAY);
  assert.equal(plan.next_due_at, api.addDays(TODAY, 1));
  assert.equal(st.equipment_maintenance_logs.length, 1);
});

await test('Registro repetido no mesmo dia preenche next_due_at ausente sem mudar a última data', async () => {
  const st = reset();
  const plan = st.equipment_maintenance_plans.find((p) => p.id === 'pl-weekly');
  plan.interval_days = 7; plan.last_done_at = TODAY; plan.next_due_at = null;
  await api.registerMaintenance({ equipment: 'eq-maq3p4', maintenance_type: 'cleaning_weekly', executed_date: TODAY, executed_time: '11:00:00', result_status: 'Conforme' });
  assert.equal(plan.last_done_at, TODAY);
  assert.equal(plan.next_due_at, api.addDays(TODAY, 7));
});

await test('Equipamento novo via makeEquipment continua com intervalos padrão e a matriz calcula status', () => {
  const st = reset();
  const { eq, plans } = api.makeEquipment(['MAQ3P4', 'Máquina 3 Pontos', 'Máquina de Costura', 'Produção', '', 'LAMAX']);
  st.equipment.push(eq); st.equipment_maintenance_plans.push(...plans);
  assert.deepEqual(plans.map((p) => p.interval_days), [1, 7, 365, 180]);
  const c = api.equipmentCell(eq, 'cleaning_daily');
  assert.ok(c.next !== '—'); assert.notEqual(c.st, 'na');
});

await test('Formulário de equipamento: pré-preenche intervalo/label padrão, troca automática de tipo e salva com fallback', () => {
  const eqs = src('page_equip.js');
  has(eqs, 'defaultIntervalForMaintenance(sel)', 'planRow deve buscar o intervalo padrão');
  has(eqs, "if (sel.value === 'corrective') iv.value = ''");
  has(eqs, "else if (def && (!curIv || (prevDef && Number(curIv) === prevDef))) iv.value = def;");
  has(eqs, "if (type === 'corrective') iv = null; else { const def = defaultIntervalForMaintenance(type); if (def && !iv) iv = def; }");
  has(eqs, 'pl.next_due_at = pl.interval_days ? (pl.last_done_at ? addDays(String(pl.last_done_at).slice(0, 10), pl.interval_days) : todayISO()) : null;');
});

await test('Migração é chamada no boot/carga e no SQL público há fallback dos mesmos padrões', () => {
  has(src('core.js'), "if (typeof normalizeEquipmentPlans === 'function')", 'migrateSettings deve chamar normalizeEquipmentPlans');
  const sql = read('sql/qr-public-validation.sql');
  has(sql, "when 'cleaning_daily' then 1");
  has(sql, "when 'cleaning_weekly' then 7");
  has(sql, "when 'oil_change_yearly' then 365");
  has(sql, "when 'preventive' then 180");
  has(sql, "when 'calibration' then 365");
  has(sql, "when 'thermal_check' then 30");
  has(sql, "v_plan := jsonb_set(v_plan, '{interval_days}', to_jsonb(v_target_interval));");
  has(sql, "v_plan := jsonb_set(v_plan, '{next_due_at}', to_jsonb(v_next_due));");
});

await test('Build: index.html e SGQ-Moderat.html idênticos, com as funções e versão v2.6.5', () => {
  const idx = read('index.html'), bundle = read('SGQ-Moderat.html');
  if (idx !== bundle) throw new Error('index.html e SGQ-Moderat.html divergem — rode o build');
  for (const k of ['MAINT_DEFAULT_INTERVAL', 'defaultIntervalForMaintenance', 'normalizeEquipmentPlans', 'v2.6.5 · ALCOA+', 'v2.6.5 · ambiente']) has(bundle, k, 'token ausente no bundle');
  has(read('SGQ-Moderat.html'), 'data-prev=', 'bundle sem o binding do formulário');
});

console.log(`\n${ok} teste(s) OK, ${fails.length} falha(s).`);
if (fails.length) { for (const f of fails) console.log('  - ' + f.name + ': ' + f.msg); process.exit(1); }
