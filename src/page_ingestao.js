/* ============================================================
   PÁGINA — Ingestão Inteligente de Documentos com IA (Seção 5):
   Central de Upload + Referências Pendentes + Fila; Revisão lado a
   lado (Split View) com destaque de evidência, ações granulares, diff
   de revisão, reprocessamento e ativação atômica assinada.
   ============================================================ */
function jobFile(job) { return by(DB.state.document_uploads, job.upload_id) || {}; }
const JOB_STAGE_LABEL = { 'Upload validado': '1 · Validação', 'Extraindo conteúdo estruturado': '2 · Extração / OCR', 'Ancorando trechos de origem': '3 · Ancoragem' };

/* Relógio da fila: mostra há quanto tempo o job está processando, para a espera não parecer travada. */
function jobElapsed(startedAt, now) {
  const t0 = Date.parse(startedAt); if (!isFinite(t0)) return '';
  const sec = Math.max(0, Math.floor(((now || Date.now()) - t0) / 1000));
  if (sec < 60) return `há ${sec} s`;
  const min = Math.floor(sec / 60), s = sec % 60;
  if (min < 60) return `há ${min} min ${s} s`;
  return `há ${Math.floor(min / 60)} h ${min % 60} min`;
}
function refreshElapsed(scope) {
  if (!scope) return; const now = Date.now();
  scope.querySelectorAll('[data-elapsed]').forEach((el) => { const txt = jobElapsed(el.dataset.start, now); if (txt) el.textContent = ' · ' + txt; });
}
function startIngestClock(main) {
  if (DB._ingestClock) { clearInterval(DB._ingestClock); DB._ingestClock = null; }
  refreshElapsed(main);
  DB._ingestClock = setInterval(() => {
    if (!document.body.contains(main)) { clearInterval(DB._ingestClock); DB._ingestClock = null; return; }
    if (main.querySelector('[data-elapsed]')) refreshElapsed(main);
  }, 1000);
}
function elapsedHtml(startedAt) { const t = jobElapsed(startedAt); return startedAt && t ? ` <span class="muted" data-elapsed data-start="${escAttr(startedAt)}"> · ${esc(t)}</span>` : ''; }

/* ---------- exclusão lógica da fila: diálogos e fluxo (RN-003 / CT-013) ---------- */
function cancelConfirmBody(job, wholeUpload) {
  const up = jobFile(job); const name = up.original_filename || 'arquivo';
  const v = (job.job_version || 1) > 1 ? ` (versão v${job.job_version})` : '';
  const also = wholeUpload ? uploadJobsOf(job.upload_id).filter((j) => j.id !== job.id && CANCELLABLE_JOB_STATUS.includes(j.status) && !DB.state.extraction_approvals.some((a) => a.job_id === j.id)) : [];
  return `<p>O envio <b>${esc(name)}</b>${v} sai da <b>fila de processamento e revisão</b>.</p>
    <ul style="margin:8px 0 0 18px">
      <li>Ele <b>não será ativado</b> e deixa de aparecer na fila.</li>
      <li>O arquivo, os itens já extraídos, as aprovações e o consumo de IA <b>permanecem no histórico de auditoria</b> (RN-003: sem exclusão física).</li>
      <li>O mesmo arquivo <b>poderá ser enviado novamente</b> depois.</li>
    </ul>
    ${also.length ? `<p class="mt8"><b>${also.length} versão(ões) anterior(es)</b> deste mesmo envio, ainda na fila, também ${also.length === 1 ? 'será excluída' : 'serão excluídas'}.</p>` : ''}
    <label class="fld mt8">Motivo (opcional)<input type="text" id="cancel-reason" maxlength="200" placeholder="Ex.: arquivo enviado por engano"></label>`;
}
function confirmCancelDlg(job, wholeUpload) {
  return new Promise((res) => {
    modal({ title: 'Excluir envio da fila?', body: cancelConfirmBody(job, wholeUpload), foot: `<button class="btn" data-a="no">Manter na fila</button><button class="btn danger" data-a="yes">Excluir da fila</button>`, onMount: (b, close) => {
      b.parentElement.querySelector('[data-a=no]').onclick = () => { close(); res(null); };
      b.parentElement.querySelector('[data-a=yes]').onclick = () => { const reason = (b.querySelector('#cancel-reason').value || '').trim(); close(); res({ reason }); };
    } });
  });
}
/* Job já ativado (approved) nunca é excluído pela fila: mostra a orientação correta e não altera nada. */
function explainActivatedDlg(job) {
  const up = jobFile(job); const ver = DB.state.document_versions.find((v) => v.source_upload_id === job.upload_id);
  const href = ver ? '#/documentos/' + ver.document_id : '#/documentos';
  modal({ title: 'Envio já ativado: não pode ser excluído', body: `<p>O arquivo <b>${esc(up.original_filename || '')}</b> já foi revisado, assinado e ativado. Por isso ele <b>não pode ser excluído pela fila</b> (RN-003).</p><p>Para retirá-lo de uso, trate no documento: abra o documento e registre uma <b>nova revisão</b> (que substitui a atual) ou torne a revisão <b>obsoleta</b>. O histórico da ingestão permanece na trilha de auditoria.</p>`, foot: `<button class="btn" data-a="close">Fechar</button><a class="btn primary" href="${href}" data-a="open">Abrir documento</a>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=close]').onclick = close; b.parentElement.querySelector('[data-a=open]').onclick = close; } });
}
async function runCancelFlow(job, onDone) {
  if (!job) return;
  if (job.status === 'approved') { explainActivatedDlg(job); return; }
  const whole = !uploadHasActivation(job.upload_id) && ((latestLiveJobOf(job.upload_id) || {}).id === job.id);
  const ans = await confirmCancelDlg(job, whole); if (!ans) return;
  try {
    const r = await cancelIngestion(job.id, ans.reason);
    toast(r.uploadCancelled ? 'Envio excluído da fila. O histórico de auditoria foi preservado e o arquivo pode ser enviado novamente.' : 'Versão excluída da fila. O histórico de auditoria foi preservado.', 'ok', 6500);
    if (onDone) onDone(r);
  } catch (e) { toast(e.message, 'err', 8000); if (e.code === 409 && /já foi ativado/.test(e.message)) explainActivatedDlg(job); }
}
/* Histórico de versões anteriores do mesmo envio (inserido sob demanda ao clicar em "Histórico"). */
function jobHistoryRow(job, canCancel) {
  const older = DB.state.extraction_jobs.filter((x) => x.upload_id === job.upload_id && x.id !== job.id).sort((a, b) => (b.job_version || 1) - (a.job_version || 1));
  return older.map((x) => { const st = x.item_stats; const dead = x.status === 'cancelled'; const approved = x.status === 'approved';
    const acts = dead ? `<span class="hint">em ${fmtDateTime(x.cancelled_at || x.finished_at || x.created_at)}</span>`
      : `${approved ? '' : badge('Substituída', 'gray')} <a class="btn xs" href="#/ingestao/${x.id}">Abrir</a>${canCancel ? (CANCELLABLE_JOB_STATUS.includes(x.status) ? `<button class="btn xs danger" data-cancel-job="${x.id}">Excluir</button>` : `<button class="btn xs" data-locked="${x.id}" title="Já ativado: veja como proceder">🔒 Excluir</button>`) : ''}`;
    return `<tr class="hist-sub"><td><span class="badge gray">v${x.job_version || 1}</span> ${esc((jobFile(x)).original_filename || '')}</td><td>—</td><td>${badge(STATUS_LABEL[x.status] || x.status, STATUS_COLOR[x.status] || 'gray')}${x.cancel_reason ? `<div class="hint">${esc(x.cancel_reason)}</div>` : ''}</td><td>${st ? `<span class="conf high">${st.high}</span> <span class="conf mid">${st.mid}</span> <span class="conf low">${st.low}</span>` : '—'}</td><td class="nowrap">${x.input_tokens || x.output_tokens ? fmtNum(x.input_tokens) + '/' + fmtNum(x.output_tokens) : '—'}</td><td>${fmtDateTime(x.created_at)}</td><td class="nowrap">${acts}</td></tr>`;
  }).join('');
}
function toggleJobHistory(btn, canCancel, bindCancel) {
  const tr = btn.closest('tr[data-job]'); if (!tr) return; const j = by(DB.state.extraction_jobs, btn.dataset.hist); if (!j) return;
  const next = tr.nextElementSibling;
  if (next && next.classList.contains('hist-row')) { const open = next.hidden; next.hidden = !open; btn.setAttribute('aria-expanded', String(open)); return; }
  const hr = document.createElement('tr'); hr.className = 'hist-row';
  hr.innerHTML = `<td colspan="7" style="background:var(--gray-l,#f8fafc);padding:8px 12px"><div class="hint mb8"><b>Versões anteriores deste envio</b> — a versão mais recente (v${j.job_version || 1}) é a única exibida na fila; as anteriores ficam aqui como histórico e não são processadas de novo.</div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Versão</th><th>Etapa</th><th>Status</th><th>Itens (A/M/B)</th><th>Consumo</th><th>Data (UTC-3)</th><th>Ação</th></tr></thead><tbody>${jobHistoryRow(j, canCancel)}</tbody></table></div></td>`;
  tr.after(hr); btn.setAttribute('aria-expanded', 'true'); bindCancel(hr);
}

Routes.ingestao = { module: 'ingestao', render: async (p, q, main) => {
  if (DB._unsubReview) { DB._unsubReview(); DB._unsubReview = null; }
  require('ingestao', 'V'); const s = DB.state; const readOnly = !can('ingestao', 'C');
  const unresolved = s.unresolved_references.filter((r) => r.status === 'open');
  /* Fila: somente jobs não cancelados de uploads não cancelados; exibe apenas a versão mais recente de cada upload
     (as anteriores ficam no botão "Histórico", marcadas como substituídas). */
  const canCancel = can('ingestao', 'A');
  const queue = ingestionQueue();
  const cancelledTotal = s.extraction_jobs.filter((j) => j.status === 'cancelled').length;
  const usage = monthlyUsage(); const lim = S().ai.monthly_token_limit || 0;
  const off = DB._unsubJobs; if (off) off(); DB._unsubJobs = Bus.on('job', (job) => { const row = main.querySelector(`[data-job="${job.id}"]`); if (row) { const bar = row.querySelector('.progress span'); if (bar) bar.style.width = job.progress_pct + '%'; const st = row.querySelector('[data-st]'); if (st) st.innerHTML = jobRowStatus(job); const sp = row.querySelector('[data-step]'); if (sp) sp.textContent = job.step || ''; } if (job.status === 'failed' && job.error_message) toast(job.error_message, 'err', 8000); });
  const jobRowStatus = (j) => j.status === 'processing' ? `<div class="progress"><span style="width:${j.progress_pct}%"></span></div><div class="hint"><span data-step>${esc(j.step || '')}</span>${elapsedHtml(j.started_at)}</div>` : badge(STATUS_LABEL[j.status] || j.status, STATUS_COLOR[j.status] || 'gray');
  main.innerHTML = `${crumbs([{ label: 'Ingestão IA' }])}
    ${pageHead('Ingestão Inteligente de Documentos (POPs e RQs)', `<span class="badge teal">Motor: ${esc(providerLabel(S().ai))}</span>${lim ? `<span class="badge ${usage.tokens >= lim ? 'red' : usage.tokens >= lim * 0.8 ? 'amber' : 'blue'}">Consumo ${fmtNum(usage.tokens)} / ${fmtNum(lim)} tokens</span>` : ''}`, 'Motor de Ingestão por IA · Human-in-the-loop: nada é ativado sem revisão e assinatura do RT')}
    <div id="assistant-bar"></div>
    ${!readOnly ? `<div class="drop" id="drop"><div style="font-size:30px">📤</div><b>Arraste aqui seus POPs, MAN e RQs</b><br><small>.docx · .pdf (digital ou escaneado) · .xlsx · .jpg/.png — até ${S().upload.max_batch} arquivos por vez, ${S().upload.max_mb} MB cada, PDF até ${S().upload.max_pages} páginas</small><div class="mt12"><button class="btn primary" id="pick">Selecionar arquivos</button><input type="file" id="files" multiple accept=".docx,.pdf,.xlsx,.jpg,.jpeg,.png" hidden></div></div>` : ''}
    ${unresolved.length ? `<div class="card tight mt16 alert warn" style="border-color:var(--warn-line)"><b>⚠️ Pendências de Referências Cruzadas (${unresolved.length}):</b> ${unresolved.length === 1 ? 'documento citado ainda não foi enviado' : 'documentos citados ainda não foram enviados'}<ul style="margin:8px 0 0 18px">${unresolved.map((r) => { const src = docById(r.source_document_id); return `<li>${src ? `<a href="#/documentos/${src.id}">${esc(src.code)}</a>` : 'Documento'} cita <b>${esc(r.referenced_code)}</b> (${esc(REL_LABEL[r.relation_type] || r.relation_type)}) — ainda não enviado ${!readOnly ? `<button class="btn xs" data-send="${escAttr(r.referenced_code)}">Enviar ${esc(r.referenced_code)}</button>` : ''}</li>`; }).join('')}</ul><p class="hint mt8">O vínculo é resolvido automaticamente quando o documento citado for enviado e aprovado pelo RT.</p></div>` : ''}
    <h3 class="section-title">Fila de Processamento e Revisão</h3>
    <div class="card flush"><div style="padding:10px"><table class="tbl"><thead><tr><th>Arquivo</th><th>Etapa</th><th>Status</th><th>Itens (A/M/B)</th><th>Consumo</th><th>Data (UTC-3)</th><th>Ação</th></tr></thead><tbody>
    ${queue.length ? queue.map(({ current: j, older }) => { const up = jobFile(j); const st = j.item_stats; return `<tr data-job="${j.id}"><td><div class="row gap4">📄<span><b>${esc(up.original_filename)}</b>${(j.job_version || 1) > 1 ? ` <span class="badge gray">v${j.job_version}</span>` : ''}${j.diff_mode ? ' <span class="badge amber" title="Nova revisão de documento existente">Diff</span>' : ''}${j.demo ? ' <span class="badge purple">demo</span>' : ''}${older.length ? ` <button class="btn xs ghost" data-hist="${j.id}" aria-expanded="false" title="Ver versões anteriores deste envio">🕘 Histórico (${older.length})</button>` : ''}<br><small class="muted">${esc(up.detected_doc_code || 'código não detectado')} · ${fmtNum(Math.round((up.file_size_bytes || 0) / 1024))} KB · ${esc(providerShortLabel(j.ai_provider))}${j.ocr_used ? ' · OCR ' + Math.round((j.ocr_quality_score || 0) * 100) + '%' : ''}${up.sha256_hash ? ' · SHA ' + up.sha256_hash.slice(0, 10) : ''}</small></span></div></td>
      <td data-st>${jobRowStatus(j)}</td><td>${badge(STATUS_LABEL[j.status] || j.status, STATUS_COLOR[j.status] || 'gray')}${j.error_message && j.status === 'failed' ? `<div class="hint" style="max-width:260px">${esc(j.error_message)}</div>` : ''}</td>
      <td>${st ? `<span class="conf high">${st.high}</span> <span class="conf mid">${st.mid}</span> <span class="conf low">${st.low}</span>` : '—'}</td><td class="nowrap">${j.input_tokens || j.output_tokens ? fmtNum(j.input_tokens) + '/' + fmtNum(j.output_tokens) : '—'}</td><td>${fmtDateTime(j.created_at)}</td>
      <td class="nowrap">${['ready_review', 'approved'].includes(j.status) || j.status === 'failed' && j.structured_output_json ? `<a class="btn xs ${j.status === 'ready_review' ? 'primary' : ''}" href="#/ingestao/${j.id}">${j.status === 'ready_review' ? (can('ingestao', 'A') ? 'Revisar' : 'Ver') : j.status === 'approved' ? 'Ver ativação' : 'Ver'}</a>` : ''}${!readOnly && ['failed', 'ready_review', 'approved'].includes(j.status) ? `<button class="btn xs" data-rep="${j.id}" title="Nova versão de job, preservando o histórico">Reprocessar</button>` : ''}${canCancel ? (j.status === 'approved' ? `<button class="btn xs" data-locked="${j.id}" title="Já ativado: veja como proceder">🔒 Excluir</button>` : `<button class="btn xs danger" data-cancel-job="${j.id}" title="Excluir da fila (exclusão lógica, com auditoria)">🗑 Excluir</button>`) : ''}</td></tr>`; }).join('') : `<tr><td class="empty" colspan="7">${cancelledTotal ? 'Nenhum envio na fila. Os envios excluídos ficam no histórico de auditoria e o mesmo arquivo pode ser reenviado.' : 'Nenhum documento enviado ainda. Envie um POP, MAN ou RQ para começar.'}</td></tr>`}</tbody></table></div></div>
    ${cancelledTotal ? `<p class="hint mt8" style="padding:0 4px">🗑 ${cancelledTotal} ${cancelledTotal === 1 ? 'versão de envio excluída' : 'versões de envio excluídas'} da fila — o histórico permanece em Configurações › Auditoria e o mesmo arquivo pode ser reenviado.</p>` : ''}
    <div class="grid3 mt16">
      <div class="card tight"><b>Limites configuráveis</b><ul class="hint" style="margin:6px 0 0 16px"><li>${S().upload.max_mb} MB por arquivo</li><li>${S().upload.max_pages} páginas por PDF</li><li>${S().upload.max_batch} arquivos por lote</li></ul></div>
      <div class="card tight"><b>Privacidade e LGPD</b><p class="hint mt8">Mascaramento de dados pessoais antes do provedor externo: <b>${S().ai.mask_pii !== false ? 'ativado' : 'desativado'}</b>. Provedor: <b>${esc(providerLabel(S().ai))}</b>. O motor local não envia dados para fora do navegador.</p></div>
      <div class="card tight"><b>Consumo mensal (${monthLabel(monthKey())})</b><ul class="hint" style="margin:6px 0 0 16px"><li>Documentos processados: ${usage.docs}</li><li>Tokens de entrada / saída: ${fmtNum(usage.input)} / ${fmtNum(usage.output)}</li><li>${lim ? 'Limite: ' + fmtNum(lim) : 'Sem limite configurado'}</li></ul></div>
    </div>`;
  if (!readOnly) {
    const drop = main.querySelector('#drop'), fi = main.querySelector('#files'); main.querySelector('#pick').onclick = () => fi.click();
    fi.onchange = async () => { clearTimeout(window.__navJob); const fs = [...fi.files]; fi.value = ''; if (fs.length) { const jobs = await createUploads(fs); if (jobs.length === 1) window.__navJob = setTimeout(() => { if (document.body.contains(drop)) location.hash = '#/ingestao/' + jobs[0].id; }, 900); else toast(jobs.length + ' arquivo(s) enviados para a fila.', 'ok'); } };
    ['dragover', 'dragenter'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over'); })); ['dragleave', 'drop'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove('over'); })); drop.addEventListener('drop', (ev) => { const fs = [...ev.dataTransfer.files]; if (fs.length) { createUploads(fs).then((jobs) => jobs.length === 1 && setTimeout(() => (location.hash = '#/ingestao/' + jobs[0].id), 900)); } });
    main.querySelectorAll('[data-rep]').forEach((b) => (b.onclick = async () => { if (!(await confirmDlg('Reprocessar com IA? Será criada uma nova versão do job; itens já aprovados permanecem intactos até nova revisão.', { yes: 'Reprocessar' }))) return; try { await reprocessJob(by(DB.state.extraction_jobs, b.dataset.rep)); toast('Reprocessamento iniciado.', 'ok'); route(); } catch (e) { toast(e.message, 'err'); } }));
    main.querySelectorAll('[data-send]').forEach((b) => (b.onclick = () => { fi.accept = '.docx,.pdf,.xlsx,.jpg,.jpeg,.png'; fi.dataset.expect = b.dataset.send; fi.click(); }));
  }
  /* Excluir da fila (somente perfil com "A" em ingestão — RT) e histórico de versões anteriores */
  const backToQueue = () => { if (location.hash === '#/ingestao') route(); else location.hash = '#/ingestao'; };
  const bindCancel = (scope) => {
    scope.querySelectorAll('[data-cancel-job]').forEach((b) => (b.onclick = () => runCancelFlow(by(DB.state.extraction_jobs, b.dataset.cancelJob), backToQueue)));
    scope.querySelectorAll('[data-locked]').forEach((b) => (b.onclick = () => explainActivatedDlg(by(DB.state.extraction_jobs, b.dataset.locked))));
  };
  if (canCancel) bindCancel(main);
  main.querySelectorAll('[data-hist]').forEach((b) => (b.onclick = () => toggleJobHistory(b, canCancel, bindCancel)));
  if (typeof AssistantUI !== 'undefined') AssistantUI.mount(main);
  startIngestClock(main);
} };

/* ---------- Resumo amigável de cada tipo de item ---------- */
function payloadView(type, p) {
  switch (type) {
    case 'metadata': return `<dl class="kv"><dt>Código / Tipo</dt><dd><b>${esc(p.code)}</b> · ${esc(DOC_TYPES[p.doc_type] || p.doc_type)}</dd><dt>Título</dt><dd>${esc(p.title)}</dd><dt>Revisão</dt><dd>${esc(p.revision)}</dd><dt>Emissão / Validade</dt><dd>${fmtDate(p.issue_date)} / ${fmtDate(p.expiry_date)}</dd><dt>Setores</dt><dd>${(p.applicable_areas || []).map(esc).join(', ') || '—'}</dd><dt>Responsáveis</dt><dd>${(p.responsible_roles || []).map(esc).join(', ') || '—'}</dd></dl>`;
    case 'routine': return `<dl class="kv"><dt>Regra exata</dt><dd>${esc(p.exact_rule)}</dd><dt>Periodicidade</dt><dd>${esc(FREQ_LABEL[p.frequency_type] || p.frequency_type)}${p.interval_days !== 1 ? ' · ' + p.interval_days + ' dias' : ''}</dd><dt>Responsável / Setor</dt><dd>${esc(p.responsible_role || '—')} · ${esc(p.target_department || '—')}</dd><dt>RQs associados</dt><dd>${(p.related_rq_codes || []).map(esc).join(', ') || '—'}</dd></dl>`;
    case 'event_trigger': return `<dl class="kv"><dt>Evento</dt><dd><b>${esc(TRIGGER_LABEL[p.trigger_event] || p.trigger_event)}</b></dd><dt>Ação obrigatória</dt><dd>${esc(p.mandatory_action)}</dd><dt>Prazo regulatório citado</dt><dd>${p.regulatory_deadline_rule ? esc(p.regulatory_deadline_rule) : '<i>não citado no documento</i>'}</dd><dt>RQs exigidos</dt><dd>${(p.related_rq_codes || []).map(esc).join(', ') || '—'}</dd></dl>`;
    case 'form_template': return `<dl class="kv"><dt>Nome</dt><dd>${esc(p.name)}</dd><dt>Impressão</dt><dd>A4 ${p.print_orientation === 'landscape' ? 'Paisagem' : 'Retrato'}${p.rows_per_page ? ' · ' + p.rows_per_page + ' linhas/folha' : ''}</dd><dt>Modo rápido mobile</dt><dd>${p.quick_mobile_mode === 'batch_grid' ? '⬛ Lançamento em lote (grade)' : p.quick_mobile_mode === 'single_tap' ? '👉 1 toque' : 'nenhum'}</dd><dt>Grade</dt><dd>${p.grid ? (p.grid.days || '—') + ' dias · legenda ' + (p.grid.legend || []).map(esc).join('/') : '—'}</dd></dl>`;
    case 'form_template_field': return `<div class="row"><b>${esc(p.label)}</b><span class="badge blue">${esc(p.type)}</span>${p.required ? '<span class="badge amber">obrigatório</span>' : ''}${p.unit ? `<span class="badge gray">${esc(p.unit)}</span>` : ''}${p.min != null ? `<span class="badge gray">${p.min}–${p.max}</span>` : ''}${(p.options || []).length ? `<span class="hint">opções: ${p.options.map(esc).join(', ')}</span>` : ''}</div>`;
    case 'equipment_plan': return `<dl class="kv"><dt>Escopo</dt><dd>${esc(p.equipment_scope)}</dd><dt>Tipo de manutenção</dt><dd><b>${esc(MT_LABEL[p.maintenance_type] || p.maintenance_type)}</b></dd><dt>Periodicidade</dt><dd>${p.interval_days ? p.interval_days + ' dias' : '<i>sem prazo fixo (por evento)</i>'}</dd><dt>Faixa aceitável</dt><dd>${p.acceptable_range ? `${p.acceptable_range.min} a ${p.acceptable_range.max} ${p.acceptable_range.unit}` : '—'}</dd><dt>Alvo no cadastro</dt><dd>${resolveEquipmentTargets(p).map((e) => e.tag_code).join(', ') || '<i>nenhum equipamento cadastrado corresponde</i>'}</dd></dl>`;
    case 'cross_reference': return `<div>${esc(p.target_code)} <span class="badge gray">${esc(REL_LABEL[p.relation] || p.relation)}</span> ${activeDocByCode(p.target_code) ? badge('já cadastrado', 'green') : badge('ainda não enviado → referência pendente', 'amber')}</div>`;
    case 'training': return `<div>Público: <b>${esc(p.role_or_area)}</b> — ${esc(p.reason)} <span class="hint">(${impactedUsers([p]).length} colaborador(es) impactado(s))</span></div>`;
    case 'kpi': return `<dl class="kv"><dt>Indicador</dt><dd>${esc(p.name)}</dd><dt>Meta</dt><dd>${p.target_value != null ? p.target_value + ' ' + (p.unit || '%') : '<i>não citada</i>'}</dd><dt>Medição</dt><dd>${esc(p.measure_rule)}</dd><dt>Frequência / Fonte</dt><dd>${esc(p.frequency || '—')} · ${(p.source_rq_codes || []).map(esc).join(', ') || '—'}</dd></dl>`;
  }
  return esc(JSON.stringify(p));
}
function editForm(type, p) {
  const f = (label, name, value, attrs = '') => `<label class="fld">${label}<input type="text" name="${name}" value="${escAttr(value ?? '')}" ${attrs}></label>`;
  const o = (label, name, value, opts) => `<label class="fld">${label}<select name="${name}">${opts.map((x) => `<option value="${escAttr(x[0])}" ${String(value) === String(x[0]) ? 'selected' : ''}>${esc(x[1])}</option>`).join('')}</select></label>`;
  switch (type) {
    case 'metadata': return `<div class="form-grid">${f('Código', 'code', p.code)}${o('Tipo', 'doc_type', p.doc_type, Object.entries(DOC_TYPES))}${f('Título', 'title', p.title)}${f('Revisão', 'revision', p.revision, 'placeholder="R03"')}${f('Emissão (AAAA-MM-DD)', 'issue_date', p.issue_date, 'type=date')}${f('Validade (AAAA-MM-DD)', 'expiry_date', p.expiry_date, 'type=date')}${f('Setores (separados por vírgula)', 'applicable_areas', (p.applicable_areas || []).join(', '))}${f('Responsáveis (separados por vírgula)', 'responsible_roles', (p.responsible_roles || []).join(', '))}</div>`;
    case 'routine': return `<div class="form-grid">${f('Título', 'title', p.title)}${o('Periodicidade', 'frequency_type', p.frequency_type, Object.entries(FREQ_LABEL))}${f('Intervalo (dias)', 'interval_days', p.interval_days, 'type=number min=1')}${f('Responsável', 'responsible_role', p.responsible_role)}${f('Setor', 'target_department', p.target_department)}${f('RQs associados (vírgula)', 'related_rq_codes', (p.related_rq_codes || []).join(', '))}</div><label class="fld mt8">Regra exata<textarea name="exact_rule">${esc(p.exact_rule)}</textarea></label>`;
    case 'event_trigger': return `<div class="form-grid">${o('Evento', 'trigger_event', p.trigger_event, Object.entries(TRIGGER_LABEL))}${f('Prazo citado (vazio se não citado)', 'regulatory_deadline_rule', p.regulatory_deadline_rule)}${f('Responsável', 'responsible_role', p.responsible_role)}${f('RQs exigidos (vírgula)', 'related_rq_codes', (p.related_rq_codes || []).join(', '))}</div><label class="fld mt8">Ação obrigatória<textarea name="mandatory_action">${esc(p.mandatory_action)}</textarea></label>`;
    case 'form_template': return `<div class="form-grid">${f('Nome', 'name', p.name)}${o('Orientação de impressão', 'print_orientation', p.print_orientation, [['portrait', 'A4 Retrato'], ['landscape', 'A4 Paisagem']])}${f('Linhas por folha (vazio = auto)', 'rows_per_page', p.rows_per_page, 'type=number min=1')}${o('Modo rápido mobile', 'quick_mobile_mode', p.quick_mobile_mode, [['none', 'Nenhum'], ['batch_grid', 'Lançamento em lote (grade)'], ['single_tap', '1 toque']])}</div>`;
    case 'form_template_field': { const types = ['text', 'longtext', 'number', 'date', 'time', 'boolean', 'single_select', 'multi_select', 'checklist', 'table', 'photo', 'signature']; return `<div class="form-grid">${f('Rótulo', 'label', p.label)}${o('Tipo', 'type', p.type, types.map((t) => [t, t]))}${f('Unidade', 'unit', p.unit)}${f('Mínimo', 'min', p.min, 'type=number')}${f('Máximo', 'max', p.max, 'type=number')}${f('Opções (vírgula)', 'options', (p.options || []).join(', '))}</div><label class="chk mt8"><input type="checkbox" name="required" ${p.required ? 'checked' : ''}> Campo obrigatório</label>`; }
    case 'equipment_plan': return `<div class="form-grid">${f('Escopo', 'equipment_scope', p.equipment_scope)}${f('Tipo', 'maintenance_type_label', MT_LABEL[p.maintenance_type] || p.maintenance_type, 'disabled')}${f('Intervalo (dias; vazio = por evento)', 'interval_days', p.interval_days, 'type=number min=1')}${f('Faixa mínima', 'min', p.acceptable_range ? p.acceptable_range.min : '')}${f('Faixa máxima', 'max', p.acceptable_range ? p.acceptable_range.max : '')}${f('Unidade', 'unit', p.acceptable_range ? p.acceptable_range.unit : '')}${f('TAGs (vírgula)', 'equipment_tags', (p.equipment_tags || []).join(', '))}</div>`;
    case 'cross_reference': return `<div class="form-grid">${f('Código de destino', 'target_code', p.target_code)}${o('Relação', 'relation', p.relation, Object.entries(REL_LABEL))}</div>`;
    case 'training': return `<div class="form-grid">${f('Cargo / Setor', 'role_or_area', p.role_or_area)}${f('Motivo', 'reason', p.reason)}</div>`;
    case 'kpi': return `<div class="form-grid">${f('Indicador', 'name', p.name)}${f('Meta', 'target_value', p.target_value, 'type=number')}${f('Unidade', 'unit', p.unit)}${o('Frequência', 'frequency', p.frequency || 'monthly', [['weekly', 'Semanal'], ['monthly', 'Mensal'], ['yearly', 'Anual']])}${f('RQs de origem (vírgula)', 'source_rq_codes', (p.source_rq_codes || []).join(', '))}</div><label class="fld mt8">Forma de medição<textarea name="measure_rule">${esc(p.measure_rule)}</textarea></label>`;
  }
  return '';
}
function readEditForm(type, form, p) {
  const v = (n) => { const el = form.querySelector(`[name="${n}"]`); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : undefined; };
  const list = (str) => String(str || '').split(',').map((x) => x.trim()).filter(Boolean);
  const out = { ...p };
  const set = (k, val) => { if (val !== undefined) out[k] = val; };
  if (type === 'metadata') { ['code', 'title', 'revision', 'doc_type'].forEach((k) => set(k, v(k))); ['issue_date', 'expiry_date'].forEach((k) => set(k, v(k) || null)); set('applicable_areas', list(v('applicable_areas'))); set('responsible_roles', list(v('responsible_roles'))); }
  else if (type === 'routine') { ['title', 'frequency_type', 'responsible_role', 'target_department', 'exact_rule'].forEach((k) => set(k, v(k))); set('interval_days', +v('interval_days')); set('related_rq_codes', list(v('related_rq_codes'))); }
  else if (type === 'event_trigger') { ['trigger_event', 'responsible_role', 'mandatory_action'].forEach((k) => set(k, v(k))); set('regulatory_deadline_rule', v('regulatory_deadline_rule') || null); set('related_rq_codes', list(v('related_rq_codes'))); }
  else if (type === 'form_template') { set('name', v('name')); set('print_orientation', v('print_orientation')); set('rows_per_page', v('rows_per_page') ? +v('rows_per_page') : null); set('quick_mobile_mode', v('quick_mobile_mode')); }
  else if (type === 'form_template_field') { set('label', v('label')); set('type', v('type')); set('unit', v('unit') || null); set('min', v('min') !== '' && v('min') != null ? +v('min') : null); set('max', v('max') !== '' && v('max') != null ? +v('max') : null); set('options', list(v('options'))); set('required', v('required')); if (out.key === '' || !out.key) out.key = normKey(out.label).replace(/\s+/g, '_'); }
  else if (type === 'equipment_plan') { set('equipment_scope', v('equipment_scope')); set('interval_days', v('interval_days') ? +v('interval_days') : null); const mn = v('min'), mx = v('max'); set('acceptable_range', mn !== '' && mx !== '' ? { min: +mn, max: +mx, unit: v('unit') || '°C' } : null); set('equipment_tags', list(v('equipment_tags'))); }
  else if (type === 'cross_reference') { set('target_code', v('target_code')); set('relation', v('relation')); }
  else if (type === 'training') { set('role_or_area', v('role_or_area')); set('reason', v('reason')); }
  else if (type === 'kpi') { set('name', v('name')); set('target_value', v('target_value') !== '' ? +v('target_value') : null); set('unit', v('unit') || null); set('frequency', v('frequency')); set('source_rq_codes', list(v('source_rq_codes'))); set('measure_rule', v('measure_rule')); }
  return out;
}
const ITEM_SCHEMA_KEY = { metadata: 'document_metadata', routine: 'routines', event_trigger: 'event_triggers', form_template: 'form_template', form_template_field: 'fields', equipment_plan: 'equipment_plans', cross_reference: 'cross_references', training: 'training_targets', kpi: 'kpis' };
const itemSchema = (type) => type === 'form_template_field' ? INGESTION_SCHEMA.properties.form_template.properties.fields.items : INGESTION_SCHEMA.properties[ITEM_SCHEMA_KEY[type]] ? (INGESTION_SCHEMA.properties[ITEM_SCHEMA_KEY[type]].items || INGESTION_SCHEMA.properties[ITEM_SCHEMA_KEY[type]]) : null;

Routes.ingestao_review = { module: 'ingestao', render: async (p, q, main) => {
  if (DB._unsubReview) { DB._unsubReview(); DB._unsubReview = null; }
  require('ingestao', 'V'); const job = by(DB.state.extraction_jobs, p[0]); if (!job) throw new AppError('Job não encontrado.'); const up = jobFile(job); const items = jobItems(job); const cancelled = job.status === 'cancelled'; const readOnly = !can('ingestao', 'A') || cancelled; const canCancel = can('ingestao', 'A') && !cancelled; const live = ['queued', 'processing'].includes(job.status);
  const meta = items.find((i) => i.item_type === 'metadata'); const code = meta ? payloadOf(meta).code : (up.detected_doc_code || '—');
  const counts = {}; REVIEW_TABS.forEach((t) => (counts[t] = items.filter((i) => ITEM_META[i.item_type] && ITEM_META[i.item_type].tab === t).length));
  const blocked = job.status === 'failed' && !job.structured_output_json;
  const cancelledEmpty = cancelled && !items.length;
  main.innerHTML = `${crumbs([{ label: 'Ingestão IA', href: '#/ingestao' }, { label: up.original_filename }, { label: job.diff_mode ? 'Modo Diff' : 'Revisão' }])}
    <div class="page-head"><div><h1>Ingestão IA › ${job.diff_mode ? `Comparação de Revisões: ${esc(code)} — ${esc(meta ? payloadOf(meta).revision : '')} vs ${esc(job.previous_version_id ? (by(DB.state.document_versions, job.previous_version_id) || {}).revision_code : '')}` : 'Revisão da Extração'}</h1><span data-review-id="${job.id}" hidden></span><div class="marquee">📄 ${esc(up.original_filename)} · <span id="job-live-badge">${badge(STATUS_LABEL[job.status] || job.status, STATUS_COLOR[job.status] || 'gray')}</span> ${job.diff_mode ? badge('Modo Diff', 'amber') : ''} ${job.ocr_used ? badge('OCR ' + Math.round((job.ocr_quality_score || 0) * 100) + '%', (job.ocr_quality_score || 0) >= 0.6 ? 'green' : 'red') : ''} <span class="muted" id="job-live-meta">Motor: ${esc(providerShortLabel(job.ai_provider))} · ${esc(job.ai_model || '')} · ${job.pages || '—'} pág. · tokens ${fmtNum(job.input_tokens)}/${fmtNum(job.output_tokens)}${live ? ' · ' + esc(job.step || 'Na fila') + ' (' + Math.round(job.progress_pct || 0) + '%)' : ''}${job.masked_types && job.masked_types.length ? ' · LGPD: mascarado ' + job.masked_types.join(', ') : ''}</span></div></div>
      <div class="row">${canCancel && job.status === 'approved' ? `<button class="btn" id="cancel-job" title="Já ativado: veja como proceder">🔒 Excluir</button>` : ''}${canCancel && CANCELLABLE_JOB_STATUS.includes(job.status) ? `<button class="btn danger" id="cancel-job" title="Excluir da fila (exclusão lógica, com auditoria)">🗑 Excluir envio</button>` : ''}${!readOnly && !['processing', 'queued'].includes(job.status) ? `<button class="btn" id="rep">↻ Reprocessar com IA</button><button class="btn" id="approve-high" ${items.some((i) => i.confidence_score >= 0.85 && i.review_status === 'pending') ? '' : 'disabled'}>✔ Aprovar confiança alta</button><button class="btn primary" id="finish">Finalizar Revisão e Ativar</button>` : ''}<a class="btn" href="#/ingestao">Voltar à fila</a></div></div>
    ${live ? `<div class="card tight mb12" id="job-live-progress" style="padding:10px 12px"><div class="row" style="justify-content:space-between;gap:8px"><b id="job-live-step">${esc(job.step || 'Na fila')}</b><span class="muted" id="job-live-elapsed" data-elapsed data-start="${escAttr(job.started_at || '')}"></span><span id="job-live-pct" class="badge blue">${Math.round(job.progress_pct || 0)}%</span></div><div class="progress mt8"><span id="job-live-bar" style="width:${Math.max(0, Math.min(100, Number(job.progress_pct) || 0))}%"></span></div><div class="hint mt8">O processamento continua em segundo plano. Esta tela atualiza sozinha quando a extração terminar.</div></div>` : ''}
    ${cancelled ? `<div class="alert warn mb12"><b>🗑 Este envio foi excluído da fila${job.cancelled_at ? ' em ' + fmtDateTime(job.cancelled_at) : ''}${job.cancel_reason ? ' · Motivo: ' + esc(job.cancel_reason) : ''}.</b> O histórico (itens extraídos, aprovações, consumo de tokens e auditoria) foi preservado para rastreabilidade (RN-003). Ele não pode ser ativado; para usar este arquivo, envie-o novamente pela Ingestão IA.</div>` : ''}
    ${(job.warnings || []).length ? `<div class="alert warn mb12"><b>Alertas da camada de validação:</b><ul style="margin:4px 0 0 16px">${job.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${(job.low_pages || []).length ? `<p class="mt8">Páginas com baixa legibilidade (OCR): ${job.low_pages.join(', ')} — reenvie uma imagem mais nítida, se necessário.</p>` : ''}</div>` : ''}
    ${job.error_message ? `<div class="alert err mb12">⛔ ${esc(job.error_message)} ${job.last_error_code === 422 ? 'Nada foi ativado.' : ''}</div>` : ''}
    ${job.diff_mode ? `<div class="alert info mb12"><div>🔁 Nova revisão de documento já cadastrado — <b>Adicionados</b> <span class="badge green">${job.item_stats.added}</span> · <b>Alterados</b> <span class="badge amber">${job.item_stats.modified}</span> · <b>Removidos</b> <span class="badge red">${job.item_stats.removed}</span></div><small>Ao ativar, a versão anterior vira <b>Obsoleta</b> (histórico preservado) e os colaboradores dos setores impactados recebem <b>Nova Ciência</b>.</small></div>` : ''}
    ${blocked || cancelledEmpty ? emptyState(cancelled ? '🗑' : '🚫', cancelled ? 'Este envio foi excluído da fila. O histórico de auditoria foi preservado; para processar este arquivo, envie-o novamente pela Ingestão IA.' : 'Este arquivo não pôde ser processado. Corrija o problema apontado e reenvie, ou clique em "Reprocessar".') : `
    <div class="split">
      <div class="pane" id="src"><div class="pane-head">📄 DOCUMENTO ORIGINAL <span class="muted" style="font-weight:400">(${job.ocr_used ? 'texto via OCR' : 'conteúdo extraído'} · clique numa evidência à direita para destacar)</span></div><div id="src-blocks">${(job.raw_blocks || []).map((b, i) => renderBlock(b, i)).join('') || '<p class="muted">Sem conteúdo.</p>'}</div></div>
      <div class="pane" id="rev"><div class="pane-head">✨ ITENS EXTRAÍDOS PELA IA ${job.diff_mode ? badge('Modo Diff', 'amber') : ''}</div>
        <div style="position:sticky;top:0;background:var(--card);z-index:2;padding:6px 10px;border-bottom:1px solid var(--line)"><div class="tabs" style="margin:0">${REVIEW_TABS.map((t) => `<button data-tab="${t}" class="${counts[t] ? '' : 'dim'}" ${counts[t] ? '' : 'disabled'}>${t}${counts[t] ? `<span class="cnt">${counts[t]}</span>` : ''}</button>`).join('')}</div></div>
        <div id="items" style="padding:0 6px"></div>
        <div style="padding:10px;font-size:12px" class="muted">Alta ≥ 85% (verde) · Média 60–84% (amarelo) · Baixa < 60% (vermelho): exige conferência manual obrigatória antes da aprovação.</div>
        ${job.diff_mode ? `<div class="alert info" style="margin:0 10px 10px">ℹ️ Ao ativar: a revisão anterior vira <b>Obsoleta</b> e os colaboradores dos setores impactados recebem <b>Nova Ciência</b>.</div>` : ''}
      </div>
    </div>`}`;
  let curTab = REVIEW_TABS.find((t) => counts[t]) || 'Metadados'; let selId = items[0] ? items[0].id : null;
  const srcPane = main.querySelector('#src');
  function renderItems() {
    const box = main.querySelector('#items'); if (!box) return; const list = items.filter((i) => ITEM_META[i.item_type].tab === curTab);
    main.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === curTab));
    box.innerHTML = list.map((i) => { const p = i.edited_payload || i.proposed_payload; const decided = i.review_status !== 'pending'; const low = i.confidence_score < 0.6; const mid = i.confidence_score >= 0.6 && i.confidence_score < 0.85;
      return `<div class="item-card ${i.diff_type} ${decided ? 'decided' : ''} ${i.id === selId ? 'selected' : ''}" data-item="${i.id}">
        <div class="head">${badge(ITEM_META[i.item_type].label, 'gray')}${job.diff_mode && i.diff_type !== 'new' ? badge(STATUS_LABEL[i.diff_type] || i.diff_type, STATUS_COLOR[i.diff_type]) : ''}${confBadge(i.confidence_score)}${i.review_status !== 'pending' ? badge('Sua decisão: ' + (STATUS_LABEL[i.review_status] || i.review_status), STATUS_COLOR[i.review_status]) : ''}</div>
        ${i.before_payload && i.diff_type === 'modified' ? `<div class="body"><span class="diff-old">Antes: ${esc(diffKey(i))}</span><br><span class="diff-new">Agora: ${esc(diffKey(i, p))}</span></div>` : ''}
        <div class="body">${i.diff_type === 'removed' ? '<i>Item presente na versão vigente e ausente na nova extração. Aprovar = remover na ativação; Rejeitar = manter.</i>' : ''}${payloadView(i.item_type, p)}</div>
        ${i.source_anchor && i.source_anchor.block_id ? `<div class="ev" data-ev="${i.id}">📍 Evidência: pág. ${i.source_anchor.page || 1}, bloco ${esc(i.source_anchor.block_id)}${i.source_anchor.section ? ' — ' + esc(i.source_anchor.section) : ''} — "${esc((i.source_anchor.excerpt || '').slice(0, 140))}" [Destacar]</div>` : ''}
        ${low ? `<div class="alert warn mt8" style="padding:6px 8px">⚠️ Confiança baixa: conferência manual obrigatória antes de aprovar. <label class="chk"><input type="checkbox" data-check="${i.id}" ${i.checked ? 'checked' : ''}> Li o trecho original e confirmo</label></div>` : ''}
        <div class="acts">${!readOnly && !decided ? `<button class="btn sm primary" data-approve="${i.id}" ${low && !i.checked ? 'disabled title="Confirme a conferência manual"' : ''}>${i.diff_type === 'removed' ? 'Aprovar remoção' : mid || low ? 'Aprovar (confirmo)' : 'Aprovar'}</button><button class="btn sm" data-edit="${i.id}">Editar</button><button class="btn sm danger" data-reject="${i.id}">Rejeitar</button>` : ''}${!readOnly && decided ? `<button class="btn sm ghost" data-undo="${i.id}">Desfazer decisão</button>` : ''}</div>
        <div class="edit-slot" id="edit-${i.id}"></div></div>`; }).join('') || emptyState('✅', `Nenhum item na aba ${curTab}.`);
    box.querySelectorAll('[data-ev]').forEach((e) => (e.onclick = () => highlight(items.find((x) => x.id === e.dataset.ev))));
    box.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = async () => { const it = items.find((x) => x.id === b.dataset.approve); if (it.confidence_score < 0.85 && it.diff_type !== 'removed' && !(await confirmDlg(`Confiança ${it.confidence_score < 0.6 ? 'baixa' : 'média'} (${Math.round(it.confidence_score * 100)}%). Confirma a aprovação após revisar a evidência?`, { yes: 'Confirmar aprovação', title: 'Confirmação explícita' }))) return; it.review_status = 'approved'; it.reviewed_by = Auth.current().id; it.reviewed_at = nowUTC(); await DB.save(); renderItems(); }));
    box.querySelectorAll('[data-check]').forEach((c) => (c.onchange = async () => { const it = items.find((x) => x.id === c.dataset.check); it.checked = c.checked; if (c.checked) highlight(it); await DB.save(); renderItems(); }));
    box.querySelectorAll('[data-reject]').forEach((b) => (b.onclick = async () => { const it = items.find((x) => x.id === b.dataset.reject); it.review_status = 'rejected'; it.reviewed_by = Auth.current().id; it.reviewed_at = nowUTC(); await DB.save(); renderItems(); }));
    box.querySelectorAll('[data-undo]').forEach((b) => (b.onclick = async () => { const it = items.find((x) => x.id === b.dataset.undo); it.review_status = 'pending'; it.edited_payload = null; await DB.save(); renderItems(); }));
    box.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => { const it = items.find((x) => x.id === b.dataset.edit); const slot = box.querySelector('#edit-' + it.id); if (slot.innerHTML) { slot.innerHTML = ''; return; } const p = it.edited_payload || it.proposed_payload; slot.innerHTML = `<div class="card tight mt8" style="background:var(--primary-ll)"><div class="form-grid">${editForm(it.item_type, p)}</div><div class="row mt8"><button class="btn sm primary" data-save>Salvar edição</button><button class="btn sm" data-cancel>Cancelar</button></div><div class="field-err" data-err></div></div>`;
      highlight(it); slot.querySelector('[data-cancel]').onclick = () => (slot.innerHTML = ''); slot.querySelector('[data-save]').onclick = async () => { const np = readEditForm(it.item_type, slot, it.proposed_payload); const sch = itemSchema(it.item_type); const errs = sch ? validateSchema(np, sch) : []; if (errs.length) { slot.querySelector('[data-err]').textContent = errs.slice(0, 3).join('; '); return; } await DB.tx(() => { it.edited_payload = np; it.review_status = 'edited'; it.reviewed_by = Auth.current().id; it.reviewed_at = nowUTC(); audit('update', 'extracted_items', it.id, it.proposed_payload, np, 'Edição inline na revisão da extração'); }); renderItems(); }; }));
  }
  const diffKey = (i, p) => { const x = p || payloadOf(i); switch (i.item_type) { case 'routine': return `${FREQ_LABEL[x.frequency_type] || x.frequency_type} (${x.interval_days} dias) — ${x.title}`; case 'event_trigger': return x.mandatory_action; case 'form_template': return `${x.print_orientation} / ${x.quick_mobile_mode}`; case 'form_template_field': return `${x.label} (${x.type})`; case 'equipment_plan': return `${x.interval_days} dias / faixa ${x.acceptable_range ? x.acceptable_range.min + '-' + x.acceptable_range.max : '—'}`; case 'training': return x.role_or_area; case 'kpi': return `${x.name}: meta ${x.target_value}${x.unit || '%'}`; case 'cross_reference': return `${x.target_code}`; case 'metadata': return `${x.revision} ${x.title} [${(x.applicable_areas || []).join(', ')}]`; } return ''; };
  function highlight(it) { selId = it.id; srcPane.querySelectorAll('.doc-block.hit,.doc-table.hit').forEach((x) => x.classList.remove('hit')); const el = srcPane.querySelector(`[data-b="${it.source_anchor.block_id}"]`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('hit'); } main.querySelectorAll('.item-card').forEach((c) => c.classList.toggle('selected', c.dataset.item === it.id)); }
  main.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { curTab = b.dataset.tab; renderItems(); }));
  renderItems();
  const ah = main.querySelector('#approve-high'); if (ah) ah.onclick = async () => { const list = items.filter((i) => i.confidence_score >= 0.85 && i.review_status === 'pending' && i.diff_type !== 'removed'); await DB.tx(() => list.forEach((i) => { i.review_status = 'approved'; i.reviewed_by = Auth.current().id; i.reviewed_at = nowUTC(); })); toast(`${list.length} item(ns) de confiança alta aprovados. Itens de média/baixa exigem confirmação individual.`, 'ok'); renderItems(); };
  const cj = main.querySelector('#cancel-job'); if (cj) cj.onclick = () => runCancelFlow(job, () => { if (location.hash === '#/ingestao') route(); else location.hash = '#/ingestao'; });
  const rp = main.querySelector('#rep'); if (rp) rp.onclick = async () => { if (!(await confirmDlg('Reprocessar com IA cria uma nova versão do job (histórico preservado). Continuar?', { yes: 'Reprocessar' }))) return; try { const nj = await reprocessJob(job); location.hash = '#/ingestao/' + nj.id; } catch (e) { toast(e.message, 'err', 7000); } };
  const fin = main.querySelector('#finish'); if (fin) fin.onclick = async () => {
    if (job.status === 'approved') { toast('Este job já foi ativado.', 'info'); return; }
    const pending = items.filter((i) => i.review_status === 'pending'); if (pending.length) { toast(`Revise todos os itens antes de ativar: ${pending.length} pendente(s).`, 'warn'); curTab = ITEM_META[pending[0].item_type].tab; renderItems(); return; }
    const low = items.filter((i) => i.confidence_score < 0.6 && i.review_status === 'approved' && !i.checked); if (low.length) { toast(`${low.length} item(ns) de confiança baixa sem conferência manual.`, 'warn'); curTab = ITEM_META[low[0].item_type].tab; renderItems(); return; }
    const sm = activationSummary(job); const metaP = sm.meta;
    const m = modal({ title: 'Resumo da Ativação — o que será criado ou atualizado', size: 'lg', body: `<div class="alert info">Esta ativação é <b>atômica</b> (tudo ou nada) e exige Assinatura Eletrônica do RT. Ficará registrada na trilha de auditoria.</div>
      <table class="tbl mt12"><tbody>
      <tr><td><b>Documento</b></td><td>${sm.isNew ? badge('Novo documento', 'green') : badge(`Nova revisão ${metaP.revision} (anterior ${sm.prevRevision} → Obsoleta)`, 'amber')} — ${esc(metaP.code)} ${esc(metaP.title)} · ${esc(DOC_TYPES[metaP.doc_type])} · Emissão ${fmtDate(metaP.issue_date)} · Validade ${fmtDate(metaP.expiry_date)}</td></tr>
      <tr><td><b>Rotinas</b></td><td>${sm.routines} na Agenda (ocorrências futuras geradas automaticamente)</td></tr>
      <tr><td><b>Obrigações por evento</b></td><td>${sm.triggers} no catálogo de gatilhos</td></tr>
      <tr><td><b>Formulário digital</b></td><td>${sm.form ? 'nova versão publicada para novos preenchimentos' : '—'}</td></tr>
      <tr><td><b>Equipamentos</b></td><td>${sm.equipCount} equipamento(s) com planos de manutenção criados/atualizados (histórico preservado)</td></tr>
      <tr><td><b>Treinamentos</b></td><td>Nova Ciência para ${sm.trainingUsers} colaborador(es) dos setores impactados</td></tr>
      <tr><td><b>KPIs</b></td><td>${sm.kpis} indicador(es)</td></tr>
      <tr><td><b>Vínculos</b></td><td>${sm.refsUnresolved} referência(s) ficarão pendentes (documento citado ainda não enviado)</td></tr></tbody></table>
      <label class="fld mt12">Observações (opcional)<textarea id="act-notes" placeholder="Ex.: ajuste de prazo revisado conforme documento impresso"></textarea></label>`,
      foot: `<button class="btn" data-a="cancel">Cancelar</button><button class="btn primary" data-a="sign">Assinar e Ativar</button>`, onMount: (b, close) => {
        b.parentElement.querySelector('[data-a=cancel]').onclick = close;
        b.parentElement.querySelector('[data-a=sign]').onclick = async () => { const btn = b.parentElement.querySelector('[data-a=sign]'); btn.disabled = true; try { const sig = await requestSignature({ meaning: ESIGN_MEANINGS.approve_extraction, entity: 'extraction_jobs', id: job.id, content: { upload: job.upload_id, items: items.map((i) => ({ id: i.id, status: i.review_status, payload: payloadOf(i) })) }, critical: Auth.current().role === 'RT' || Auth.current().role === 'DIRETORIA', title: 'Assinar Ativação da Extração' });
          const res = await activateJob(job, sig, b.querySelector('#act-notes').value); close(); audit('esign', 'extraction_approvals', DB.state.extraction_approvals.slice(-1)[0].id, null, { hash: sig.content_sha256 }, 'Aprovação assinada da ingestão'); toast(`${res.doc.code} ${res.version.revision_code} ativado: ${res.activated.routines} rotina(s), ${res.activated.acknowledgments} ciência(s), ${res.activated.resolvedReferences} vínculo(s) resolvido(s).`, 'ok', 7000); location.hash = '#/documentos/' + res.doc.id; } catch (e) { btn.disabled = false; if (e.code !== 499) toast(e.message, 'err', 7000); } }; } });
  };
  /* Atualiza a tela de revisão em tempo real: durante o processamento mostra etapa/percentual e, ao terminar
     (pronto para revisão, falhou ou cancelado), recarrega sozinha os itens extraídos. */
  const statusAtRender = job.status; let offReview = null;
  const liveMeta = (j) => { const badgeEl = main.querySelector('#job-live-badge'), metaEl = main.querySelector('#job-live-meta'); if (badgeEl) badgeEl.innerHTML = badge(STATUS_LABEL[j.status] || j.status, STATUS_COLOR[j.status] || 'gray'); if (metaEl) metaEl.innerHTML = `Motor: ${esc(providerShortLabel(j.ai_provider || job.ai_provider))} · ${esc(j.ai_model || '')} · ${j.pages || '—'} pág. · tokens ${fmtNum(j.input_tokens || 0)}/${fmtNum(j.output_tokens || 0)}${['queued', 'processing'].includes(j.status) ? ' · ' + esc(j.step || (j.status === 'queued' ? 'Na fila' : 'Processando')) + ' (' + Math.round(j.progress_pct || 0) + '%)' : ''}`; const stepEl = main.querySelector('#job-live-step'), pctEl = main.querySelector('#job-live-pct'), barEl = main.querySelector('#job-live-bar'); if (stepEl) stepEl.textContent = j.step || (j.status === 'queued' ? 'Na fila' : 'Processando'); const elEl = main.querySelector('#job-live-elapsed'); if (elEl) elEl.dataset.start = j.started_at || ''; refreshElapsed(main); if (pctEl) pctEl.textContent = Math.round(j.progress_pct || 0) + '%'; if (barEl) barEl.style.width = Math.max(0, Math.min(100, Number(j.progress_pct) || 0)) + '%'; };
  offReview = Bus.on('job', (j) => {
    if (!j || j.id !== job.id) return;
    if (!main.querySelector(`[data-review-id="${job.id}"]`)) { if (offReview) offReview(); if (DB._unsubReview === offReview) DB._unsubReview = null; return; }
    liveMeta(j);
    if (['ready_review', 'failed', 'cancelled', 'approved'].includes(j.status) && j.status !== statusAtRender) {
      if (offReview) offReview(); if (DB._unsubReview === offReview) DB._unsubReview = null;
      Routes.ingestao_review.render(p, q, main);
    }
  });
  DB._unsubReview = offReview;
  startIngestClock(main);
} };
function renderBlock(b, i) {
  if (b.type === 'table') return `<table class="doc-table" data-b="${escAttr(b.id)}"><thead><tr>${(b.rows[0] || []).map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${(b.rows.slice(1) || []).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  if (b.type === 'row') return `<div class="doc-block" data-b="${escAttr(b.id)}"><span class="anchor">${esc(b.sheet || '')} · linha ${b.row_index}${b.page ? ' · pág. ' + b.page : ''}</span>${(b.cells || []).map((c) => `<span class="badge gray" style="margin:1px">${esc(c.ref)}: ${esc(c.value)}</span>`).join('')}</div>`;
  return `<div class="doc-block ${b.type === 'h' ? 'h' : ''}" data-b="${escAttr(b.id)}"><span class="anchor">${b.page ? 'pág. ' + b.page + ' · ' : ''}${esc(b.id)}</span>${b.type === 'h' ? `<b style="font-size:${b.level <= 1 ? 15 : 13.5}px">${esc(b.text)}</b>` : esc(b.text)}</div>`;
}
