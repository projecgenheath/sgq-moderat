#!/usr/bin/env node
/* Testes do fluxo de recebimento de matéria-prima por caixas/volumes (sem navegador):
   migração idempotente de input_lots legados, geração de código/QR único por volume,
   aprovação individual e em lote (responsável, data/hora, observação), reprovação com NC,
   bloqueio de consumo (quarentena/reprovado/vencido/saldo), FEFO, consumo/estorno,
   rastreabilidade bidirecional (produto final ↔ volume/lote/fornecedor), rótulos PDF/QR
   e reimpressão, permissões (RBAC + auditor temporário) e persistência atômica. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const api = new Function(
  src('vendor/qrcode.js') + '\n' + src('core.js') + '\n' + src('ui.js') + '\n' + src('pdf.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + '\n' +
  src('domain.js') + '\n' + src('material_flow.js') + '\n' + src('page_producao.js') + '\n' + src('page_materiais.js') + `
; return { DB, Auth, PERM, can, require, audit, migrateSettings, defaultSettings, MaterialFlow, createNC, fefoSuggestions, fefoCheck, canReleaseBatch, dhrPDF,
  volumeLabelsPDF, volQrPayload, volQrSvg, volumeFichaHTML, traceResultHTML, volStatusBadge, fmtDate, todayISO, addDays, nowUTC, uid, Routes,
  setToast: (fn) => { toast = fn; }, setSavePDF: (fn) => { savePDF = fn; }, setDownloadBlob: (fn) => { downloadBlob = fn; } };`
)();
api.setToast(() => {}); api.setSavePDF(() => {}); api.setDownloadBlob(() => {});
const MF = api.MaterialFlow;
const TODAY = api.todayISO(); const Y = TODAY.slice(0, 4);
const addDays = api.addDays;

const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true },
  { id: 'u-dir', email: 'kessia@moderat.test', full_name: 'Kessia Diretoria', role: 'DIRETORIA', role_name: 'Diretoria / Representante Legal', is_active: true },
  { id: 'u-gq', email: 'ana@moderat.test', full_name: 'Ana GQ', role: 'GQ', role_name: 'Garantia da Qualidade', is_active: true },
  { id: 'u-lid', email: 'lider@moderat.test', full_name: 'Líder Produção', role: 'LIDER', role_name: 'Gerente / Líder de Produção', is_active: true },
  { id: 'u-op', email: 'joao@moderat.test', full_name: 'João Operador', role: 'OPERADOR', role_name: 'Operador / Costureira / Pós-Venda', is_active: true },
  { id: 'u-aud', email: 'auditor@moderat.test', full_name: 'Auditor Externo', role: 'AUDITOR', role_name: 'Auditor Externo / Inspetor Sanitário', is_active: true }
];
const asUser = (id) => { api.Auth.session = { user_id: id }; };
const asTempAuditor = () => { api.Auth.session = { temp: true, temp_id: 'temp-1' }; };

let persisted = null;
function baseState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = USERS.map((u) => ({ ...u }));
  st.temp_access = [{ id: 'temp-1', name: 'Auditor Externo', code: 'AUD-1', active: true, expires_at: addDays(TODAY, 2) + 'T23:59:59Z' }];
  st.suppliers = [
    { id: 'sup-1', name: 'Tecidos Alfa Ltda.', supplied_item: 'Malha de poliamida', criticality: 'Alta', qualification_status: 'Qualificado', is_active: true, annual_score: 90 },
    { id: 'sup-2', name: 'Elásticos Beta ME', supplied_item: 'Elástico', criticality: 'Média', qualification_status: 'Qualificado', is_active: true, annual_score: 85 }
  ];
  st.equipment = [{ id: 'eq-1', tag_code: 'OV.001', name: 'Overloque 1', qr_token: 'EQ0000000000000000001', status: 'Ativo' }];
  st.input_lots = [
    { id: 'lot-old-1', input_name: 'Malha de poliamida', lot_code: 'L-LEG-001', supplier_id: 'sup-1', qty: 120, expiry_date: addDays(TODAY, 60), created_at: '2026-01-10T10:00:00Z' },
    { id: 'lot-old-exp', input_name: 'Elástico', lot_code: 'L-LEG-EXP', supplier_id: 'sup-2', qty: 40, expiry_date: addDays(TODAY, -3), created_at: '2026-02-01T09:00:00Z' }
  ];
  st.production_batches = [
    { id: 'batch-1', batch_code: 'L2026/0451', product_name: 'Cinta abdominal compressiva', erp_op_number: 'OP-4501', planned_qty: 100, produced_qty: 98, reworked_qty: 0, status: 'inspection', started_at: '2026-01-02', finished_at: '2026-01-03', mandatory_inspections: [{ id: 'ins-1', name: 'Inspeção visual', status: 'pending' }], inputs: [{ input_lot_id: 'lot-old-1', qty: 20 }], machine_tags: ['OV.001'], created_at: '2026-01-02T08:00:00Z' },
    { id: 'batch-2', batch_code: 'L2026/0460', product_name: 'Cinta pós-parto', erp_op_number: 'OP-4600', planned_qty: 60, produced_qty: 60, reworked_qty: 0, status: 'producing', started_at: '2026-01-05', finished_at: null, mandatory_inspections: [], inputs: [], machine_tags: [], created_at: '2026-01-05T08:00:00Z' },
    { id: 'batch-3', batch_code: 'L2026/0477', product_name: 'Sutiã pós-operatório', erp_op_number: 'OP-4770', planned_qty: 30, produced_qty: 0, reworked_qty: 0, status: 'producing', started_at: '2026-01-08', finished_at: null, mandatory_inspections: [], inputs: [], machine_tags: [], created_at: '2026-01-08T08:00:00Z' }
  ];
  return st;
}
function reset() {
  api.DB.state = baseState(); api.DB._inTx = false; persisted = null;
  api.DB.persist = async () => { persisted = JSON.stringify(api.DB.state); }; api.DB.save = async () => { await api.DB.persist(); };
  asUser('u-rt');
}
function migrated() { reset(); api.migrateSettings(api.DB.state); return api.DB.state; }
const S = () => api.DB.state;
const V = (idOrCode) => MF.volumeById(idOrCode);
const B = (id) => S().production_batches.find((b) => b.id === id);

let ok = 0, fails = 0;
async function check(name, fn) {
  reset();
  try { await fn(); ok++; console.log('OK  ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 8).join('\n')); }
}
const rejectsWith = async (p, re, code) => {
  let err = null; try { await p; } catch (e) { err = e; }
  assert.ok(err, `deveria falhar com ${re || ''} (${code == null ? 'qualquer código' : code})`);
  const match = (!re || re.test(err.message || '')) && (code == null || err.code === code);
  assert.ok(match, `erro diferente do esperado: code=${err.code} (esperado ${code}); mensagem="${String(err.message).slice(0, 300)}" (esperado ${re})`);
};
const newReceipt = (over = {}) => MF.createReceipt(Object.assign({ supplier_id: 'sup-1', material_name: 'Malha de poliamida', supplier_lot: 'L-100', nf_number: 'NF-900', manufacture_date: addDays(TODAY, -5), expiry_date: addDays(TODAY, 90), received_at: TODAY, volumes_count: 3, qty_per_volume: 40, unit: 'kg', notes: 'Conferido lacre' }, over));
const isPdf = (buf) => { const u8 = new Uint8Array(buf); return u8.length > 800 && String.fromCharCode(...u8.slice(0, 5)) === '%PDF-'; };

/* ---------- 1. inicialização e migração de input_lots legados ---------- */
await check('ensure/migrateSettings: cria coleções, migra input_lots legados para recibos/volumes aprovados sem duplicar e preserva fefo legado', async () => {
  const st = migrated();
  assert.equal(st.material_receipts.length, 2); assert.equal(st.material_volumes.length, 2); assert.equal(st.material_volume_events.length, 4);
  const v1 = MF.volumeById('mvol-leg-lot-old-1'); const v2 = MF.volumeById('mvol-leg-lot-old-exp');
  assert.equal(v1.code, 'MP-2026-0001-01'); assert.equal(v1.receipt_code, 'REC-2026-0001'); assert.equal(v1.status, 'approved'); assert.equal(v1.legacy_input_lot_id, 'lot-old-1'); assert.equal(v1.migrated, true);
  assert.match(v1.qr_token, /^MV[A-F0-9]{18}$/); assert.equal(v1.supplier_name, 'Tecidos Alfa Ltda.'); assert.equal(v1.supplier_lot, 'L-LEG-001'); assert.equal(v1.qty, 120); assert.equal(v1.expiry_date, addDays(TODAY, 60));
  assert.equal(v2.code, 'MP-2026-0002-01'); assert.equal(v2.status, 'approved'); assert.equal(v2.legacy_input_lot_id, 'lot-old-exp'); assert.notEqual(v1.qr_token, v2.qr_token);
  assert.equal(MF.statusOf(v1).key, 'approved'); assert.equal(MF.statusOf(v2).key, 'expired', 'volume legado vencido fica bloqueado pelo FEFO');
  const r1 = MF.receiptById(v1.receipt_id); assert.equal(r1.migrated, true); assert.equal(r1.legacy_input_lot_id, 'lot-old-1'); assert.equal(r1.qty_per_volume, 120); assert.equal(r1.supplier_name, 'Tecidos Alfa Ltda.');
  // vínculo legado conta como consumo do volume migrado
  assert.equal(MF.consumedQty(v1.id), 20); assert.equal(MF.availableQty(v1), 100);
  assert.deepEqual(MF.batchesOfVolume(v1).map((b) => b.id), ['batch-1']);
  // idempotência
  const seqBefore = JSON.stringify(st.meta.seq); const evBefore = st.material_volume_events.length;
  api.migrateSettings(st); MF.ensure(st); api.migrateSettings(st);
  assert.equal(st.material_receipts.length, 2); assert.equal(st.material_volumes.length, 2); assert.equal(st.material_volume_events.length, evBefore); assert.equal(JSON.stringify(st.meta.seq), seqBefore);
  // input_lots legados preservados e FEFO legado continua funcionando
  assert.equal(st.input_lots.length, 2);
  const sug = api.fefoSuggestions('Elástico'); assert.deepEqual(sug.map((l) => l.id), ['lot-old-exp']); assert.equal(api.fefoCheck(sug[0]).expired, true);
  assert.equal(api.fefoCheck(st.input_lots[0]).expired, false); assert.equal(api.canReleaseBatch(B('batch-1')).ok, false);
  // inventário de eventos
  assert.deepEqual(MF.historyOf(v1.id).map((e) => e.action), ['created', 'approved']);
  // arrays corrompidos/duplicados são saneados
  const st2 = baseState(); st2.material_volumes = [{ id: 'dup' }, { id: 'dup' }]; st2.material_receipts = []; st2.material_volume_events = []; st2.input_lots = [];
  MF.ensure(st2); assert.equal(st2.material_volumes.length, 1); assert.equal(st2.material_receipts.length, 0);
});

/* ---------- 2. recebimento com N caixas do mesmo lote ---------- */
await check('createReceipt: 3 caixas do mesmo lote geram 3 volumes com códigos sequenciais únicos (MP-AAAA-NNNN-01/02/03, após a sequência dos legados), QR próprio e status Aguardando aprovação', async () => {
  const st = migrated();
  const res = await newReceipt({ volumes_count: 3 });
  assert.equal(res.receipt.code, `REC-${Y}-0003`); assert.equal(res.receipt.seq_no, 3); assert.equal(res.receipt.supplier_name, 'Tecidos Alfa Ltda.'); assert.equal(res.receipt.volumes_count, 3); assert.equal(res.receipt.qty_per_volume, 40); assert.equal(res.receipt.unit, 'kg');
  assert.deepEqual(res.volumes.map((v) => v.code), [`MP-${Y}-0003-01`, `MP-${Y}-0003-02`, `MP-${Y}-0003-03`]);
  assert.deepEqual(res.volumes.map((v) => v.seq), [1, 2, 3]);
  assert.equal(new Set(res.volumes.map((v) => v.id)).size, 3); assert.equal(new Set(res.volumes.map((v) => v.qr_token)).size, 3);
  res.volumes.forEach((v) => {
    assert.match(v.qr_token, /^MV[A-F0-9]{18}$/); assert.equal(v.status, 'quarantine'); assert.equal(v.qty, 40); assert.equal(v.material_name, 'Malha de poliamida'); assert.equal(v.supplier_lot, 'L-100'); assert.equal(v.nf_number, 'NF-900'); assert.equal(v.supplier_id, 'sup-1');
    assert.equal(v.receipt_code, res.receipt.code); assert.equal(v.expiry_date, addDays(TODAY, 90)); assert.equal(v.received_at, TODAY); assert.equal(v.prints, 0); assert.equal(MF.statusOf(v).label, 'Aguardando aprovação'); assert.equal(MF.isConsumable(v), false);
  });
  // QRs únicos também frente a equipamentos e aos volumes migrados
  const allTokens = [...st.material_volumes.map((v) => v.qr_token), ...st.equipment.map((e) => e.qr_token)];
  assert.equal(new Set(allTokens).size, allTokens.length);
  // eventos e auditoria
  res.volumes.forEach((v) => { const h = MF.historyOf(v.id); assert.equal(h.length, 1); assert.equal(h[0].action, 'created'); assert.equal(h[0].by, 'u-rt'); assert.equal(h[0].by_name, 'Alisson RT'); assert.ok(h[0].at && h[0].sp_at); });
  assert.ok(st.audit_logs.some((l) => l.entity_name === 'material_receipts' && l.entity_id === res.receipt.id && l.action === 'create'));
  assert.ok(st.audit_logs.some((l) => l.entity_name === 'material_volumes' && l.action === 'create' && l.entity_id === res.receipt.id && String(l.after_json).includes(res.volumes[0].code)));
  // notificação para RT/Diretoria
  assert.ok(st.notifications.some((n) => n.user_id === 'u-rt' && /Recebimento aguardando aprovação/.test(n.title) && n.link === '#/fornecedores?tab=volumes'));
  // estatísticas e resumo
  assert.deepEqual(MF.stats(), { total: 5, quarantine: 3, approved: 1, rejected: 0, consumed: 0, expired: 1 }, 'legado: 1 aprovado + 1 vencido; novos: 3 em quarentena');
  assert.deepEqual(MF.receiptSummary(res.receipt.id), { total: 3, quarantine: 3, approved: 0, rejected: 0, consumed: 0, expired: 0 });
  assert.equal(postPersist(), true);
});
function postPersist() { return persisted != null && JSON.parse(persisted).material_volumes.length === S().material_volumes.length; }

/* ---------- 3. lotes diferentes → códigos/QRs diferentes + proteção de sequência ---------- */
await check('lotes diferentes sempre geram códigos e QRs diferentes; sequência avança por recebimento e resiste a meta.seq ausente (merge em nuvem)', async () => {
  const st = migrated();
  const r1 = await newReceipt({ supplier_lot: 'LOTE-A', volumes_count: 2, qty_per_volume: 10 }); // seq 3 (2 legados)
  const r2 = await newReceipt({ supplier_lot: 'LOTE-B', material_name: 'Elástico', supplier_id: 'sup-2', volumes_count: 2, qty_per_volume: 25, unit: 'm' });
  assert.equal(r1.receipt.code, `REC-${Y}-0003`); assert.equal(r2.receipt.code, `REC-${Y}-0004`);
  assert.deepEqual(r1.volumes.map((v) => v.code), [`MP-${Y}-0003-01`, `MP-${Y}-0003-02`]);
  assert.deepEqual(r2.volumes.map((v) => v.code), [`MP-${Y}-0004-01`, `MP-${Y}-0004-02`]);
  const codes = [...r1.volumes, ...r2.volumes].map((v) => v.code); assert.equal(new Set(codes).size, 4);
  const toks = [...r1.volumes, ...r2.volumes].map((v) => v.qr_token); assert.equal(new Set(toks).size, 4);
  // mesmo lote do fornecedor em outro recebimento → novos códigos/QRs (rastreabilidade por volume)
  const r3 = await newReceipt({ supplier_lot: 'LOTE-A', volumes_count: 1, qty_per_volume: 5 });
  assert.equal(r3.volumes[0].code, `MP-${Y}-0005-01`); assert.notEqual(r3.volumes[0].qr_token, r1.volumes[0].qr_token); assert.equal(r3.volumes[0].supplier_lot, 'LOTE-A');
  // colisão: meta.seq perdido/sincronizado de outro dispositivo → recalcula pelo maior código existente
  delete st.meta.seq['mp_' + Y];
  const r4 = await newReceipt({ supplier_lot: 'LOTE-C', volumes_count: 1, qty_per_volume: 7 });
  assert.equal(r4.receipt.code, `REC-${Y}-0006`); assert.equal(r4.volumes[0].code, `MP-${Y}-0006-01`);
  assert.equal(st.meta.seq['mp_' + Y], 6);
  // busca por QR (payload do hash ou token puro)
  const v = r4.volumes[0];
  assert.equal(MF.volumeByToken(v.qr_token), v); assert.equal(MF.volumeByToken('https://projecgenheath.github.io/sgq-moderat/#/qr/' + v.qr_token), v);
  assert.equal(MF.volumeByToken('MODERAT-SGQ|MP|' + v.code + '|' + v.qr_token), v); assert.equal(MF.volumeByToken('MV000000000000000000'), null);
  assert.equal(V(v.code.toLowerCase()), v); assert.equal(V('inexistente'), null);
});

/* ---------- 4. validações do recebimento ---------- */
await check('createReceipt: valida fornecedor, material, lote, validade, datas, nº de volumes (1–200) e quantidade; falha não altera o estado', async () => {
  const st = migrated(); const counts = () => [st.material_receipts.length, st.material_volumes.length, st.material_volume_events.length, st.audit_logs.length].join('/');
  const before = counts();
  await rejectsWith(newReceipt({ supplier_id: '' }), /fornecedor/i, 400);
  await rejectsWith(newReceipt({ supplier_id: 'nao-existe' }), /fornecedor/i, 400);
  await rejectsWith(newReceipt({ material_name: ' ' }), /matéria-prima/i, 400);
  await rejectsWith(newReceipt({ supplier_lot: '' }), /lote do fornecedor/i, 400);
  await rejectsWith(newReceipt({ expiry_date: '' }), /validade/i, 400);
  await rejectsWith(newReceipt({ expiry_date: '31/12/2027' }), /validade/i, 400);
  await rejectsWith(newReceipt({ manufacture_date: '2027-01-01', expiry_date: '2026-12-01' }), /fabricação/i, 400);
  await rejectsWith(newReceipt({ received_at: 'ontem' }), /recebimento/i, 400);
  await rejectsWith(newReceipt({ volumes_count: 0 }), /caixas\/volumes/i, 400);
  await rejectsWith(newReceipt({ volumes_count: 201 }), /caixas\/volumes/i, 400);
  await rejectsWith(newReceipt({ volumes_count: -3 }), /caixas\/volumes/i, 400);
  await rejectsWith(newReceipt({ qty_per_volume: 0 }), /quantidade por volume/i, 400);
  await rejectsWith(newReceipt({ qty_per_volume: -5 }), /quantidade por volume/i, 400);
  assert.equal(counts(), before, 'nenhuma coleção/auditoria deve mudar após entradas inválidas');
  // 200 volumes é o limite aceito; 1 volume mínimo
  const r = await newReceipt({ volumes_count: 200, qty_per_volume: 1 }); assert.equal(r.volumes.length, 200); assert.equal(r.volumes[199].code, `MP-${Y}-0003-200`); assert.equal(new Set(r.volumes.map((v) => v.qr_token)).size, 200);
});

/* ---------- 5. permissões ---------- */
await check('permissões: só RT/Diretoria aprovam/reprovam, RT/GQ registram recebimento, R imprime (RT/Diretoria/GQ/Auditor), Líder/Operador sem acesso e auditor temporário somente leitura', async () => {
  const st = migrated(); let res;
  // OPERADOR: sem nenhuma permissão em Fornecedores
  asUser('u-op'); await rejectsWith(newReceipt(), /Acesso negado/i, 403); await rejectsWith(MF.registerPrint(['x'], {}), /Acesso negado/i, 403); await rejectsWith(MF.consumeVolume('batch-1', 'mvol-leg-lot-old-1', 1), /Acesso negado.*Produção/i, 403);
  // LÍDER: só V em Fornecedores (não registra recebimento nem imprime)
  asUser('u-lid'); await rejectsWith(newReceipt(), /Acesso negado.*"C".*Fornecedores/i, 403); await rejectsWith(MF.registerPrint(['x'], {}), /Acesso negado.*"R"/i, 403);
  // GQ: C (registra recebimento) e R (imprime), sem A (não aprova/reprova)
  asUser('u-gq'); res = await newReceipt({ volumes_count: 2 }); assert.equal(res.volumes.length, 2);
  const gqPrint = await MF.registerPrint([res.volumes[0].id], {}); assert.equal(gqPrint[0].prints, 1);
  await rejectsWith(MF.approveVolumes([res.volumes[0].id], {}), /Acesso negado.*"A"/i, 403);
  await rejectsWith(MF.rejectVolume(res.volumes[0].id, 'motivo qualquer'), /Acesso negado.*"A"/i, 403);
  await rejectsWith(MF.consumeVolume('batch-1', res.volumes[0], 1), /não pode ser consumido|Aguardando/i, 422); // GQ tem C em produção, mas o volume está em quarentena
  // DIRETORIA: A e R, mas sem C (não registra recebimento)
  asUser('u-dir'); await rejectsWith(newReceipt(), /Acesso negado.*"C"/i, 403);
  const ap = await MF.approveVolumes([res.volumes[0].id], { note: 'Aprovado pela Diretoria' }); assert.equal(ap.approved.length, 1); assert.equal(ap.approved[0].approved_by, 'u-dir'); assert.equal(ap.approved[0].approved_by_name, 'Kessia Diretoria'); assert.equal(ap.approved[0].approval_note, 'Aprovado pela Diretoria');
  const rj = await MF.rejectVolume(res.volumes[1].id, 'Divergência de validade'); assert.equal(rj.volume.status, 'rejected');
  const rp = await MF.reopenVolume(res.volumes[1].id, 'Laudo reavaliado'); assert.equal(rp.status, 'quarantine');
  const pr = await MF.registerPrint([res.volumes[0].id], {}); assert.equal(pr[0].prints, 2);
  // LÍDER após aprovação: continua sem A e sem R, mas consome (C em Produção)
  asUser('u-lid'); await rejectsWith(MF.approveVolumes([res.volumes[1].id]), /Acesso negado.*"A"/i, 403); await rejectsWith(MF.registerPrint([res.volumes[0].id], {}), /Acesso negado.*"R"/i, 403);
  const consumedLid = await MF.consumeVolume('batch-1', res.volumes[0].id, 1); assert.equal(consumedLid.available, 39);
  // AUDITOR externo (perfil): V e R (imprime/exporta), sem C/A e sem consumo
  asUser('u-aud'); await rejectsWith(newReceipt(), /Acesso negado/i, 403); await rejectsWith(MF.approveVolumes([res.volumes[1].id]), /Acesso negado/i, 403); await rejectsWith(MF.rejectVolume(res.volumes[1].id, 'motivo'), /Acesso negado/i, 403); await rejectsWith(MF.consumeVolume('batch-1', res.volumes[0].id, 1), /Acesso negado/i, 403);
  const audPrint = await MF.registerPrint([res.volumes[0].id], {}); assert.equal(audPrint[0].prints, 3);
  assert.equal(api.can('fornecedores', 'V'), true, 'auditor externo pode visualizar (V) volumes/recebimentos');
  // AUDITOR TEMPORÁRIO: somente V (e R de leitura/exportação); nunca escreve
  asTempAuditor(); await rejectsWith(newReceipt(), /Acesso negado/i, 403); await rejectsWith(MF.rejectVolume(res.volumes[1].id, 'motivo'), /Acesso negado/i, 403); await rejectsWith(MF.approveVolumes([res.volumes[1].id], {}), /Acesso negado/i, 403); await rejectsWith(MF.consumeVolume('batch-1', res.volumes[0].id, 1), /Acesso negado/i, 403);
  assert.equal(api.can('fornecedores', 'V'), true); assert.equal(api.can('fornecedores', 'R'), true); assert.equal(api.can('fornecedores', 'A'), false); assert.equal(api.can('fornecedores', 'C'), false);
  // nada do que foi negado deixou efeito
  assert.equal(V(res.volumes[1].id).status, 'quarantine'); assert.equal(V(res.volumes[0].id).prints, 3); assert.equal(MF.availableQty(V(res.volumes[0].id)), 39); assert.equal(st.material_volumes.filter((v) => v.receipt_id === res.receipt.id).length, 2);
});

/* ---------- 6. aprovação individual ---------- */
await check('aprovação individual: registra responsável, data/hora e observação no volume e no histórico append-only', async () => {
  const st = migrated(); const res = await newReceipt({ volumes_count: 3 }); const [v1, v2, v3] = res.volumes;
  asUser('u-gq'); // GQ cria; RT aprova
  asUser('u-rt');
  const out = await MF.approveVolumes([v1.id], { note: 'Inspeção visual conforme POP-004; certificado conferido' });
  assert.deepEqual(out.approved.map((v) => v.id), [v1.id]); assert.equal(out.skipped.length, 0);
  const a = V(v1.id); assert.equal(a.status, 'approved'); assert.equal(a.approved_by, 'u-rt'); assert.equal(a.approved_by_name, 'Alisson RT'); assert.ok(a.approved_at && Math.abs(Date.parse(a.approved_at) - Date.now()) < 60000); assert.equal(a.approval_note, 'Inspeção visual conforme POP-004; certificado conferido');
  assert.equal(MF.statusOf(a).key, 'approved'); assert.equal(MF.isConsumable(a), true); assert.equal(MF.availableQty(a), 40);
  // somente o volume marcado foi aprovado
  assert.equal(V(v2.id).status, 'quarantine'); assert.equal(V(v3.id).status, 'quarantine'); assert.equal(V(v2.id).approved_at, null);
  // histórico
  const h = MF.historyOf(v1.id); assert.deepEqual(h.map((e) => e.action), ['created', 'approved']); const ev = h[1];
  assert.equal(ev.by, 'u-rt'); assert.equal(ev.by_name, 'Alisson RT'); assert.equal(ev.note, 'Inspeção visual conforme POP-004; certificado conferido'); assert.ok(ev.at && ev.sp_at); assert.equal(ev.volume_code, v1.code); assert.equal(ev.receipt_id, res.receipt.id);
  // auditoria
  const au = st.audit_logs.filter((l) => l.entity_name === 'material_volumes' && l.entity_id === v1.id && l.action === 'approve'); assert.equal(au.length, 1);
  assert.deepEqual(JSON.parse(au[0].before_json), { status: 'quarantine' }); const after = JSON.parse(au[0].after_json); assert.equal(after.status, 'approved'); assert.equal(after.code, v1.code); assert.equal(after.lot, 'L-100'); assert.equal(after.note, 'Inspeção visual conforme POP-004; certificado conferido');
  assert.equal(au[0].actor_name, 'Alisson RT'); assert.match(au[0].reason, /Volume MP-.* aprovado e liberado para produção/);
  // sem observação → texto padrão
  await MF.approveVolumes([v2.id], {}); assert.equal(V(v2.id).approval_note, 'Aprovado no recebimento'); assert.equal(V(v2.id).status, 'approved');
  // resumo do recebimento
  assert.deepEqual(MF.receiptSummary(res.receipt.id), { total: 3, quarantine: 1, approved: 2, rejected: 0, consumed: 0, expired: 0 });
  // aprovação por código também funciona
  await MF.approveVolumes([v3.code], { note: 'por código' }); assert.equal(V(v3.id).status, 'approved');
  assert.equal(MF.stats().approved, 4, '3 novos aprovados + 1 legado aprovado; o legado vencido conta como expired'); assert.equal(MF.stats().expired, 1); assert.equal(MF.stats().quarantine, 0);
});

/* ---------- 7. aprovação em lote ---------- */
await check('aprovação em lote: deixa claro quais volumes foram aprovados/ignorados, registra individualmente e é atômica quando nada pode ser aprovado', async () => {
  const st = migrated(); const res = await newReceipt({ volumes_count: 4 }); const [v1, v2, v3, v4] = res.volumes;
  await MF.approveVolumes([v1.id], { note: 'primeira aprovação' }); const a1At = V(v1.id).approved_at;
  const out = await MF.approveVolumes([v1.id, v2.id, v3.id, 'codigo-inexistente'], { note: 'Lote conferido — 2 volumes liberados' });
  assert.deepEqual(out.approved.map((v) => v.code), [v2.code, v3.code]);
  assert.equal(out.skipped.length, 2); assert.equal(out.skipped[0].code, v1.code); assert.match(out.skipped[0].reason, /Aprovado \/ Liberado/); assert.equal(out.skipped[1].id, 'codigo-inexistente'); assert.equal(out.skipped[1].reason, 'não encontrado');
  [v2, v3].forEach((v) => { const a = V(v.id); assert.equal(a.status, 'approved'); assert.equal(a.approved_by, 'u-rt'); assert.equal(a.approval_note, 'Lote conferido — 2 volumes liberados'); assert.ok(a.approved_at); const h = MF.historyOf(v.id); assert.equal(h.length, 2); assert.equal(h[1].action, 'approved'); assert.equal(h[1].note, 'Lote conferido — 2 volumes liberados'); });
  assert.equal(V(v1.id).approved_at, a1At, 'volume já aprovado não é reescrito'); assert.equal(V(v1.id).approval_note, 'primeira aprovação');
  assert.equal(V(v4.id).status, 'quarantine');
  assert.equal(st.audit_logs.filter((l) => l.entity_name === 'material_volumes' && l.action === 'approve' && [v2.id, v3.id].includes(l.entity_id)).length, 2);
  // nenhum volume em quarentena na seleção → 409 e NADA muda (eventos, auditoria, persistência)
  const evCount = st.material_volume_events.length, auCount = st.audit_logs.length; const snap = persisted;
  await rejectsWith(MF.approveVolumes([v1.id, v2.id], { note: 'x' }), /Nenhum volume pôde ser aprovado.*nada foi alterado/i, 409);
  assert.equal(st.material_volume_events.length, evCount); assert.equal(st.audit_logs.length, auCount); assert.equal(persisted, snap);
  await rejectsWith(MF.approveVolumes([], {}), /ao menos um volume/i, 400);
  await rejectsWith(MF.approveVolumes(['nope'], {}), /nada foi alterado/i, 409);
  // lote com 1 válido e 1 já aprovado → aprova o válido e informa o ignorado
  const out2 = await MF.approveVolumes([v4.id, v1.id], {}); assert.deepEqual(out2.approved.map((v) => v.id), [v4.id]); assert.equal(out2.skipped.length, 1);
});

/* ---------- 8. reprovação + NC + reabertura ---------- */
await check('reprovação: exige observação, bloqueia o volume, abre NC/CAPA e inspeção de recebimento vinculadas; reabertura volta para quarentena', async () => {
  migrated(); const res = await newReceipt({ volumes_count: 2 }); const [v1, v2] = res.volumes;
  const st = () => S(); // após transação revertida o DB.state é substituído; sempre ler o estado atual
  await rejectsWith(MF.rejectVolume(v1.id, ''), /observação\/motivo/i, 400);
  await rejectsWith(MF.rejectVolume(v1.id, 'ab'), /observação\/motivo/i, 400);
  await rejectsWith(MF.rejectVolume('nao-existe', 'motivo válido'), /não encontrado/i, 404);
  assert.equal(V(v1.id).status, 'quarantine');
  const out = await MF.rejectVolume(v1.id, 'Embalagem violada e validade divergente da NF');
  const v = V(v1.id); assert.equal(v.status, 'rejected'); assert.equal(v.rejected_by, 'u-rt'); assert.equal(v.rejected_by_name, 'Alisson RT'); assert.ok(v.rejected_at); assert.equal(v.rejection_note, 'Embalagem violada e validade divergente da NF');
  assert.equal(MF.statusOf(v).key, 'rejected'); assert.equal(MF.statusOf(v).label, 'Reprovado / Bloqueado'); assert.equal(MF.isConsumable(v), false);
  // histórico
  const h = MF.historyOf(v1.id); assert.deepEqual(h.map((e) => e.action), ['created', 'rejected']); assert.equal(h[1].note, 'Embalagem violada e validade divergente da NF'); assert.equal(h[1].by_name, 'Alisson RT');
  // NC + CAPA automáticas
  assert.ok(out.nc && out.nc.id); assert.equal(v.nc_id, out.nc.id);
  const nc = st().non_conformities.find((n) => n.id === out.nc.id); assert.match(nc.code, /^NC-\d+\/\d{4}$/); assert.equal(nc.severity, 'Alta'); assert.equal(nc.origin_type, 'Recebimento'); assert.equal(nc.status, 'open'); assert.equal(nc.opened_by, 'u-rt');
  assert.ok(nc.description.includes(v.code) && nc.description.includes('L-100') && nc.description.includes('Tecidos Alfa Ltda.') && nc.description.includes('Embalagem violada e validade divergente da NF'));
  const capa = st().capas.find((c) => c.nc_id === nc.id); assert.ok(capa); assert.equal(capa.type, 'corrective'); assert.equal(capa.status, 'open');
  assert.ok(st().notifications.some((n) => n.user_id === 'u-rt' && n.title === 'NC crítica aberta'));
  assert.ok(st().audit_logs.some((l) => l.entity_name === 'material_volumes' && l.entity_id === v1.id && l.action === 'reject' && l.reason.includes('reprovado e bloqueado')));
  // inspeção de recebimento (compatibilidade com o fluxo legado)
  assert.equal(st().receiving_inspections.length, 1); const insp = st().receiving_inspections[0];
  assert.equal(insp.volume_id, v1.id); assert.equal(insp.volume_code, v.code); assert.equal(insp.result, 'Reprovado'); assert.equal(insp.nc_id, nc.id); assert.equal(insp.supplier_id, 'sup-1'); assert.equal(insp.date, TODAY); assert.equal(insp.notes, 'Embalagem violada e validade divergente da NF'); assert.equal(v.inspection_id, insp.id);
  // volume reprovado não pode ser aprovado nem reprovado de novo
  await rejectsWith(MF.rejectVolume(v1.id, 'outro motivo'), /Somente volumes "Aguardando aprovação"/i, 409);
  await rejectsWith(MF.approveVolumes([v1.id], {}), /nada foi alterado.*Reprovado \/ Bloqueado/i, 409);
  // reabertura
  await rejectsWith(MF.reopenVolume(v1.id, ''), /motivo da reabertura/i, 400);
  await rejectsWith(MF.reopenVolume(v2.id, 'tentativa indevida'), /Somente volumes reprovados/i, 409);
  const rp = await MF.reopenVolume(v1.id, 'Laudo do fornecedor reavaliado pelo RT');
  assert.equal(rp.status, 'quarantine'); assert.equal(rp.rejected_by, null); assert.equal(rp.rejection_note, null); assert.equal(rp.reopened_by, 'u-rt'); assert.ok(rp.reopened_at);
  assert.deepEqual(MF.historyOf(v1.id).map((e) => e.action), ['created', 'rejected', 'reopened']);
  assert.ok(st().audit_logs.some((l) => l.entity_name === 'material_volumes' && l.entity_id === v1.id && l.action === 'reopen'));
  // reaberto volta a poder ser aprovado; e pode ser reprovado novamente (nova NC)
  await MF.approveVolumes([v1.id], { note: 'Aprovado após reavaliação' }); assert.equal(V(v1.id).status, 'approved');
  await rejectsWith(MF.rejectVolume(v1.id, 'não pode reprovar aprovado'), /Somente volumes "Aguardando aprovação"/i, 409);
  const out2 = await MF.rejectVolume(v2.id, 'Umidade acima do limite'); assert.equal(V(v2.id).status, 'rejected'); assert.ok(out2.nc && out2.nc.id !== nc.id); assert.equal(st().non_conformities.length, 2); assert.equal(st().receiving_inspections.length, 2);
  assert.deepEqual(MF.receiptSummary(res.receipt.id), { total: 2, quarantine: 0, approved: 1, rejected: 1, consumed: 0, expired: 0 });
});

/* ---------- 9. bloqueio de consumo e consumo de volumes aprovados ---------- */
await check('consumo: bloqueia quarentena/reprovado/vencido/sem saldo, só aceita volume Aprovado/Liberado e acumula o consumo sem alterar a quantidade do volume', async () => {
  migrated(); const res = await newReceipt({ volumes_count: 2, qty_per_volume: 40 }); const [v1, v2] = res.volumes;
  const st = () => S(); const b = () => B('batch-1'); // sempre acessar o estado atual (DB.tx substitui o estado ao reverter)
  // quarentena → 422 e auditoria de tentativa bloqueada
  await rejectsWith(MF.consumeVolume(b(), v1, 10), /Aguardando aprovação.*não pode ser consumido/i, 422);
  assert.equal(b().inputs.length, 1, 'nenhum insumo adicionado');
  assert.ok(st().audit_logs.some((l) => l.action === 'consumption.blocked' && l.entity_name === 'material_volumes' && l.entity_id === v1.id && String(l.after_json).includes('attempted_qty')));
  // reprovado → 422
  await MF.rejectVolume(v2.id, 'Produto fora da especificação');
  await rejectsWith(MF.consumeVolume(b(), v2, 5), /Reprovado \/ Bloqueado.*não pode ser consumido/i, 422);
  assert.equal(b().inputs.length, 1);
  assert.equal(MF.historyOf(v2.id).some((e) => e.action === 'consumed'), false, 'volume reprovado não recebe evento de consumo');
  // aprova v1 e consome como Líder de Produção
  await MF.approveVolumes([v1.id], { note: 'Liberado' });
  asUser('u-lid');
  const c1 = await MF.consumeVolume(b(), v1, 15);
  assert.equal(c1.available, 25); assert.equal(b().inputs.length, 2);
  const inp = b().inputs[1]; assert.equal(inp.volume_id, v1.id); assert.equal(inp.volume_code, v1.code); assert.equal(inp.qr_token, v1.qr_token); assert.equal(inp.input_lot_id, null); assert.equal(inp.supplier_lot, 'L-100'); assert.equal(inp.supplier_id, 'sup-1'); assert.equal(inp.supplier_name, 'Tecidos Alfa Ltda.'); assert.equal(inp.material_name, 'Malha de poliamida'); assert.equal(inp.expiry_date, addDays(TODAY, 90)); assert.equal(inp.qty, 15); assert.equal(inp.consumed_by, 'u-lid'); assert.ok(inp.consumed_at);
  assert.equal(MF.consumedQty(v1.id), 15); assert.equal(MF.availableQty(V(v1.id)), 25); assert.equal(V(v1.id).qty, 40, 'quantidade recebida é imutável'); assert.equal(V(v1.id).status, 'approved');
  assert.equal(MF.statusOf(V(v1.id)).key, 'approved');
  let ev = MF.historyOf(v1.id); assert.deepEqual(ev.map((e) => e.action), ['created', 'approved', 'consumed']); assert.equal(ev[2].by, 'u-lid'); assert.match(ev[2].note, new RegExp('L2026/0451.*15 kg')); assert.equal(ev[2].meta.batch_id, 'batch-1'); assert.equal(ev[2].meta.qty, 15);
  const aud = st().audit_logs.filter((l) => l.entity_name === 'production_batches' && l.entity_id === 'batch-1' && l.action === 'update').pop(); assert.ok(aud); const aAfter = JSON.parse(aud.after_json); assert.equal(aAfter.volume, v1.code); assert.equal(aAfter.qr_token, v1.qr_token); assert.equal(aAfter.supplier_lot, 'L-100'); assert.equal(aAfter.qty, 15);
  // segundo consumo do mesmo volume no mesmo lote acumula no vínculo existente
  await MF.consumeVolume(b(), v1.code, 10); assert.equal(b().inputs.length, 2); assert.equal(b().inputs[1].qty, 25); assert.equal(MF.availableQty(V(v1.id)), 15);
  // saldo insuficiente → 400 e rollback total (nenhum evento/consumo parcial)
  const evN = st().material_volume_events.length; const snap = persisted;
  await rejectsWith(MF.consumeVolume(b(), v1.id, 15.5), /Quantidade insuficiente.*disponível 15.*solicitado 15[.,]5/i, 400);
  assert.equal(MF.availableQty(V(v1.id)), 15); assert.equal(b().inputs[1].qty, 25); assert.equal(st().material_volume_events.length, evN); assert.equal(persisted, snap);
  await rejectsWith(MF.consumeVolume(b(), v1.id, 0), /maior que zero/i, 400);
  await rejectsWith(MF.consumeVolume(b(), v1.id, -5), /maior que zero/i, 400);
  await rejectsWith(MF.consumeVolume('lote-inexistente', v1.id, 1), /Lote de produção não encontrado/i, 404);
  await rejectsWith(MF.consumeVolume(b(), 'volume-inexistente', 1), /Volume de matéria-prima não encontrado/i, 404);
  // consome todo o saldo → status derivado "Consumido" e novo consumo bloqueado
  await MF.consumeVolume(b(), v1.id, 15); assert.equal(MF.availableQty(V(v1.id)), 0); assert.equal(MF.consumedQty(v1.id), 40); assert.equal(MF.statusOf(V(v1.id)).key, 'consumed'); assert.equal(MF.statusOf(V(v1.id)).label, 'Consumido'); assert.equal(MF.isConsumable(V(v1.id)), false);
  assert.equal(V(v1.id).status, 'approved');
  await rejectsWith(MF.consumeVolume(b(), v1.id, 1), /totalmente consumido/i, 422);
  const evAfter = st().material_volume_events.length; assert.equal(evAfter, evN + 1, 'apenas o consumo válido gerou evento');
  assert.equal(MF.receiptSummary(res.receipt.id).consumed, 1); assert.equal(MF.receiptSummary(res.receipt.id).rejected, 1);
  // volume vencido (migrado do legado) → bloqueado pelo FEFO
  await rejectsWith(MF.consumeVolume(b(), 'mvol-leg-lot-old-exp', 1), /vencido.*não pode ser consumido/i, 422);
  assert.equal(MF.consumedQty('mvol-leg-lot-old-exp'), 0);
});

/* ---------- 10. aprovação de volume vencido ---------- */
await check('aprovação: volume já vencido não pode ser liberado e a tentativa não altera nada', async () => {
  migrated(); const res = await newReceipt({ volumes_count: 2, expiry_date: addDays(TODAY, -2) }); const [v1, v2] = res.volumes;
  const st = () => S();
  const evN = st().material_volume_events.length; const auN = st().audit_logs.length;
  await rejectsWith(MF.approveVolumes([v1.id, v2.id], { note: 'tentativa' }), /Nenhum volume pôde ser aprovado.*nada foi alterado.*vencido/i, 409);
  assert.equal(V(v1.id).status, 'quarantine'); assert.equal(V(v2.id).status, 'quarantine'); assert.equal(st().material_volume_events.length, evN); assert.equal(st().audit_logs.length, auN);
  // lote misto: aprova o válido e informa o vencido como ignorado
  const ok = await newReceipt({ volumes_count: 1 });
  const out = await MF.approveVolumes([v1.id, ok.volumes[0].id], {}); assert.deepEqual(out.approved.map((v) => v.id), [ok.volumes[0].id]); assert.equal(out.skipped.length, 1); assert.match(out.skipped[0].reason, /vencido/);
  // mesmo que um volume aprovado vença depois, o consumo é bloqueado pelo status derivado
  const st2 = S(); const vx = V(ok.volumes[0].id); vx.expiry_date = addDays(TODAY, -1);
  assert.equal(MF.statusOf(vx).key, 'expired'); assert.equal(MF.consumableVolumes().some((x) => x.id === vx.id), false);
  await rejectsWith(MF.consumeVolume(B('batch-2'), vx, 1), /vencido/i, 422);
  assert.equal(st2.material_volumes.filter((v) => v.status === 'approved' && v.expiry_date < TODAY).length, 2);
});

/* ---------- 11. FEFO entre volumes aprovados ---------- */
await check('FEFO: ordena volumes Aprovados/Liberados por validade, ignora quarentena/reprovado/vencido/consumido e sinaliza FEFO violado', async () => {
  const st = migrated(); const today = TODAY;
  const rA = await newReceipt({ material_name: 'Elástico', supplier_id: 'sup-2', supplier_lot: 'EL-A', expiry_date: addDays(today, 10), volumes_count: 2, qty_per_volume: 50 });
  const rB = await newReceipt({ material_name: 'Elástico', supplier_id: 'sup-2', supplier_lot: 'EL-B', expiry_date: addDays(today, 30), volumes_count: 2, qty_per_volume: 50 });
  const rC = await newReceipt({ material_name: 'Linha de costura', supplier_id: 'sup-2', supplier_lot: 'LN-A', expiry_date: addDays(today, 5), volumes_count: 1, qty_per_volume: 100 });
  await MF.approveVolumes([rC.volumes[0].id], {});
  assert.equal(MF.consumableVolumes('Elástico').length, 0, 'nada aprovado ainda');
  // só um volume de B aprovado
  await MF.approveVolumes([rB.volumes[0].id], {});
  assert.deepEqual(MF.consumableVolumes('Elástico').map((v) => v.code), [rB.volumes[0].code], 'quarentena de A não aparece');
  await MF.rejectVolume(rB.volumes[1].id, 'Lote reprovado no recebimento');
  await MF.approveVolumes([rA.volumes[0].id, rA.volumes[1].id], {});
  // ordenação FEFO (validade mais próxima primeiro), apenas aprovados com saldo e não vencidos
  assert.deepEqual(MF.consumableVolumes('Elástico').map((v) => v.code), [rA.volumes[0].code, rA.volumes[1].code, rB.volumes[0].code]);
  // inclui o volume legado aprovado (validade +60 dias), que fica depois dos três recebimentos novos; nunca inclui o legado vencido
  assert.deepEqual(MF.consumableVolumes().map((v) => v.code), [rC.volumes[0].code, rA.volumes[0].code, rA.volumes[1].code, rB.volumes[0].code, MF.volumeById('mvol-leg-lot-old-1').code]);
  assert.equal(MF.consumableVolumes().some((v) => v.id === 'mvol-leg-lot-old-exp'), false, 'volume vencido fora da lista');
  // fefoCheck
  const cB = MF.fefoCheck(rB.volumes[0]); assert.equal(cB.skipped, true); assert.equal(cB.expired, false); assert.equal(cB.earliest.code, rA.volumes[0].code);
  assert.equal(MF.fefoCheck(rA.volumes[0]).skipped, false); assert.equal(MF.fefoCheck(rA.volumes[1]).skipped, false);
  const cC = MF.fefoCheck(rC.volumes[0]); assert.equal(cC.skipped, false); assert.equal(cC.earliest, null, 'FEFO é por material');
  // consumir A1 integralmente → próximo mais antigo passa a ser A2
  await MF.consumeVolume('batch-2', rA.volumes[0], 50); assert.equal(MF.fefoCheck(rB.volumes[0]).earliest.code, rA.volumes[1].code);
  assert.equal(MF.consumableVolumes('Elástico').some((v) => v.id === rA.volumes[0].id), false);
  await MF.consumeVolume('batch-2', rA.volumes[1], 20); // saldo parcial continua elegível
  assert.equal(MF.consumableVolumes('Elástico').some((v) => v.id === rA.volumes[1].id), true);
  // usando B (validade mais distante) havendo A2 disponível → permitido no domínio, sinalizado pelo fefoCheck para a UI confirmar
  assert.equal(MF.fefoCheck(rB.volumes[0]).skipped, true);
  const c = await MF.consumeVolume('batch-2', rB.volumes[0], 5); assert.equal(c.available, 45);
  // consumir A2 totalmente → FEFO de B deixa de ser violado
  await MF.consumeVolume('batch-2', rA.volumes[1], 30); assert.equal(MF.fefoCheck(rB.volumes[0]).skipped, false);
  assert.deepEqual(MF.consumableVolumes('Elástico').map((v) => v.code), [rB.volumes[0].code]);
  assert.equal(st.material_volumes.some((v) => v.material_name === 'Elástico' && v.status === 'rejected'), true, 'o volume reprovado continua bloqueado');
});

/* ---------- 12. estorno de consumo ---------- */
await check('estorno: devolve o saldo ao volume, remove o vínculo, registra evento/auditoria e funciona também para vínculos legados', async () => {
  migrated(); const res = await newReceipt({ volumes_count: 1, qty_per_volume: 30 }); const v = res.volumes[0];
  const st = () => S(); const b1 = () => B('batch-1');
  // vínculo legado (input_lot_id) do lote batch-1 → volume migrado
  assert.equal(MF.availableQty(V('mvol-leg-lot-old-1')), 100);
  const rl = await MF.reverseConsumption(b1(), 'lot-old-1', 'Erro de lançamento no legado');
  assert.equal(b1().inputs.length, 0); assert.equal(rl.removed.qty, 20); assert.equal(MF.availableQty(V('mvol-leg-lot-old-1')), 120); assert.equal(MF.consumedQty('mvol-leg-lot-old-1'), 0);
  const hl = MF.historyOf('mvol-leg-lot-old-1'); assert.deepEqual(hl.map((e) => e.action), ['created', 'approved', 'consumption_reversed']); assert.equal(hl[2].meta.qty, 20); assert.equal(hl[2].meta.batch_code, 'L2026/0451'); assert.match(hl[2].note, /Erro de lançamento no legado/);
  assert.ok(st().audit_logs.some((l) => l.entity_name === 'production_batches' && l.entity_id === 'batch-1' && String(l.after_json).includes('lot-old-1') && /estornado/i.test(l.reason)));
  await rejectsWith(MF.reverseConsumption(b1(), 'lot-old-1', ''), /não encontrado no lote/i, 404);
  // vínculo por volume (após a transação revertida o estado foi substituído: a UI pode guardar referências antigas, o domínio resolve pelo id)
  await MF.approveVolumes([v.id], {});
  await MF.consumeVolume(b1(), v, 12); assert.equal(MF.availableQty(V(v.id)), 18); assert.equal(MF.statusOf(V(v.id)).key, 'approved');
  const auN = st().audit_logs.length;
  const rv = await MF.reverseConsumption(b1(), v.id, 'Consumo lançado no lote errado');
  assert.equal(b1().inputs.length, 0); assert.equal(rv.removed.volume_id, v.id); assert.equal(MF.availableQty(V(v.id)), 30); assert.equal(MF.consumedQty(v.id), 0); assert.equal(V(v.id).qty, 30);
  const hv = MF.historyOf(v.id); assert.deepEqual(hv.map((e) => e.action), ['created', 'approved', 'consumed', 'consumption_reversed']); assert.equal(hv[3].meta.qty, 12); assert.match(hv[3].note, /12 kg devolvido\(s\) ao saldo\. Motivo: Consumo lançado no lote errado/i);
  assert.equal(st().audit_logs.length, auN + 1); assert.ok(st().audit_logs.some((l) => l.action === 'update' && l.entity_id === 'batch-1' && String(l.after_json).includes(v.code) && String(l.after_json).includes('Consumo lançado no lote errado')));
  // pode ser consumido novamente depois do estorno
  await MF.consumeVolume(b1(), v, 30); assert.equal(MF.statusOf(V(v.id)).key, 'consumed');
  await rejectsWith(MF.reverseConsumption('lote-x', v.id, ''), /Lote de produção não encontrado/i, 404);
  asUser('u-op'); await rejectsWith(MF.reverseConsumption(b1(), v.id, ''), /Acesso negado/i, 403);
  asUser('u-aud'); await rejectsWith(MF.reverseConsumption(b1(), v.id, ''), /Acesso negado/i, 403);
});

/* ---------- 13. rastreabilidade bidirecional ---------- */
await check('rastreabilidade bidirecional: produto final → volumes/lotes/fornecedor; volume/QR/lote/NF → produtos finais (recall); inclui vínculos legados', async () => {
  const st = migrated();
  const r1 = await newReceipt({ supplier_lot: 'FORN-77', nf_number: 'NF-5544', volumes_count: 2, qty_per_volume: 30 });
  const [v1, v2] = r1.volumes;
  await MF.approveVolumes([v1.id, v2.id], {});
  await MF.consumeVolume('batch-1', v1, 12);   // batch-1: legado 20 + v1 12
  await MF.consumeVolume('batch-2', v1, 5);    // batch-2: v1 5 + v2 3
  await MF.consumeVolume('batch-2', v2, 3);
  // mesmo lote do fornecedor recebido depois → outro recebimento, outros códigos/QRs, mesmo lote rastreável
  const r2 = await newReceipt({ supplier_lot: 'FORN-77', nf_number: 'NF-5599', volumes_count: 1, qty_per_volume: 10 }); const v3 = r2.volumes[0];
  await MF.approveVolumes([v3.id], {}); await MF.consumeVolume('batch-2', v3, 4);
  assert.notEqual(v3.code, v1.code); assert.notEqual(v3.qr_token, v1.qr_token); assert.equal(r2.receipt.code, `REC-${Y}-0004`);

  // A) Produto final → matérias-primas
  const t1 = MF.trace('L2026/0451');
  assert.equal(t1.kind, 'batch'); assert.deepEqual(t1.batches.map((b) => b.id), ['batch-1']);
  assert.deepEqual(t1.volumes.map((v) => v.code).sort(), ['mvol-leg-lot-old-1', v1.code].map((x) => MF.volumeById(x).code).sort());
  assert.equal(t1.links.length, 2); assert.ok(t1.links.every((l) => l.batch_id === 'batch-1' && l.batch_code === 'L2026/0451' && l.product_name === 'Cinta abdominal compressiva'));
  const lLeg = t1.links.find((l) => l.volume_id === 'mvol-leg-lot-old-1'); assert.ok(lLeg); assert.equal(lLeg.volume_code, 'MP-2026-0001-01'); assert.equal(lLeg.supplier_lot, 'L-LEG-001'); assert.equal(lLeg.supplier_name, 'Tecidos Alfa Ltda.'); assert.equal(lLeg.qty, 20);
  const lV1 = t1.links.find((l) => l.volume_id === v1.id); assert.ok(lV1); assert.equal(lV1.volume_code, v1.code); assert.equal(lV1.supplier_lot, 'FORN-77'); assert.equal(lV1.supplier_name, 'Tecidos Alfa Ltda.'); assert.equal(lV1.qty, 12); assert.equal(lV1.expiry_date, addDays(TODAY, 90));
  assert.equal(t1.links.some((l) => l.volume_id === v2.id), false, 'v2 não foi usado em batch-1');
  assert.equal(t1.receipts.some((r) => r.id === r1.receipt.id), true); assert.equal(t1.receipts.some((r) => r.code === 'REC-2026-0001'), true);
  // por OP do ERP (parcial, >=3 caracteres)
  assert.deepEqual(MF.trace('OP-4501').batches.map((b) => b.id), ['batch-1']); assert.deepEqual(MF.trace('L2026/0451').links.map((l) => l.qty).sort((a, b) => a - b), [12, 20]);
  // lote sem insumos
  const tEmpty = MF.trace('L2026/0477'); assert.equal(tEmpty.kind, 'batch'); assert.deepEqual(tEmpty.batches.map((b) => b.id), ['batch-3']); assert.equal(tEmpty.volumes.length, 0); assert.equal(tEmpty.links.length, 0);

  // B) Volume/QR → produtos finais (recall)
  for (const qy of [v1.code, v1.qr_token, 'https://projecgenheath.github.io/sgq-moderat/#/qr/' + v1.qr_token, 'MODERAT-SGQ|MP|' + v1.code + '|' + v1.qr_token, v1.id]) {
    const t = MF.trace(qy);
    assert.equal(t.kind, 'volume', 'consulta ' + qy); assert.deepEqual(t.volumes.map((v) => v.id), [v1.id]);
    assert.deepEqual(t.batches.map((b) => b.id).sort(), ['batch-1', 'batch-2']);
    assert.equal(t.links.length, 2); assert.ok(t.links.every((l) => l.volume_id === v1.id && l.volume_code === v1.code && l.supplier_lot === 'FORN-77'));
    assert.deepEqual(t.links.map((l) => { return { b: l.batch_id, qty: l.qty }; }).sort((a, b) => a.b.localeCompare(b.b)), [{ b: 'batch-1', qty: 12 }, { b: 'batch-2', qty: 5 }]);
    assert.equal(t.links.some((l) => l.volume_id === v2.id || l.volume_id === v3.id), false, 'recall do v1 não mistura outros volumes');
    assert.deepEqual(t.receipts.map((r) => r.id), [r1.receipt.id]);
  }
  const tV2 = MF.trace(v2.code); assert.deepEqual(tV2.batches.map((b) => b.id), ['batch-2']); assert.equal(tV2.links.length, 1); assert.equal(tV2.links[0].qty, 3);

  // C) Lote do fornecedor / NF / recebimento → todos os volumes e produtos finais
  const tLot = MF.trace('FORN-77');
  assert.equal(tLot.kind, 'lot'); assert.deepEqual(tLot.volumes.map((v) => v.code).sort(), [v1.code, v2.code, v3.code].sort());
  assert.deepEqual(tLot.batches.map((b) => b.id).sort(), ['batch-1', 'batch-2']);
  assert.equal(tLot.links.length, 4); // v1/batch-1 12, v1/batch-2 5, v2/batch-2 3, v3/batch-2 4
  assert.deepEqual(tLot.receipts.map((r) => r.id).sort(), [r1.receipt.id, r2.receipt.id].sort());
  assert.deepEqual(MF.trace('FORN-7').volumes.map((v) => v.code).sort(), [v1.code, v2.code, v3.code].sort(), 'busca parcial no lote do fornecedor');
  const tNf = MF.trace('NF-5544'); assert.equal(tNf.kind, 'lot'); assert.deepEqual(tNf.volumes.map((v) => v.id).sort(), [v1.id, v2.id].sort()); assert.deepEqual(tNf.batches.map((b) => b.id).sort(), ['batch-1', 'batch-2']);
  const tRec = MF.trace(r1.receipt.code); assert.deepEqual(tRec.volumes.map((v) => v.id).sort(), [v1.id, v2.id].sort()); assert.equal(tRec.receipts[0].id, r1.receipt.id);
  // D) lote legado do fornecedor → volume migrado → produto final
  const tLeg = MF.trace('L-LEG-001'); assert.equal(tLeg.kind, 'lot'); assert.deepEqual(tLeg.volumes.map((v) => v.id), ['mvol-leg-lot-old-1']); assert.deepEqual(tLeg.batches.map((b) => b.id), ['batch-1']); assert.equal(tLeg.links.length, 1); assert.equal(tLeg.links[0].qty, 20); assert.equal(tLeg.links[0].supplier_name, 'Tecidos Alfa Ltda.');
  // E) inexistente / vazio
  const tNone = MF.trace('ZZZ-inexistente-999'); assert.equal(tNone.kind, 'none'); assert.equal(tNone.batches.length + tNone.volumes.length + tNone.links.length, 0);
  assert.equal(MF.trace('').kind, 'none'); assert.equal(MF.trace(null).batches.length, 0);
  // F) HTML da consulta (tela Produção › Rastreabilidade): mostra fornecedor, volume e produto
  const html = api.traceResultHTML(MF.trace(v1.code)); assert.ok(html.includes(v1.code) && html.includes('FORN-77') && html.includes('Tecidos Alfa Ltda.') && html.includes('L2026/0451') && html.includes('L2026/0460'));
  assert.ok(api.traceResultHTML(MF.trace('L2026/0451')).includes('MP-2026-0001-01'));
  assert.ok(api.traceResultHTML(null).includes('Digite o código/QR'));
  assert.ok(api.traceResultHTML(tNone).includes('Nenhum registro encontrado'));
  // G) estado permanece consistente
  assert.equal(st.production_batches.reduce((a, b) => a + (b.inputs || []).length, 0), 5, 'batch-1: legado + v1; batch-2: v1 + v2 + v3');
});

/* ---------- 14. rótulos, QR e reimpressão ---------- */
await check('rótulos/QR: PDF A4 (8 e 4 etiquetas) com QR único, registro de impressão/reimpressão por volume, token/QR e ficha com ações', async () => {
  const st = migrated(); const res = await newReceipt({ volumes_count: 3 }); const [v1, v2, v3] = res.volumes;
  // payload do QR
  assert.equal(api.volQrPayload(v1), 'MODERAT-SGQ|MP|' + v1.code + '|' + v1.qr_token, 'sem URL pública usa payload offline');
  st.settings.qr_base_url = 'https://projecgenheath.github.io/sgq-moderat/';
  assert.equal(api.volQrPayload(v1), 'https://projecgenheath.github.io/sgq-moderat/#/qr/' + v1.qr_token);
  st.settings.qr_base_url = 'https://exemplo.test/app';
  assert.equal(api.volQrPayload(v1), 'https://exemplo.test/app/#/qr/' + v1.qr_token);
  st.settings.qr_base_url = '';
  assert.match(api.volQrSvg(v1), /^<svg[\s\S]*<\/svg>$/); assert.match(api.volQrSvg(v1, 4), /width="\d+px"/);
  assert.notEqual(api.volQrSvg(v1), api.volQrSvg(v2), 'cada volume tem QR próprio (payload distinto)');
  // PDFs
  const p1 = await api.volumeLabelsPDF([v1], 'a4-8'); assert.ok(isPdf(p1), 'PDF A4 8 etiquetas'); assert.ok(new Uint8Array(p1).length > 3000);
  const p4 = await api.volumeLabelsPDF([v1], 'a4-4'); assert.ok(isPdf(p4)); assert.ok(new Uint8Array(p4).length > 3000);
  const many = Array.from({ length: 9 }, (_, i) => ({ ...v2, id: 'x' + i, code: `MP-${Y}-9999-${String(i + 1).padStart(2, '0')}`, qr_token: 'MV' + String(i).padStart(18, '0') }));
  const p9 = await api.volumeLabelsPDF(many, 'a4-8'); assert.ok(isPdf(p9)); assert.ok(new Uint8Array(p9).length > new Uint8Array(p1).length * 4, '9 volumes ocupam mais de uma folha');
  const p9b = await api.volumeLabelsPDF(many, 'a4-4'); assert.ok(isPdf(p9b)); assert.ok(new Uint8Array(p9b).length > new Uint8Array(p4).length * 4, 'layout 4 etiquetas também pagina');
  // registro de impressão (1ª via) por GQ (R)
  asUser('u-gq');
  const pr = await MF.registerPrint([v1.id, v2.id], { layout: 'a4-8' });
  assert.equal(pr.length, 2); const a1 = V(v1.id); assert.equal(a1.prints, 1); assert.equal(a1.last_printed_by, 'u-gq'); assert.equal(a1.last_printed_by_name, 'Ana GQ'); assert.ok(a1.last_printed_at); assert.equal(a1.last_printed_format, 'a4-8'); assert.equal(a1.status, 'quarantine');
  let h = MF.historyOf(v1.id); assert.deepEqual(h.map((e) => e.action), ['created', 'label_printed']); assert.equal(h[1].meta.print_no, 1); assert.equal(h[1].meta.layout, 'a4-8'); assert.equal(h[1].by, 'u-gq');
  assert.equal(st.audit_logs.filter((l) => l.entity_name === 'material_volumes' && l.entity_id === v1.id && l.action === 'print').length, 1);
  assert.equal(V(v2.id).prints, 1); assert.equal(V(v3.id).prints, 0);
  // reimpressão
  const rp = await MF.registerPrint([v1.id], { layout: 'a4-4', reprint: true });
  assert.equal(rp[0].prints, 2); assert.equal(rp[0].last_printed_format, 'a4-4'); h = MF.historyOf(v1.id); assert.deepEqual(h.map((e) => e.action), ['created', 'label_printed', 'label_reprinted']); assert.equal(h[2].meta.print_no, 2); assert.equal(h[2].meta.layout, 'a4-4'); assert.match(h[2].note, /Reimpressão.*2ª via/);
  const au = st.audit_logs.filter((l) => l.entity_name === 'material_volumes' && l.entity_id === v1.id && l.action === 'reprint'); assert.equal(au.length, 1); assert.match(au[0].reason, /Reimpressão de rótulo do volume/);
  // mesmo sem opts.reprint, a partir da 2ª impressão o evento é de reimpressão
  const rp2 = await MF.registerPrint([v1.code], {}); assert.equal(rp2[0].prints, 3); assert.equal(MF.historyOf(v1.id).slice(-1)[0].action, 'label_reprinted'); assert.equal(MF.historyOf(v1.id).slice(-1)[0].meta.print_no, 3);
  // validações
  await rejectsWith(MF.registerPrint([], {}), /ao menos um volume/i, 400);
  await rejectsWith(MF.registerPrint(['nao-existe'], {}), /Nenhum volume válido/i, 404);
  // ficha do volume (HTML): ações e dados essenciais
  asUser('u-rt');
  const fq = api.volumeFichaHTML(V(v3.id));
  assert.ok(fq.includes(v3.code) && fq.includes('Aguardando aprovação') && fq.includes('Aprovar / liberar') && fq.includes('Reprovar / bloquear') && fq.includes('Imprimir rótulo') && fq.includes('não pode ser consumido'));
  assert.ok(fq.includes(v3.qr_token) && fq.includes('L-100') && fq.includes('Tecidos Alfa Ltda.') && fq.includes('Histórico do volume') && fq.includes('Recebimento criado (quarentena)') && fq.includes('Ainda não impresso'));
  assert.equal(fq.includes('Reabrir para quarentena'), false); assert.equal(fq.includes('L2026/0451'), false, 'volume ainda não consumido não mostra lotes de produto');
  await MF.rejectVolume(v2.id, 'Lacre rompido'); const fr = api.volumeFichaHTML(V(v2.id));
  assert.ok(fr.includes('Reprovado / Bloqueado') && fr.includes('Reabrir para quarentena') && fr.includes('consumo bloqueado em Produção/DHR') && fr.includes('Lacre rompido') && fr.includes('#/nc-capas/'));
  assert.ok(fr.includes('Lacre rompido')); assert.equal(fr.includes('Aprovar / liberar'), false);
});

/* ---------- 15. ficha do volume consumido, DHR e PDF com rastreabilidade ---------- */
await check('DHR/PDF e ficha do volume consumido: exibem volume, QR, lote do fornecedor e vínculo bidirecional; DHR inclui vínculos legados e por volume', async () => {
  const st = migrated(); const res = await newReceipt({ volumes_count: 2, supplier_lot: 'FORN-88' }); const [v1] = res.volumes;
  await MF.approveVolumes([v1.id], {}); await MF.consumeVolume('batch-1', v1, 10);
  const b = B('batch-1');
  const dhr = api.dhrPDF(b); assert.ok(isPdf(dhr), 'DHR em PDF'); assert.ok(new Uint8Array(dhr).length > 2000);
  const dhrLegacyOnly = api.dhrPDF({ ...B('batch-2'), inputs: [{ input_lot_id: 'lot-old-1', qty: 7 }] }); assert.ok(isPdf(dhrLegacyOnly), 'DHR com insumo legado (sem volume_id)');
  const fh = api.volumeFichaHTML(V(v1.id));
  assert.ok(fh.includes('Aprovado / Liberado') && fh.includes('parcial'), 'status derivado parcial (aprovado com consumo parcial)');
  assert.ok(fh.includes('Imprimir rótulo') && fh.includes('Consumido em produção') && fh.includes('L2026/0451') && fh.includes('Cinta abdominal compressiva') && fh.includes('OP-4501') && fh.includes('Onde foi usado (recall)'));
  assert.ok(fh.includes(v1.code) && fh.includes('FORN-88') && fh.includes('Tecidos Alfa Ltda.'));
  assert.ok(fh.includes('10 kg') && fh.includes(MF.availableQty(V(v1.id)).toString()));
  // volume consumido integralmente bloqueia novas ações de consumo e some da lista de consumíveis
  await MF.consumeVolume('batch-1', v1, 30); const ffull = api.volumeFichaHTML(V(v1.id)); assert.ok(ffull.includes('Consumido') && ffull.includes('já foi totalmente consumido') === false); assert.equal(MF.consumableVolumes().some((x) => x.id === v1.id), false);
  // snapshot de auditoria permanece append-only: nenhum evento removido
  assert.equal(st.material_volume_events.filter((e) => e.volume_id === v1.id).map((e) => e.action).join(','), 'created,approved,consumed,consumed');
  assert.equal(st.audit_logs.every((l) => l.id && l.sp_time && l.action), true);
});

/* ---------- 16. ensure após uso + idempotência + dados legados tardios ---------- */
await check('ensure após uso: idempotente com volumes criados/aprovados/consumidos e migra lotes legados inseridos depois uma única vez', async () => {
  const st = migrated(); const res = await newReceipt({ volumes_count: 2 }); const [v1, v2] = res.volumes;
  await MF.approveVolumes([v1.id], {}); await MF.consumeVolume('batch-1', v1, 8); await MF.registerPrint([v1.id, v2.id], {});
  const snap = { r: st.material_receipts.length, v: st.material_volumes.length, e: st.material_volume_events.length, seq: JSON.stringify(st.meta.seq) };
  for (let i = 0; i < 4; i++) { api.migrateSettings(st); MF.ensure(st); }
  assert.deepEqual({ r: st.material_receipts.length, v: st.material_volumes.length, e: st.material_volume_events.length, seq: JSON.stringify(st.meta.seq) }, snap);
  // lote legado inserido por rotina antiga depois do ensure → migrado no próximo ensure, uma única vez
  st.input_lots.push({ id: 'lot-old-late', input_name: 'Linha', lot_code: 'L-LATE', supplier_id: 'sup-2', qty: 12, expiry_date: addDays(TODAY, 20), created_at: '2026-03-03T10:00:00Z' });
  MF.ensure(st); MF.ensure(st);
  assert.equal(st.material_volumes.length, snap.v + 1); const vl = MF.volumeById('mvol-leg-lot-old-late'); assert.ok(vl && vl.migrated && vl.status === 'approved'); assert.equal(MF.availableQty(vl), 12); assert.equal(st.input_lots.some((l) => l.id === 'lot-old-late'), true);
  // consumo do lote legado tardio via input_lot_id (código antigo) é rastreável ao volume migrado
  (B('batch-2').inputs = B('batch-2').inputs || []).push({ input_lot_id: 'lot-old-late', qty: 4 }); // vínculo no formato antigo (sem volume_id)
  assert.equal(MF.consumedQty(vl.id), 4); assert.equal(MF.availableQty(vl), 8); assert.deepEqual(MF.batchesOfVolume(vl).map((b) => b.id), ['batch-2']);
  const t = MF.trace('L-LATE'); assert.deepEqual(t.volumes.map((v) => v.id), [vl.id]); assert.deepEqual(t.batches.map((b) => b.id), ['batch-2']); assert.equal(t.links[0].qty, 4); assert.equal(t.links[0].volume_code, vl.code);
  // estado íntegro: ids únicos em todas as coleções novas
  ['material_receipts', 'material_volumes', 'material_volume_events'].forEach((k) => assert.equal(new Set(st[k].map((x) => x.id)).size, st[k].length));
});

console.log(`\n${ok} teste(s) OK, ${fails} falha(s).`);
process.exit(fails ? 1 : 0);
