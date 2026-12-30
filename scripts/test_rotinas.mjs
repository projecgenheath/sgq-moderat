#!/usr/bin/env node
/* Testes do fluxo de execução de rotinas (v2.6.1), sem navegador:
   - resultado da execução: Concluída, Concluída parcialmente, Não concluída e Não aplicável/ignorada;
   - evidência/registro OPCIONAL (indexar Sim/Não; padrão Não) — concluir sem anexo é permitido;
   - indexar com "Sim" exige arquivo e vincula o anexo à rotina (e ao RQ quando houver);
   - Não concluída sem motivo bloqueia (422) e não altera nada; com motivo salva responsável/data/hora;
   - assinatura eletrônica obrigatória (do usuário autenticado) para concluir/parcial/não concluída;
   - permissões (RT/GQ/Líder/Operador registram; Diretoria/Auditor não);
   - ignorar/não aplicável com justificativa (sem assinatura), compatível com ocorrências legadas;
   - compatibilidade com RQ associado (afterSignEffects): conclui como Concluída sem exigir anexo e não
     sobrescreve ocorrência já registrada como Não concluída;
   - persistência/atomicidade, histórico append-only (auditoria) e indicadores (pendentes/atrasadas);
   - verificações estáticas de UI/CSS/domínio/documentação. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');
const api = new Function(
  src('core.js') + '\n' + src('ui.js') + '\n' + src('domain.js') + '\n' + src('page_agenda.js') + '\n' + src('page_formularios.js') + `
; return { DB, Auth, PERM, can, require, audit, defaultSettings, ESIGN_MEANINGS, ROUTINE_RESULT, routineResultOf, routineResultBadge, skipExecution, completeExecution,
  materializeRoutines, routineOf, popOfRoutine, afterSignEffects, fmtDate, todayISO, addDays, nowUTC, uid, userName, STATUS_LABEL, STATUS_COLOR };`
)();

const TODAY = api.todayISO(); const addDays = api.addDays; const nowUTC = api.nowUTC;
const USERS = [
  { id: 'u-rt', email: 'rt@moderat.test', full_name: 'Alisson RT', first_name: 'Alisson', role: 'RT', role_name: 'Administrador / Responsável Técnico', is_active: true },
  { id: 'u-dir', email: 'dir@moderat.test', full_name: 'Kessia Diretoria', first_name: 'Kessia', role: 'DIRETORIA', role_name: 'Diretoria / Representante Legal', is_active: true },
  { id: 'u-gq', email: 'gq@moderat.test', full_name: 'Ana GQ', first_name: 'Ana', role: 'GQ', role_name: 'Garantia da Qualidade', is_active: true },
  { id: 'u-lid', email: 'lid@moderat.test', full_name: 'Líder Produção', first_name: 'Líder', role: 'LIDER', role_name: 'Gerente / Líder de Produção', is_active: true },
  { id: 'u-op', email: 'op@moderat.test', full_name: 'João Operador', first_name: 'João', role: 'OPERADOR', role_name: 'Operador / Costureira / Pós-Venda', is_active: true },
  { id: 'u-aud', email: 'aud@moderat.test', full_name: 'Auditor Externo', first_name: 'Auditor', role: 'AUDITOR', role_name: 'Auditor Externo / Inspetor Sanitário', is_active: true }
];
const asUser = (id) => { api.Auth.session = { user_id: id }; };
const asTempAuditor = () => { api.Auth.session = { temp: true, temp_id: 'temp-1' }; };

let persisted = null; let sigSeq = 0;
function baseState() {
  const st = api.DB.empty(); st.settings = api.defaultSettings();
  st.users = USERS.map((u) => ({ ...u }));
  st.temp_access = [{ id: 'temp-1', name: 'Auditor Externo', code: 'AUD-1', active: true, expires_at: addDays(TODAY, 2) + 'T23:59:59Z' }];
  st.documents = [
    { id: 'doc-pop', code: 'POP-010', title: 'Plano de manutenção', doc_type: 'POP', status: 'active', current_version_id: 'dv-pop' },
    { id: 'doc-rq', code: 'RQ-010', title: 'Registro de conferência de rotina', doc_type: 'RQ', status: 'active', current_version_id: 'dv-rq' }
  ];
  st.document_versions = [
    { id: 'dv-pop', document_id: 'doc-pop', revision_code: '02', status: 'active' },
    { id: 'dv-rq', document_id: 'doc-rq', revision_code: '00', status: 'active' }
  ];
  st.form_templates = [{ id: 'tpl-rq', document_id: 'doc-rq', name: 'Conferência de rotina', is_active: true, schema_json: { fields: [] } }];
  st.routines = [
    { id: 'r-1', title: 'Conferir temperatura da sala de costura', frequency_type: 'daily', interval_days: 1, responsible_role: 'RT', target_department: 'Qualidade', start_at: TODAY, related_rq_codes: ['RQ-010'], related_form_template_id: null, exact_rule: 'Conferir e registrar a temperatura a cada turno.', source_version_id: 'dv-pop', is_active: true },
    { id: 'r-2', title: 'Limpeza diária das máquinas', frequency_type: 'daily_business', interval_days: 1, responsible_role: 'Líder de Produção', target_department: 'Produção', start_at: TODAY, related_rq_codes: ['RQ-010'], related_form_template_id: 'tpl-rq', exact_rule: 'Realizar a limpeza diária das máquinas ativas.', source_version_id: 'dv-pop', is_active: true }
  ];
  st.routine_executions = [
    { id: 'ex-1', routine_id: 'r-1', due_date: addDays(TODAY, 2), completed_at: null, executed_by: null, status: 'pending', result: null, form_submission_id: null, evidence_attachment_id: null, notes: '', source_version_id: 'dv-pop', reminded: false, created_at: nowUTC() },
    { id: 'ex-2', routine_id: 'r-2', due_date: addDays(TODAY, 3), completed_at: null, executed_by: null, status: 'pending', result: null, form_submission_id: null, evidence_attachment_id: null, notes: '', source_version_id: 'dv-pop', reminded: false, created_at: nowUTC() },
    { id: 'ex-3', routine_id: 'r-1', due_date: addDays(TODAY, -2), completed_at: null, executed_by: null, status: 'overdue', result: null, form_submission_id: null, evidence_attachment_id: null, notes: '', source_version_id: 'dv-pop', reminded: false, created_at: nowUTC() },
    { id: 'ex-leg-done', routine_id: 'r-1', due_date: addDays(TODAY, -10), completed_at: '2026-01-02T12:00:00Z', completed_date: '2026-01-02', executed_by: 'u-rt', status: 'done', form_submission_id: null, evidence_attachment_id: null, notes: '', source_version_id: 'dv-pop', reminded: false, created_at: '2026-01-01T10:00:00Z' },
    { id: 'ex-leg-skip', routine_id: 'r-2', due_date: addDays(TODAY, -9), completed_at: null, executed_by: null, status: 'skipped', form_submission_id: null, evidence_attachment_id: null, notes: 'Feriado — não aplicável', source_version_id: 'dv-pop', reminded: false, created_at: '2026-01-01T10:00:00Z' }
  ];
  return st;
}
function reset() {
  api.DB.state = baseState(); api.DB._inTx = false; persisted = null; sigSeq = 0;
  api.DB.persist = async () => { persisted = JSON.stringify(api.DB.state); }; api.DB.save = async () => { await api.DB.persist(); };
  asUser('u-rt');
}
const S = () => api.DB.state;
const E = (id) => S().routine_executions.find((e) => e.id === id);
const sigs = () => S().electronic_signatures;
/* Simula a assinatura eletrônica que requestSignature registra antes de completeExecution. */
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
const rejectsWith = async (p, re, code) => {
  let err = null; try { await p; } catch (e) { err = e; }
  assert.ok(err, `deveria falhar com ${re || ''} (${code == null ? 'qualquer código' : code})`);
  const match = (!re || re.test(err.message || '')) && (code == null || err.code === code);
  assert.ok(match, `erro diferente do esperado: code=${err.code} (esperado ${code}); mensagem="${String(err.message).slice(0, 300)}" (esperado ${re})`);
};
const auditsFor = (id) => S().audit_logs.filter((l) => l.entity_name === 'routine_executions' && l.entity_id === id);

/* ---------- 1. Concluída SEM evidência (RT) ---------- */
await check('Concluir sem evidência: RT conclui rotina sem anexo (evidência opcional) e registra responsável/data/hora/assinatura', async () => {
  const sig = sign('ex-1');
  const out = await api.completeExecution(E('ex-1'), { result: 'done', notes: 'Conferida a temperatura: 22 °C', signature_id: sig.id, index_evidence: false, evidence: null });
  const e = E('ex-1');
  assert.equal(out.status, 'done'); assert.equal(e.status, 'done'); assert.equal(e.result, 'done');
  assert.equal(e.completed_date, TODAY); assert.notEqual(e.completed_at, null); assert.equal(e.recorded_at, e.completed_at);
  assert.equal(e.executed_by, 'u-rt'); assert.equal(e.signature_id, sig.id);
  assert.equal(e.notes, 'Conferida a temperatura: 22 °C'); assert.equal(e.evidence_attachment_id, null);
  assert.equal(e.evidence_indexed, false); assert.equal(e.evidence_required, false, 'evidência nunca é obrigatória por padrão');
  assert.equal(S().attachments.length, 0, 'nenhum anexo criado quando não indexa');
  assert.equal(api.routineResultOf(e), 'done'); assert.match(api.routineResultBadge(e), /Concluída/);
  const a = auditsFor('ex-1'); const sub = a.find((l) => l.action === 'submit'); const es = a.find((l) => l.action === 'esign');
  assert.ok(sub, 'auditoria submit'); assert.match(sub.reason, /Concluída/); assert.match(sub.reason, /sem anexo \(evidência dispensada pelo responsável\)/);
  assert.deepEqual(JSON.parse(sub.after_json), { status: 'done', result: 'done', evidence: null, evidence_indexed: false, signature_id: sig.id, notes: 'Conferida a temperatura: 22 °C' });
  assert.ok(es && /Assinatura do responsável — Concluída/.test(es.reason));
  assert.match(persisted, /"result":"done"/); assert.match(persisted, /"signature_id":"sig-1"/);
  assert.equal(S().routine_executions.filter((x) => ['pending', 'overdue'].includes(x.status)).length, 2, 'indicador de pendentes/atrasadas diminui');
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: sign('ex-1').id }), /já foi registrada/i, 409);
});

/* ---------- 2. Concluída COM evidência (indexar Sim) ---------- */
await check('Concluir com evidência: indexar "Sim" anexa o arquivo, vincula à rotina e ao RQ associado e registra a impressão no histórico', async () => {
  const sig = sign('ex-1');
  await api.completeExecution(E('ex-1'), { result: 'done', notes: 'Registro digital arquivado', signature_id: sig.id, index_evidence: true, evidence: { file_id: 'file-evi-1', name: 'registro_termometro.pdf', size: 2048, type: 'application/pdf' } });
  const e = E('ex-1');
  assert.equal(e.status, 'done'); assert.equal(e.result, 'done'); assert.equal(e.evidence_attachment_id, 'file-evi-1'); assert.equal(e.evidence_indexed, true); assert.equal(e.evidence_name, 'registro_termometro.pdf');
  assert.equal(S().attachments.length, 1); const att = S().attachments[0];
  assert.equal(att.entity, 'routine_executions'); assert.equal(att.entity_id, 'ex-1'); assert.equal(att.file_id, 'file-evi-1'); assert.equal(att.name, 'registro_termometro.pdf'); assert.equal(att.size, 2048); assert.equal(att.type, 'application/pdf');
  assert.equal(att.signature_id, sig.id); assert.equal(att.uploaded_by, 'u-rt'); assert.equal(att.kind, 'routine_evidence'); assert.equal(att.routine_id, 'r-1'); assert.deepEqual(att.rq_codes, ['RQ-010']); assert.equal(att.result, 'done');
  const sub = auditsFor('ex-1').find((l) => l.action === 'submit'); assert.match(sub.reason, /com evidência indexada/); assert.equal(JSON.parse(sub.after_json).evidence, 'registro_termometro.pdf');
  // nova tentativa não duplica o anexo nem altera o registro
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: sign('ex-1').id, index_evidence: true, evidence: { file_id: 'file-evi-1', name: 'registro_termometro.pdf' } }), /já foi registrada/i, 409);
  assert.equal(S().attachments.length, 1);
});

/* ---------- 3. Indexar "Sim" sem arquivo bloqueia ---------- */
await check('Indexar "Sim" sem arquivo é bloqueado (422) e a ocorrência permanece pendente', async () => {
  const before = S().audit_logs.length; const sig = sign('ex-1');
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', notes: 'sem arquivo', signature_id: sig.id, index_evidence: true }), /anexe o arquivo .*ou responda "Não"/i, 422);
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'partial', signature_id: sig.id, index_evidence: 'sim', evidence: {} }), /anexe o arquivo/i, 422);
  assert.equal(E('ex-1').status, 'pending'); assert.equal(E('ex-1').result, null); assert.equal(S().attachments.length, 0); assert.equal(S().audit_logs.length, before);
});

/* ---------- 4. Concluída parcialmente ---------- */
await check('Concluída parcialmente: salva pendência/observação (opcional), responsável e assinatura; status concluído com resultado parcial', async () => {
  const sig = sign('ex-1');
  await api.completeExecution(E('ex-1'), { result: 'partial', notes: 'Aguardando peça de reposição do termômetro', signature_id: sig.id });
  const e = E('ex-1');
  assert.equal(e.status, 'done'); assert.equal(e.result, 'partial'); assert.equal(e.notes, 'Aguardando peça de reposição do termômetro'); assert.equal(e.pending_reason, 'Aguardando peça de reposição do termômetro'); assert.equal(e.result_reason, 'Aguardando peça de reposição do termômetro');
  assert.equal(e.executed_by, 'u-rt'); assert.equal(e.signature_id, sig.id); assert.equal(e.evidence_attachment_id, null); assert.equal(e.evidence_indexed, false);
  assert.equal(api.routineResultOf(e), 'partial'); assert.match(api.routineResultBadge(e), /Concluída parcialmente/); assert.match(api.routineResultBadge(e), /badge amber/);
  assert.match(auditsFor('ex-1').find((l) => l.action === 'submit').reason, /Concluída parcialmente/);
  // parcial sem observação também é permitida
  const sig2 = sign('ex-2');
  await api.completeExecution(E('ex-2'), { result: 'partial', signature_id: sig2.id });
  const e2 = E('ex-2'); assert.equal(e2.status, 'done'); assert.equal(e2.result, 'partial'); assert.equal(e2.notes, ''); assert.equal(e2.pending_reason, '');
});

/* ---------- 5. Não concluída sem motivo bloqueia ---------- */
await check('Não concluída: sem motivo (vazio, espaços ou <3 caracteres) é bloqueada sem assinar, sem alterar a ocorrência e sem auditoria', async () => {
  const before = S().audit_logs.length; const sig = sign('ex-1');
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'not_done', signature_id: sig.id }), /motivo da não conclusão/i, 422);
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'not_done', notes: '    ', signature_id: sig.id }), /motivo da não conclusão/i, 422);
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'not_done', reason: 'na', notes: 'na', signature_id: sig.id }), /motivo da não conclusão/i, 422);
  const e = E('ex-1'); assert.equal(e.status, 'pending'); assert.equal(e.result, null); assert.equal(e.completed_at, null); assert.equal(e.notes, ''); assert.equal(S().audit_logs.length, before); assert.equal(S().routine_executions.filter((x) => x.status === 'not_done').length, 0);
});

/* ---------- 6. Não concluída com motivo salva ---------- */
await check('Não concluída com motivo: salva motivo, responsável, data/hora e assinatura; notifica RT/GQ e não altera as demais ocorrências', async () => {
  const sig = sign('ex-1'); const reason = 'Equipamento OV.001 em manutenção corretiva — leitura inviável neste turno';
  await api.completeExecution(E('ex-1'), { result: 'not_done', notes: '  ' + reason + '  ', signature_id: sig.id });
  const e = E('ex-1');
  assert.equal(e.status, 'not_done'); assert.equal(e.result, 'not_done'); assert.equal(e.notes, reason); assert.equal(e.result_reason, reason); assert.equal(e.executed_by, 'u-rt'); assert.equal(e.signature_id, sig.id); assert.notEqual(e.completed_at, null); assert.equal(e.completed_date, TODAY);
  assert.equal(e.evidence_attachment_id, null); assert.equal(e.evidence_indexed, false); assert.equal(S().attachments.length, 0);
  assert.equal(api.routineResultOf(e), 'not_done'); assert.match(api.routineResultBadge(e), /Não concluída/); assert.match(api.routineResultBadge(e), /badge red/); assert.equal(api.STATUS_LABEL.not_done, 'Não concluída');
  const sub = auditsFor('ex-1').find((l) => l.action === 'submit'); assert.match(sub.reason, /Não concluída/); assert.match(sub.reason, /Motivo: Equipamento OV\.001/); assert.equal(JSON.parse(sub.after_json).result, 'not_done');
  const notif = S().notifications.filter((n) => n.title === 'Rotina não concluída');
  assert.equal(notif.length, 2, 'RT e GQ notificados'); assert.ok(notif.some((n) => n.user_id === 'u-rt') && notif.some((n) => n.user_id === 'u-gq')); assert.match(notif[0].body, /Equipamento OV\.001/);
  assert.ok(S().email_outbox.some((m) => m.subject === 'Rotina não concluída'));
  assert.equal(E('ex-2').status, 'pending'); assert.equal(E('ex-3').status, 'overdue', 'demais ocorrências intactas');
  assert.equal(S().routine_executions.filter((x) => x.status === 'not_done').length, 1); assert.match(persisted, /"status":"not_done"/); assert.match(persisted, /"result_reason":"Equipamento OV\.001/);
  // histórico append-only: não pode ser re-registrada
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: sign('ex-1').id }), /já foi registrada \(Não concluída\)/i, 409);
  await rejectsWith(api.skipExecution(E('ex-1'), 'tentativa de ignorar depois'), /já foi registrada/i, 409);
  assert.equal(E('ex-1').status, 'not_done'); assert.equal(E('ex-1').notes, reason);
});

/* ---------- 7. Assinatura obrigatória e do próprio usuário ---------- */
await check('Assinatura eletrônica: obrigatória, da própria ocorrência e do usuário autenticado; inválida bloqueia sem alterar a ocorrência', async () => {
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', notes: 'sem assinatura' }), /assinatura eletrônica obrigatória/i, 422);
  const other = sign('ex-2');
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: other.id }), /assinatura eletrônica obrigatória/i, 422);
  const mine = sign('ex-1'); asUser('u-gq');
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: mine.id }), /assinatura deve ser do usuário autenticado/i, 422);
  assert.equal(E('ex-1').status, 'pending'); assert.equal(E('ex-1').result, null);
  asUser('u-rt');
  await api.completeExecution(E('ex-1'), { result: 'done', notes: 'ok', signature_id: mine.id });
  assert.equal(E('ex-1').status, 'done'); assert.equal(E('ex-1').signature_id, mine.id);
});

/* ---------- 8. Permissões ---------- */
await check('Permissões: RT, GQ, Líder e Operador registram com assinatura própria; Diretoria e Auditor (temporário) são bloqueados (403)', async () => {
  for (const uid of ['u-gq', 'u-lid', 'u-op']) {
    asUser(uid); const s = sign('ex-1', uid);
    await api.completeExecution(E('ex-1'), { result: 'done', notes: 'feito por ' + uid, signature_id: s.id });
    assert.equal(E('ex-1').status, 'done'); assert.equal(E('ex-1').executed_by, uid); assert.equal(E('ex-1').signature_id, s.id);
    reset();
  }
  asUser('u-dir'); const sd = sign('ex-1', 'u-dir'); const before = E('ex-1').status;
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: sd.id }), /Acesso negado \(403\).*agenda/i, 403);
  assert.equal(E('ex-1').status, before);
  asTempAuditor();
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: sign('ex-1').id }), /Acesso negado \(403\)/i, 403);
  await rejectsWith(api.skipExecution(E('ex-1'), 'justificativa qualquer'), /Acesso negado \(403\)/i, 403);
  assert.equal(E('ex-1').status, 'pending');
  // sem sessão → perfil — não tem permissão (403)
  api.Auth.session = null;
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'done', signature_id: sign('ex-1').id }), /Acesso negado \(403\)/i, 403);
});

/* ---------- 9. Ignorar / não aplicável ---------- */
await check('Não aplicável / ignorada: justificativa ≥5 caracteres, sem assinatura, com responsável/data/hora; compatível com "Ignorar com justificativa"', async () => {
  const before = E('ex-1').status;
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'skipped', notes: 'cur' }), /justificativa.*mínimo 5 caracteres/i, 422);
  await rejectsWith(api.skipExecution(E('ex-2'), '  '), /justificativa.*mínimo 5 caracteres/i, 422);
  assert.equal(E('ex-1').status, before); assert.equal(E('ex-2').status, 'pending');
  await api.completeExecution(E('ex-1'), { result: 'skipped', notes: 'Não se aplica: sala interditada para reforma' });
  const e = E('ex-1'); assert.equal(e.status, 'skipped'); assert.equal(e.result, 'skipped'); assert.equal(e.notes, 'Não se aplica: sala interditada para reforma'); assert.equal(e.result_reason, e.notes); assert.equal(e.executed_by, 'u-rt'); assert.equal(e.signature_id, null); assert.notEqual(e.recorded_at, null); assert.equal(e.evidence_indexed, false);
  assert.equal(api.routineResultOf(e), 'skipped'); assert.match(api.routineResultBadge(e), /Ignorada \/ não aplicável/);
  assert.match(auditsFor('ex-1').find((l) => l.action === 'status').reason, /ignorada\/não aplicável/i);
  await api.skipExecution(E('ex-2'), 'Equipamento desativado — rotina não aplicável neste período');
  const e2 = E('ex-2'); assert.equal(e2.status, 'skipped'); assert.equal(e2.result, 'skipped'); assert.equal(e2.executed_by, 'u-rt'); assert.equal(e2.signature_id, null); assert.match(e2.notes, /Equipamento desativado/);
  await rejectsWith(api.skipExecution(E('ex-2'), 'outra tentativa longa'), /já foi registrada/i, 409);
});

/* ---------- 10. Compatibilidade com ocorrências legadas ---------- */
await check('Compatibilidade: ocorrências legadas (done/skipped sem campo result) são reconhecidas; status inválido e situação não pendente são tratados', async () => {
  assert.equal(api.routineResultOf(E('ex-leg-done')), 'done'); assert.equal(api.routineResultOf(E('ex-leg-skip')), 'skipped'); assert.equal(api.routineResultOf(E('ex-1')), null); assert.equal(api.routineResultOf(null), null);
  assert.match(api.routineResultBadge(E('ex-leg-done')), /Concluída/); assert.match(api.routineResultBadge(E('ex-leg-skip')), /Ignorada \/ não aplicável/); assert.match(api.routineResultBadge(E('ex-3')), /Atrasado/); assert.match(api.routineResultBadge(E('ex-1')), /Pendente/);
  assert.equal(api.STATUS_LABEL.not_done, 'Não concluída'); assert.equal(api.STATUS_COLOR.not_done, 'red'); assert.ok(api.STATUS_LABEL.done && api.STATUS_LABEL.skipped && api.STATUS_LABEL.overdue);
  await rejectsWith(api.completeExecution(E('ex-1'), { result: 'talvez', signature_id: sign('ex-1').id }), /Resultado da execução inválido/i, 400);
  await rejectsWith(api.completeExecution(E('ex-leg-done'), { result: 'done', signature_id: sign('ex-leg-done').id }), /já foi registrada/i, 409);
  await rejectsWith(api.completeExecution(E('ex-leg-skip'), { result: 'done', signature_id: sign('ex-leg-skip').id }), /já foi registrada/i, 409);
  await rejectsWith(api.completeExecution(null, { result: 'done' }), /não informada/i, null);
});

/* ---------- 11. RQ associado (afterSignEffects) ---------- */
await check('RQ associado: assinar o RQ conclui a ocorrência como "Concluída" sem exigir anexo, vincula o RQ e não sobrescreve ocorrência já registrada', async () => {
  S().routine_executions.push({ id: 'ex-tpl', routine_id: 'r-2', due_date: addDays(TODAY, 4), completed_at: null, executed_by: null, status: 'pending', result: null, form_submission_id: null, evidence_attachment_id: null, notes: '', source_version_id: 'dv-pop', reminded: false, created_at: nowUTC() });
  const tpl = S().form_templates[0]; assert.equal(tpl.id, 'tpl-rq');
  const sub = { id: 'sub-rq-1', form_template_id: 'tpl-rq', template_version: 1, submitted_by: 'u-rt', data_json: { date: TODAY }, status: 'signed', signature_id: 'sig-sub-rq', routine_execution_id: 'ex-tpl', event_occurrence_id: null, created_at: nowUTC() };
  S().form_submissions.push(sub);
  const before = S().audit_logs.length;
  const alerts = await api.afterSignEffects(sub, tpl);
  assert.ok(Array.isArray(alerts) || alerts === undefined);
  const e = E('ex-tpl');
  assert.equal(e.status, 'done'); assert.equal(e.result, 'done'); assert.equal(e.form_submission_id, 'sub-rq-1'); assert.equal(e.verified, true); assert.equal(e.signature_id, 'sig-sub-rq'); assert.equal(e.evidence_required, false); assert.equal(e.evidence_attachment_id, null); assert.equal(e.executed_by, 'u-rt'); assert.notEqual(e.completed_at, null);
  assert.equal(S().attachments.length, 0, 'RQ assinado não exige anexo extra');
  const subAudit = S().audit_logs.slice(before).find((l) => l.entity_name === 'routine_executions' && l.entity_id === 'ex-tpl');
  assert.match(subAudit.reason, /concluída com RQ assinado \(evidência opcional\)/);
  // ocorrência já registrada como Não concluída não é sobrescrita por um RQ assinado depois
  const sig = sign('ex-1'); await api.completeExecution(E('ex-1'), { result: 'not_done', notes: 'Não realizada por falta de insumo', signature_id: sig.id });
  const sub2 = { ...sub, id: 'sub-rq-2', signature_id: 'sig-sub-rq-2', routine_execution_id: 'ex-1', data_json: { date: TODAY } };
  S().form_submissions.push(sub2);
  const before2 = S().audit_logs.length; await api.afterSignEffects(sub2, tpl);
  const e1 = E('ex-1'); assert.equal(e1.status, 'not_done'); assert.equal(e1.result, 'not_done'); assert.equal(e1.notes, 'Não realizada por falta de insumo'); assert.equal(e1.form_submission_id, null); assert.equal(S().audit_logs.length, before2, 'nada é alterado');
});

/* ---------- 12. Agenda, recorrência e persistência ---------- */
await check('Agenda/recorrência: materializar não recria nem reverte ocorrências registradas (Concluída, parcial, Não concluída, Ignorada) e persiste o resultado', async () => {
  const sig = sign('ex-1'); await api.completeExecution(E('ex-1'), { result: 'done', signature_id: sig.id });
  const sig2 = sign('ex-2'); await api.completeExecution(E('ex-2'), { result: 'partial', notes: 'Pendente etapa 2', signature_id: sig2.id });
  const sig3 = sign('ex-3'); await api.completeExecution(E('ex-3'), { result: 'not_done', notes: 'Máquina parada para manutenção corretiva', signature_id: sig3.id });
  const count = S().routine_executions.length;
  const eng = api.materializeRoutines(S(), 0); // horizonte só até hoje: não deve duplicar nem recriar as ocorrências já existentes
  const same = (id) => S().routine_executions.filter((x) => x.routine_id === E(id).routine_id && x.due_date === E(id).due_date);
  for (const id of ['ex-1', 'ex-2', 'ex-3']) assert.equal(same(id).length, 1, 'sem duplicata para ' + id);
  assert.equal(E('ex-1').status, 'done'); assert.equal(E('ex-2').status, 'done'); assert.equal(E('ex-2').result, 'partial'); assert.equal(E('ex-3').status, 'not_done'); assert.equal(E('ex-3').result, 'not_done');
  assert.equal(eng.created, S().routine_executions.length - count, 'apenas datas novas são criadas, sem duplicar as registradas');
  assert.ok(eng.created > 0); assert.ok(S().routine_executions.length > count);
  // as ocorrências recém-criadas para as datas futuras ficam pendentes, mas as registradas não mudam
  const fresh = S().routine_executions.filter((x) => x.status === 'pending');
  assert.ok(fresh.every((x) => !['ex-1', 'ex-2', 'ex-3'].includes(x.id) && x.due_date >= TODAY));
  assert.equal(S().routine_executions.filter((x) => ['ex-1', 'ex-2', 'ex-3'].includes(x.id) && ['pending', 'overdue'].includes(x.status)).length, 0);
  const restored = JSON.parse(persisted); const r3 = restored.routine_executions.find((x) => x.id === 'ex-3');
  assert.equal(r3.status, 'not_done'); assert.equal(r3.result, 'not_done'); assert.equal(r3.result_reason, 'Máquina parada para manutenção corretiva'); assert.equal(r3.executed_by, 'u-rt'); assert.equal(r3.signature_id, sig3.id); assert.notEqual(r3.completed_at, null);
  // histórico (auditoria) preservado no estado persistido
  assert.ok(restored.audit_logs.filter((l) => l.entity_name === 'routine_executions' && l.entity_id === 'ex-3' && l.action === 'submit').length === 1);
  // rollback em erro dentro da transação mantém o estado íntegro
  const snap = persisted; await rejectsWith(api.completeExecution(E('ex-leg-done'), { result: 'done', signature_id: sign('ex-leg-done').id }), /já foi registrada/i, 409);
  assert.equal(E('ex-leg-done').status, 'done'); assert.equal(persisted, snap, 'persistência não muda em erro');
});

/* ---------- 13. Verificações estáticas (UI/CSS/domínio/documentação) ---------- */
const agenda = src('page_agenda.js'); const css = src('style.css').replace(/\r\n/g, '\n'); const domain = src('domain.js'); const core = src('core.js'); const form = src('page_formularios.js'); const ui = src('ui.js');
function staticCheck(name, fn) { try { fn(); ok++; console.log('OK  ' + name); } catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); } }
const has = (hay, needle, msg) => { if (!hay.includes(needle)) throw new Error((msg || 'trecho ausente') + ': ' + String(needle).slice(0, 100)); };
const not = (hay, needle, msg) => { if (hay.includes(needle)) throw new Error((msg || 'trecho inesperado') + ': ' + String(needle).slice(0, 100)); };

staticCheck('UI (modal Executar rotina): pergunta o resultado, evidência Sim/Não (padrão Não) e motivo obrigatório; sem exigência de anexo', () => {
  for (const k of ['exec-result-card', 'id="exec-res-opts"', 'name="exec-result" value="done"', 'name="exec-result" value="partial"', 'name="exec-result" value="not_done"', 'name="exec-result" value="skipped"', 'A rotina foi realizada? Qual o resultado?', 'Concluída parcialmente', 'Não concluída', 'Não aplicável / ignorada',
    'Precisa indexar registro/evidência?', 'anexo não é obrigatório', 'name="exec-ev" value="nao" checked', 'name="exec-ev" value="sim"', 'id="ev-upload" class="card tight mt8" hidden', 'id="ev-file"', 'id="ev-notes"', 'id="ev-err"', 'exec-sign-hint', 'data-view="${e.id}"', 'Ver histórico']) has(agenda, k);
  for (const k of ['Motivo da não conclusão *', 'Informe o motivo da não conclusão (obrigatório, mínimo 3 caracteres).', 'O que ficou pendente / observações (opcional)', 'Observações (opcional)', 'Você escolheu indexar um registro/evidência: anexe o arquivo (PDF ou foto) ou marque "Não".', 'Selecione o resultado da rotina', 'ESIGN_MEANINGS.sign_routine', 'await completeExecution(exec, {', 'await skipExecution(exec,', "fileStore.put(fileId, f)", 'upload.hidden = !isIndexing()']) has(agenda, k);
  not(agenda, 'Anexe a evidência (PDF ou foto) antes de concluir', 'mensagem antiga de exigência de evidência reapareceu');
  not(agenda, 'Anexar evidência assinada', 'texto antigo de evidência obrigatória reapareceu');
  not(agenda, 'Concluir com assinatura', 'botão antigo de concluir com assinatura reapareceu');
  has(agenda, 'Registro digital (RQ) — opcional'); has(agenda, 'Preencher o RQ não é obrigatório'); has(agenda, '?exec=${exec.id}');
  has(agenda, 'Ver histórico'); has(agenda, 'Histórico da rotina'); has(agenda, 'Resultado registrado:'); has(agenda, 'data-dl-att'); has(agenda, 'Evidência / registro'); has(agenda, 'Não indexada (evidência opcional — dispensada pelo responsável)');
  has(agenda, "['pending', 'overdue', 'done', 'not_done', 'skipped']"); has(agenda, "not_done: { label: 'Não concluídas'"); has(agenda, 'routineResultBadge(e)');
  has(agenda, "const NOTE_META"); has(agenda, "skipped: { label: 'Justificativa (obrigatória — mín. 5 caracteres) *'");
});
staticCheck('Domínio/UI: ROUTINE_RESULT, função pura, rótulos globais e significado de assinatura da rotina', () => {
  for (const k of ["done: { label: 'Concluída', color: 'green'", "partial: { label: 'Concluída parcialmente', color: 'amber'", "not_done: { label: 'Não concluída', color: 'red'", "skipped: { label: 'Ignorada / não aplicável', color: 'gray'", 'function routineResultOf(exec)', 'function routineResultBadge(exec)', 'async function skipExecution(exec, why)', 'async function completeExecution(exec, payload = {})', "if (result === 'not_done' && reason.length < 3)", "informe o motivo da não conclusão".replace('informe', 'Informe'), 'Assinatura eletrônica obrigatória para registrar o resultado da rotina.', 'evidência dispensada pelo responsável', "result === 'not_done' ? 'not_done' : 'done'", 'kind: \'routine_evidence\'', "notify(usersWithRole('RT', 'GQ')"]) has(domain, k);
  has(core, 'sign_routine:'); has(core, 'evidência anexada é opcional');
  has(ui, "not_done: 'Não concluída'"); has(ui, "not_done: 'red'");
});
staticCheck('CSS: cartões de resultado (2 colunas → 1 coluna ≤640 px), rádio sem forçar 44 px e alvo mínimo 44 px', () => {
  has(css, '.res-opts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}');
  has(css, '.res-opts.two{grid-template-columns:repeat(2,minmax(0,1fr))}');
  has(css, '.res-opt{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border:1.5px solid var(--line);border-radius:10px;background:var(--card);cursor:pointer;min-height:44px;margin:0}');
  has(css, '.res-opt.on{border-color:var(--primary);background:var(--primary-ll);box-shadow:0 0 0 1px var(--primary) inset}');
  has(css, '@media (max-width:640px), (max-device-width:640px){\n  .res-opts,.res-opts.two{grid-template-columns:1fr}\n  .res-opt{padding:12px}\n}');
});
staticCheck('RQ associado (afterSignEffects): marca resultado "done" sem exigir anexo e só conclui ocorrências pendentes/atrasadas', () => {
  has(form, "if (e && ['pending', 'overdue'].includes(e.status))");
  has(form, "e.status = 'done'; e.result = 'done'; e.result_reason = ''; e.evidence_required = false;");
  has(form, 'e.form_submission_id = sub.id; e.signature_id = e.signature_id || sub.signature_id || null; e.verified = true;');
  has(form, 'concluída com RQ assinado (evidência opcional)');
  not(form, "if (e && e.status !== 'done')", 'condição antiga permitiria sobrescrever ocorrência não concluída/ignorada');
});
staticCheck('Documentação: README (3.17), ASSUMPTIONS (G13) e plano de testes citam o fluxo de execução de rotinas e test_rotinas.mjs', () => {
  const readme = read('README.md'); const assump = read('ASSUMPTIONS.md'); const plano = read('tests/plano-testes.md');
  has(readme, '3.17'); has(readme, 'Executar rotina'); has(readme, 'resultado'); has(readme, 'test_rotinas.mjs'); has(readme, 'v2.6.1');
  has(assump, 'v2.6.1'); has(assump, 'G13'); has(assump, 'test_rotinas.mjs'); has(assump, 'evidência');
  has(plano, 'test_rotinas.mjs'); has(plano, 'v2.6.1'); has(plano, 'Não concluída');
});

console.log(`\n${ok} teste(s) OK, ${fails} falha(s).`);
if (fails) process.exit(1);
