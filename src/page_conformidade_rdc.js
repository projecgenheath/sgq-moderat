/* ============================================================
   PÁGINA — CONFORMIDADE RDC 665/2022
   Checklist oficial de auditoria (out/2023 — 146 itens): o baseline é
   HISTÓRICO preservado e não representa a situação atual. A situação
   atual nasce Pendente, só considera itens avaliados com evidência
   (RT/auditor), gera planos apenas para NC/OBS atuais e mostra a
   cobertura documental como vínculos (não conformidade). Inclui painel
   de diagnóstico dos registros reais do SGQ, avaliações internas e
   exportação CSV/PDF.
   ============================================================ */

const RDC_TABS = ['checklist', 'planos', 'avaliacoes', 'docs'];
const rdcCssKey = (st) => ({ C: 'c', NC: 'nc', OBS: 'obs', NA: 'na', Pendente: 'pendente', 'Em análise': 'analise' }[st] || 'outro');
function rdcStatusBadge(st) { const m = RDC_STATUS[st] || { label: st || '—', color: 'gray', short: '' }; const txt = m.short && m.label.toUpperCase() !== m.short ? m.short + ' · ' + m.label : m.label; return `<span class="badge ${m.color} rdc-st rdc-st-${rdcCssKey(st)}">${esc(txt)}</span>`; }
function rdcActionBadge(st) { return `<span class="badge ${rdcActionColor(st)}">${esc(st || '—')}</span>`; }
function rdcBarOnly(pct) { const cls = pct == null ? 'none' : pct >= 90 ? 'ok' : pct >= 75 ? 'warn' : 'late'; return `<span class="rdc-bar"><span class="rdc-bar-fill ${cls}" style="width:${pct == null ? 0 : Math.max(0, Math.min(100, pct)).toFixed(1)}%"></span></span>`; }
function rdcPctBar(pct) { return `<div class="rdc-pctbar">${rdcBarOnly(pct)}<small><b>${pct == null ? '—' : fmtPct(pct)}</b></small></div>`; }

/* ---------- vínculos (chips clicáveis) ---------- */
function rdcDocChipsHtml(r, canRemove, compact) {
  const docs = Array.isArray(r.doc_codes) ? r.doc_codes : [];
  return `<div class="rdc-chips">${docs.map((code) => { const doc = (DB.state.documents || []).find((d) => d.code === code && d.status === 'active'); return `<span class="rdc-chip-wrap"><button type="button" class="rdc-chip ${doc ? '' : 'pending'}" data-open-doc="${escAttr(code)}" title="${escAttr(doc ? 'Abrir ' + code + ' — ' + doc.title : code + ' — sem documento ativo (clique para detalhes)')}">${esc(code)}</button>${canRemove ? `<button type="button" class="rdc-chip-x" data-rm-doc="${escAttr(code)}" title="Remover vínculo com ${escAttr(code)}" aria-label="Remover vínculo ${escAttr(code)}">✕</button>` : ''}</span>`; }).join('') || (compact ? '<span class="muted">—</span>' : '<span class="muted">Nenhum documento vinculado.</span>')}</div>`;
}
function rdcRqChipsHtml(r, canRemove, compact) {
  const rqs = Array.isArray(r.rq_codes) ? r.rq_codes : [];
  return `<div class="rdc-chips">${rqs.map((code) => { const t = RDC665.rqTarget(code, DB.state); return `<span class="rdc-chip-wrap"><button type="button" class="rdc-chip rq ${t.kind === 'pending' ? 'pending' : ''}" data-open-rq="${escAttr(code)}" title="${escAttr(t.kind === 'pending' ? code + ' — registro esperado (pendente): clique para ver onde tratar' : 'Abrir ' + t.label)}">${esc(code)}${t.kind === 'pending' ? ' ⏳' : ''}</button>${canRemove ? `<button type="button" class="rdc-chip-x" data-rm-rq="${escAttr(code)}" title="Remover vínculo com ${escAttr(code)}" aria-label="Remover vínculo ${escAttr(code)}">✕</button>` : ''}</span>`; }).join('') || (compact ? '' : '<span class="muted">Nenhum RQ vinculado.</span>')}</div>`;
}
function rdcDocDatalistHtml() {
  const s = DB.state; const codes = new Map();
  (s.documents || []).filter((d) => d.status === 'active' && ['POP', 'MAN'].includes(d.doc_type)).forEach((d) => codes.set(d.code, d.title));
  (s.rdc_requirements || []).forEach((x) => (x.doc_codes || []).forEach((c) => { if (!codes.has(c)) codes.set(c, 'vínculo atual'); }));
  return [...codes.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([c, t]) => `<option value="${escAttr(c)}">${esc(t)}</option>`).join('');
}
function rdcRqDatalistHtml() {
  const s = DB.state; const set = new Set();
  if (typeof RQCatalog !== 'undefined') RQCatalog.codes.forEach((c) => set.add(c));
  RDC665_SEED.forEach((x) => (x.rq_codes || []).forEach((c) => set.add(c)));
  (s.rdc_requirements || []).forEach((x) => (x.rq_codes || []).forEach((c) => set.add(c)));
  (s.routines || []).forEach((x) => (x.related_rq_codes || []).forEach((c) => set.add(c)));
  return [...set].sort().map((c) => `<option value="${escAttr(c)}"></option>`).join('');
}

/* ---------- abrir documento / registro vinculado ---------- */
function openRdcDoc(code) {
  const cd = String(code || '').toUpperCase(); const s = DB.state; const doc = (s.documents || []).find((d) => d.code === cd && d.status === 'active');
  if (doc) { location.hash = '#/documentos/' + doc.id; return; }
  if (cd.startsWith('RQ-')) { openRdcRq(cd); return; }
  const reqs = RDC665.requirements(s).filter((r) => (r.doc_codes || []).includes(cd));
  modal({ title: cd + ' — documento não cadastrado / pendente', size: 'sm', body: `<div class="alert warn">Não há documento ativo com o código <b>${esc(cd)}</b> na Lista Mestra. O vínculo permanece registrado no requisito como referência a documento a ser cadastrado/ativado.</div><p class="hint mt8">Requisitos vinculados: ${reqs.length ? reqs.map((r) => '#' + r.number).join(', ') : '—'}.</p>`, foot: `<button class="btn" data-a="c">Fechar</button><button class="btn primary" data-a="go">Abrir Documentos e Lista Mestra</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = close; b.parentElement.querySelector('[data-a=go]').onclick = () => { close(); location.hash = '#/documentos'; }; } });
}
function openRdcRq(code, reqId) {
  const cd = String(code || '').toUpperCase(); const s = DB.state; const t = RDC665.rqTarget(cd, s);
  if (t.doc) { location.hash = (t.template ? '#/registros/rapido/' + t.template.id : '#/documentos/' + t.doc.id); return; }
  const req = reqId ? RDC665.reqById(reqId, s) : null; const routines = t.routines || [];
  const docs = req ? (req.doc_codes || []).map((c) => { const d = (s.documents || []).find((x) => x.code === c && x.status === 'active'); return d ? `<a href="#/documentos/${d.id}" data-nav>${esc(c)} — ${esc(rdcClip(d.title, 50))}</a>` : esc(c); }).join('<br>') : '';
  const body = `<div class="alert warn"><b>${esc(cd)}</b> é um <b>registro esperado</b>, porém ainda não há documento ativo nem formulário (RQ) publicado no SGQ para ele. O vínculo fica marcado como pendente até o envio/ativação do RQ pela Ingestão IA.</div>
    <dl class="kv card tight mt8"><dt>Situação</dt><dd>${badge('Registro esperado — pendente', 'amber')}</dd>
    <dt>Onde tratar</dt><dd>${routines.length ? 'Rotina(s) da Agenda que geram/registram este RQ:' : 'Enviar o formulário do RQ pela Ingestão IA ou usar o registro digital (Registros / RQs).'}${routines.length ? `<ul class="rdc-ul">${routines.slice(0, 8).map((x) => `<li>${esc(x.title)} <small class="muted">(${esc(FREQ_LABEL[x.frequency_type] || x.frequency_type || '')} · responsável: ${esc(x.responsible_role || '—')})</small></li>`).join('')}</ul>` : ''}</dd>
    ${docs ? `<dt>Documentos do requisito</dt><dd>${docs}</dd>` : ''}${req ? `<dt>Requisito RDC</dt><dd>Item #${req.number} — ${esc(req.article)} · ${esc(rdcClip(req.requirement, 180))}</dd>` : ''}</dl>`;
  modal({ title: cd + ' — registro esperado (pendente)', body, foot: `<button class="btn" data-a="c">Fechar</button>${routines.length ? '<button class="btn" data-a="agenda">Abrir Agenda e Rotinas</button>' : ''}<button class="btn primary" data-a="reg">Abrir Registros (RQs)</button>`, onMount: (b, close) => {
    b.parentElement.querySelector('[data-a=c]').onclick = close;
    b.querySelectorAll('[data-nav]').forEach((a) => (a.onclick = () => close()));
    const ag = b.parentElement.querySelector('[data-a=agenda]'); if (ag) ag.onclick = () => { close(); location.hash = '#/agenda'; };
    b.parentElement.querySelector('[data-a=reg]').onclick = () => { close(); location.hash = '#/formularios'; };
  } });
}

/* ---------- cobertura RDC no detalhe do documento (usado em page_documentos.js) ----------
   Vínculos = cobertura documental (não conformidade). O estado de avaliação atual é exibido
   separadamente: sem itens reavaliados (C/NC/OBS) o documento fica "pendente de reavaliação". */
function rdcDocCoverageBadge(doc) {
  if (!doc || typeof RDC665 === 'undefined' || !can('conformidade_rdc', 'V')) return '';
  const cov = RDC665.docCoverage(doc.code, DB.state);
  if (!cov.linked) return `<span class="badge gray" title="Nenhum requisito do checklist RDC 665 está vinculado a este documento">RDC 665: sem requisitos vinculados</span> `;
  const evaluated = cov.C + cov.NC + cov.OBS;
  const coverage = `<span class="badge blue" title="Cobertura documental: requisitos do checklist RDC 665 vinculados a este documento (não representa conformidade)">RDC 665: ${cov.linked} requisito(s) vinculado(s)</span> `;
  if (!evaluated) return coverage + `<span class="badge amber" title="Os itens vinculados estão Pendentes até reavaliação com evidência pelo RT/auditor; o baseline de out/2023 é histórico">RDC 665: pendente de reavaliação</span> `;
  const tone = cov.NC ? 'red' : cov.OBS ? 'amber' : 'blue';
  return coverage + `<span class="badge ${tone}" title="Resultado dos itens vinculados já avaliados na situação atual (o baseline de out/2023 é histórico e não entra aqui)">RDC 665 avaliação atual: ${cov.C} C · ${cov.NC} NC · ${cov.OBS} OBS</span> `;
}
function rdcDocCoverageButton(doc) {
  if (!doc || typeof RDC665 === 'undefined' || !can('conformidade_rdc', 'V')) return '';
  const cov = RDC665.docCoverage(doc.code, DB.state);
  return `<a class="btn" id="rdc-doc-reqs" href="#/conformidade-rdc?tab=checklist&doc=${encodeURIComponent(doc.code)}" title="Abrir o checklist RDC 665 filtrado pelos requisitos vinculados a ${escAttr(doc.code)}">✅ Ver requisitos RDC relacionados${cov.linked ? ' (' + cov.linked + ')' : ''}</a>`;
}

/* ---------- diagnóstico dos registros reais do SGQ (não declara conformidade) ---------- */
function rdcDiagnostics(st) {
  const s = st || DB.state; const arr = (k) => (Array.isArray(s[k]) ? s[k] : []);
  const popManActive = arr('documents').filter((d) => d && d.status === 'active' && ['POP', 'MAN'].includes(d.doc_type)).length;
  const isVoid = (x, fn) => (typeof fn === 'function' ? fn(x) : !!(x && (x.voided || x.status === 'voided')));
  const done = arr('routine_executions').filter((e) => e && e.status === 'done');
  const ncs = arr('non_conformities'), capas = arr('capas');
  return {
    form_submissions: arr('form_submissions').length,
    pop_man_active: popManActive,
    rdc_evaluations: arr('rdc_evaluations').length,
    audits: arr('audits').length,
    trainings: arr('trainings').length,
    training_acks_signed: arr('training_acknowledgments').filter((a) => a && a.status === 'signed').length,
    non_conformities_valid: ncs.filter((n) => !isVoid(n, typeof ncIsVoid === 'function' ? ncIsVoid : null)).length,
    non_conformities_voided: ncs.filter((n) => isVoid(n, typeof ncIsVoid === 'function' ? ncIsVoid : null)).length,
    capas_valid: capas.filter((c) => !isVoid(c, typeof capaIsVoid === 'function' ? capaIsVoid : null)).length,
    capas_voided: capas.filter((c) => isVoid(c, typeof capaIsVoid === 'function' ? capaIsVoid : null)).length,
    suppliers: arr('suppliers').length,
    supplier_evaluations: arr('supplier_evaluations').length,
    risk_assessments: arr('risk_assessments').length,
    management_reviews: arr('management_reviews').length,
    production_batches: arr('production_batches').length,
    receiving_inspections: arr('receiving_inspections').length,
    routine_done: done.length,
    routine_done_without_record: done.filter((e) => !e.form_submission_id && !e.evidence_attachment_id).length
  };
}
function rdcDiagHtml(st) {
  const d = rdcDiagnostics(st);
  const item = (label, val, sub) => `<div class="rdc-diag-item"><span class="rdc-diag-lbl">${esc(label)}</span><b>${esc(String(val))}</b>${sub ? `<small class="muted">${esc(sub)}</small>` : ''}</div>`;
  return `<details class="card tight mb8 rdc-diag" open><summary><b>Diagnóstico de registros do SGQ</b> <span class="muted">— o que existe de fato no sistema para sustentar a situação atual</span></summary>
    <div class="rdc-diag-grid mt8">
      ${item('Formulários preenchidos (form_submissions)', d.form_submissions)}
      ${item('POP/MAN ativos', d.pop_man_active)}
      ${item('Avaliações internas', d.rdc_evaluations)}
      ${item('Auditorias', d.audits)}
      ${item('Treinamentos', d.trainings, d.training_acks_signed ? d.training_acks_signed + ' ciência(s) assinada(s)' : '')}
      ${item('NCs válidas (não anuladas)', d.non_conformities_valid, d.non_conformities_voided ? d.non_conformities_voided + ' anulada(s)' : '')}
      ${item('CAPAs válidas (não anuladas)', d.capas_valid, d.capas_voided ? d.capas_voided + ' anulada(s)' : '')}
      ${item('Fornecedores / avaliações', d.suppliers + ' / ' + d.supplier_evaluations)}
      ${item('Riscos (avaliações de risco)', d.risk_assessments)}
      ${item('Revisões gerenciais', d.management_reviews)}
      ${item('Lotes de produção', d.production_batches)}
      ${item('Inspeções de recebimento', d.receiving_inspections)}
      ${item('Rotinas concluídas', d.routine_done)}
      ${item('Rotinas concluídas sem formulário/evidência', d.routine_done_without_record)}
    </div>
    <div class="alert warn mt8"><div><b>Nenhum item foi declarado conforme automaticamente; a avaliação é do RT/auditor.</b> A existência de POP/MAN, rotinas ou registros não comprova conformidade: o item permanece <b>Pendente</b> até ser reavaliado com evidência objetiva na situação atual.</div></div>
  </details>`;
}

/* ---------- vínculos no modal do requisito ---------- */
function rdcLinksHtml(r, canE) {
  return `<div class="rdc-links-row"><span class="rdc-links-lbl">Documentos POP/MAN:</span>${rdcDocChipsHtml(r, canE, false)}</div>
    <div class="rdc-links-row"><span class="rdc-links-lbl">Registros (RQs):</span>${rdcRqChipsHtml(r, canE, false)}</div>
    ${canE ? `<div class="row mt8" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
      <label class="fld">Vincular documento<input type="text" id="rdc-add-doc" list="rdc-doc-list" placeholder="POP-004" style="width:140px" autocomplete="off"><datalist id="rdc-doc-list">${rdcDocDatalistHtml()}</datalist></label>
      <button type="button" class="btn sm" id="rdc-add-doc-btn">＋ Vincular documento</button>
      <label class="fld">Vincular RQ<input type="text" id="rdc-add-rq" list="rdc-rq-list" placeholder="RQ-009" style="width:130px" autocomplete="off"><datalist id="rdc-rq-list">${rdcRqDatalistHtml()}</datalist></label>
      <button type="button" class="btn sm" id="rdc-add-rq-btn">＋ Vincular RQ</button>
    </div>
    <div class="hint mt8">Os vínculos são salvos imediatamente e registrados no histórico. RQs sem documento ativo aparecem como <b>registro esperado (pendente)</b>; o vínculo original do baseline nunca é apagado.</div>` : ''}`;
}

/* ---------- detalhe / edição do requisito ---------- */
function rdcDetailHtml(r, opts = {}) {
  const canE = !!opts.canE, canA = !!opts.canA; const c = r.current, b = r.baseline || {};
  const hist = (r.history || []).slice().reverse();
  const typeLabel = { baseline: 'Baseline histórico', status: 'Status', prazo: 'Responsável / prazo', plano: 'Plano de ação', tratamento: 'Tratamento', eficacia: 'Eficácia', evidencia: 'Evidência', observacao: 'Observação', vinculo: 'Vínculos', avaliacao: 'Avaliação interna', reanalise: 'Reanálise' };
  const dis = canE ? '' : 'disabled';
  const actOpts = RDC_ACTION_STATUS.map((k) => `<option value="${k}" ${c.action_status === k ? 'selected' : ''} ${k === 'Validada' && !canA && c.action_status !== 'Validada' ? 'disabled' : ''}>${k}${k === 'Validada' && !canA && c.action_status !== 'Validada' ? ' (exige permissão Aprovar)' : ''}</option>`).join('');
  const histHtml = hist.map((h) => {
    const simple = (typeof h.from === 'string' || h.from == null) && (typeof h.to === 'string' || h.to == null) && (h.from || h.to);
    const cls = h.to === 'C' || h.to === 'Validada' ? 'green' : h.to === 'NC' ? 'red' : h.to === 'OBS' ? 'amber' : h.to === 'Validada' ? 'green' : 'gray';
    return `<div class="tl-item"><div><b>${esc(typeLabel[h.type] || h.type)}</b>${simple ? ` <span class="badge ${cls}">${esc((h.from || '—') + ' → ' + (h.to || '—'))}</span>` : ''} <span class="muted">· ${esc(h.by_name || 'Sistema')} · ${fmtDateTime(h.at)}</span></div>${h.note ? `<div class="hint">${esc(h.note)}</div>` : ''}</div>`;
  }).join('');
  return `<div class="rdc-detail">
    <div class="row" style="gap:6px;flex-wrap:wrap">${badge('Item #' + r.number, 'blue')}${badge(r.article || 'RDC 665', 'gray')}${badge(b.status === c.status ? 'situação atual igual ao baseline histórico' : 'situação atual diferente do baseline', b.status === c.status ? 'gray' : 'purple')}${c.status === 'Pendente' ? badge('não reavaliado na situação atual', 'blue') : ''}${c.last_evaluation ? badge('Última avaliação: ' + c.last_evaluation.code + ' (' + fmtDate(c.last_evaluation.date) + ') → ' + c.last_evaluation.result, 'teal') : ''}</div>
    <p class="rdc-req-text mt8">${esc(r.requirement)}</p>
    <div class="hint">${esc(rdcChapterShort(r.chapter))} · ${esc(rdcSectionShort(r.section))}</div>
    <div class="alert ${b.status === 'NC' ? 'err' : b.status === 'OBS' ? 'warn' : 'info'} mt12"><div>
      <b>Baseline oficial out/2023 (${fmtDate(b.date)}) — histórico · ${esc(b.status)} · ${esc(rdcStatusLabel(b.status))}${b.occurrence ? ' · ' + esc(b.occurrence) : ''}</b>
      <div class="mt8">${esc(b.evidence || 'Sem evidência registrada no baseline.')}</div>
      <div class="hint mt8">Vínculos originais do baseline: ${(b.doc_codes || []).map(esc).join(', ') || '—'}${(b.rq_codes || []).length ? ' · ' + b.rq_codes.map(esc).join(', ') : ''}</div>
      ${r.suggested_action ? `<div class="hint mt8"><b>Plano sugerido no seed:</b> ${esc(r.suggested_action)}${r.suggested_responsible ? ' · Responsável sugerido: ' + esc(r.suggested_responsible) : ''}</div>` : ''}
    </div></div>
    <div id="rdc-form-err" class="alert err mt8 hidden" role="alert"></div>
    <h4 class="mt12">Vínculos atuais (documentos e registros)</h4>
    <div id="rdc-links" class="card tight mt8">${rdcLinksHtml(r, canE)}</div>
    <h4 class="mt12">Situação atual</h4>
    <div class="form-grid mt8">
      ${field('Situação atual', `<select name="status" ${dis}>${RDC_STATUS_ORDER.map((k) => `<option value="${k}" ${c.status === k ? 'selected' : ''}>${k} — ${esc(RDC_STATUS[k].label)}</option>`).join('')}</select>`)}
      ${field('Responsável (obrigatório para NC / OBS)', `<input type="text" name="responsible" list="rdc-resp-list" value="${escAttr(c.responsible || '')}" placeholder="Ex.: Qualidade / Compras" ${dis} autocomplete="off"><datalist id="rdc-resp-list">${RDC665.responsibleOptions().map((x) => `<option value="${escAttr(x)}"></option>`).join('')}</datalist>`)}
      ${field('Prazo (AAAA-MM-DD)', `<input type="date" name="due_date" value="${escAttr(c.due_date || '')}" ${dis}>`)}
      ${field('Status do tratamento do plano', `<select name="action_status" ${dis}><option value="">(não se aplica)</option>${actOpts}</select>`)}
      <label class="fld rdc-full">Evidência atual (texto, link ou referência de anexo)${canE ? `<textarea name="evidence" rows="2" placeholder="Evidência objetiva atual, link ou referência ao anexo/registro…">${esc(c.evidence || '')}</textarea>` : `<div class="rdc-readonly">${esc(c.evidence || '—')}</div>`}</label>
      <label class="fld rdc-full">Observação${canE ? `<textarea name="observation" rows="2" placeholder="Notas da Qualidade, justificativas, contexto…">${esc(c.observation || '')}</textarea>` : `<div class="rdc-readonly">${esc(c.observation || '—')}</div>`}</label>
      <label class="fld rdc-full">Plano de ação (obrigatório para NC / OBS)${canE ? `<textarea name="action_plan" rows="3" placeholder="O que será feito, onde e como…">${esc(c.action_plan || '')}</textarea>` : `<div class="rdc-readonly">${esc(c.action_plan || '—')}</div>`}</label>
      <label class="fld rdc-full">Evidência de eficácia (obrigatória para concluir ou validar o plano)${canE ? `<textarea name="efficacy_evidence" rows="2" placeholder="Resultado da verificação de eficácia, registro, data…">${esc(c.efficacy_evidence || '')}</textarea>` : `<div class="rdc-readonly">${esc(c.efficacy_evidence || '—')}</div>`}</label>
    </div>
    <div class="hint mt8" id="rdc-status-hint">${esc(RDC_STATUS[c.status] ? RDC_STATUS[c.status].help : '')} Situação atual considera somente itens avaliados com evidência; o baseline de out/2023 é histórico.</div>
    <div class="row mt12" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h4 style="margin:0">Histórico do item (${hist.length})</h4><button type="button" class="btn xs" id="rdc-act-btn">Atividade / Comentários / Anexos</button></div>
    <div class="timeline mt8" style="max-height:240px;overflow:auto">${histHtml || '<p class="muted">Sem eventos.</p>'}</div>
  </div>`;
}

function openRequirementModal(reqId, onChanged) {
  const canE = can('conformidade_rdc', 'E') && !Auth.isTempAuditor();
  const canA = can('conformidade_rdc', 'A') && !Auth.isTempAuditor();
  let r = RDC665.reqById(reqId, DB.state); if (!r) { toast('Requisito RDC 665 não encontrado.', 'err'); return; }
  modal({ title: `Item #${r.number} — ${r.article || 'RDC 665/2022'}`, size: 'xl', body: '<div id="rdc-detail-host"></div>', foot: `<button class="btn" data-a="c">Fechar</button>${canE ? '<button class="btn primary" data-a="save">Salvar alterações</button>' : ''}`, onMount: (b, close) => {
    const host = b.querySelector('#rdc-detail-host');
    const bindLinks = () => {
      const linksEl = host.querySelector('#rdc-links'); if (!linksEl) return;
      const saved = async (fn, okMsg) => { try { await fn(); r = RDC665.reqById(reqId, DB.state) || r; linksEl.innerHTML = rdcLinksHtml(r, canE); bindLinks(); if (onChanged) onChanged(); toast(okMsg, 'ok'); } catch (e) { toast(e.message || String(e), 'err', 7000); } };
      linksEl.querySelectorAll('[data-open-doc]').forEach((el) => (el.onclick = () => { close(); openRdcDoc(el.dataset.openDoc); }));
      linksEl.querySelectorAll('[data-open-rq]').forEach((el) => (el.onclick = () => { close(); openRdcRq(el.dataset.openRq, r.id); }));
      linksEl.querySelectorAll('[data-rm-doc]').forEach((el) => (el.onclick = () => { const code = el.dataset.rmDoc; saved(() => RDC665.setLinks(r.id, { doc_codes: (r.doc_codes || []).filter((c) => c !== code) }, { note: 'Vínculo removido: ' + code }), 'Vínculo removido: ' + code); }));
      linksEl.querySelectorAll('[data-rm-rq]').forEach((el) => (el.onclick = () => { const code = el.dataset.rmRq; saved(() => RDC665.setLinks(r.id, { rq_codes: (r.rq_codes || []).filter((c) => c !== code) }, { note: 'Vínculo removido: ' + code }), 'Vínculo removido: ' + code); }));
      const bd = linksEl.querySelector('#rdc-add-doc-btn'); if (bd) bd.onclick = () => { const code = (linksEl.querySelector('#rdc-add-doc').value || '').trim().toUpperCase(); if (!code) { toast('Informe o código do documento (ex.: POP-004).', 'warn'); return; } if ((r.doc_codes || []).includes(code)) { toast(code + ' já está vinculado a este requisito.', 'info'); return; } saved(() => RDC665.setLinks(r.id, { doc_codes: [...(r.doc_codes || []), code] }, { note: 'Vínculo adicionado: ' + code }), 'Documento vinculado: ' + code); };
      const br = linksEl.querySelector('#rdc-add-rq-btn'); if (br) br.onclick = () => { const code = (linksEl.querySelector('#rdc-add-rq').value || '').trim().toUpperCase(); if (!code) { toast('Informe o código do RQ (ex.: RQ-009).', 'warn'); return; } if ((r.rq_codes || []).includes(code)) { toast(code + ' já está vinculado a este requisito.', 'info'); return; } saved(() => RDC665.setLinks(r.id, { rq_codes: [...(r.rq_codes || []), code] }, { note: 'Vínculo adicionado: ' + code }), 'RQ vinculado: ' + code); };
    };
    const render = () => { r = RDC665.reqById(reqId, DB.state) || r; host.innerHTML = rdcDetailHtml(r, { canE, canA }); bindLinks(); const ab = host.querySelector('#rdc-act-btn'); if (ab) ab.onclick = () => openActivity('rdc_requirements', r.id, `Item #${r.number} — RDC 665 (trilha)`); const sel = host.querySelector('[name=status]'); if (sel) sel.onchange = () => { const hint = host.querySelector('#rdc-status-hint'); const m = RDC_STATUS[sel.value]; if (hint && m) hint.textContent = m.help; }; };
    render();
    const sv = b.parentElement.querySelector('[data-a=save]');
    if (sv) sv.onclick = async () => {
      const val = (n) => { const el = host.querySelector(`[name="${n}"]`); return el ? el.value : undefined; }; const errEl = host.querySelector('#rdc-form-err'); if (errEl) errEl.classList.add('hidden');
      sv.disabled = true;
      try { await RDC665.saveRequirement(r.id, { status: val('status'), responsible: val('responsible'), due_date: val('due_date') || '', evidence: val('evidence'), observation: val('observation'), action_plan: val('action_plan'), action_status: val('action_status'), efficacy_evidence: val('efficacy_evidence') }); close(); toast(`Item #${r.number} atualizado.`, 'ok'); if (onChanged) onChanged(); }
      catch (e) { if (errEl) { errEl.textContent = e.message || String(e); errEl.classList.remove('hidden'); errEl.scrollIntoView({ block: 'nearest' }); } toast(e.message || String(e), 'err', 7000); }
      finally { sv.disabled = false; }
    };
    b.parentElement.querySelector('[data-a=c]').onclick = close;
  } });
}

/* ---------- planos de ação (NCs / OBS / pendências) ---------- */
function rdcPlanCardHtml(row, opts) {
  const canE = !!opts.canE, canA = !!opts.canA; const r = row.req; const c = r.current;
  const optDis = (k) => { if (k === row.action_status) return ''; if (!canE) return k === 'Validada' && canA && row.action_status === 'Concluída' ? '' : 'disabled'; if (k === 'Validada' && !canA) return 'disabled'; return ''; };
  const options = RDC_ACTION_STATUS.map((k) => `<option value="${k}" ${row.action_status === k ? 'selected' : ''} ${optDis(k)}>${k}${k === 'Validada' && !canA && row.action_status !== 'Validada' ? ' (perfil sem Aprovar)' : ''}${!canE && k !== 'Validada' && k !== row.action_status ? '' : ''}</option>`).join('');
  const originTxt = row.origin === 'NC' ? 'NC' + (row.occurrence ? ' ' + row.occurrence : '') : row.origin === 'OBS' ? 'OBS' + (row.occurrence ? ' ' + row.occurrence : '') : row.origin === 'Pendente' ? 'Pendente' : row.origin || 'Plano';
  const originColor = row.origin === 'NC' ? (row.status === 'NC' ? 'red' : 'gray') : row.origin === 'OBS' ? 'amber' : 'blue';
  return `<div class="card rdc-plan rdc-plan-${row.overdue ? 'late' : rdcStatusColor(row.status)}" data-plan="${escAttr(row.requirement_id)}">
    <div class="row" style="gap:6px;flex-wrap:wrap"><b class="mono">${esc(row.code)}</b>${badge(originTxt, originColor)}<span class="grow"></span>${rdcActionBadge(row.action_status)}${row.overdue ? badge('prazo vencido', 'red') : ''}</div>
    <div class="mt8"><b>Item #${row.number} · ${esc(row.article)}</b> — ${esc(rdcClip(row.requirement, 220))}</div>
    <div class="rdc-plan-text mt8"><b>Plano de ação:</b> ${esc(row.plan || '—')}</div>
    <dl class="kv mt8" style="grid-template-columns:140px 1fr">
      <dt>Responsável</dt><dd>${esc(row.responsible || '—')}</dd>
      <dt>Prazo</dt><dd>${row.due_date ? fmtDate(row.due_date) : '<span class="muted">sem prazo definido</span>'}</dd>
      <dt>Situação do requisito</dt><dd>${rdcStatusBadge(row.status)}${row.status !== (r.baseline || {}).status ? ` <small class="muted">(baseline: ${esc((r.baseline || {}).status || '—')})</small>` : ''}</dd>
      <dt>Evidência de eficácia</dt><dd>${row.efficacy_evidence ? esc(rdcClip(row.efficacy_evidence, 240)) : '<span class="muted">não registrada</span>'}</dd>
      <dt>Vínculos</dt><dd>${rdcDocChipsHtml(r, false, true)}${rdcRqChipsHtml(r, false, true)}</dd>
    </dl>
    <div class="row mt8" style="gap:8px;flex-wrap:wrap;align-items:center">
      ${canE || (canA && row.action_status === 'Concluída') ? `<label class="fld" style="flex-direction:row;align-items:center;gap:6px;margin:0">Tratamento <select data-plan-status="${escAttr(row.requirement_id)}" style="width:auto">${options}</select></label>${!canE ? '<span class="hint">Perfil com permissão apenas para validar planos concluídos.</span>' : ''}` : ''}
      <button type="button" class="btn sm" data-open-req="${escAttr(row.requirement_id)}">Abrir item / plano</button>
    </div>
  </div>`;
}
function rdcBindChips(scope, onChanged) {
  scope.querySelectorAll('[data-open-doc]').forEach((el) => (el.onclick = (e) => { e.stopPropagation(); openRdcDoc(el.dataset.openDoc); }));
  scope.querySelectorAll('[data-open-rq]').forEach((el) => (el.onclick = (e) => { e.stopPropagation(); openRdcRq(el.dataset.openRq); }));
}

/* ---------- avaliações internas ---------- */
function openEvaluationModal(ev, onChanged) {
  const s = DB.state; const c = RDC665.evalCounts(ev); const canE = can('conformidade_rdc', 'E') && !Auth.isTempAuditor();
  const diff = []; (ev.results || []).forEach((x) => { const r = RDC665.req(x.number, s); const cur = r ? r.current.status : null; if (x.result !== cur || x.note) diff.push({ number: x.number, req: r, result: x.result, note: x.note, cur }); });
  const body = `<div class="row" style="gap:6px;flex-wrap:wrap">${badge(ev.code, 'blue')}${badge(ev.type, 'purple')}${ev.status === 'Aplicada' ? badge('Aplicada em ' + fmtDate(ev.applied_at) + ' por ' + (ev.applied_by_name || '—'), 'green') : badge('Registrada (não aplicada)', 'amber')}</div>
    <h3 class="mt12">${esc(ev.title)}</h3>
    <p class="hint">Data da avaliação: <b>${fmtDate(ev.date)}</b> · Auditor: ${esc(ev.auditor || '—')} · Registrada em ${fmtDateTime(ev.created_at)} por ${esc(ev.created_by_name || '—')}</p>
    ${ev.notes ? `<p class="mt8"><b>Notas / escopo:</b> ${esc(ev.notes)}</p>` : ''}
    <div class="row mt12" style="gap:6px;flex-wrap:wrap">${rdcStatusBadge('C')} <b>${c.C}</b> ${rdcStatusBadge('NC')} <b>${c.NC}</b> ${rdcStatusBadge('OBS')} <b>${c.OBS}</b> ${rdcStatusBadge('NA')} <b>${c.NA}</b> ${rdcStatusBadge('Pendente')} <b>${c.Pendente}</b> ${rdcStatusBadge('Em análise')} <b>${c['Em análise']}</b></div>
    <h4 class="mt12">Itens diferentes do status atual ou com observação (${diff.length})</h4>
    ${diff.length ? `<div class="tbl-wrap" style="max-height:36vh"><table class="tbl"><thead><tr><th>Nº</th><th>Requisito</th><th>Na avaliação</th><th>Status atual hoje</th><th>Observação</th></tr></thead><tbody>${diff.map((d) => `<tr><td><b>#${d.number}</b></td><td><small>${esc(d.req ? rdcClip(d.req.requirement, 150) : '—')}</small></td><td>${rdcStatusBadge(d.result)}</td><td>${d.cur ? rdcStatusBadge(d.cur) : '—'}</td><td><small>${esc(d.note || '—')}</small></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Todos os itens permanecem com o mesmo status atual.</p>'}
    <details class="mt12"><summary class="clickable"><b>Ver os 146 resultados registrados neste ciclo</b></summary><div class="tbl-wrap mt8" style="max-height:300px"><table class="tbl"><thead><tr><th>Nº</th><th>Requisito</th><th>Resultado</th><th>Observação</th></tr></thead><tbody>${(ev.results || []).map((x) => { const r = RDC665.req(x.number, s); return `<tr><td><b>#${x.number}</b></td><td><small>${esc(r ? rdcClip(r.requirement, 130) : '—')}</small></td><td>${rdcStatusBadge(x.result)}</td><td><small>${esc(x.note || '—')}</small></td></tr>`; }).join('')}</tbody></table></div></details>`;
  modal({ title: 'Avaliação interna — ' + ev.code, size: 'xl', body, foot: `<button class="btn" data-a="c">Fechar</button>${ev.status !== 'Aplicada' && canE ? '<button class="btn primary" data-a="apply">Aplicar resultados ao status atual</button>' : ''}`, onMount: (b, close) => {
    b.parentElement.querySelector('[data-a=c]').onclick = close;
    const ap = b.parentElement.querySelector('[data-a=apply]'); if (ap) ap.onclick = async () => { ap.disabled = true; try { const res = await RDC665.applyEvaluation(ev.id); toast(`${ev.code} aplicada: ${res.changed} item(ns) atualizado(s).`, 'ok'); close(); if (onChanged) onChanged(); } catch (e) { toast(e.message || String(e), 'err', 7000); ap.disabled = false; } };
  } });
}

function openNewEvaluationModal(onDone) {
  const s = DB.state; const u = Auth.current(); const canEApply = can('conformidade_rdc', 'E') && !Auth.isTempAuditor();
  const reqs = RDC665.requirements(s);
  const body = `<div class="form-grid">
      ${field('Data da avaliação', `<input type="date" name="date" value="${todayISO()}">`)}
      ${field('Tipo', `<select name="type">${RDC_EVAL_TYPES.map((t) => `<option>${esc(t)}</option>`).join('')}</select>`)}
      ${field('Título', `<input type="text" name="title" placeholder="Ex.: Auditoria interna RDC 665 — 1º ciclo 2026">`)}
      ${field('Auditor / responsável', `<input type="text" name="auditor" value="${escAttr(u ? u.full_name : '')}">`)}
    </div>
    <label class="fld mt8">Notas / escopo<textarea name="notes" rows="2" placeholder="Escopo, critérios, documentos avaliados…"></textarea></label>
    <div class="row mt12 mb8" style="gap:8px;flex-wrap:wrap;align-items:center"><b>Resultado por item (146)</b><span class="grow"></span><input type="text" id="rdc-ev-q" placeholder="Filtrar por nº, artigo, texto ou status…" style="max-width:270px" autocomplete="off"><label class="chk"><input type="checkbox" id="rdc-ev-diff"> mostrar somente alterados</label></div>
    <div class="tbl-wrap" style="max-height:42vh"><table class="tbl rdc-ev-tbl"><thead><tr><th>Nº</th><th>Requisito</th><th>Status atual</th><th>Resultado da avaliação</th><th>Observação do item</th></tr></thead><tbody>${reqs.map((r) => `<tr data-n="${r.number}" data-cur="${escAttr(r.current.status)}" data-hay="${escAttr(normKey([r.number, 'item ' + r.number, r.article, r.requirement, r.current.status, rdcStatusLabel(r.current.status), r.section, rdcSearchAliases(r)].join(' ')))}"><td class="nowrap"><b>#${r.number}</b><br><small class="muted">${esc(r.article)}</small></td><td><small>${esc(rdcClip(r.requirement, 140))}</small><br><small class="muted">${esc(rdcChapterShort(r.chapter))}</small></td><td>${rdcStatusBadge(r.current.status)}</td><td><select data-res="${r.number}" style="min-width:150px">${RDC_STATUS_ORDER.map((k) => `<option value="${k}" ${r.current.status === k ? 'selected' : ''}>${k} — ${esc(RDC_STATUS[k].label)}</option>`).join('')}</select></td><td><input type="text" data-note="${r.number}" placeholder="opcional" autocomplete="off"></td></tr>`).join('')}</tbody></table></div>
    <p class="hint mt8">O resultado de cada item já vem preenchido com o status atual (<b>Pendente</b> até ser reavaliado com evidência; Pendente <b>não exige</b> plano de ação). Alterar para <b>NC</b> ou <b>OBS</b> exige responsável e plano de ação na situação atual do item. Ao salvar sem aplicar, o ciclo fica registrado como histórico e pode ser aplicado depois. Ao aplicar, o status atual é atualizado, o histórico de cada item registra a avaliação e o baseline de out/2023 permanece intacto como histórico.</p>`;
  modal({ title: 'Nova avaliação interna RDC 665', size: 'xl', body, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn" data-a="save">Salvar avaliação (sem aplicar)</button>${canEApply ? '<button class="btn primary" data-a="apply">Salvar e aplicar ao status atual</button>' : ''}`, onMount: (b, close) => {
    b.parentElement.querySelector('[data-a=c]').onclick = close;
    const qEl = b.querySelector('#rdc-ev-q'), diffEl = b.querySelector('#rdc-ev-diff'), tbody = b.querySelector('tbody');
    const applyFilter = () => { const q = normKey(qEl.value || '').trim(); const onlyDiff = diffEl.checked; tbody.querySelectorAll('tr').forEach((tr) => { let show = true; if (q && !tr.dataset.hay.includes(q)) show = false; if (show && onlyDiff) { const sel = tr.querySelector('select[data-res]'); if ((sel ? sel.value : tr.dataset.cur) === tr.dataset.cur) show = false; } tr.classList.toggle('hidden', !show); }); };
    qEl.oninput = debounce(applyFilter, 150); diffEl.onchange = applyFilter; tbody.addEventListener('change', (e) => { if (e.target && e.target.matches && e.target.matches('select[data-res]')) applyFilter(); });
    const collect = () => ({ date: b.querySelector('[name=date]').value, type: b.querySelector('[name=type]').value, title: b.querySelector('[name=title]').value.trim(), auditor: b.querySelector('[name=auditor]').value.trim(), notes: b.querySelector('[name=notes]').value.trim(), results: [...b.querySelectorAll('select[data-res]')].map((sel) => ({ number: +sel.dataset.res, result: sel.value, note: ((b.querySelector(`input[data-note="${sel.dataset.res}"]`) || {}).value || '').trim() })) });
    const run = async (apply, btn) => { const foot = b.parentElement; foot.querySelectorAll('button').forEach((x) => (x.disabled = true)); try { const ev = await RDC665.createEvaluation(collect(), { apply }); close(); toast(`${ev.code} ${apply ? 'registrada e aplicada ao status atual' : 'registrada (não aplicada)'}.`, 'ok'); if (onDone) onDone(ev); } catch (e) { toast(e.message || String(e), 'err', 7500); foot.querySelectorAll('button').forEach((x) => (x.disabled = false)); } };
    b.parentElement.querySelector('[data-a=save]').onclick = (e) => run(false, e.currentTarget);
    const ap = b.parentElement.querySelector('[data-a=apply]'); if (ap) ap.onclick = (e) => run(true, e.currentTarget);
  } });
}

/* ---------- exportação / descrição de filtros ---------- */
function rdcExportFilterNote(flt) {
  const parts = [];
  if (flt.q) parts.push('texto "' + flt.q + '"');
  if (flt.chapter) parts.push('capítulo ' + rdcChapterShort(flt.chapter));
  if (flt.section) parts.push('seção ' + rdcSectionShort(flt.section));
  if (flt.status) parts.push('status ' + flt.status + ' (' + rdcStatusLabel(flt.status) + ')');
  if (flt.responsible) parts.push('responsável ' + (flt.responsible === '__none__' ? '(sem responsável)' : flt.responsible));
  if (flt.only) parts.push({ nc: 'somente NCs', obs: 'somente OBS', na: 'somente N/A', open: 'somente NCs/OBS/Pendentes/Em análise', demand: 'somente NC/OBS atuais (com plano)', pend: 'somente Pendentes/Em análise' }[flt.only] || flt.only);
  if (flt.doc) parts.push('documento ' + flt.doc);
  return parts.join(' · ');
}

/* ---------- linha do checklist ---------- */
function rdcRowHtml(r) {
  const c = r.current || {}, b = r.baseline || {}; const demand = RDC_DEMAND_STATUSES.includes(c.status);
  const overdue = !!(c.due_date && c.due_date < todayISO() && c.action_status && !['Concluída', 'Validada'].includes(c.action_status));
  return `<tr class="clickable rdc-row rdc-row-${rdcCssKey(c.status)}" data-req="${escAttr(r.id)}" data-status="${escAttr(c.status)}">
    <td class="nowrap"><b>#${r.number}</b></td>
    <td style="min-width:300px"><div>${esc(rdcClip(r.requirement, 190))}</div><small class="muted">${esc(r.article)} · ${esc(rdcChapterShort(r.chapter))} · ${esc(rdcSectionShort(r.section))}</small></td>
    <td class="nowrap">${rdcStatusBadge(c.status)}${c.status !== b.status ? `<div class="hint">baseline: ${esc(b.status || '—')}</div>` : ''}${b.occurrence ? `<div class="hint">${esc(b.occurrence)}</div>` : ''}${c.last_evaluation ? `<div class="hint">aval.: ${esc(c.last_evaluation.code)}</div>` : ''}</td>
    <td>${c.responsible ? esc(c.responsible) : '<span class="muted">—</span>'}${c.action_status && (demand || c.action_plan) ? `<div style="margin-top:4px">${rdcActionBadge(c.action_status)}</div>` : ''}</td>
    <td class="nowrap">${c.due_date ? `<span class="${overdue ? 'rdc-overdue' : ''}">${fmtDate(c.due_date)}</span>${overdue ? ' ' + badge('vencido', 'red') : ''}` : '<span class="muted">—</span>'}</td>
    <td style="min-width:140px;max-width:230px">${c.evidence ? `<small>${esc(rdcClip(c.evidence, 110))}</small>` : (b.evidence ? '<small class="muted">somente baseline 2023</small>' : '<span class="muted">—</span>')}</td>
    <td style="min-width:130px">${rdcDocChipsHtml(r, false, true)}${rdcRqChipsHtml(r, false, true)}</td>
    <td class="nowrap"><button type="button" class="btn xs" data-edit="${escAttr(r.id)}">Abrir</button></td>
  </tr>`;
}

/* ---------- dashboard (situação atual x baseline histórico) ---------- */
function rdcDashboardHtml(st) {
  const s = st || DB.state;
  const all = RDC665.requirements(s); const sum = RDC665.stats(all); const plans = RDC665.actionRows(s); const evs = s.rdc_evaluations || [];
  const openPlans = plans.filter((x) => ['Aberta', 'Em andamento'].includes(x.action_status)).length; const overduePlans = plans.filter((x) => x.overdue).length; const validated = plans.filter((x) => x.action_status === 'Validada').length;
  const lastEv = evs.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
  const basePct = sum.baseline.pct == null ? '—' : fmtPct(sum.baseline.pct);
  return `<div class="grid4">
      <div class="stat card ${sum.pct == null ? '' : sum.pct >= 90 ? 'ok' : sum.pct >= 75 ? 'warn' : 'late'}" data-rdc-go="status:C" title="Clique para ver os itens conformes na situação atual"><div class="lbl">% Conformidade atual</div><div class="val">${sum.pct == null ? 'Não avaliada' : fmtPct(sum.pct)}</div><div class="sub">${sum.evaluated === 0 ? `0 de ${sum.total} reavaliados · baseline out/2023 (histórico): <b>${basePct}</b> — não é conformidade atual` : `C / (C + NC + OBS) entre ${sum.evaluated} item(ns) avaliado(s) · baseline out/2023 (histórico): <b>${basePct}</b>`}</div></div>
      <div class="stat card ${sum.C ? 'ok' : ''}" data-rdc-go="status:C"><div class="lbl">Conformes</div><div class="val">${sum.C}</div><div class="sub">situação atual · de ${sum.total} itens · baseline histórico: ${sum.baseline.C} C</div></div>
      <div class="stat card ${sum.NC ? 'late' : ''}" data-rdc-go="status:NC"><div class="lbl">Não conformes</div><div class="val">${sum.NC}</div><div class="sub">${sum.NC ? 'exigem plano de ação e responsável' : 'nenhuma NC na situação atual'} · baseline histórico: ${sum.baseline.NC}</div></div>
      <div class="stat card ${sum.OBS ? 'warn' : ''}" data-rdc-go="status:OBS"><div class="lbl">Observações</div><div class="val">${sum.OBS}</div><div class="sub">oportunidades de melhoria na situação atual · baseline histórico: ${sum.baseline.OBS}</div></div>
    </div>
    <div class="grid4 mt12">
      <div class="stat card" data-rdc-go="status:NA"><div class="lbl">Não aplicáveis</div><div class="val" style="color:var(--ink-3)">${sum.NA}</div><div class="sub">excluídos do cálculo · baseline histórico: ${sum.baseline.NA}</div></div>
      <div class="stat card ${sum.pending ? 'info' : ''}" data-rdc-go="only:pend"><div class="lbl">Pendentes / Em análise</div><div class="val">${sum.pending}</div><div class="sub">${sum.Pendente} pendente(s) · ${sum['Em análise']} em análise · avaliados: ${sum.evaluated}/${sum.total}</div></div>
      <div class="stat card ${overduePlans ? 'late' : openPlans ? 'warn' : ''}" data-rdc-go="tab:planos"><div class="lbl">Planos de ação em aberto</div><div class="val">${openPlans}</div><div class="sub">${plans.length} plano(s) atual(is) · ${validated} validado(s)${overduePlans ? ' · ' + overduePlans + ' com prazo vencido' : ''}</div></div>
      <div class="stat card ${evs.length ? 'ok' : ''}" data-rdc-go="tab:avaliacoes"><div class="lbl">Avaliações internas</div><div class="val">${evs.length}</div><div class="sub">${lastEv ? 'última: ' + esc(lastEv.code) + ' · ' + fmtDate(lastEv.date) + ' · ' + esc(lastEv.type) : 'nenhum ciclo registrado'}</div></div>
    </div>
    ${sum.evaluated === 0 ? `<div class="alert info mt12"><div><b>Situação atual ainda não avaliada.</b> Os ${sum.total} itens estão <b>Pendentes</b> até a reavaliação com evidência pelo RT/auditor. O baseline de outubro/2023 (${sum.baseline.C} C · ${sum.baseline.NC} NC · ${sum.baseline.OBS} OBS · ${sum.baseline.NA} NA — ${basePct}) é <b>histórico</b> e não representa conformidade atual.</div></div>` : ''}
    <div class="rdc-chapters mt12">${RDC665.chapterStats(all).map((c) => `<button type="button" class="rdc-chapter" data-chapter="${escAttr(c.chapter)}" title="Filtrar o checklist por este capítulo"><span class="rdc-ch-name">${esc(c.short)}</span><span class="rdc-ch-pct">${c.pct == null ? '—' : fmtPct(c.pct)}</span>${rdcBarOnly(c.pct)}<span class="rdc-ch-sub">${c.total} itens · ${c.C} C · ${c.NC} NC · ${c.OBS} OBS · ${c.NA} NA${c.Pendente + c['Em análise'] ? ' · ' + (c.Pendente + c['Em análise']) + ' pend.' : ''} · baseline hist.: ${c.baseline.pct == null ? '—' : fmtPct(c.baseline.pct)}</span></button>`).join('')}</div>
    <div class="hint mt8">Baseline oficial de outubro/2023 — <b>histórico, não é a situação atual</b> — preservado: ${sum.baseline.C} C · ${sum.baseline.NC} NC · ${sum.baseline.OBS} OBS · ${sum.baseline.NA} NA (${fmtDate(RDC665_META.baseline_date)}) · ${basePct}. Situação atual: ${sum.C} C · ${sum.NC} NC · ${sum.OBS} OBS · ${sum.NA} NA · ${sum.Pendente} pendente(s) · ${sum['Em análise']} em análise${sum.changed ? ' · ' + sum.changed + ' item(ns) com status atual diferente do baseline' : ''}${sum.relinked ? ' · ' + sum.relinked + ' com vínculos alterados' : ''}.</div>`;
}

/* ---------- aba Planos de ação (somente NC/OBS atuais) ---------- */
function rdcPlanosTabHtml(st, opts = {}) {
  const s = st || DB.state; const canE = !!opts.canE, canA = !!opts.canA;
  const rows = RDC665.actionRows(s); const sum = RDC665.stats(RDC665.requirements(s));
  const open = rows.filter((x) => ['Aberta', 'Em andamento'].includes(x.action_status)); const doing = rows.filter((x) => x.action_status === 'Em andamento').length; const done = rows.filter((x) => ['Concluída', 'Validada'].includes(x.action_status)); const late = rows.filter((x) => x.overdue);
  return `<div class="alert info mb12"><div><b>Planos de ação atuais</b> são gerados somente para itens com status atual <b>NC</b> ou <b>OBS</b> (com responsável e plano de ação na situação atual). O baseline de outubro/2023 é <b>histórico</b> e não cria planos. <b>Concluída</b> e <b>Validada</b> exigem evidência de eficácia; <b>Validada</b> exige perfil com permissão de aprovação (RT / Diretoria).</div></div>
    <div class="grid4 mb12">
      <div class="stat card ${open.length ? 'warn' : ''}"><div class="lbl">Planos em aberto</div><div class="val">${open.length}</div><div class="sub">Aberta ou Em andamento · ${doing} em andamento</div></div>
      <div class="stat card ${late.length ? 'late' : ''}"><div class="lbl">Com prazo vencido</div><div class="val">${late.length}</div><div class="sub">${late.length ? late.map((x) => '#' + x.number).join(', ') : (rows.length ? 'nenhum plano atrasado' : 'nenhum plano atual')}</div></div>
      <div class="stat card ${done.length ? 'ok' : ''}"><div class="lbl">Concluídos / validados</div><div class="val">${done.length}</div><div class="sub">${rows.filter((x) => x.action_status === 'Validada').length} validado(s) por eficácia</div></div>
      <div class="stat card"><div class="lbl">Total de planos atuais</div><div class="val">${rows.length}</div><div class="sub">rastreáveis por código PA-665-nnn</div></div>
    </div>
    ${rows.length ? `<div class="grid2">${rows.map((x) => rdcPlanCardHtml(x, { canE, canA })).join('')}</div>` : `<div class="card tight"><h4>Nenhum plano de ação atual</h4><p class="hint">As <b>7 NCs</b> e a <b>1 OBS</b> do baseline de outubro/2023 são <b>histórico</b> e não foram transformadas automaticamente em planos atuais. Um plano é criado apenas quando um item é avaliado como <b>NC</b> ou <b>OBS</b> na situação atual (com responsável e plano de ação). Hoje há <b>${sum.pending}</b> item(ns) pendente(s) de reavaliação.</p></div>`}`;
}

/* ---------- aba Cobertura por documento (vínculo documental ≠ conformidade) ---------- */
function rdcDocsTabHtml(st) {
  const s = st || DB.state;
  const covs = RDC665.coverageByDoc(s); const active = RDC665.activeDocs(s); const without = active.filter((d) => !RDC665.docCoverage(d.code, s).linked); const withLinks = active.length - without.length;
  return `${without.length ? `<div class="alert warn mb12"><div>${without.length} documento(s) ativo(s) sem vínculo com o checklist RDC 665: ${without.map((d) => `<b>${esc(d.code)}</b>`).join(', ')}. Avalie se o escopo é coberto por outro POP/MAN ou vincule os requisitos aplicáveis no detalhe de cada item.</div></div>` : `<div class="alert ok mb12"><div>Todos os documentos POP/MAN ativos possuem ao menos um requisito RDC 665 vinculado.</div></div>`}
    <p class="hint mb8">${withLinks} de ${active.length} documentos POP/MAN ativos possuem vínculo com o checklist. <b>Cobertura documental</b> = requisitos do checklist vinculados ao documento — vínculo documental <b>não é conformidade</b>. A <b>avaliação atual</b> (C / NC / OBS) só existe para itens já reavaliados com evidência na situação atual; enquanto não houver reavaliação, o documento fica <b>pendente de reavaliação</b> (—) e o baseline de out/2023 permanece apenas histórico.</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Documento</th><th>Tipo</th><th class="num">Req. vinculados</th><th class="num">C atual</th><th class="num">NC atual</th><th class="num">OBS atual</th><th class="num">NA atual</th><th class="num">Pend.</th><th>Avaliação atual</th><th></th></tr></thead><tbody>${covs.map((c) => { const evaluated = c.C + c.NC + c.OBS; return `<tr><td>${c.doc ? `<a href="#/documentos/${c.doc.id}"><b>${esc(c.code)}</b></a> — ${esc(c.title)}` : `<b>${esc(c.code)}</b> <small class="muted">(sem documento ativo)</small>`}</td><td>${c.doc ? badge(DOC_TYPES[c.doc_type] || c.doc_type, c.doc_type === 'MAN' ? 'purple' : 'blue') : badge('Não cadastrado', 'amber')}</td><td class="num"><b>${c.linked}</b></td><td class="num">${c.C}</td><td class="num">${c.NC}</td><td class="num">${c.OBS}</td><td class="num">${c.NA}</td><td class="num">${c.Pendente + c['Em análise']}</td><td style="min-width:150px">${!c.linked ? badge('sem vínculo', 'amber') : evaluated ? rdcPctBar(c.pct) : badge('pendente de reavaliação', 'amber')}</td><td class="nowrap">${c.linked ? `<button type="button" class="btn xs" data-doc-filter="${escAttr(c.code)}">Ver requisitos</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="hint mt8">No detalhe de cada documento (Documentos e Lista Mestra) há o indicador de cobertura documental RDC (requisitos vinculados) e o botão <b>Ver requisitos RDC relacionados</b>.</p>`;
}

/* ---------- página principal ---------- */
Routes.conformidade_rdc = { module: 'conformidade_rdc', render: async (p, q, main) => {
  require('conformidade_rdc', 'V');
  const s = RDC665.ensureDb();
  const canE = can('conformidade_rdc', 'E') && !Auth.isTempAuditor();
  const canC = can('conformidade_rdc', 'C') && !Auth.isTempAuditor();
  const canR = can('conformidade_rdc', 'R');
  const flt = { q: q.q || '', chapter: q.chapter || '', section: q.section || '', status: q.status || '', responsible: q.responsible || '', only: q.only || '', doc: String(q.doc || '').toUpperCase(), page: 1, pageSize: 25 };
  let activeTab = RDC_TABS.includes(q.tab) ? q.tab : 'checklist';
  let tabs = null; let deepOpened = false;

  main.innerHTML = `${crumbs([{ label: 'Conformidade RDC 665' }])}
    ${pageHead('Conformidade RDC 665/2022', `${canR ? '<button class="btn" id="rdc-csv">⬇ Exportar CSV</button><button class="btn" id="rdc-pdf">⬇ Exportar PDF</button>' : ''}${canC ? '<button class="btn primary" id="rdc-new-eval">＋ Nova avaliação interna</button>' : ''}`, 'Checklist oficial de outubro/2023 (146 itens) · baseline histórico preservado · situação atual considera somente itens avaliados com evidência (o baseline de out/2023 é histórico) · itens nascem Pendente · planos atuais só para NC/OBS atuais · cobertura documental por documento')}
    <div id="rdc-dash"></div>
    <div id="rdc-tabs" class="mt16"></div>
    <div id="rdc-body"></div>`;
  const dashEl = main.querySelector('#rdc-dash'), bodyEl = main.querySelector('#rdc-body');

  const gotoChecklist = (patch) => { Object.assign(flt, { page: 1 }, patch || {}); activeTab = 'checklist'; if (tabs) { tabs.cur = 'checklist'; tabs.render(); } renderBody(); main.scrollTop = 0; };

  const renderDash = () => {
    dashEl.innerHTML = rdcDashboardHtml(s);
    dashEl.querySelectorAll('[data-rdc-go]').forEach((el) => (el.onclick = () => { const [k, v] = el.dataset.rdcGo.split(':'); if (k === 'tab') { activeTab = v; if (tabs) { tabs.cur = v; tabs.render(); } renderBody(); main.scrollTop = 0; } else if (k === 'status') gotoChecklist({ status: v, only: '' }); else if (k === 'only') gotoChecklist({ only: v, status: '' }); }));
    dashEl.querySelectorAll('[data-chapter]').forEach((el) => (el.onclick = () => gotoChecklist({ chapter: el.dataset.chapter, section: '' })));
  };

  const tabsDef = () => [{ id: 'checklist', label: 'Checklist RDC 665', count: (s.rdc_requirements || []).length }, { id: 'planos', label: 'Planos de ação (NC/OBS)', count: (s.rdc_actions || []).length }, { id: 'avaliacoes', label: 'Avaliações internas', count: (s.rdc_evaluations || []).length }, { id: 'docs', label: 'Cobertura por documento', count: RDC665.activeDocs(s).length }];
  const renderTabs = () => { tabs = new Tabs('#rdc-tabs', tabsDef(), (t) => { activeTab = t; renderBody(); }); tabs.cur = activeTab; tabs.render(); };

  /* ----- checklist ----- */
  const renderChecklistTab = () => {
    const all = RDC665.requirements(s); const chapters = RDC665.chapterStats(all); const resps = RDC665.responsibleOptions(all);
    const opt = (v, l, sel) => `<option value="${escAttr(v)}" ${sel ? 'selected' : ''}>${esc(l)}</option>`;
    bodyEl.innerHTML = `${flt.doc ? `<div class="alert info mb8"><div>Mostrando somente requisitos vinculados ao documento <b>${esc(flt.doc)}</b>. <button type="button" class="btn xs" id="rdc-clear-doc">Limpar filtro de documento</button></div></div>` : ''}
      ${rdcDiagHtml(s)}
      <div class="hint mb8">Situação atual considera somente itens avaliados com evidência; o baseline de out/2023 é histórico. Itens nascem <b>Pendente</b> e não exigem plano de ação até serem avaliados como <b>NC</b> ou <b>OBS</b> pelo RT/auditor.</div>
      <div class="card tight mb8 rdc-filters">
        <input type="text" id="rdc-q" placeholder="Buscar por nº, artigo, requisito, NC, evidência, responsável, documento…" value="${escAttr(flt.q)}" autocomplete="off" aria-label="Busca livre">
        <select id="rdc-chapter" aria-label="Capítulo"><option value="">Todos os capítulos</option>${chapters.map((c) => opt(c.chapter, c.short + ' (' + c.total + ')', flt.chapter === c.chapter)).join('')}</select>
        <select id="rdc-section" aria-label="Seção"><option value="">Todas as seções</option>${RDC665.sectionOptions(all, flt.chapter).map((x) => opt(x, rdcSectionShort(x), flt.section === x)).join('')}</select>
        <select id="rdc-status" aria-label="Status">${opt('', 'Todos os status', !flt.status)}${RDC_STATUS_ORDER.map((k) => opt(k, k + ' — ' + RDC_STATUS[k].label, flt.status === k)).join('')}</select>
        <select id="rdc-resp" aria-label="Responsável">${opt('', 'Todos os responsáveis', !flt.responsible)}${opt('__none__', '(sem responsável)', flt.responsible === '__none__')}${resps.map((x) => opt(x, x, flt.responsible === x)).join('')}</select>
        <select id="rdc-only" aria-label="Filtro rápido">${opt('', 'Todos os itens', !flt.only)}${opt('nc', 'Somente NCs', flt.only === 'nc')}${opt('obs', 'Somente OBS', flt.only === 'obs')}${opt('na', 'Somente N/A', flt.only === 'na')}${opt('open', 'Somente NCs / OBS / Pendentes / Em análise', flt.only === 'open')}${opt('demand', 'Somente NC / OBS atuais (com plano)', flt.only === 'demand')}${opt('pend', 'Somente Pendentes / Em análise', flt.only === 'pend')}</select>
        <button type="button" class="btn sm" id="rdc-clear">Limpar filtros</button>
      </div>
      <div id="rdc-list"></div>`;
    const listEl = bodyEl.querySelector('#rdc-list'); const qEl = bodyEl.querySelector('#rdc-q');
    const renderList = () => {
      const list = RDC665.filter(all, flt); const total = list.length; const size = flt.pageSize >= 500 ? Math.max(total, 1) : flt.pageSize; const pages = Math.max(1, Math.ceil(total / size)); flt.page = clamp(flt.page, 1, pages);
      const view = list.slice((flt.page - 1) * size, (flt.page - 1) * size + size); const note = rdcExportFilterNote(flt);
      listEl.innerHTML = `<div class="row mb8" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="muted"><b>${total}</b> de ${all.length} requisitos${note ? ' · filtro: ' + esc(note) : ''}</span><span class="row" style="gap:8px;flex-wrap:wrap"><label class="fld" style="flex-direction:row;align-items:center;gap:6px;margin:0">Itens por página <select id="rdc-size" style="width:auto">${[25, 50, 100].map((n) => `<option value="${n}" ${flt.pageSize === n ? 'selected' : ''}>${n}</option>`).join('')}<option value="500" ${flt.pageSize >= 500 ? 'selected' : ''}>Todos</option></select></label></span></div>
        <div class="tbl-wrap"><table class="tbl rdc-tbl"><thead><tr><th>Nº</th><th>Requisito</th><th>Status atual</th><th>Responsável / tratamento</th><th>Prazo</th><th>Evidências atuais</th><th>Vínculos (POP/MAN · RQ)</th><th></th></tr></thead><tbody>${view.map((r) => rdcRowHtml(r)).join('') || `<tr><td colspan="8" class="empty">Nenhum requisito corresponde aos filtros aplicados.</td></tr>`}</tbody></table></div>
        <div class="tbl-foot"><span class="muted">Página ${flt.page} de ${pages} · ${total} registro(s)</span><div class="pager"><button type="button" class="btn sm" id="rdc-prev" ${flt.page <= 1 ? 'disabled' : ''}>‹ Anterior</button><button type="button" class="btn sm" id="rdc-next" ${flt.page >= pages ? 'disabled' : ''}>Próxima ›</button></div></div>`;
      const sz = listEl.querySelector('#rdc-size'); if (sz) sz.onchange = () => { flt.pageSize = +sz.value; flt.page = 1; renderList(); };
      const pv = listEl.querySelector('#rdc-prev'); if (pv) pv.onclick = () => { flt.page -= 1; renderList(); };
      const nx = listEl.querySelector('#rdc-next'); if (nx) nx.onclick = () => { flt.page += 1; renderList(); };
      listEl.querySelectorAll('tr[data-req]').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('button,a,input,select')) return; openRequirementModal(tr.dataset.req, refresh); }));
      listEl.querySelectorAll('[data-edit]').forEach((b2) => (b2.onclick = () => openRequirementModal(b2.dataset.edit, refresh)));
      rdcBindLinks(listEl);
    };
    const reSection = () => { const sec = bodyEl.querySelector('#rdc-section'); sec.innerHTML = `${opt('', 'Todas as seções', !flt.section)}${RDC665.sectionOptions(all, flt.chapter).map((x) => opt(x, rdcSectionShort(x), flt.section === x)).join('')}`; };
    qEl.oninput = debounce(() => { flt.q = qEl.value; flt.page = 1; renderList(); }, 220);
    bodyEl.querySelector('#rdc-chapter').onchange = (e) => { flt.chapter = e.target.value; flt.section = ''; flt.page = 1; reSection(); renderList(); };
    bodyEl.querySelector('#rdc-section').onchange = (e) => { flt.section = e.target.value; flt.page = 1; renderList(); };
    bodyEl.querySelector('#rdc-status').onchange = (e) => { flt.status = e.target.value; flt.page = 1; renderList(); };
    bodyEl.querySelector('#rdc-resp').onchange = (e) => { flt.responsible = e.target.value; flt.page = 1; renderList(); };
    bodyEl.querySelector('#rdc-only').onchange = (e) => { flt.only = e.target.value; flt.page = 1; renderList(); };
    bodyEl.querySelector('#rdc-clear').onclick = () => { Object.assign(flt, { q: '', chapter: '', section: '', status: '', responsible: '', only: '', doc: '', page: 1 }); renderChecklistTab(); };
    const cd = bodyEl.querySelector('#rdc-clear-doc'); if (cd) cd.onclick = () => { flt.doc = ''; flt.page = 1; renderChecklistTab(); };
    renderList();
  };

  /* ----- planos ----- */
  const renderPlanosTab = () => {
    bodyEl.innerHTML = rdcPlanosTabHtml(s, { canE, canA: can('conformidade_rdc', 'A') && !Auth.isTempAuditor() });
    rdcBindLinks(bodyEl);
    bodyEl.querySelectorAll('[data-open-req]').forEach((b2) => (b2.onclick = () => openRequirementModal(b2.dataset.openReq, refresh)));
    bodyEl.querySelectorAll('[data-plan-status]').forEach((sel) => (sel.onchange = async () => { const id = sel.dataset.planStatus; const next = sel.value; sel.disabled = true; try { await RDC665.setActionStatus(id, next); toast(`Plano do item atualizado: ${next}.`, 'ok'); refresh(); } catch (e) { toast(e.message || String(e), 'err', 7500); sel.value = (RDC665.reqById(id, s).current.action_status || 'Aberta'); sel.disabled = false; } }));
  };

  /* ----- avaliações ----- */
  const renderAvaliacoesTab = () => {
    const evs = (s.rdc_evaluations || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
    bodyEl.innerHTML = `<div class="row mb12" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><div><b>Avaliações internas e reavaliações RDC 665</b><div class="hint">Cada ciclo registra data, tipo, auditor e o resultado de cada um dos 146 itens. Ao aplicar, o status atual dos requisitos é atualizado (o baseline de out/2023 permanece intacto) e o histórico de cada item registra a avaliação.</div></div>${canC ? '<button type="button" class="btn primary" id="rdc-new-eval2">＋ Nova avaliação interna</button>' : ''}</div>
      ${evs.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Código</th><th>Data</th><th>Título / tipo</th><th>Auditor</th><th>Resultados</th><th>Situação</th><th></th></tr></thead><tbody>${evs.map((ev) => { const c = RDC665.evalCounts(ev); return `<tr data-eval-row="${escAttr(ev.id)}"><td class="mono"><b>${esc(ev.code)}</b></td><td class="nowrap">${fmtDate(ev.date)}</td><td><b>${esc(ev.title)}</b><br><small class="muted">${esc(ev.type)}${ev.notes ? ' · ' + esc(rdcClip(ev.notes, 90)) : ''}</small></td><td>${esc(ev.auditor || '—')}</td><td class="nowrap"><small>C ${c.C} · NC ${c.NC} · OBS ${c.OBS} · NA ${c.NA}${c.Pendente ? ' · Pend. ' + c.Pendente : ''}${c['Em análise'] ? ' · Análise ' + c['Em análise'] : ''}</small></td><td>${ev.status === 'Aplicada' ? badge('Aplicada em ' + fmtDate(ev.applied_at), 'green') + `<div class="hint">por ${esc(ev.applied_by_name || '—')}</div>` : badge('Registrada (não aplicada)', 'amber')}</td><td class="nowrap"><button type="button" class="btn xs" data-open-eval="${escAttr(ev.id)}">Abrir</button>${ev.status !== 'Aplicada' && canE ? ` <button type="button" class="btn xs primary" data-apply-eval="${escAttr(ev.id)}">Aplicar ao status atual</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : emptyState('📋', 'Nenhuma avaliação interna registrada ainda. Registre a primeira auditoria interna ou reavaliação para acompanhar a evolução da conformidade ao longo dos ciclos.')}
      <p class="hint mt8">O histórico de ciclos fica preservado: aplicar uma avaliação posterior nunca apaga os resultados das anteriores nem o baseline de outubro/2023.</p>`;
    const openNew = () => openNewEvaluationModal(() => { activeTab = 'avaliacoes'; refresh(); });
    const nw = bodyEl.querySelector('#rdc-new-eval2'); if (nw) nw.onclick = openNew;
    bodyEl.querySelectorAll('[data-open-eval]').forEach((b2) => (b2.onclick = () => openEvaluationModal(by(s.rdc_evaluations, b2.dataset.openEval), refresh)));
    bodyEl.querySelectorAll('[data-apply-eval]').forEach((b2) => (b2.onclick = async () => { const ev = by(s.rdc_evaluations, b2.dataset.applyEval); if (!ev) return; const changes = (ev.results || []).filter((x) => { const r = RDC665.req(x.number, s); return r && r.current.status !== x.result; }); const ok = await confirmDlg(`Aplicar os resultados de <b>${esc(ev.code)}</b> ao status atual? ${changes.length} item(ns) serão alterados${changes.length ? ': ' + changes.slice(0, 12).map((x) => '#' + x.number + ' → ' + x.result).join(', ') + (changes.length > 12 ? '…' : '') : ''}. O baseline de out/2023 não é alterado e cada alteração fica registrada no histórico do item.`, { title: 'Aplicar avaliação interna', yes: 'Aplicar resultados' }); if (!ok) return; try { const res = await RDC665.applyEvaluation(ev.id); toast(`${ev.code} aplicada: ${res.changed} item(ns) atualizado(s).`, 'ok'); refresh(); } catch (e) { toast(e.message || String(e), 'err', 7500); } }));
  };

  /* ----- cobertura por documento ----- */
  const renderDocsTab = () => {
    bodyEl.innerHTML = rdcDocsTabHtml(s);
    bodyEl.querySelectorAll('[data-doc-filter]').forEach((b2) => (b2.onclick = () => gotoChecklist({ doc: b2.dataset.docFilter, status: '', only: '', chapter: '', section: '', responsible: '', q: '' })));
  };

  const renderBody = () => {
    bodyEl.innerHTML = '';
    if (activeTab === 'planos') renderPlanosTab(); else if (activeTab === 'avaliacoes') renderAvaliacoesTab(); else if (activeTab === 'docs') renderDocsTab(); else renderChecklistTab();
  };
  const refresh = () => { RDC665.ensure(s); renderDash(); renderTabs(); renderBody(); };

  renderDash(); renderTabs(); renderBody();

  const exportList = () => (activeTab === 'checklist' ? RDC665.filter(RDC665.requirements(s), flt) : RDC665.requirements(s));
  const exportNote = () => (activeTab === 'checklist' ? rdcExportFilterNote(flt) : '');
  const csvBtn = main.querySelector('#rdc-csv'); if (csvBtn) csvBtn.onclick = () => { try { const n = RDC665.exportCSV(exportList(), { suffix: exportNote() ? 'filtrado' : '' }); toast('CSV gerado: ' + n, 'ok'); } catch (e) { toast(e.message || String(e), 'err', 6500); } };
  const pdfBtn = main.querySelector('#rdc-pdf'); if (pdfBtn) pdfBtn.onclick = () => { try { const n = RDC665.exportPDF(exportList(), { filterNote: exportNote(), suffix: exportNote() ? 'filtrado' : '' }); toast('PDF gerado: ' + n, 'ok'); } catch (e) { toast(e.message || String(e), 'err', 6500); } };
  const newBtn = main.querySelector('#rdc-new-eval'); if (newBtn) newBtn.onclick = () => openNewEvaluationModal(() => { activeTab = 'avaliacoes'; refresh(); });

  if (q.item && !deepOpened) { deepOpened = true; const r = RDC665.req(q.item, s); if (r) setTimeout(() => openRequirementModal(r.id, refresh), 40); else toast('Item RDC 665 #' + q.item + ' não encontrado.', 'warn'); }
} };

/* ---------- helpers de vínculo (nome próprio para não colidir com rdcBindChips) ---------- */
function rdcBindLinks(scope) { rdcBindChips(scope); }
