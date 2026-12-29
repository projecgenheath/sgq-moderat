/* ============================================================
   MOTOR DE INGESTÃO INTELIGENTE — pipeline (validação → extração/OCR
   → ancoragem → IA → validação/Confiança → rascunho), modo diff para
   nova revisão, referências pendentes e ativação atômica assinada.
   ============================================================ */
const Bus = { m: {}, on(e, f) { (this.m[e] = this.m[e] || []).push(f); return () => this.off(e, f); }, off(e, f) { this.m[e] = (this.m[e] || []).filter((x) => x !== f); }, emit(e, d) { (this.m[e] || []).forEach((f) => { try { f(d); } catch (x) { console.error(x); } }); } };
const ITEM_META = {
  metadata: { tab: 'Metadados', label: 'Metadados do documento' }, routine: { tab: 'Rotinas', label: 'Rotina' }, event_trigger: { tab: 'Eventos', label: 'Obrigação sob demanda' },
  form_template: { tab: 'Formulário', label: 'Formulário (estrutura)' }, form_template_field: { tab: 'Formulário', label: 'Campo do formulário' }, equipment_plan: { tab: 'Equipamentos', label: 'Plano de equipamento' },
  cross_reference: { tab: 'Vínculos', label: 'Vínculo cruzado' }, training: { tab: 'Treinamentos', label: 'Público de treinamento' }, kpi: { tab: 'KPIs', label: 'Indicador' }
};
const REVIEW_TABS = ['Metadados', 'Rotinas', 'Eventos', 'Formulário', 'Equipamentos', 'Vínculos', 'Treinamentos', 'KPIs'];
const FREQ_LABEL = { daily_business: 'Diária (dias úteis)', daily: 'Diária', weekly: 'Semanal (7 dias)', biweekly: 'Quinzenal (15 dias)', monthly: 'Mensal (30 dias)', bimonthly: 'Bimestral (60 dias)', quarterly: 'Trimestral (90 dias)', semiannual: 'Semestral (180 dias)', yearly: 'Anual (365 dias)', interval_days: 'Intervalo customizado' };
const MT_LABEL = { cleaning_daily: 'Limpeza Diária', cleaning_weekly: 'Limpeza Semanal', oil_change_yearly: 'Troca de Óleo Anual', preventive: 'Manutenção Preventiva Semestral', calibration: 'Calibração RBC/INMETRO', thermal_check: 'Verificação Térmica', corrective: 'Manutenção Corretiva' };
const TRIGGER_LABEL = { admission: 'Admissão de colaborador', receiving: 'Recebimento de matéria-prima', equipment_breakdown: 'Quebra de máquina', complaint: 'Reclamação de cliente', post_sale_adjust: 'Ajuste pós-venda', document_revision: 'Nova revisão de documento', nonconformity: 'Não conformidade', calibration_due: 'Calibração vencida' };
const REL_LABEL = { requires_record: 'exige registro', related_procedure: 'procedimento relacionado', references_manual: 'referencia manual' };

/* ---------- exclusão lógica da fila (RN-003 / CT-013) ----------
   Cancelar = status "cancelled" em extraction_jobs/document_uploads + trilha de auditoria.
   Nunca há remoção física: itens extraídos, aprovações, arquivo, consumo de tokens e logs permanecem. */
const CANCELLABLE_JOB_STATUS = ['queued', 'processing', 'ready_review', 'failed'];
/* Jobs em execução nesta aba: a sincronização usa esta lista para nunca substituir um job em andamento durante um conflito. */
const _activeIngestionJobs = new Set();
function activeIngestionJobIds() { return _activeIngestionJobs; }
const uploadJobsOf = (uploadId) => DB.state.extraction_jobs.filter((j) => j.upload_id === uploadId);
const uploadHasActivation = (uploadId) => uploadJobsOf(uploadId).some((j) => j.status === 'approved') || DB.state.document_versions.some((v) => v.source_upload_id === uploadId);
const latestLiveJobOf = (uploadId) => uploadJobsOf(uploadId).filter((j) => j.status !== 'cancelled').sort((a, b) => (b.job_version || 1) - (a.job_version || 1))[0] || null;
/* Um upload só está "vivo" (bloqueia duplicidade por hash) se não foi cancelado e ainda tem job não cancelado. */
const uploadIsLive = (u) => { if (!u || u.upload_status === 'cancelled') return false; const js = uploadJobsOf(u.id); return js.length ? js.some((j) => j.status !== 'cancelled') : true; };
/* Fila visível na Ingestão IA: ignora envios/jobs cancelados e mostra apenas a versão mais recente de cada upload;
   as versões anteriores ficam disponíveis em "Histórico" (marcadas como substituídas). */
function ingestionQueue() {
  const st = DB.state; const live = new Map();
  st.extraction_jobs.filter((j) => j.status !== 'cancelled' && (by(st.document_uploads, j.upload_id) || {}).upload_status !== 'cancelled')
    .slice().sort((a, b) => (b.job_version || 1) - (a.job_version || 1) || String(b.created_at).localeCompare(String(a.created_at)))
    .forEach((j) => { if (!live.has(j.upload_id)) live.set(j.upload_id, []); live.get(j.upload_id).push(j); });
  return [...live.values()].map((list) => ({ current: list[0], older: st.extraction_jobs.filter((x) => x.upload_id === list[0].upload_id && x.id !== list[0].id) })).sort((a, b) => String(b.current.created_at).localeCompare(String(a.current.created_at)));
}

/* ---------- validação inicial (Etapa 1) ---------- */
async function validateUpload(file, batchCount) {
  const lim = S().upload;
  if (batchCount > lim.max_batch) throw new AppError(`Lote acima do limite: até ${lim.max_batch} arquivos por vez.`);
  if (file.size > lim.max_mb * 1024 * 1024) throw new AppError(`"${file.name}" excede o tamanho máximo de ${lim.max_mb} MB.`);
  const buf = await file.arrayBuffer(); const u8 = new Uint8Array(buf); const kind0 = detectMime(u8, file.name); const kind = kind0 === 'zip' ? await sniffOffice(u8) : kind0;
  if (!['docx', 'xlsx', 'pdf', 'jpg', 'png'].includes(kind)) throw new AppError(kind0 === 'ole' ? `"${file.name}": formato antigo do Office (.doc/.xls) não é aceito. Salve como .docx/.xlsx.` : `"${file.name}": formato inválido ou tipo MIME real não reconhecido. Formatos aceitos: .docx, .xlsx, .pdf, .jpg, .png.`);
  const hash = await sha256buf(buf);
  const dup = DB.state.document_uploads.find((u) => u.sha256_hash === hash && uploadIsLive(u));
  if (dup) { const j = latestLiveJobOf(dup.id); throw new AppError(`"${file.name}" já foi enviado (hash SHA-256 idêntico ao arquivo "${dup.original_filename}"${j ? ', job v' + j.job_version : ''}). Duplicidade bloqueada — use "Reprocessar" no envio original.`, 409); }
  return { buf, kind, hash };
}
/* ---------- código do documento: nome do arquivo, cabeçalho/rodapé e corpo ---------- */
/* Código explícito no início do nome do arquivo (ex.: "POP-021 - Ajuste...docx" → POP-021). */
function fileDocCode(filename) { const m = /^\s*(MAN|POP|RQ)\s*[-_ ]?\s*(\d{3})(?![0-9])/i.exec(String(filename || '')); return m && m[2] !== '000' ? m[1].toUpperCase() + '-' + m[2] : null; }
/* Verifica se o código aparece no texto extraído, inclusive colado ao título no cabeçalho ("POP-018AUDITORIA"). */
const codeInTextRe = (code) => { const [t, n] = String(code).toUpperCase().split('-'); return new RegExp('(?:^|[^A-Za-z0-9])' + t + '\\s*[-–]?\\s*' + n + '(?![0-9])', 'i'); };
function docHasCode(blocks, code) {
  if (!code) return false; const [t, n] = String(code).toUpperCase().split('-'); if (!t || !n) return false;
  return codeInTextRe(code).test((blocks || []).map((b) => textOfBlock(b)).join(' '));
}
/* Código próprio no cabeçalho/rodapé do DOCX (referências no corpo não contam como código do documento). */
function headerFooterHasCode(blocks, code) {
  if (!code) return false; const [t, n] = String(code).toUpperCase().split('-'); if (!t || !n) return false;
  const re = codeInTextRe(code);
  return (blocks || []).filter((b) => /^(header|footer)/i.test(String(b.id || ''))).some((b) => re.test(String(textOfBlock(b) || '')));
}
/* Código detectado: nome do arquivo primeiro; depois cabeçalhos/rodapés; por último o corpo (que pode citar outros documentos). */
function detectDocCode(blocks, filename) {
  const fc = fileDocCode(filename); if (fc) return { code: fc, source: 'file' };
  const re = /(?:^|[^A-Za-z0-9])(MAN|POP|RQ)\s*[-–]?\s*(\d{3})(?![0-9])/i;
  const pick = (list) => { for (const b of list) { const m = re.exec(String(textOfBlock(b) || '')); if (m && m[2] !== '000') return m[1].toUpperCase() + '-' + m[2]; } return null; };
  const hf = (blocks || []).filter((b) => /^(header|footer)/.test(b.id || ''));
  const hc = pick(hf); if (hc) return { code: hc, source: 'header' };
  const bc = pick(blocks || []); return bc ? { code: bc, source: 'text' } : null;
}
/* ---------- execução do job (Etapas 2 a 6) ---------- */
async function runJob(jobId) {
  const job = by(DB.state.extraction_jobs, jobId); if (!job) return; const upload = by(DB.state.document_uploads, job.upload_id);
  if (!upload || job.status === 'cancelled' || upload.upload_status === 'cancelled') return;
  const aborted = () => job.status === 'cancelled';
  const prog = (pct, step) => { if (aborted()) return; job.progress_pct = pct; job.step = step; Bus.emit('job', job); };
  const usageRow = (r) => ({ id: uid(), feature: 'ingestion', kind: 'ingestion', month: monthKey(), job_id: job.id, upload_id: upload.id, provider: r.provider, model: r.model, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens, doc_hash: upload.sha256_hash, masked_types: r.masked, user_id: Auth.current().id, created_at: nowUTC() });
  _activeIngestionJobs.add(String(jobId));
  try {
    job.status = 'processing'; job.started_at = nowUTC(); job.ai_provider = S().ai.provider; job.ai_model = S().ai.provider === 'local' ? 'local-rules' : S().ai.model; prog(10, 'Upload validado'); await DB.save(); if (aborted()) return;
    const blob = await fileStore.get(upload.storage_key); if (aborted()) return; const file = new File([blob], upload.original_filename, { type: upload.mime_type });
    prog(25, 'Extraindo conteúdo estruturado'); const content = await extractContent(file, S().upload); if (aborted()) return;
    upload.ocr_used = !!content.ocr; job.ocr_used = !!content.ocr; job.ocr_quality_score = content.ocr ? content.ocr.quality_score : null; job.low_pages = content.ocr ? content.ocr.low_pages : []; job.warnings = [];
    if (content.ocr && content.ocr.quality_score < 0.6) job.warnings.push('Legibilidade baixa detectada pelo OCR — confira as páginas marcadas e reenvie uma imagem mais nítida, se necessário.');
    if (content.ocr && content.ocr.truncated) job.warnings.push(`PDF com ${content.pages} páginas: apenas as primeiras ${S().upload.max_pages} foram processadas (limite configurável).`);
    prog(50, 'Ancorando trechos de origem'); const blocks = content.blocks; job.raw_blocks = blocks; job.pages = content.pages;
    const fileCode = fileDocCode(upload.original_filename); const det = detectDocCode(blocks, upload.original_filename); upload.detected_doc_code = det ? det.code : null;
    // O nome do arquivo vai como primeiro bloco para a IA ter sempre o código de reserva quando o cabeçalho não for legível.
    const arquivoHint = fileCode ? { id: 'arquivo', type: 'h', level: 0, text: `Nome do arquivo enviado: ${upload.original_filename}; Código indicado pelo arquivo: ${fileCode}; use se o texto não trouxer o código, com confiança menor` } : null;
    const aiBlocks = arquivoHint ? [arquivoHint, ...blocks] : blocks;
    prog(65, 'Interpretação por IA'); const r = await AIProviderAdapter.run(aiBlocks, (msg) => prog(65, msg));
    job.ai_provider = r.provider; job.ai_model = r.model; job.input_tokens = r.usage.input_tokens; job.output_tokens = r.usage.output_tokens; job.masked_types = r.masked; job.attempts = r.attempts;
    if (aborted()) { // excluído enquanto a IA respondia: tokens já gastos continuam contabilizados no consumo
      DB.state.ai_usage.push(usageRow(r));
      audit('ai_call', 'extraction_jobs', job.id, null, { provider: r.provider, model: r.model, hash: upload.sha256_hash, input_tokens: job.input_tokens, output_tokens: job.output_tokens, masked: r.masked, attempts: r.attempts, after_cancel: true }, 'Chamada ao motor de IA concluída após exclusão da fila (consumo preservado)');
      await DB.save(); Bus.emit('job', job); return;
    }
    prog(90, 'Validação determinística e pontuação de confiança');
    const out = r.out; const metaOut = out && out.document_metadata;
    // Trava de segurança do código: POP-000, ou código citado apenas no corpo, é substituído pelo código do nome do arquivo.
    if (metaOut) {
      const tentative = String(metaOut.code || '').toUpperCase();
      const fake = !tentative || /^(MAN|POP|RQ)-000$/.test(tentative);
      const fromFileBlock = !!(metaOut.source_anchor && metaOut.source_anchor.block_id === 'arquivo');
      const anchored = tentative && docHasCode(blocks, tentative);
      const headerAnchored = tentative && headerFooterHasCode(blocks, tentative);
      const fileAnchor = { page: 1, block_id: 'arquivo', excerpt: arquivoHint ? arquivoHint.text : `Nome do arquivo enviado: ${upload.original_filename}; Código indicado pelo arquivo: ${fileCode}` };
      const lowerFromFile = () => { metaOut.confidence = Math.min(Number(metaOut.confidence) || 0.5, 0.55); };
      if (fileCode && tentative === fileCode) {
        if (fromFileBlock || !anchored) {
          metaOut.code = fileCode; metaOut.doc_type = fileCode.split('-')[0]; metaOut.source_anchor = fileAnchor; lowerFromFile();
          const msg = `Código ${fileCode} veio do nome do arquivo (não aparece no cabeçalho/rodapé do documento). Confira o cabeçalho do documento original antes de ativar.`;
          if (!job.warnings.includes(msg)) job.warnings.push(msg);
        }
      } else if (fileCode && (fake || !headerAnchored)) {
        metaOut.code = fileCode; metaOut.doc_type = fileCode.split('-')[0]; metaOut.source_anchor = fileAnchor; lowerFromFile();
        job.warnings.push(`Código ${tentative || '(vazio)'} não é o código próprio do documento (${fake ? 'inválido' : 'aparece só no corpo'}); usado o código do arquivo (${fileCode}). Confira o cabeçalho do documento original antes de ativar.`);
        audit('update', 'extraction_jobs', job.id, { code: tentative || null }, { code: fileCode, source: 'nome do arquivo' }, `Código do documento corrigido pelo nome do arquivo (${tentative || 'vazio'} → ${fileCode})`);
      } else if (fileCode && tentative !== fileCode) {
        job.warnings.push(`Código ${tentative} diverge do código do arquivo (${fileCode}). Confira o cabeçalho do documento original; a ativação fica bloqueada até regularizar.`);
      }
    }
    const errs = validateSchema(out, INGESTION_SCHEMA);
    if (errs.length) {
      const fakeCode = metaOut && (!metaOut.code || /^(MAN|POP|RQ)-000$/.test(String(metaOut.code).toUpperCase())) && !fileCode;
      throw new AppError(fakeCode ? 'A IA não informou um código de documento válido (ex.: POP-021) e o nome do arquivo não traz o código. Renomeie o arquivo começando pelo código e reenvie.' : 'Saída do motor fora do contrato JSON Schema: ' + errs.slice(0, 3).join('; '), 422);
    }
    const sem = semanticCheck(out, blocks); const genericCodeWarn = metaOut ? `Código ${String(metaOut.code || '').toUpperCase()} não aparece no documento` : '';
    const alreadyExplained = job.warnings.some((x) => /nome do arquivo|código do arquivo|é inválido/.test(x));
    job.warnings.push(...sem.filter((w) => !(alreadyExplained && w === genericCodeWarn)));
    job.structured_output_json = out;
    buildExtractedItems(job, out);
    prog(100, 'Rascunho salvo (pending_review)');
    job.status = 'ready_review'; job.finished_at = nowUTC(); upload.upload_status = 'ready_review';
    DB.state.ai_usage.push(usageRow(r));
    audit('ai_call', 'extraction_jobs', job.id, null, { provider: r.provider, model: r.model, hash: upload.sha256_hash, input_tokens: job.input_tokens, output_tokens: job.output_tokens, masked: r.masked, attempts: r.attempts }, 'Chamada ao motor de IA registrada (auditoria de uso)');
    notify(usersWithRole('RT', 'GQ').map((u) => u.id), 'Análise de IA concluída', `A extração de "${upload.original_filename}" (${upload.detected_doc_code || 'código não detectado'}) está pronta para revisão.`, { link: '#/ingestao/' + job.id, severity: 'info' });
    await DB.save(); Bus.emit('job', job);
  } catch (e) {
    if (aborted()) return; // exclusão da fila prevalece: não sobrescreve com "failed"
    job.status = 'failed'; job.error_message = e.message; job.finished_at = nowUTC(); upload.upload_status = 'failed'; job.last_error_code = e.code || null;
    audit('ingest.failed', 'extraction_jobs', job.id, null, { message: e.message }, 'Falha na ingestão'); await DB.save(); Bus.emit('job', job); Bus.emit('toast', { msg: e.message, type: 'err' });
  } finally { _activeIngestionJobs.delete(String(jobId)); }
}
async function createUploads(files) {
  const created = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; let v;
    try { v = await validateUpload(f, files.length + DB.state.document_uploads.filter((u) => u.upload_status === 'queued').length); }
    catch (e) { if (e.code === 429 || e.code === 409) { toast(e.message, 'warn'); } else toast(e.message, 'err'); audit('ingest.rejected', 'document_uploads', null, null, { name: f.name, message: e.message }, 'Arquivo rejeitado na validação'); continue; }
    const storageKey = uid(); await fileStore.put(storageKey, f);
    const upload = { id: uid(), uploaded_by: Auth.current().id, original_filename: f.name, mime_type: f.mime_type || v.kind, file_size_bytes: f.size, storage_key: storageKey, sha256_hash: v.hash, upload_status: 'queued', detected_doc_code: null, detected_kind: v.kind, created_at: nowUTC() };
    const job = { id: uid(), upload_id: upload.id, job_version: 1, ai_provider: S().ai.provider, ai_model: S().ai.model, ocr_used: false, ocr_quality_score: null, status: 'queued', progress_pct: 0, step: 'Na fila', input_tokens: 0, output_tokens: 0, raw_blocks: null, structured_output_json: null, error_message: null, warnings: [], low_pages: [], started_at: null, finished_at: null, created_at: nowUTC() };
    await DB.tx(() => { DB.state.document_uploads.push(upload); DB.state.extraction_jobs.push(job); audit('ingest.upload', 'document_uploads', upload.id, null, { name: f.name, size: f.size, hash: v.hash, kind: v.kind }, 'Envio de documento para ingestão por IA'); });
    created.push(job); runJob(job.id);
  }
  return created;
}
/* ---------- montagem dos itens extraídos com diff (quando já existe revisão vigente) ---------- */
function buildExtractedItems(job, out) {
  const items = []; const push = (type, payload, existing, conf, anchor, keyText) => { const it = { id: uid(), job_id: job.id, upload_id: job.upload_id, item_type: type, key_text: keyText || '', proposed_payload: payload, edited_payload: null, diff_type: 'new', existing_entity_id: existing || null, before_payload: null, confidence_score: clamp(conf == null ? 0.5 : conf, 0, 1), source_anchor: anchor || {}, review_status: 'pending', checked: false, reviewed_by: null, reviewed_at: null, notes: null }; items.push(it); return it; };
  const meta = out.document_metadata; push('metadata', meta, null, meta.confidence, meta.source_anchor, 'metadata');
  const metaCode = String(meta.code || '').toUpperCase();
  const doc = metaCode && !/^(MAN|POP|RQ)-000$/.test(metaCode) ? activeDocByCode(metaCode) : null; const prevVer = doc ? activeVersionOf(doc) : null; job.diff_mode = !!(doc && prevVer); job.existing_document_id = doc ? doc.id : null; job.previous_version_id = prevVer ? prevVer.id : null;
  if (!doc || !prevVer) { (out.routines || []).forEach((r) => push('routine', r, null, r.confidence, r.source_anchor, r.title)); (out.event_triggers || []).forEach((t) => push('event_trigger', t, null, t.confidence, t.source_anchor, t.trigger_event)); }
  else {
    const old = prevVer.structured_json || {}; const matchPair = (newArr, oldArr, keys, keyFn) => { const usedOld = new Set(); return newArr.map((n) => { let best = null, bestScore = 0; oldArr.forEach((o, i) => { if (usedOld.has(i)) return; const sc = similarity(keyFn(n), keyFn(o)) + (keys.every((k) => JSON.stringify(n[k] ?? null) === JSON.stringify(o[k] ?? null)) ? 0.25 : 0); if (sc > bestScore) { bestScore = sc; best = i; } }); if (best != null && bestScore >= 0.6) { usedOld.add(best); return best; } return null; }); };
    const rm = matchPair(out.routines || [], old.routines || [], ['frequency_type'], (x) => x.exact_rule);
    (out.routines || []).forEach((r, i) => { const oi = rm[i]; const o = oi != null ? old.routines[oi] : null; const it = push('routine', r, o ? o._id : null, r.confidence, r.source_anchor, r.title); if (o) { it.before_payload = o; it.diff_type = sameFields(r, o, ['frequency_type', 'interval_days', 'responsible_role', 'related_rq_codes']) ? 'unchanged' : 'modified'; } });
    (old.routines || []).forEach((o, i) => { if (!rm.includes(i)) push('routine', o, o._id, 1, o.source_anchor, o.title).diff_type = 'removed'; });
    const tm = matchPair(out.event_triggers || [], old.event_triggers || [], ['trigger_event'], (x) => x.mandatory_action);
    (out.event_triggers || []).forEach((t, i) => { const oi = tm[i]; const o = oi != null ? old.event_triggers[oi] : null; const it = push('event_trigger', t, o ? o._id : null, t.confidence, t.source_anchor, t.trigger_event); if (o) { it.before_payload = o; it.diff_type = sameFields(t, o, ['mandatory_action', 'regulatory_deadline_rule', 'responsible_role', 'related_rq_codes']) ? 'unchanged' : 'modified'; } });
    (old.event_triggers || []).forEach((o, i) => { if (!tm.includes(i)) push('event_trigger', o, o._id, 1, o.source_anchor, o.trigger_event).diff_type = 'removed'; });
    (out.equipment_plans || []).forEach((p) => { const o = (old.equipment_plans || []).find((x) => x.maintenance_type === p.maintenance_type && x.equipment_scope === p.equipment_scope); const it = push('equipment_plan', p, o ? o._id : null, p.confidence, p.source_anchor, p.equipment_scope + p.maintenance_type); if (o) { it.before_payload = o; it.diff_type = sameFields(p, o, ['interval_days', 'acceptable_range', 'equipment_tags']) ? 'unchanged' : 'modified'; } });
    (old.equipment_plans || []).forEach((o) => { if (!(out.equipment_plans || []).some((p) => p.maintenance_type === o.maintenance_type && p.equipment_scope === o.equipment_scope)) push('equipment_plan', o, o._id, 1, o.source_anchor, o.equipment_scope + o.maintenance_type).diff_type = 'removed'; });
    (out.training_targets || []).forEach((t) => { const o = (old.training_targets || []).find((x) => x.role_or_area === t.role_or_area); const it = push('training', t, o ? o._id : null, t.confidence, null, t.role_or_area); if (o) it.diff_type = 'unchanged'; });
    (old.training_targets || []).forEach((o) => { if (!(out.training_targets || []).some((t) => t.role_or_area === o.role_or_area)) push('training', o, o._id, 1, null, o.role_or_area).diff_type = 'removed'; });
  }
  (out.cross_references || []).forEach((c) => { const o = doc && prevVer ? (prevVer.structured_json.cross_references || []).find((x) => x.target_code === c.target_code && x.relation === c.relation) : null; const it = push('cross_reference', c, o ? o._id : null, c.confidence, null, c.target_code + c.relation); if (o) it.diff_type = 'unchanged'; else if (doc && prevVer) it.diff_type = 'new'; });
  if (doc && prevVer) (prevVer.structured_json.cross_references || []).forEach((o) => { if (!(out.cross_references || []).some((c) => c.target_code === o.target_code && c.relation === o.relation)) push('cross_reference', o, o._id, 1, null, o.target_code + o.relation).diff_type = 'removed'; });
  if (out.form_template) {
    const ft = out.form_template; const oldT = doc && prevVer ? (prevVer.structured_json.form_template || null) : null;
    const it = push('form_template', ft, null, ft.confidence, ft.source_anchor, 'form_template'); if (oldT) { it.before_payload = oldT; it.diff_type = sameFields(ft, oldT, ['print_orientation', 'rows_per_page', 'quick_mobile_mode']) ? 'unchanged' : 'modified'; }
    ft.fields.forEach((f) => { const o = oldT ? oldT.fields.find((x) => x.key === f.key) : null; const fi = push('form_template_field', f, o ? o._id : null, ft.confidence, ft.source_anchor, f.label); if (o) { fi.before_payload = o; fi.diff_type = sameFields(f, o, ['type', 'required', 'min', 'max', 'options']) ? 'unchanged' : 'modified'; } });
    if (oldT) oldT.fields.forEach((o) => { if (!ft.fields.some((f) => f.key === o.key)) push('form_template_field', o, o._id, 1, oldT.source_anchor, o.label).diff_type = 'removed'; });
  }
  (out.kpis || []).forEach((k) => { const o = doc && prevVer ? (prevVer.structured_json.kpis || []).find((x) => normKey(x.name) === normKey(k.name)) : null; const it = push('kpi', k, o ? o._id : null, k.confidence, k.source_anchor, k.name); if (o) { it.before_payload = o; it.diff_type = sameFields(k, o, ['target_value', 'measure_rule', 'frequency']) ? 'unchanged' : 'modified'; } });
  if (doc && prevVer) (prevVer.structured_json.kpis || []).forEach((o) => { if (!(out.kpis || []).some((k) => normKey(k.name) === normKey(o.name))) push('kpi', o, o._id, 1, o.source_anchor, o.name).diff_type = 'removed'; });
  job.item_stats = { total: items.length, high: items.filter((i) => i.confidence_score >= 0.85).length, mid: items.filter((i) => i.confidence_score >= 0.6 && i.confidence_score < 0.85).length, low: items.filter((i) => i.confidence_score < 0.6).length, added: items.filter((i) => i.diff_type === 'new').length, modified: items.filter((i) => i.diff_type === 'modified').length, removed: items.filter((i) => i.diff_type === 'removed').length };
  DB.state.extracted_items.push(...items); job.items_ids = items.map((i) => i.id);
}
const similarity = (a, b) => { const A = new Set(normKey(a).split(' ').filter((w) => w.length > 2)), B = new Set(normKey(b).split(' ').filter((w) => w.length > 2)); if (!A.size || !B.size) return 0; let n = 0; A.forEach((w) => B.has(w) && n++); return n / Math.min(A.size, B.size); };
const sameFields = (a, b, keys) => keys.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
const jobItems = (job) => DB.state.extracted_items.filter((i) => i.job_id === job.id);
const payloadOf = (item) => item.edited_payload || item.proposed_payload;
async function reprocessJob(job) {
  require('ingestao', 'C', 'Reprocessar com IA'); const upload = job ? by(DB.state.document_uploads, job.upload_id) : null;
  if (!job || !upload || job.status === 'cancelled' || upload.upload_status === 'cancelled') throw new AppError('Este envio foi excluído da fila. Envie o arquivo novamente para iniciar uma nova ingestão.', 409);
  const nj = { id: uid(), upload_id: upload.id, job_version: Math.max(...DB.state.extraction_jobs.filter((j) => j.upload_id === upload.id).map((j) => j.job_version || 1)) + 1, ai_provider: S().ai.provider, ai_model: S().ai.model, ocr_used: false, ocr_quality_score: null, status: 'queued', progress_pct: 0, step: 'Na fila', input_tokens: 0, output_tokens: 0, raw_blocks: null, structured_output_json: null, error_message: null, warnings: [], low_pages: [], started_at: null, finished_at: null, created_at: nowUTC() };
  upload.upload_status = 'queued'; await DB.tx(() => { DB.state.extraction_jobs.push(nj); audit('ingest.reprocess', 'extraction_jobs', nj.id, null, { from: job.id, version: nj.job_version }, 'Reprocessamento com IA (nova versão de job)'); });
  runJob(nj.id); return nj;
}
/* Exclusão lógica (cancelamento) de envio ainda não ativado — RN-003 / CT-013.
   - Só o perfil com "A" em ingestão (RT) pode excluir.
   - Job aprovado (ou upload com versão de documento gerada) nunca é cancelado: orientar a tratar no documento.
   - Se o job for a versão mais recente e o upload não tiver ativação, cancela o upload inteiro (todas as versões ainda não ativadas);
     se for uma versão antiga/substituída, cancela somente aquela versão. Nada é apagado fisicamente. */
async function cancelIngestion(jobId, reason) {
  require('ingestao', 'A', 'Excluir envio da fila');
  const st = DB.state; const job = by(st.extraction_jobs, jobId);
  if (!job) throw new AppError('Envio não encontrado.', 404);
  if (job.status === 'cancelled') throw new AppError('Este envio já foi excluído da fila. Ele permanece apenas no histórico de auditoria.', 409);
  const upload = by(st.document_uploads, job.upload_id);
  if (!upload) throw new AppError('Registro de envio não encontrado.', 404);
  if (job.status === 'approved' || st.extraction_approvals.some((a) => a.job_id === job.id)) {
    throw new AppError('Este envio já foi ativado e virou documento controlado: não pode ser excluído pela fila. Trate no documento, registrando uma nova revisão ou tornando a revisão obsoleta (RN-003).', 409);
  }
  if (!CANCELLABLE_JOB_STATUS.includes(job.status)) throw new AppError(`Envio com status "${STATUS_LABEL[job.status] || job.status}" não pode ser excluído pela fila.`, 409);
  const hasActivation = uploadHasActivation(upload.id);
  const latest = latestLiveJobOf(upload.id);
  const wholeUpload = !hasActivation && !!latest && latest.id === job.id;
  const targets = wholeUpload ? uploadJobsOf(upload.id).filter((j) => j.status !== 'cancelled' && j.status !== 'approved' && !st.extraction_approvals.some((a) => a.job_id === j.id)) : [job];
  const now = nowUTC(); const byUser = Auth.current().id; const why = String(reason || '').trim().slice(0, 300) || null;
  const cancelledIds = [];
  await DB.tx(() => {
    targets.forEach((j) => {
      const before = j.status;
      j.status = 'cancelled'; j.cancelled_at = now; j.cancelled_by = byUser; j.cancel_reason = why; j.step = 'Excluído da fila';
      cancelledIds.push(j.id);
      audit('cancel', 'extraction_jobs', j.id, { status: before }, { status: 'cancelled', upload_id: upload.id, upload_cancelled: wholeUpload, version: j.job_version || 1, reason: why }, 'Exclusão lógica da fila de ingestão (RN-003): itens extraídos, aprovações, consumo de tokens e trilha preservados');
    });
    const stillLive = uploadJobsOf(upload.id).some((j) => j.status !== 'cancelled');
    if (!stillLive) {
      const before = upload.upload_status;
      upload.upload_status = 'cancelled'; upload.cancelled_at = now; upload.cancelled_by = byUser; upload.cancel_reason = why;
      audit('cancel', 'document_uploads', upload.id, { upload_status: before }, { upload_status: 'cancelled', reason: why }, 'Envio excluído da fila (exclusão lógica; arquivo e histórico preservados para auditoria)');
    } else if (uploadJobsOf(upload.id).some((j) => j.status === 'approved')) {
      upload.upload_status = 'approved'; // havia ativação anterior: o upload continua vivo e o hash segue bloqueando reenvio
    }
  });
  Bus.emit('job', job);
  return { jobs: cancelledIds, uploadCancelled: !uploadJobsOf(upload.id).some((j) => j.status !== 'cancelled'), filename: upload.original_filename };
}
/* ---------- ativação atômica (Etapa de aprovação assinada) ---------- */
function activationSummary(job) {
  const items = jobItems(job); const ok = items.filter((i) => ['approved', 'edited'].includes(i.review_status)); const meta = payloadOf(items.find((i) => i.item_type === 'metadata'));
  const doc = meta.code ? activeDocByCode(meta.code) : null; const prev = doc ? activeVersionOf(doc) : null;
  const users = impactedUsers(ok.filter((i) => i.item_type === 'training').map((i) => payloadOf(i)));
  const plans = ok.filter((i) => i.item_type === 'equipment_plan').map((i) => payloadOf(i));
  const equipCount = sum(plans, (p) => resolveEquipmentTargets(p).length);
  const refs = ok.filter((i) => i.item_type === 'cross_reference').map((i) => payloadOf(i));
  return { meta, doc, prev, isNew: !doc, routines: ok.filter((i) => i.item_type === 'routine' && i.diff_type !== 'removed').length, triggers: ok.filter((i) => i.item_type === 'event_trigger' && i.diff_type !== 'removed').length, form: ok.some((i) => i.item_type === 'form_template'), equipCount, trainingUsers: users.length, kpis: ok.filter((i) => i.item_type === 'kpi' && i.diff_type !== 'removed').length, refsUnresolved: refs.filter((c) => !activeDocByCode(c.target_code)).length, prevRevision: prev ? prev.revision_code : null };
}
function impactedUsers(trainings) { const areas = (trainings || []).map((t) => t.role_or_area).filter(Boolean); return DB.state.users.filter((u) => u.is_active && (areas.includes(u.department) || areas.includes(u.role_name) || (areas.includes('Qualidade') && u.role === 'RT'))); }
function resolveEquipmentTargets(p) { const eq = DB.state.equipment.filter((e) => e.is_active !== false && e.status !== 'inactive'); if (p.equipment_tags && p.equipment_tags.length) return eq.filter((e) => p.equipment_tags.includes(e.tag_code)); const s = p.equipment_scope || ''; if (/costura|costureira/i.test(s)) return eq.filter((e) => /costura|costureira/i.test(e.category || '') || /^(OV|Z|T|3\.P|GA|RE|GT)\./.test(e.tag_code)); if (/pr[ée]-?moldador/i.test(s)) return eq.filter((e) => /^MOD\./.test(e.tag_code) || /pr[ée]-?moldador/i.test(e.name)); if (/instrumento|medi[çc][ãa]o|trena|paqu[íi]metro/i.test(s)) return eq.filter((e) => /medi[çc][ãa]o|instrumento/i.test(e.category || '') || /^INS\./.test(e.tag_code)); if (/ajuste/i.test(s)) return eq.filter((e) => e.tag_code === 'OV.003' || /ajuste/i.test(e.name + ' ' + (e.notes || ''))); return []; }
/* Aplica os efeitos completos de ativação de uma revisão. Compartilhado pela ingestão assinada e
   pela aprovação de nova revisão gerada pelo assistente IA: RN-002 (uma vigente por código),
   RN-003 (histórico preservado), RN-004 (ocorrências futuras recalculadas), planos, KPIs,
   vínculos cruzados, formulário e ciências de treinamento. */
function applyRevisionActivation({ doc, version, structured, rawBlocks, prevVer, originTag = 'ingestão por IA' }) {
  const s = DB.state; const activated = {}; structured = structured || {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  structured.routines = arr(structured.routines); structured.event_triggers = arr(structured.event_triggers); structured.equipment_plans = arr(structured.equipment_plans);
  structured.training_targets = arr(structured.training_targets); structured.kpis = arr(structured.kpis); structured.cross_references = arr(structured.cross_references);
  if (prevVer) {
    if (prevVer.revision_code === version.revision_code) version.revision_code = 'R' + String((parseInt(prevVer.revision_code.slice(1), 10) || 0) + 1).padStart(2, '0');
    prevVer.status = 'obsolete'; prevVer.obsoleted_at = nowUTC(); prevVer.obsoleted_by_version = version.id;
    (s.controlled_copies || []).filter((c) => c.version_id === prevVer.id && c.status === 'issued').forEach((c) => (c.status = 'collect'));
    audit('status', 'document_versions', prevVer.id, { status: 'active' }, { status: 'obsolete' }, `Revisão substituída pela ${version.revision_code}`);
  }
  if (!s.document_versions.includes(version)) s.document_versions.push(version);
  version.status = 'active'; version.activated_at = nowUTC();
  doc.current_version_id = version.id; doc.title = (structured.document_metadata && structured.document_metadata.title) || doc.title; doc.status = 'active'; doc.area = (version.applicable_areas || [])[0] || doc.area;
  activated.version = version.id; activated.revision = version.revision_code;
  // rotinas e obrigações: desativar antigas e recalcular apenas o futuro (RN-004)
  const oldRoutines = s.routines.filter((r) => r.source_version_id && by(s.document_versions, r.source_version_id) && by(s.document_versions, r.source_version_id).document_id === doc.id && r.is_active);
  oldRoutines.forEach((r) => { r.is_active = false; r.deactivated_at = nowUTC(); s.routine_executions.filter((e) => e.routine_id === r.id && e.status === 'pending' && e.due_date >= todayISO()).forEach((e) => { e.status = 'skipped'; e.notes = 'Ocorrência recalculada: rotina substituída pela revisão ' + version.revision_code; }); audit('status', 'routines', r.id, { is_active: true }, { is_active: false }, 'Nova revisão do documento'); });
  s.event_triggers.filter((t) => t.source_version_id && by(s.document_versions, t.source_version_id) && by(s.document_versions, t.source_version_id).document_id === doc.id && t.is_active).forEach((t) => { t.is_active = false; t.deactivated_at = nowUTC(); });
  const templateFor = (r) => { const own = r.related_form_template_id ? by(s.form_templates, r.related_form_template_id) : null; if (own && own.is_active) return own.id; return (r.related_rq_codes || []).map((c) => activeTemplateFor(c)).filter(Boolean)[0] || null; };
  structured.routines.forEach((r) => { const rt = { id: uid(), source_version_id: version.id, title: r.title, frequency_type: r.frequency_type, interval_days: r.interval_days, responsible_role: r.responsible_role || '', target_department: r.target_department || '', related_rq_codes: r.related_rq_codes || [], related_form_template_id: templateFor(r), exact_rule: r.exact_rule, start_at: r.start_at || todayISO(), is_active: true, created_at: nowUTC() }; s.routines.push(rt); audit('create', 'routines', rt.id, null, { title: rt.title, freq: rt.frequency_type, interval: rt.interval_days, source_version_id: version.id }, 'Rotina criada via ' + originTag); });
  activated.routines = structured.routines.length;
  structured.event_triggers.forEach((t) => { const et = { id: uid(), source_version_id: version.id, trigger_event: t.trigger_event, mandatory_action: t.mandatory_action, regulatory_deadline_rule: t.regulatory_deadline_rule || null, responsible_role: t.responsible_role || '', related_rq_codes: t.related_rq_codes || [], related_form_template_id: (t.related_rq_codes || []).map((c) => activeTemplateFor(c)).filter(Boolean)[0] || null, is_active: true, created_at: nowUTC() }; s.event_triggers.push(et); audit('create', 'event_triggers', et.id, null, { trigger: et.trigger_event, source_version_id: version.id }, 'Obrigação sob demanda criada via ' + originTag); });
  activated.triggers = structured.event_triggers.length;
  if (structured.form_template && doc.doc_type === 'RQ') {
    s.form_templates.filter((t) => t.document_id === doc.id && t.is_active).forEach((t) => { t.is_active = false; t.deactivated_at = nowUTC(); });
    const tagsInDoc = [...new Set(((rawBlocks || []).map(textOfBlock).join(' ').match(/\b(?:MOD|INS|GA|OV|Z|T|3\.P)\.\d{3}\b/g) || []))];
    const tpl = { id: uid(), document_id: doc.id, document_version_id: version.id, name: structured.form_template.name || doc.title, schema_json: structured.form_template, print_orientation: structured.form_template.print_orientation, rows_per_page: structured.form_template.rows_per_page, quick_mobile_mode: structured.form_template.quick_mobile_mode, linked_equipment_ids: s.equipment.filter((e) => tagsInDoc.includes(e.tag_code)).map((e) => e.id), grid_category: structured.form_template.quick_mobile_mode === 'batch_grid' ? 'Máquina de Costura' : null, is_active: true, created_at: nowUTC() };
    s.form_templates.push(tpl); activated.form_template = tpl.id;
    audit('create', 'form_templates', tpl.id, null, { name: tpl.name, orientation: tpl.print_orientation, quick: tpl.quick_mobile_mode, source_version_id: version.id }, 'Formulário digital publicado via ' + originTag);
    s.routines.filter((r) => r.is_active && !r.related_form_template_id && (r.related_rq_codes || []).includes(doc.code)).forEach((r) => (r.related_form_template_id = tpl.id));
  }
  // planos de equipamento (upsert preservando histórico)
  const planUpserts = [];
  structured.equipment_plans.forEach((p) => { resolveEquipmentTargets(p).forEach((eq) => { let pl = s.equipment_maintenance_plans.find((x) => x.equipment_id === eq.id && x.maintenance_type === p.maintenance_type); if (pl) { pl.interval_days = p.interval_days || pl.interval_days; pl.acceptable_range_json = p.acceptable_range || pl.acceptable_range_json; pl.is_applicable = true; pl.source_version_id = version.id; if (pl.last_done_at && pl.interval_days) pl.next_due_at = addDays(pl.last_done_at, pl.interval_days); planUpserts.push(pl.id); audit('update', 'equipment_maintenance_plans', pl.id, null, { interval: pl.interval_days, source_version_id: version.id }, 'Plano atualizado por nova revisão'); } else { pl = { id: uid(), equipment_id: eq.id, maintenance_type: p.maintenance_type, interval_days: p.interval_days, is_applicable: true, acceptable_range_json: p.acceptable_range || null, last_done_at: null, next_due_at: p.interval_days ? todayISO() : null, source_version_id: version.id, created_at: nowUTC() }; s.equipment_maintenance_plans.push(pl); planUpserts.push(pl.id); audit('create', 'equipment_maintenance_plans', pl.id, null, { equipment: eq.tag_code, type: pl.maintenance_type, interval: pl.interval_days, source_version_id: version.id }, 'Plano de manutenção criado via ' + originTag); } }); });
  activated.equipment_plans = planUpserts.length;
  // treinamentos: pendências de nova ciência para os colaboradores impactados
  const users = impactedUsers(structured.training_targets); let acks = 0;
  users.forEach((u) => { s.training_acknowledgments.filter((a) => a.document_version_id === version.id && a.user_id === u.id).forEach((a) => (a.status = 'cancelled')); const ack = { id: uid(), document_version_id: version.id, user_id: u.id, status: 'pending', due_date: addDays(todayISO(), S().ack_due_days || 15), acknowledged_at: null, signature_id: null, created_at: nowUTC() }; s.training_acknowledgments.push(ack); acks++; });
  if (acks) notify(users.map((u) => u.id), 'Nova ciência de documento', `A revisão ${version.revision_code} do ${doc.code} — ${doc.title} foi aprovada. Leia e assine a ciência.`, { link: '#/treinamentos', severity: 'warn' });
  activated.acknowledgments = acks;
  structured.kpis.forEach((k) => { let kpi = s.kpis.find((x) => normKey(x.name) === normKey(k.name)); if (kpi) { kpi.target_value = k.target_value ?? kpi.target_value; kpi.measure_rule = k.measure_rule; kpi.frequency = k.frequency || kpi.frequency; kpi.source_version_id = version.id; } else { kpi = { id: uid(), code: 'KPI-' + seq('kpi'), name: k.name, source: 'ingested', target_value: k.target_value, unit: k.unit || '%', measure_rule: k.measure_rule, frequency: k.frequency || 'monthly', source_rq_codes: k.source_rq_codes || [], source_version_id: version.id, measurements: [], is_active: true }; s.kpis.push(kpi); } });
  activated.kpis = structured.kpis.length;
  // vínculos cruzados e referências pendentes
  let resolvedNow = 0;
  s.unresolved_references.filter((r) => r.status === 'open' && r.referenced_code === doc.code).forEach((r) => { r.status = 'resolved'; r.resolved_document_id = doc.id; r.resolved_at = nowUTC(); resolvedNow++; audit('status', 'unresolved_references', r.id, { status: 'open' }, { status: 'resolved' }, `Documento ${doc.code} enviado e aprovado`); });
  s.routines.filter((r) => r.is_active && !r.related_form_template_id && (r.related_rq_codes || []).includes(doc.code)).forEach((r) => (r.related_form_template_id = activeTemplateFor(doc.code)));
  s.event_triggers.filter((t) => t.is_active && !t.related_form_template_id && (t.related_rq_codes || []).includes(doc.code)).forEach((t) => (t.related_form_template_id = activeTemplateFor(doc.code)));
  let unresolved = 0;
  structured.cross_references.forEach((c) => { const target = activeDocByCode(c.target_code); const ex = s.unresolved_references.find((r) => r.source_document_id === doc.id && r.referenced_code === c.target_code && r.relation_type === c.relation); if (target) { if (ex && ex.status === 'open') { ex.status = 'resolved'; ex.resolved_document_id = target.id; ex.resolved_at = nowUTC(); } else if (!ex) { s.unresolved_references.push({ id: uid(), source_document_id: doc.id, source_version_id: version.id, referenced_code: c.target_code, relation_type: c.relation, status: 'resolved', resolved_document_id: target.id, created_at: nowUTC(), resolved_at: nowUTC() }); } } else { if (ex) { ex.source_version_id = version.id; if (ex.status === 'resolved') ex.status = 'open'; unresolved++; } else { s.unresolved_references.push({ id: uid(), source_document_id: doc.id, source_version_id: version.id, referenced_code: c.target_code, relation_type: c.relation, status: 'open', resolved_document_id: null, created_at: nowUTC(), resolved_at: null }); unresolved++; } } });
  activated.resolvedReferences = resolvedNow; activated.unresolvedReferences = unresolved;
  return activated;
}
async function activateJob(job, signature, notes) {
  const s = DB.state; const up0 = by(s.document_uploads, job.upload_id);
  if (!up0 || job.status === 'cancelled' || up0.upload_status === 'cancelled') throw new AppError('Este envio foi excluído da fila e não pode ser ativado. Reenvie o arquivo para iniciar uma nova ingestão.', 409);
  if (job.status === 'approved') throw new AppError('Este envio já foi ativado.', 409);
  const items = jobItems(job); const pending = items.filter((i) => i.review_status === 'pending'); if (pending.length) throw new AppError(`Revise todos os itens antes de ativar: ${pending.length} item(ns) ainda pendente(s).`);
  const low = items.filter((i) => i.confidence_score < 0.6 && i.review_status === 'approved' && !i.checked); if (low.length) throw new AppError(`Itens de confiança baixa exigem conferência manual obrigatória: ${low.length} item(ns) sem conferência.`);
  const sumr = activationSummary(job); const meta = sumr.meta; const metaCode = String(meta.code || '').toUpperCase();
  if (!/^(MAN|POP|RQ)-\d{3}$/.test(metaCode)) throw new AppError('Código do documento inválido. Edite os metadados (ex.: POP-010).');
  if (/^(MAN|POP|RQ)-000$/.test(metaCode)) throw new AppError(`Código ${meta.code} é genérico/inválido. Edite os metadados e informe o código real do documento (ex.: POP-021) antes de ativar.`);
  const upload = by(s.document_uploads, job.upload_id);
  if (upload) {
    const fCode = fileDocCode(upload.original_filename);
    const anchored = docHasCode(job.raw_blocks || [], metaCode);
    if (fCode && metaCode !== fCode) throw new AppError(`O código ${meta.code} diverge do código do arquivo (${fCode}). Edite os metadados para ${fCode} ou reenvie o arquivo com o nome correto antes de ativar.`);
    if (!anchored && !fCode) throw new AppError(`O código ${meta.code} não aparece no documento. Confira o cabeçalho do documento original e edite os metadados antes de ativar.`);
  }
  const ok = items.filter((i) => ['approved', 'edited'].includes(i.review_status)); const P = (i) => payloadOf(i); const activated = {};
  const approval = { id: uid(), job_id: job.id, upload_id: upload.id, approved_by: Auth.current().id, signature_id: signature.id, summary_diff_json: JSON.stringify(job.item_stats || {}), activated_entities_json: null, notes: notes || '', approved_at: nowUTC() };
  let doc = activeDocByCode(meta.code) || s.documents.find((d) => d.code === meta.code); const prevVer = doc ? activeVersionOf(doc) : null;
  if (meta.doc_type !== (meta.code.split('-')[0])) throw new AppError('Tipo do documento não corresponde ao código.');
  const structured = { document_metadata: meta };
  const collect = (type, key) => { structured[key] = ok.filter((i) => i.item_type === type && i.diff_type !== 'removed').map((i) => ({ ...P(i), _id: uid() })); };
  collect('routine', 'routines'); collect('event_trigger', 'event_triggers'); collect('equipment_plan', 'equipment_plans'); collect('training', 'training_targets'); collect('kpi', 'kpis'); collect('cross_reference', 'cross_references');
  const ftItem = ok.find((i) => i.item_type === 'form_template'); const fieldItems = ok.filter((i) => i.item_type === 'form_template_field' && i.diff_type !== 'removed');
  structured.form_template = ftItem ? { ...P(ftItem), fields: fieldItems.map((i) => ({ ...P(i), _id: uid() })) } : (prevVer && prevVer.structured_json ? prevVer.structured_json.form_template : null);
  // documento + versão (RN-002: apenas uma revisão vigente por código)
  if (!doc) { doc = { id: uid(), code: meta.code, doc_type: meta.code.split('-')[0], title: meta.title, area: (meta.applicable_areas || [])[0] || '', current_version_id: null, status: 'active', created_at: nowUTC(), responsible: (meta.responsible_roles || [])[0] || '' }; s.documents.push(doc); activated.document = doc.id; audit('create', 'documents', doc.id, null, { code: doc.code, title: doc.title }, 'Documento criado pela ingestão por IA'); }
  const version = { id: uid(), document_id: doc.id, revision_code: meta.revision || 'R00', status: 'active', issue_date: meta.issue_date || todayISO(), expiry_date: meta.expiry_date || null, source_upload_id: upload.id, approval_signature_id: signature.id, structured_steps_json: job.raw_blocks || [], structured_json: structured, file_path: upload.storage_key, original_filename: upload.original_filename, applicable_areas: meta.applicable_areas || [], responsible_roles: meta.responsible_roles || [], activated_at: nowUTC() };
  const effects = applyRevisionActivation({ doc, version, structured, rawBlocks: job.raw_blocks || [], prevVer, originTag: 'ingestão por IA' });
  Object.assign(activated, effects);
  const ackCount = activated.acknowledgments || 0;
  approval.activated_entities_json = JSON.stringify(activated); s.extraction_approvals.push(approval);
  items.forEach((i) => { i.reviewed_by = i.reviewed_by || Auth.current().id; i.reviewed_at = i.reviewed_at || nowUTC(); });
  job.status = 'approved'; upload.upload_status = 'approved';
  audit('activate', 'extraction_jobs', job.id, null, activated, `Ativação atômica e assinada da ingestão de ${doc.code} ${version.revision_code}`);
  notify(usersWithRole('RT', 'GQ', 'DIRETORIA').map((u) => u.id), `${doc.code} ${version.revision_code} ativado`, `${doc.title}: ${activated.routines} rotina(s), ${activated.equipment_plans} plano(s) de equipamento, ${ackCount} ciência(s) pendente(s).`, { link: '#/documentos/' + doc.id });
  return { doc, version, activated };
}
const activeTemplateFor = (code) => { const d = activeDocByCode(code); if (!d) return null; const t = DB.state.form_templates.find((x) => x.document_id === d.id && x.is_active); return t ? t.id : null; };
