import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const api = new Function(
  src('core.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + `
; return { DB, Auth, S, defaultSettings, AppError, uid, nowUTC, by, monthlyUsage, INGESTION_SCHEMA, AIProviderAdapter, Bus, fileStore, runJob, activateJob, fileDocCode, detectDocCode, docHasCode, semanticCheck, validateSchema, buildExtractedItems, jobItems };`
)();
const toasts = []; const files = new Map(); let lastPrompt = '';
globalThis.extractContent = async () => ({ blocks: [{ id: 'p1', type: 'p', page: 1, text: 'OBJETIVO: definir o processo de auditoria da qualidade. Referência RQ-039.' }], pages: 1 });
globalThis.toast = (msg, type) => toasts.push({ msg, type });
const out = (code) => ({ document_metadata: { code, doc_type: code.split('-')[0], title: 'Auditoria da Qualidade', revision: 'R02', issue_date: '2026-12-28', expiry_date: null, applicable_areas: ['Qualidade'], responsible_roles: ['RT'], revision_history: [], confidence: 0.7, source_anchor: { block_id: 't1', excerpt: 'historico', page: 1 } }, routines: [], event_triggers: [], form_template: null, equipment_plans: [], cross_references: [], training_targets: [], kpis: [] });
let aiOut = null; const captured = {};
api.AIProviderAdapter.run = async (blocks) => { captured.blocks = blocks; lastPrompt = JSON.stringify(captured.blocks.map((b) => b.id)); return { out: aiOut, usage: { input_tokens: 10, output_tokens: 10 }, provider: 'cloud', model: 'm', masked: [], attempts: 1 }; };
api.fileStore.get = async () => new Blob(['x']);
api.DB.persist = async () => {};
const st = api.DB.empty(); st.settings = api.defaultSettings();
st.users = [{ id: 'u-rt', email: 'rt@t', full_name: 'RT', role: 'RT', role_name: 'RT', is_active: true, department: 'Qualidade' }];
api.DB.state = st; api.Auth.session = { user_id: 'u-rt' };

function mkJob(id, filename, aiCode) {
  const up = { id: 'up-' + id, uploaded_by: 'u-rt', original_filename: filename, mime_type: 'docx', file_size_bytes: 100, storage_key: 'k', sha256_hash: String(id).repeat(32).slice(0, 64), upload_status: 'queued', detected_doc_code: null, detected_kind: 'docx', created_at: api.nowUTC() };
  const job = { id: 'job-' + id, upload_id: up.id, job_version: 1, status: 'queued', progress_pct: 0, step: '', input_tokens: 0, output_tokens: 0, raw_blocks: null, structured_output_json: null, error_message: null, warnings: [], created_at: api.nowUTC() };
  st.document_uploads.push(up); st.extraction_jobs.push(job); aiOut = out(aiCode); return { up, job };
}

// 1) IA devolve POP-000 para arquivo POP-018: vira POP-018, com aviso e âncora no bloco arquivo
{
  const { up, job } = mkJob('a', 'POP-018 - Auditoria da Qualidade - R02.docx', 'POP-000');
  await api.runJob(job.id);
  assert.equal(job.status, 'ready_review', job.error_message || '');
  assert.equal(job.structured_output_json.document_metadata.code, 'POP-018');
  assert.equal(job.structured_output_json.document_metadata.doc_type, 'POP');
  assert.equal(up.detected_doc_code, 'POP-018');
  assert.equal(job.structured_output_json.document_metadata.source_anchor.block_id, 'arquivo');
  assert.ok(job.warnings.some((x) => /não aparece no documento; usado o código do arquivo \(POP-018\)/.test(x)));
  assert.ok(!job.warnings.some((x) => /Código POP-018 não aparece/.test(x)), job.warnings.join(' | '));
  assert.ok(lastPrompt.includes('arquivo'), 'bloco arquivo deve ir para a IA');
  const metaItem = st.extracted_items.find((i) => i.job_id === job.id && i.item_type === 'metadata');
  assert.equal(metaItem.proposed_payload.code, 'POP-018');
  // ativação assinada não é bloqueada
  st.extracted_items.filter((i) => i.job_id === job.id).forEach((i) => { i.review_status = 'approved'; });
  const sig = { id: 'sig1' }; st.electronic_signatures.push(sig);
  const r = await api.activateJob(job, sig, 'teste');
  assert.equal(r.doc.code, 'POP-018');
  console.log('OK 1 IA devolveu POP-000 → corrigido para POP-018 (novo documento, sem tocar em POP-000)');
}

// 2) IA devolve código de outro documento existente sem âncora: prevalece o código do arquivo
{
  const { job } = mkJob('b', 'POP-021 - Ajuste de Malha no Pós-Venda - R02.docx', 'POP-020');
  await api.runJob(job.id);
  assert.equal(job.structured_output_json.document_metadata.code, 'POP-021');
  assert.ok(job.warnings.some((x) => /usado o código do arquivo \(POP-021\)/.test(x)));
  console.log('OK 2 IA devolveu POP-020 → corrigido para POP-021');
}

// 3) Código do arquivo diferente do código presente no corpo: mantém o código do documento
{
  const { job } = mkJob('c', 'POP-021 - arquivo renomeado - R02.docx', 'POP-018');
  const origExtract = globalThis.extractContent;
  globalThis.extractContent = async () => ({ blocks: [{ id: 'header2', type: 'h', text: 'Cabeçalho: PROCEDIMENTO N.: POP-018AUDITORIA DA QUALIDADE Revisão: 02' }, { id: 'p1', type: 'p', page: 1, text: 'OBJETIVO texto.' }], pages: 1 });
  await api.runJob(job.id);
  globalThis.extractContent = origExtract;
  assert.equal(job.structured_output_json.document_metadata.code, 'POP-018');
  assert.ok(!job.warnings.some((x) => /usado o código do arquivo/.test(x)));
  console.log('OK 3 código presente no cabeçalho do documento prevalece sobre nome do arquivo divergente');
}

// 4) Ativação bloqueia POP-000 mesmo que o revisor aprove tudo
{
  const { up, job } = mkJob('d', 'arquivo-sem-codigo.docx', 'POP-000');
  await api.runJob(job.id);
  assert.equal(job.status, 'ready_review');
  assert.ok(job.warnings.some((x) => /inválido/.test(x)), job.warnings.join(' | '));
  st.extracted_items.filter((i) => i.job_id === job.id).forEach((i) => { i.review_status = 'approved'; });
  let err = null; try { await api.activateJob(job, { id: 'sig2' }, ''); } catch (e) { err = e; }
  assert.ok(err && /genérico\/inválido/.test(err.message), err && err.message);
  console.log('OK 4 ativação bloqueia POP-000 com aviso claro');
}

// 5) Ativação bloqueia código divergente do arquivo quando não aparece no documento
{
  const { job } = mkJob('e', 'POP-019 - Tratativa de Não Conformidades - R03.docx', 'POP-010');
  await api.runJob(job.id);
  assert.equal(job.structured_output_json.document_metadata.code, 'POP-019');
  // simula edição errada do revisor de volta para POP-010
  const metaItem = st.extracted_items.find((i) => i.job_id === job.id && i.item_type === 'metadata');
  metaItem.edited_payload = { ...metaItem.proposed_payload, code: 'POP-010' }; metaItem.review_status = 'edited';
  st.extracted_items.filter((i) => i.job_id === job.id).forEach((i) => { if (i.review_status === 'pending') i.review_status = 'approved'; });
  let err = null; try { await api.activateJob(job, { id: 'sig3' }, ''); } catch (e) { err = e; }
  assert.ok(err && /diverge do arquivo \(POP-019\)/.test(err.message), err && err.message);
  console.log('OK 5 ativação bloqueia código divergente do arquivo (POP-010 em arquivo POP-019)');
}

assert.equal(api.fileDocCode('POP-021 - Ajuste.docx'), 'POP-021');
assert.equal(api.fileDocCode('manual.pdf'), null);
assert.equal(api.docHasCode([{ id: 'header2', text: 'Cabeçalho: PROCEDIMENTON.: POP-018AUDITORIA DA QUALIDADE' }], 'POP-018'), true);
assert.equal(api.docHasCode([{ id: 'p1', text: 'POP-0180' }], 'POP-018'), false);
console.log('TODOS OS TESTES DE CÓDIGO OK');
