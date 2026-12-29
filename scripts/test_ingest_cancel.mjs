#!/usr/bin/env node
/* Testes da exclusão lógica da fila de ingestão (RN-003 / CT-013), sem navegador.
   Cobre: cancelamento de jobs não ativados, auditoria, preservação de itens/tokens,
   bloqueio de jobs aprovados, RBAC, fila sem duplicatas, reenvio do mesmo hash e
   cancelamento durante processamento (IA em andamento). */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const api = new Function(
  src('core.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + `
; return { DB, Auth, S, defaultSettings, AppError, uid, nowUTC, by, PERM, monthlyUsage, INGESTION_SCHEMA, AIProviderAdapter, Bus, fileStore,
  validateUpload, createUploads, runJob, reprocessJob, activateJob, cancelIngestion, ingestionQueue, uploadIsLive, uploadJobsOf, latestLiveJobOf, jobItems, CANCELLABLE_JOB_STATUS };`
)();

/* ---------- stubs de ambiente (sem DOM/IndexedDB) ---------- */
const toasts = []; const files = new Map(); let aiCalls = 0; let extractCalls = 0;
let extractImpl = async () => ({ blocks: [{ type: 'paragraph', id: 'p1', page: 1, text: 'POP-001 Procedimento de teste. Limpar a bancada todos os dias.' }], pages: 1 });
let aiImpl = async () => ({ out: cannedOut('POP-001'), usage: { input_tokens: 1200, output_tokens: 300 }, provider: 'local', model: 'local-rules', masked: [], attempts: 1 });
globalThis.extractContent = async (file, limits) => { extractCalls++; return extractImpl(file, limits); };
globalThis.detectMime = (u8, name) => (/\.docx$/i.test(name) ? 'docx' : /\.pdf$/i.test(name) ? 'pdf' : 'png');
globalThis.sniffOffice = async () => 'docx';
globalThis.toast = (msg, type) => { toasts.push({ msg, type }); };

const USERS = [
  { id: 'u-rt', email: 'rt@t', full_name: 'Alisson RT', role: 'RT', role_name: 'RT', is_active: true, department: 'Qualidade' },
  { id: 'u-dir', email: 'dir@t', full_name: 'Kessia Diretoria', role: 'DIRETORIA', role_name: 'Diretoria', is_active: true, department: 'Diretoria' },
  { id: 'u-gq', email: 'gq@t', full_name: 'Ana GQ', role: 'GQ', role_name: 'GQ', is_active: true, department: 'Qualidade' },
  { id: 'u-op', email: 'op@t', full_name: 'João Operador', role: 'OPERADOR', role_name: 'Operador', is_active: true, department: 'Produção' },
  { id: 'u-aud', email: 'aud@t', full_name: 'Auditor Externo', role: 'AUDITOR', role_name: 'Auditor', is_active: true, department: '—' }
];
const asUser = (id) => { api.Auth.session = { user_id: id }; };

function cannedOut(code = 'POP-001') {
  const a = { block_id: 'p1', excerpt: code + ' Procedimento de teste', page: 1 };
  return {
    document_metadata: { code, doc_type: code.split('-')[0], title: 'Procedimento de teste', revision: 'R01', issue_date: '2026-01-10', expiry_date: null, applicable_areas: ['Qualidade'], responsible_roles: ['RT'], revision_history: [], confidence: 0.92, source_anchor: a },
    routines: [{ title: 'Limpeza diária', frequency_type: 'daily', interval_days: 1, responsible_role: 'Operador', target_department: 'Produção', related_rq_codes: [], exact_rule: 'Limpar a bancada todos os dias antes do turno.', start_at: null, confidence: 0.9, source_anchor: a }],
    event_triggers: [], form_template: null, equipment_plans: [], cross_references: [], training_targets: [], kpis: []
  };
}
const mkFile = (name, content) => new File([new TextEncoder().encode(content)], name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, what = 'condição', timeout = 3000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > timeout) throw new Error('timeout aguardando: ' + what); await sleep(5); }
}
const jobOf = (id) => api.by(api.DB.state.extraction_jobs, id);
const uploadOf = (job) => api.by(api.DB.state.document_uploads, job.upload_id);
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };

function reset() {
  const st = api.DB.empty(); st.settings = api.defaultSettings(); st.users = USERS.map((u) => ({ ...u }));
  api.DB.state = st; api.DB._inTx = false; api.DB.persist = async () => {}; api.DB.save = async () => {};
  api.Auth.session = { user_id: 'u-rt' };
  toasts.length = 0; files.clear(); aiCalls = 0; extractCalls = 0;
  extractImpl = async () => ({ blocks: [{ type: 'paragraph', id: 'p1', page: 1, text: 'POP-001 Procedimento de teste. Limpar a bancada todos os dias.' }], pages: 1 });
  aiImpl = async () => ({ out: cannedOut('POP-001'), usage: { input_tokens: 1200, output_tokens: 300 }, provider: 'local', model: 'local-rules', masked: [], attempts: 1 });
}
api.fileStore.put = async (id, f) => { files.set(id, f); };
api.fileStore.get = async (id) => files.get(id);
api.AIProviderAdapter.run = async (blocks, prog) => { aiCalls++; return aiImpl(blocks, prog); };

let ok = 0; let fails = 0;
async function check(name, fn) {
  reset();
  try { await fn(); ok++; console.log('OK  ' + name); }
  catch (e) { fails++; console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e)); if (e && e.stack) console.log(String(e.stack).split('\n').slice(1, 4).join('\n')); }
}
async function uploadAndWait(name = 'POP-001.docx', content = 'conteudo-A') {
  const created = await api.createUploads([mkFile(name, content)]);
  assert.equal(created.length, 1, 'deveria criar 1 job');
  const job = jobOf(created[0].id);
  await waitFor(() => job.status === 'ready_review' || job.status === 'failed', 'job ficar pronto');
  assert.equal(job.status, 'ready_review', 'job deveria ficar ready_review: ' + job.error_message);
  return job;
}
async function reprocessAndWait(job, version) {
  const nj = await api.reprocessJob(job);
  const got = api.DB.state.extraction_jobs.find((j) => j.upload_id === job.upload_id && j.job_version === version);
  assert.ok(got, 'nova versão do job deveria existir');
  await waitFor(() => got.status === 'ready_review' || got.status === 'failed', 'reprocessamento ficar pronto');
  assert.equal(got.status, 'ready_review', 'job reprocessado deveria ficar ready_review: ' + got.error_message);
  return got;
}

/* ---------- 1. criação, fila e bloqueio de duplicidade ---------- */
await check('envio novo entra na fila (uma linha), gera itens e contabiliza tokens', async () => {
  const job = await uploadAndWait();
  const up = uploadOf(job);
  assert.equal(up.upload_status, 'ready_review');
  assert.equal(api.ingestionQueue().length, 1);
  assert.equal(api.ingestionQueue()[0].current.id, job.id);
  assert.equal(api.ingestionQueue()[0].older.length, 0);
  assert.equal(api.DB.state.extracted_items.length, 2, 'metadados + rotina');
  assert.equal(api.DB.state.ai_usage.length, 1);
  assert.equal(api.monthlyUsage().tokens, 1500);
  assert.equal(api.uploadIsLive(up), true);
});

await check('duplicidade por SHA-256 bloqueia o mesmo arquivo enquanto o envio está vivo', async () => {
  const job = await uploadAndWait();
  const dup = await api.createUploads([mkFile('POP-001.docx', 'conteudo-A')]);
  assert.equal(dup.length, 0);
  assert.equal(api.DB.state.document_uploads.length, 1);
  assert.ok(toasts.some((t) => t.type === 'warn' && /já foi enviado/.test(t.msg)), 'deveria avisar duplicidade');
  const rejected = api.DB.state.audit_logs.filter((l) => l.action === 'ingest.rejected');
  assert.equal(rejected.length, 1, 'rejeição por duplicidade deve entrar na trilha: ' + JSON.stringify(api.DB.state.audit_logs.map((l) => l.action)));
  assert.match(rejected[0].after_json, /já foi enviado/);
  await assert.rejects(() => api.validateUpload(mkFile('POP-001.docx', 'conteudo-A'), 1), (e) => e.code === 409 && /já foi enviado/.test(e.message));
  assert.equal(job.status, 'ready_review');
  void api.by;
});

/* ---------- 2. RBAC ---------- */
await check('somente RT (A em Ingestão) exclui; GQ, Operador, Auditor e Diretoria recebem 403 com trilha', async () => {
  const job = await uploadAndWait();
  for (const uid of ['u-dir', 'u-gq', 'u-op', 'u-aud']) {
    asUser(uid);
    await assert.rejects(() => api.cancelIngestion(job.id, 'tentativa'), (e) => e.code === 403, 'perfil ' + uid + ' deveria receber 403');
  }
  assert.equal(job.status, 'ready_review');
  assert.equal(uploadOf(job).upload_status, 'ready_review');
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'cancel').length, 0);
  assert.ok(api.DB.state.audit_logs.filter((l) => l.action === 'access.denied').length >= 4, 'cada negativa gera trilha');
  assert.equal(api.DB.state.extraction_jobs.filter((j) => j.status === 'cancelled').length, 0);
});

/* ---------- 3. exclusão lógica de ready_review ---------- */
await check('RT exclui envio ready_review: some da fila, vira cancelled e preserva itens, tokens e auditoria', async () => {
  const job = await uploadAndWait();
  const up = uploadOf(job);
  const res = await api.cancelIngestion(job.id, '  arquivo enviado por engano  ');
  assert.equal(res.uploadCancelled, true);
  assert.deepEqual(res.jobs, [job.id]);
  assert.equal(res.filename, 'POP-001.docx');
  assert.equal(job.status, 'cancelled');
  assert.equal(job.step, 'Excluído da fila');
  assert.equal(job.cancel_reason, 'arquivo enviado por engano');
  assert.equal(job.cancelled_by, 'u-rt');
  assert.ok(job.cancelled_at);
  assert.equal(up.upload_status, 'cancelled');
  assert.equal(up.cancelled_by, 'u-rt');
  assert.equal(up.cancel_reason, 'arquivo enviado por engano');
  assert.ok(up.cancelled_at);
  // nada foi removido fisicamente
  assert.equal(api.DB.state.extraction_jobs.length, 1);
  assert.equal(api.DB.state.document_uploads.length, 1);
  assert.equal(api.DB.state.extracted_items.length, 2, 'itens extraídos preservados');
  assert.equal(api.DB.state.ai_usage.length, 1, 'consumo preservado');
  assert.equal(api.monthlyUsage().tokens, 1500, 'tokens continuam contabilizados');
  // auditoria
  const cancels = api.DB.state.audit_logs.filter((l) => l.action === 'cancel');
  assert.equal(cancels.length, 2, 'um evento para o job e um para o upload');
  const cj = cancels.find((l) => l.entity_name === 'extraction_jobs');
  const cu = cancels.find((l) => l.entity_name === 'document_uploads');
  assert.equal(cj.entity_id, job.id); assert.equal(cj.actor_name, 'Alisson RT'); assert.equal(cj.actor_role, 'RT');
  assert.deepEqual(JSON.parse(cj.before_json), { status: 'ready_review' });
  assert.equal(JSON.parse(cj.after_json).status, 'cancelled');
  assert.equal(JSON.parse(cj.after_json).reason, 'arquivo enviado por engano');
  assert.ok(/RN-003/.test(cj.reason || ''));
  assert.equal(cu.entity_id, up.id);
  assert.equal(JSON.parse(cu.after_json).upload_status, 'cancelled');
  // fila e estado vivo
  assert.equal(api.ingestionQueue().length, 0);
  assert.equal(api.uploadIsLive(up), false);
  assert.equal(api.latestLiveJobOf(up.id), null);
  // já cancelado não cancela de novo
  await assert.rejects(() => api.cancelIngestion(job.id, 'de novo'), (e) => e.code === 409 && /já foi excluído/.test(e.message));
  await assert.rejects(() => api.cancelIngestion('nao-existe', 'x'), (e) => e.code === 404);
});

await check('após excluir, o mesmo arquivo pode ser reenviado (hash ignorado); fila mostra só o novo envio', async () => {
  const job1 = await uploadAndWait();
  await api.cancelIngestion(job1.id, 'erro de envio');
  const created2 = await api.createUploads([mkFile('POP-001.docx', 'conteudo-A')]);
  assert.equal(created2.length, 1, 'reenvio deveria ser aceito');
  const job2 = jobOf(created2[0].id);
  await waitFor(() => job2.status === 'ready_review', 'segundo envio ficar pronto');
  assert.notEqual(job2.id, job1.id);
  assert.equal(api.DB.state.document_uploads.length, 2);
  assert.equal(uploadOf(job1).sha256_hash, uploadOf(job2).sha256_hash, 'mesmo arquivo, mesmo hash');
  assert.equal(uploadOf(job1).upload_status, 'cancelled');
  assert.equal(uploadOf(job2).upload_status, 'ready_review');
  const q = api.ingestionQueue();
  assert.equal(q.length, 1, 'fila não deve mostrar o envio cancelado');
  assert.equal(q[0].current.id, job2.id);
  assert.equal(q[0].older.length, 0, 'reenvio é um novo upload; o envio cancelado não aparece como versão anterior');
  assert.equal(api.DB.state.extraction_jobs.some((j) => j.id === job1.id && j.status === 'cancelled'), true, 'job cancelado permanece no histórico');
  // enquanto o novo está vivo, duplicidade volta a bloquear
  await assert.rejects(() => api.validateUpload(mkFile('POP-001.docx', 'conteudo-A'), 1), (e) => e.code === 409);
  // excluir o novo também libera de novo
  await api.cancelIngestion(job2.id, null);
  assert.equal(api.ingestionQueue().length, 0);
  assert.equal(api.uploadIsLive(uploadOf(job2)), false);
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'cancel').length, 4, '2 jobs + 2 uploads');
  const ok = await api.validateUpload(mkFile('POP-001.docx', 'conteudo-A'), 1);
  assert.match(ok.hash, /^[0-9a-f]{64}$/);
});

/* ---------- 4. failed / queued ---------- */
await check('envios failed e queued também podem ser excluídos da fila', async () => {
  const st = api.DB.state;
  st.document_uploads.push({ id: 'up-f', original_filename: 'falhou.pdf', upload_status: 'failed', sha256_hash: 'f'.repeat(64), created_at: api.nowUTC() });
  st.extraction_jobs.push({ id: 'job-f', upload_id: 'up-f', job_version: 1, status: 'failed', error_message: 'PDF corrompido', created_at: api.nowUTC() });
  st.document_uploads.push({ id: 'up-q', original_filename: 'fila.docx', upload_status: 'queued', sha256_hash: 'q'.repeat(64), created_at: api.nowUTC() });
  st.extraction_jobs.push({ id: 'job-q', upload_id: 'up-q', job_version: 1, status: 'queued', created_at: api.nowUTC() });
  assert.equal(api.ingestionQueue().length, 2);
  const r1 = await api.cancelIngestion('job-f', 'PDF corrompido');
  const r2 = await api.cancelIngestion('job-q');
  assert.equal(r1.uploadCancelled, true); assert.equal(r2.uploadCancelled, true);
  assert.equal(jobOf('job-f').status, 'cancelled'); assert.equal(jobOf('job-q').status, 'cancelled');
  assert.equal(api.by(st.document_uploads, 'up-f').upload_status, 'cancelled');
  assert.equal(api.by(st.document_uploads, 'up-q').upload_status, 'cancelled');
  assert.equal(api.ingestionQueue().length, 0);
  assert.equal(api.uploadIsLive(api.by(st.document_uploads, 'up-f')), false);
  assert.equal(st.audit_logs.filter((l) => l.action === 'cancel').length, 4);
  assert.equal(jobOf('job-q').cancel_reason, null);
});

/* ---------- 5. processamento em andamento ---------- */
await check('cancelar durante a IA em andamento: job não vira ready_review e tokens já gastos continuam no consumo', async () => {
  const gate = deferred();
  let started = null; const aiStarted = deferred();
  aiImpl = async () => { started = Date.now(); aiStarted.resolve(); return gate.promise; };
  const created = await api.createUploads([mkFile('POP-001.docx', 'conteudo-B')]);
  const job = jobOf(created[0].id); const up = uploadOf(job);
  await aiStarted.promise;
  assert.equal(job.status, 'processing');
  assert.equal(aiCalls, 1);
  const res = await api.cancelIngestion(job.id, 'cancelado durante a IA');
  assert.equal(res.uploadCancelled, true);
  assert.equal(job.status, 'cancelled');
  assert.equal(up.upload_status, 'cancelled');
  assert.equal(api.DB.state.ai_usage.length, 0, 'IA ainda não respondeu');
  // a IA responde depois da exclusão
  gate.resolve({ out: cannedOut('POP-001'), usage: { input_tokens: 500, output_tokens: 100 }, provider: 'local', model: 'local-rules', masked: [], attempts: 1 });
  await waitFor(() => api.DB.state.ai_usage.length === 1, 'consumo registrado após a resposta da IA');
  await sleep(10);
  assert.equal(job.status, 'cancelled', 'exclusão prevalece: não pode voltar para ready_review');
  assert.equal(up.upload_status, 'cancelled');
  assert.equal(api.DB.state.extracted_items.length, 0, 'não deve gerar rascunho após exclusão');
  assert.equal(api.DB.state.ai_usage.length, 1);
  assert.equal(api.DB.state.ai_usage[0].input_tokens, 500);
  assert.equal(api.DB.state.ai_usage[0].output_tokens, 100);
  assert.equal(api.monthlyUsage().tokens, 600, 'tokens gastos na chamada em curso ficam contabilizados');
  const ia = api.DB.state.audit_logs.filter((l) => l.action === 'ai_call');
  assert.equal(ia.length, 1);
  assert.equal(JSON.parse(ia[0].after_json).after_cancel, true);
  assert.ok(api.DB.state.audit_logs.some((l) => l.action === 'cancel' && l.entity_name === 'extraction_jobs'));
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'ingest.failed').length, 0);
  assert.equal(api.ingestionQueue().length, 0);
  void started;
});

await check('cancelar durante a extração interrompe o job: sem IA, sem itens e sem consumo', async () => {
  const gate = deferred(); const exStarted = deferred();
  extractImpl = async () => { exStarted.resolve(); return gate.promise; };
  const created = await api.createUploads([mkFile('POP-001.docx', 'conteudo-C')]);
  const job = jobOf(created[0].id);
  await exStarted.promise;
  assert.equal(job.status, 'processing');
  const res = await api.cancelIngestion(job.id, 'desisti do envio');
  assert.equal(res.uploadCancelled, true);
  gate.resolve({ blocks: [{ type: 'paragraph', id: 'p1', page: 1, text: 'POP-001 Procedimento de teste.' }], pages: 1 });
  await sleep(15);
  assert.equal(job.status, 'cancelled');
  assert.equal(uploadOf(job).upload_status, 'cancelled');
  assert.equal(aiCalls, 0, 'não deve chamar a IA depois de excluído');
  assert.equal(api.DB.state.ai_usage.length, 0);
  assert.equal(api.DB.state.extracted_items.length, 0);
  assert.equal(api.ingestionQueue().length, 0);
});

/* ---------- 6. job aprovado ---------- */
function markApproved(job, up) {
  const st = api.DB.state;
  job.status = 'approved'; up.upload_status = 'approved';
  st.documents.push({ id: 'doc-1', code: 'POP-001', doc_type: 'POP', title: 'Procedimento de teste', status: 'active', current_version_id: 'ver-1', created_at: api.nowUTC() });
  st.document_versions.push({ id: 'ver-1', document_id: 'doc-1', revision_code: 'R01', status: 'active', source_upload_id: up.id, structured_json: {} });
  st.extraction_approvals.push({ id: 'apr-1', job_id: job.id, upload_id: up.id, approved_by: 'u-rt', approved_at: api.nowUTC() });
}
await check('job approved NÃO pode ser excluído pela fila: orienta nova revisão/obsolescência e nada muda', async () => {
  const job = await uploadAndWait();
  const up = uploadOf(job); markApproved(job, up);
  await assert.rejects(() => api.cancelIngestion(job.id, 'tentativa'), (e) => e.code === 409 && /já foi ativado/.test(e.message) && /nova revisão/.test(e.message) && /obsoleta/.test(e.message));
  assert.equal(job.status, 'approved');
  assert.equal(up.upload_status, 'approved');
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'cancel').length, 0);
  assert.equal(api.uploadIsLive(up), true);
});

await check('upload com v1 aprovado e v2 na fila: exclui só a v2; upload segue aprovado e hash continua bloqueado', async () => {
  const v1 = await uploadAndWait();
  const up = uploadOf(v1); markApproved(v1, up);
  const v2 = await reprocessAndWait(v1, 2);
  assert.equal(api.ingestionQueue().length, 1);
  assert.equal(api.ingestionQueue()[0].current.id, v2.id, 'fila mostra a versão mais recente (v2)');
  const res = await api.cancelIngestion(v2.id, 'rascunho descartado');
  assert.equal(res.uploadCancelled, false);
  assert.deepEqual(res.jobs, [v2.id]);
  assert.equal(v1.status, 'approved', 'v1 aprovado permanece intacto');
  assert.equal(v2.status, 'cancelled');
  assert.equal(up.upload_status, 'approved', 'upload continua vivo por causa da v1 aprovada');
  assert.equal(api.uploadIsLive(up), true);
  assert.equal(api.DB.state.extraction_approvals.length, 1);
  assert.equal(api.DB.state.document_versions.length, 1);
  // fila volta a mostrar a v1 (aprovada) com a v2 cancelada no histórico
  const q = api.ingestionQueue();
  assert.equal(q.length, 1); assert.equal(q[0].current.id, v1.id); assert.equal(q[0].older.length, 1); assert.equal(q[0].older[0].status, 'cancelled');
  // mesmo arquivo continua bloqueado enquanto o upload aprovado está vivo
  await assert.rejects(() => api.validateUpload(mkFile('POP-001.docx', 'conteudo-A'), 1), (e) => e.code === 409);
  // e a v1 aprovada continua bloqueada para exclusão
  await assert.rejects(() => api.cancelIngestion(v1.id, 'x'), (e) => e.code === 409 && /já foi ativado/.test(e.message));
});

/* ---------- 7. versões / linhas duplicadas ---------- */
await check('fila mostra só a versão mais recente de cada upload; versão antiga aparece no histórico e pode ser excluída isoladamente', async () => {
  const v1 = await uploadAndWait();
  const v2 = await reprocessAndWait(v1, 2);
  const up = uploadOf(v1);
  let q = api.ingestionQueue();
  assert.equal(q.length, 1, 'não pode haver duas linhas iguais para o mesmo upload');
  assert.equal(api.DB.state.extraction_jobs.length, 2, 'as duas versões continuam no banco');
  assert.equal(q[0].current.id, v2.id);
  assert.deepEqual(q[0].older.map((x) => x.id), [v1.id]);
  // duplicidade segue bloqueada enquanto houver versão viva
  await assert.rejects(() => api.validateUpload(mkFile('POP-001.docx', 'conteudo-A'), 1), (e) => e.code === 409);
  // excluir a versão antiga/substituída (v1)
  const res = await api.cancelIngestion(v1.id, 'versão antiga descartada');
  assert.equal(res.uploadCancelled, false, 'v2 continua viva');
  assert.deepEqual(res.jobs, [v1.id]);
  assert.equal(v1.status, 'cancelled');
  assert.equal(v2.status, 'ready_review');
  assert.equal(up.upload_status, 'ready_review', 'upload segue com a versão mais recente');
  q = api.ingestionQueue();
  assert.equal(q.length, 1); assert.equal(q[0].current.id, v2.id);
  assert.equal(q[0].older.length, 1); assert.equal(q[0].older[0].status, 'cancelled');
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'cancel').length, 1, 'somente o job antigo foi cancelado');
  // excluir a v2 (mais recente, sem ativação) encerra o upload
  const res2 = await api.cancelIngestion(v2.id, 'descarte final');
  assert.equal(res2.uploadCancelled, true);
  assert.deepEqual(res2.jobs, [v2.id]);
  assert.equal(uploadOf(v1).upload_status, 'cancelled');
  assert.equal(api.ingestionQueue().length, 0);
});

await check('excluir a versão mais recente de um envio sem ativação cancela todas as versões vivas daquele upload', async () => {
  const v1 = await uploadAndWait();
  const v2 = await reprocessAndWait(v1, 2);
  const res = await api.cancelIngestion(v2.id, 'arquivo errado');
  assert.equal(res.uploadCancelled, true);
  assert.equal(res.jobs.length, 2);
  assert.ok(res.jobs.includes(v1.id) && res.jobs.includes(v2.id));
  assert.equal(v1.status, 'cancelled'); assert.equal(v2.status, 'cancelled');
  assert.equal(uploadOf(v1).upload_status, 'cancelled');
  assert.equal(api.ingestionQueue().length, 0);
  assert.equal(api.DB.state.document_uploads.length, 1, 'sem exclusão física');
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'cancel' && l.entity_name === 'extraction_jobs').length, 2);
  assert.equal(api.DB.state.audit_logs.filter((l) => l.action === 'cancel' && l.entity_name === 'document_uploads').length, 1);
  // itens de ambas as versões preservados
  assert.ok(api.DB.state.extracted_items.length >= 4);
  // reenvio liberado
  const again = await uploadAndWait('POP-001.docx', 'conteudo-A');
  assert.equal(api.ingestionQueue().length, 1);
  assert.equal(api.ingestionQueue()[0].current.id, again.id);
  assert.equal(api.ingestionQueue()[0].older.length, 0, 'histórico do envio cancelado não aparece na linha do novo envio');
});

/* ---------- 8. proteções pós-cancelamento ---------- */
await check('envio cancelado não pode ser reprocessado, ativado nem executado de novo', async () => {
  const job = await uploadAndWait();
  await api.cancelIngestion(job.id, 'cancelado');
  const before = api.DB.state.audit_logs.length; const ai0 = aiCalls;
  await assert.rejects(() => api.reprocessJob(job), (e) => e.code === 409 && /excluído da fila/.test(e.message));
  await assert.rejects(() => api.activateJob(job, { id: 'sig-x' }, ''), (e) => e.code === 409 && /excluído da fila/.test(e.message));
  await api.runJob(job.id);
  await sleep(10);
  assert.equal(job.status, 'cancelled');
  assert.equal(uploadOf(job).upload_status, 'cancelled');
  assert.equal(aiCalls, ai0, 'runJob não deve chamar a IA para job cancelado');
  assert.equal(api.DB.state.audit_logs.length, before);
});

/* ---------- 9. consistência do pacote SQL ---------- */
await check('migrations cobrem status cancelled, colunas de auditoria e unicidade parcial do hash (sem DELETE físico)', async () => {
  const m1 = readFileSync(join(root, 'migrations', '001_schema.sql'), 'utf8');
  const m4 = readFileSync(join(root, 'migrations', '004_ingest_cancel.sql'), 'utf8');
  assert.match(m1, /upload_status in \('queued','processing','ready_review','approved','failed','cancelled'\)/);
  assert.match(m1, /status\s+text not null default 'queued' check \(status in \('queued','processing','ready_review','failed','approved','cancelled'\)\)/);
  assert.doesNotMatch(m1, /sha256_hash\s+text not null unique/);
  assert.match(m1, /create unique index if not exists document_uploads_sha256_live_unique on document_uploads \(sha256_hash\) where upload_status <> 'cancelled'/);
  for (const col of ['cancelled_at', 'cancelled_by', 'cancel_reason']) {
    assert.match(m1, new RegExp('document_uploads[\\s\\S]*?' + col));
    assert.match(m1, new RegExp('extraction_jobs[\\s\\S]*?' + col));
    assert.match(m4, new RegExp('add column if not exists ' + col));
  }
  assert.match(m4, /drop constraint if exists document_uploads_sha256_hash_key/);
  assert.match(m4, /drop constraint if exists document_uploads_upload_status_check/);
  assert.match(m4, /drop constraint if exists extraction_jobs_status_check/);
  assert.match(m4, /'cancelled'/);
  assert.doesNotMatch(m4, /\bdelete\s+from\b/i);
  const ing = src('ingestion.js');
  assert.doesNotMatch(ing, /\bdelete\s+from\b/i);
  assert.doesNotMatch(ing, /\.splice\(/);
});

console.log(fails ? `${fails} falha(s), ${ok} OK` : `${ok}/${ok} testes de exclusão lógica da fila OK`);
process.exit(fails ? 1 : 0);
