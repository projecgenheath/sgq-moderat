import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const api = new Function(
  src('core.js') + '\n' + src('ai.js') + '\n' + src('ingestion.js') + `
; return { DB, Auth, S, defaultSettings, AppError, uid, nowUTC, by, monthlyUsage, INGESTION_SCHEMA, LocalExtractor, AIProviderAdapter, Bus, fileStore, runJob, activateJob, fileDocCode, detectDocCode, docHasCode, semanticCheck, validateSchema, buildExtractedItems, jobItems };`
)();
const toasts = []; let lastPrompt = '';
let extractBlocks = [{ id: 'p1', type: 'p', page: 1, text: 'OBJETIVO: definir o processo de auditoria da qualidade. Referência RQ-039.' }];
globalThis.extractContent = async () => ({ blocks: extractBlocks, pages: 1 });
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
const approveAll = (job, { checked = true } = {}) => {
  st.extracted_items.filter((i) => i.job_id === job.id).forEach((i) => { i.review_status = 'approved'; if (checked && i.confidence_score < 0.6) i.checked = true; });
};
// Legado: POP-000 arquivado e POP-019 ativo (para garantir que POP-021 nunca seja comparado nem vinculado a eles)
st.documents.push({ id: 'doc-pop000', code: 'POP-000', doc_type: 'POP', title: 'POP-000 arquivado', status: 'archived', current_version_id: null });
st.documents.push({ id: 'doc-pop019', code: 'POP-019', doc_type: 'POP', title: 'Tratativa de Não Conformidades', status: 'active', current_version_id: 'ver-pop019' });
st.document_versions.push({ id: 'ver-pop019', document_id: 'doc-pop019', revision_code: 'R03', status: 'active', structured_json: { routines: [], event_triggers: [], cross_references: [], kpis: [], training_targets: [], equipment_plans: [] } });

// 1) IA devolve POP-000 para arquivo POP-018: vira POP-018, com aviso, confiança menor e âncora no bloco arquivo
{
  const { up, job } = mkJob('a', 'POP-018 - Auditoria da Qualidade - R02.docx', 'POP-000');
  await api.runJob(job.id);
  assert.equal(job.status, 'ready_review', job.error_message || '');
  const meta = job.structured_output_json.document_metadata;
  assert.equal(meta.code, 'POP-018');
  assert.equal(meta.doc_type, 'POP');
  assert.equal(up.detected_doc_code, 'POP-018');
  assert.equal(meta.source_anchor.block_id, 'arquivo');
  assert.ok(meta.confidence < 0.6, 'código vindo do arquivo deve ter confiança menor: ' + meta.confidence);
  assert.ok(job.warnings.some((x) => /usado o código do arquivo \(POP-018\)/.test(x)), job.warnings.join(' | '));
  assert.ok(!job.warnings.some((x) => /Código POP-018 não aparece/.test(x)), job.warnings.join(' | '));
  assert.ok(lastPrompt.includes('arquivo'), 'bloco arquivo deve ir para a IA');
  const hint = captured.blocks.find((b) => b.id === 'arquivo');
  assert.ok(hint && hint.text.includes('Código indicado pelo arquivo: POP-018; use se o texto não trouxer o código, com confiança menor'), hint && hint.text);
  const metaItem = st.extracted_items.find((i) => i.job_id === job.id && i.item_type === 'metadata');
  assert.equal(metaItem.proposed_payload.code, 'POP-018');
  // ativação assinada não é bloqueada (com a conferência manual do item de baixa confiança)
  approveAll(job);
  const sig = { id: 'sig1' }; st.electronic_signatures.push(sig);
  const r = await api.activateJob(job, sig, 'teste');
  assert.equal(r.doc.code, 'POP-018');
  console.log('OK 1 IA devolveu POP-000 → corrigido para POP-018 (novo documento, sem tocar em POP-000)');
}

// 2) DOCX sem código no corpo e nome POP-021: IA devolve POP-000 ou RQ-033 (citado no corpo) → sempre POP-021, sem diff com POP-000/POP-019
for (const [i, aiCode] of ['POP-000', 'RQ-033'].entries()) {
  const origExtract = globalThis.extractContent;
  extractBlocks = [{ id: 'p1', type: 'p', page: 1, text: 'OBJETIVO: definir o ajuste de malha pós-cirúrgica no pós-venda, conforme RQ-033.' }];
  const { up, job } = mkJob('pop21-' + i, 'POP-021 - Ajuste de Malha Pós-Cirúrgica no Pós-Venda - R02.docx', aiCode);
  await api.runJob(job.id);
  globalThis.extractContent = origExtract;
  assert.equal(job.status, 'ready_review', job.error_message || '');
  const meta = job.structured_output_json.document_metadata;
  assert.equal(meta.code, 'POP-021');
  assert.equal(meta.doc_type, 'POP');
  assert.equal(up.detected_doc_code, 'POP-021');
  assert.equal(meta.source_anchor.block_id, 'arquivo');
  assert.ok(meta.confidence < 0.6, 'confiança menor: ' + meta.confidence);
  assert.ok(job.warnings.some((x) => /usado o código do arquivo \(POP-021\)/.test(x)), job.warnings.join(' | '));
  assert.ok(!job.warnings.some((x) => /Código POP-021 não aparece/.test(x)), job.warnings.join(' | '));
  assert.equal(job.diff_mode, false);
  assert.equal(job.existing_document_id, null);
  assert.equal(job.previous_version_id, null);
  const items = st.extracted_items.filter((i) => i.job_id === job.id);
  assert.ok(items.length >= 1);
  assert.ok(items.every((i) => i.diff_type === 'new' && i.existing_entity_id === null), 'todos os itens devem ser novos, sem vínculo com POP-000/POP-019');
  assert.ok(!JSON.stringify(items).includes('POP-000'), 'itens não podem referenciar POP-000: ' + (JSON.stringify(items).match(/.{0,100}POP-000.{0,100}/) || [''])[0]);
  assert.ok(!JSON.stringify(job.structured_output_json).includes('POP-000'), 'saída não pode manter POP-000');
  const metaItem = items.find((i) => i.item_type === 'metadata');
  assert.equal(metaItem.proposed_payload.code, 'POP-021');
  console.log(`OK 2 DOCX sem código no corpo, nome POP-021, IA devolveu ${aiCode} → POP-021 (novo documento, sem diff contra POP-000/POP-019)`);
}

// 2b) Motor local: bloco [arquivo] POP-021 + corpo só com RQ-033 nunca produz POP-000 e usa confiança menor
{
  const lx = api.LocalExtractor.extract([
    { id: 'arquivo', type: 'h', level: 0, page: 1, text: 'Nome do arquivo enviado: POP-021 - Ajuste de Malha Pós-Cirúrgica no Pós-Venda - R02.docx; Código indicado pelo arquivo: POP-021; use se o texto não trouxer o código, com confiança menor' },
    { id: 'p1', type: 'p', page: 1, text: 'OBJETIVO: definir o ajuste de malha pós-cirúrgica no pós-venda, conforme RQ-033.' }
  ]);
  assert.equal(lx.document_metadata.code, 'POP-021');
  assert.equal(lx.document_metadata.doc_type, 'POP');
  assert.ok(lx.document_metadata.confidence < 0.6, 'motor local deve reduzir confiança: ' + lx.document_metadata.confidence);
  assert.equal(lx.document_metadata.source_anchor.block_id, 'arquivo');
  assert.ok(lx.cross_references.some((r) => r.target_code === 'RQ-033'));
  assert.ok(!JSON.stringify(lx).includes('POP-000'));
  assert.deepEqual(api.validateSchema(lx, api.INGESTION_SCHEMA), []);
  console.log('OK 2b motor local com arquivo POP-021 e corpo só com RQ-033 → POP-021, confiança menor, sem POP-000');
}

// 3) Código do arquivo diferente do código presente no cabeçalho: mantém o código do documento, avisa divergência e bloqueia ativação
{
  const { job } = mkJob('c', 'POP-021 - arquivo renomeado - R02.docx', 'POP-018');
  const origExtract = globalThis.extractContent;
  extractBlocks = [{ id: 'header2', type: 'h', text: 'Cabeçalho: PROCEDIMENTO N.: POP-018AUDITORIA DA QUALIDADE Revisão: 02' }, { id: 'p1', type: 'p', page: 1, text: 'OBJETIVO texto.' }];
  await api.runJob(job.id);
  extractBlocks = [{ id: 'p1', type: 'p', page: 1, text: 'OBJETIVO: definir o processo de auditoria da qualidade. Referência RQ-039.' }];
  globalThis.extractContent = origExtract;
  assert.equal(job.structured_output_json.document_metadata.code, 'POP-018');
  assert.ok(!job.warnings.some((x) => /usado o código do arquivo/.test(x)));
  assert.ok(job.warnings.some((x) => /diverge do código do arquivo \(POP-021\)/.test(x)), job.warnings.join(' | '));
  approveAll(job);
  let err = null; try { await api.activateJob(job, { id: 'sig-diverge' }, ''); } catch (e) { err = e; }
  assert.ok(err && /diverge do código do arquivo \(POP-021\)/.test(err.message), err && err.message);
  console.log('OK 3 código presente no cabeçalho prevalece sobre nome divergente, mas a ativação fica bloqueada até regularizar');
}

// 4) Sem código no arquivo e IA devolve POP-000: schema rejeita POP-000 e o job falha com orientação clara
{
  const { up, job } = mkJob('d', 'arquivo-sem-codigo.docx', 'POP-000');
  await api.runJob(job.id);
  assert.equal(job.status, 'failed');
  assert.ok(/não informou um código de documento válido/.test(job.error_message || ''), job.error_message);
  assert.equal(job.structured_output_json, null);
  assert.equal(up.upload_status, 'failed');
  assert.equal(st.extracted_items.filter((i) => i.job_id === job.id).length, 0);
  console.log('OK 4 POP-000 é rejeitado pelo schema quando não há código no arquivo');
}

// 4b) Contrato rejeita POP-000/RQ-000/MAN-000 no metadado e em vínculos, mas aceita códigos reais
{
  for (const bad of ['POP-000', 'RQ-000', 'MAN-000']) {
    const errs = api.validateSchema(out(bad), api.INGESTION_SCHEMA);
    assert.ok(errs.some((e) => /\$\.document_metadata\.code/.test(e)), `schema deve rejeitar ${bad}: ${errs.join(' | ')}`);
  }
  assert.deepEqual(api.validateSchema(out('POP-021'), api.INGESTION_SCHEMA), []);
  const badXr = out('POP-021');
  badXr.cross_references = [{ target_code: 'POP-000', relation: 'related_procedure', confidence: 0.9 }];
  const xrErrs = api.validateSchema(badXr, api.INGESTION_SCHEMA);
  assert.ok(xrErrs.some((e) => /\$\.cross_references\[0\]\.target_code/.test(e)), xrErrs.join(' | '));
  console.log('OK 4b schema rejeita POP-000, RQ-000 e MAN-000 (metadado e vínculos)');
}

// 5) Ativação bloqueia POP-000 legado mesmo que o revisor aprove tudo
{
  const { job } = mkJob('legacy', 'POP-022 - Legado - R02.docx', 'POP-022');
  await api.runJob(job.id);
  const metaItem = st.extracted_items.find((i) => i.job_id === job.id && i.item_type === 'metadata');
  metaItem.proposed_payload = { ...metaItem.proposed_payload, code: 'POP-000', doc_type: 'POP' };
  job.structured_output_json.document_metadata.code = 'POP-000';
  approveAll(job);
  let err = null; try { await api.activateJob(job, { id: 'sig2' }, ''); } catch (e) { err = e; }
  assert.ok(err && /genérico\/inválido/.test(err.message), err && err.message);
  console.log('OK 5 ativação bloqueia POP-000 legado com aviso claro');
}

// 6) Ativação bloqueia código divergente do arquivo (edição errada do revisor)
{
  const { job } = mkJob('e', 'POP-019 - Tratativa de Não Conformidades - R03.docx', 'POP-010');
  await api.runJob(job.id);
  assert.equal(job.structured_output_json.document_metadata.code, 'POP-019');
  // simula edição errada do revisor de volta para POP-010
  const metaItem = st.extracted_items.find((i) => i.job_id === job.id && i.item_type === 'metadata');
  metaItem.edited_payload = { ...metaItem.proposed_payload, code: 'POP-010' }; metaItem.review_status = 'edited';
  st.extracted_items.filter((i) => i.job_id === job.id && i.review_status === 'pending').forEach((i) => { i.review_status = 'approved'; if (i.confidence_score < 0.6) i.checked = true; });
  let err = null; try { await api.activateJob(job, { id: 'sig3' }, ''); } catch (e) { err = e; }
  assert.ok(err && /diverge do código do arquivo \(POP-019\)/.test(err.message), err && err.message);
  console.log('OK 6 ativação bloqueia código divergente do arquivo (POP-010 em arquivo POP-019)');
}

assert.equal(api.fileDocCode('POP-021 - Ajuste.docx'), 'POP-021');
assert.equal(api.fileDocCode('POP-000 - genérico.docx'), null);
assert.equal(api.fileDocCode('manual.pdf'), null);
assert.equal(api.docHasCode([{ id: 'header2', text: 'Cabeçalho: PROCEDIMENTON.: POP-018AUDITORIA DA QUALIDADE' }], 'POP-018'), true);
assert.equal(api.docHasCode([{ id: 'p1', text: 'POP-0180' }], 'POP-018'), false);
console.log('TODOS OS TESTES DE CÓDIGO OK');
