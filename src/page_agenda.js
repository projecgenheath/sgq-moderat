/* ============================================================
   PÁGINA — Agenda de Rotinas Automáticas e Obrigações Sob Demanda
   (RF-008 a RF-012, RN-004): lista filtrável, calendário mensal,
   visão anual, catálogo de eventos com "Registrar Evento".
   ============================================================ */
/* v2.6.3: a aba "Lista" abre limpa — por padrão somente tarefas ABERTAS (pendentes + atrasadas),
   ordenadas por vencimento. Concluídas (total/parcial), não concluídas e ignoradas/não aplicáveis
   ficam no histórico, acessível pelo filtro "Situação" (ou pelo atalho "Ver histórico" no toast). */
const AGENDA_SITUATIONS = {
  open: { label: 'Abertas (pendentes e atrasadas)', statuses: ['pending', 'overdue'], empty: 'Nenhuma tarefa aberta no período selecionado.' },
  done: { label: 'Concluídas (total/parcial)', statuses: ['done'], empty: 'Nenhuma tarefa concluída no período selecionado.' },
  not_done: { label: 'Não concluídas', statuses: ['not_done'], empty: 'Nenhuma tarefa não concluída no período selecionado.' },
  skipped: { label: 'Ignoradas / não aplicáveis', statuses: ['skipped'], empty: 'Nenhuma tarefa ignorada ou não aplicável no período selecionado.' },
  all: { label: 'Todas', statuses: ['pending', 'overdue', 'done', 'not_done', 'skipped'], empty: 'Nenhuma ocorrência no período selecionado.' }
};
const AGENDA_HISTORY_SITUATION = { done: 'done', partial: 'done', not_done: 'not_done', skipped: 'skipped' };
function agendaSituationOf(v) { return Object.prototype.hasOwnProperty.call(AGENDA_SITUATIONS, v) ? v : 'open'; }
function agendaHistorySituation(result) { return AGENDA_HISTORY_SITUATION[result] || 'all'; }
/* Base comum (setor, POP, período, rotina inativa) — usada pela lista, pelo calendário e pelos contadores. */
function agendaBaseExecs(execs, filter = {}) {
  const today = todayISO();
  return (execs || []).filter((e) => e && AGENDA_SITUATIONS.all.statuses.includes(e.status)).filter((e) => {
    const r = routineOf(e); if (!r) return false;
    if (!r.is_active && e.status !== 'done') return false;
    if (filter.dept && !(r.target_department === filter.dept || r.responsible_role === filter.dept)) return false;
    if (filter.pop) { const pop = popOfRoutine(r); if (!pop || pop.doc.code !== filter.pop) return false; }
    const period = filter.period || '30';
    if (period !== 'all') { const days = +period || 30; const from = addDays(today, -days), to = addDays(today, days); return e.due_date >= from && e.due_date <= to; }
    return true;
  });
}
/* Lista filtrada pela situação (padrão 'open') e ordenada por vencimento (mais antigo/atrasado primeiro). */
function agendaFilterExecs(execs, filter = {}) {
  const sit = AGENDA_SITUATIONS[agendaSituationOf(filter.status)];
  return agendaBaseExecs(execs, filter).filter((e) => sit.statuses.includes(e.status)).sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || '')));
}
/* Hash da Agenda já no filtro de histórico correspondente ao resultado registrado (mantém setor/POP/período). */
function agendaHistoryHash(result, baseQ = null, exec = null) {
  let params;
  if (baseQ) { params = new URLSearchParams(); Object.keys(baseQ).forEach((k) => { const v = baseQ[k]; if (v != null && v !== '') params.set(k, String(v)); }); }
  else {
    params = new URLSearchParams();
    try { const h = String(typeof location !== 'undefined' ? location.hash || '' : ''); const qi = h.indexOf('?'); if (h.startsWith('#/agenda') && qi >= 0) new URLSearchParams(h.slice(qi + 1)).forEach((v, k) => params.set(k, v)); } catch (e) {}
  }
  const hadExec = params.has('exec');
  params.set('tab', 'lista'); params.set('status', agendaHistorySituation(result)); params.delete('exec');
  const period = params.get('period') || '30';
  if (hadExec && !params.has('period') && exec && exec.due_date && period !== 'all') { const today = todayISO(); const days = +period || 30; if (exec.due_date < addDays(today, -days) || exec.due_date > addDays(today, days)) params.set('period', 'all'); }
  return '#/agenda?' + params.toString();
}
/* Após executar: some da lista aberta (route() recalcula), atualiza contadores/abas e oferece "Ver histórico" no toast. */
function agendaRefreshAfterExecution(result, message, exec) {
  // Calcula o destino ANTES de limpar o hash: preserva os filtros atuais e decide o período com base no `exec` de origem.
  const histHash = agendaHistoryHash(result, null, exec);
  toast(message, 'ok', 8000, { label: 'Ver histórico', fn: () => { if (typeof location !== 'undefined') location.hash = histHash; } });
  if (typeof location === 'undefined') return;
  const h = String(location.hash || '');
  if (/[?&]exec=/.test(h)) {
    const [base, qs] = h.split('?'); const params = new URLSearchParams(qs || ''); params.delete('exec');
    const next = base + (params.toString() ? '?' + params.toString() : '');
    if (next === h) route(); else location.hash = next;
  } else route();
}
/* Modal de execução de rotina (v2.6.1): pergunta o RESULTADO (Concluída, Concluída parcialmente,
   Não concluída ou Não aplicável/ignorada) e se o responsável quer INDEXAR registro/evidência (Sim/Não,
   padrão Não). Anexo NÃO é obrigatório; "Não concluída" exige motivo; o resultado é assinado
   eletronicamente (exceto ignorada) e fica no histórico append-only da ocorrência. */
function executionModal(exec) {
  const r = routineOf(exec); if (!r) throw new AppError('Rotina não encontrada.'); const pop = popOfRoutine(r);
  const tpl = r.related_form_template_id ? by(DB.state.form_templates, r.related_form_template_id) : null;
  const rqDoc = tpl ? docOfTemplate(tpl) : null; const rqCode = (rqDoc && rqDoc.code) || (r.related_rq_codes || [])[0] || 'RQ';
  const headInfo = `<div class="alert ${exec.status === 'overdue' ? 'err' : exec.status === 'pending' ? 'info' : 'ok'}">${exec.status === 'overdue' ? '🔴 Rotina atrasada' : exec.status === 'pending' ? '📅 Rotina no prazo' : '📋 Ocorrência registrada'} · Origem rastreável (RN-004): ${pop ? `<a href="#/documentos/${pop.doc.id}">${esc(pop.doc.code)} ${esc(pop.version.revision_code)} — ${esc(pop.doc.title)}</a>` : '<i>cadastrada manualmente</i>'}</div>
    <dl class="kv mt12"><dt>Rotina</dt><dd><b>${esc(r.title)}</b></dd><dt>Regra exata do POP</dt><dd>${esc(r.exact_rule)}</dd><dt>Periodicidade</dt><dd>${esc(FREQ_LABEL[r.frequency_type] || r.frequency_type)}</dd><dt>Responsável / Setor</dt><dd>${esc(r.responsible_role || '—')} · ${esc(r.target_department || '—')}</dd><dt>RQ associado</dt><dd>${(r.related_rq_codes || []).map(esc).join(', ') || '—'}${tpl ? ` · formulário: <b>${esc(tpl.name)}</b>` : ''}</dd></dl>`;
  const terminal = !['pending', 'overdue'].includes(exec.status);
  if (terminal) { // Histórico somente leitura da ocorrência já registrada (ALCOA+)
    const res = routineResultOf(exec); const meta = ROUTINE_RESULT[res] || { label: STATUS_LABEL[exec.status] || exec.status, color: 'gray' };
    const sig = exec.signature_id ? by(DB.state.electronic_signatures, exec.signature_id) : null;
    const atts = DB.state.attachments.filter((a) => a.entity === 'routine_executions' && a.entity_id === exec.id);
    const sub = exec.form_submission_id ? by(DB.state.form_submissions, exec.form_submission_id) : null;
    const rqBox = tpl ? `<div class="card tight mt12"><b>Registro digital (RQ) — ${esc(rqCode)} · ${esc(tpl.name)}</b><div class="hint">${sub ? 'O RQ assinado fica vinculado a esta ocorrência.' : 'O resultado já foi registrado sem o RQ. Se quiser, o RQ ainda pode ser preenchido e assinado (não altera o resultado registrado).'}</div>${sub ? `<a class="btn primary lg w100 mt8" href="#/registros/${sub.id}">📄 Ver RQ assinado</a>` : `<a class="btn primary lg w100 mt8" href="#/registros/novo/${tpl.id}">📝 Preencher ${esc(rqCode)} — ${esc(tpl.name)}</a>`}</div>` : '';
    modal({ title: `Histórico da rotina — vencimento ${fmtDate(exec.due_date)}`, size: 'lg', body: `${headInfo}
      <div class="card tight mt12" id="exec-hist">
        <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap"><b>Resultado registrado:</b> ${routineResultBadge(exec)}</div>
        <dl class="kv mt8">
          <dt>Responsável</dt><dd>${esc(userName(exec.executed_by))}${sig ? ' · <span class="badge green" title="Assinatura eletrônica registrada">🔒 Assinado</span>' : ''}</dd>
          <dt>Data / hora</dt><dd>${exec.completed_at || exec.recorded_at ? esc(fmtDateTime(exec.completed_at || exec.recorded_at)) : '—'}</dd>
          ${res === 'not_done' ? `<dt>Motivo da não conclusão</dt><dd><b>${esc(exec.result_reason || exec.notes || '—')}</b></dd>` : res === 'skipped' ? `<dt>Justificativa</dt><dd>${esc(exec.result_reason || exec.notes || '—')}</dd>` : `<dt>${res === 'partial' ? 'Pendências / observações' : 'Observações'}</dt><dd>${esc(exec.notes || '—')}</dd>`}
          <dt>Evidência / registro</dt><dd>${exec.evidence_attachment_id ? `${badge('indexada', 'blue')} ${esc(exec.evidence_name || 'evidência')}${atts.length ? ` · <button class="btn xs" data-dl-att="${atts[0].id}">Baixar</button>` : ''}` : '<span class="muted">Não indexada (evidência opcional — dispensada pelo responsável)</span>'}</dd>
          ${sub ? `<dt>RQ assinado</dt><dd><a href="#/registros/${sub.id}">${esc(rqCode)}${tpl ? ' — ' + esc(tpl.name) : ''}</a></dd>` : ''}
          ${sig ? `<dt>Assinatura eletrônica</dt><dd>${esc(sig.user_full_name)} · ${esc(sig.user_role_name || sig.user_role || '')} · ${esc(spDateTime(sig.signed_at))} · via ${sig.auth_method === 'pin' ? 'PIN' : 'senha'} · <span class="mono" title="${escAttr(sig.content_sha256 || '')}">${esc(String(sig.content_sha256 || '').slice(0, 16))}…</span></dd>` : `<dt>Assinatura eletrônica</dt><dd>${res === 'skipped' ? 'Não exigida para ocorrência ignorada / não aplicável.' : '—'}</dd>`}
        </dl>
        <p class="hint mt8">O histórico é append-only: o resultado registrado não pode ser editado (ALCOA+).</p>
      </div>${rqBox}`,
      foot: `<button class="btn" data-a="close">Fechar</button>${atts.length ? `<button class="btn" data-a="dl">⬇ Baixar evidência</button>` : ''}`,
      onMount: (b, close) => {
        b.parentElement.querySelector('[data-a=close]').onclick = close;
        const dl = async (attId) => { try { const at = by(DB.state.attachments, attId) || atts[0]; const blob = at && await fileStore.get(at.file_id); if (blob) downloadBlob(blob, at.name); else toast('Arquivo da evidência não encontrado neste dispositivo.', 'err'); } catch (e) { toast('Não foi possível baixar a evidência: ' + (e.message || e), 'err'); } };
        b.querySelectorAll('[data-dl-att]').forEach((x) => (x.onclick = () => dl(x.dataset.dlAtt)));
        const d = b.parentElement.querySelector('[data-a=dl]'); if (d) d.onclick = () => dl(atts[0] && atts[0].id);
      } });
    return;
  }
  const NOTE_META = {
    '': { label: 'Observações (opcional)', ph: 'Observações (opcional)' },
    done: { label: 'Observações (opcional)', ph: 'Observações sobre a execução (opcional)' },
    partial: { label: 'O que ficou pendente / observações (opcional)', ph: 'Ex.: aguardando peça de reposição; etapa X não realizada…' },
    not_done: { label: 'Motivo da não conclusão *', ph: 'Descreva por que a rotina não foi concluída (obrigatório)…' },
    skipped: { label: 'Justificativa (obrigatória — mín. 5 caracteres) *', ph: 'Ex.: rotina não aplicável neste período…' }
  };
  const OK_LABEL = { '': 'Assinar e registrar', done: '✅ Assinar e concluir', partial: '🟡 Assinar conclusão parcial', not_done: '⛔ Assinar não conclusão', skipped: 'Registrar não aplicável / ignorada' };
  modal({ title: `Executar rotina — vencimento ${fmtDate(exec.due_date)}`, size: 'lg', body: `${headInfo}
    ${tpl ? `<div class="card tight mt12"><b>Registro digital (RQ) — opcional</b><div class="hint">Preencher o RQ não é obrigatório. Ao assinar o RQ, a rotina é concluída automaticamente como <b>Concluída</b> e vinculada ao registro.</div>${exec.form_submission_id ? `<a class="btn primary lg w100 mt8" href="#/registros/${exec.form_submission_id}">📄 Ver RQ assinado</a>` : `<a class="btn primary lg w100 mt8" href="#/registros/novo/${tpl.id}?exec=${exec.id}">📝 Preencher ${esc(rqCode)} — ${esc(tpl.name)}</a>`}<p class="hint mt8">Se preferir não preencher o RQ agora, registre o resultado abaixo — com ou sem anexo.</p></div>` : ''}
    <div class="card tight mt12" id="exec-result-card">
      <b>A rotina foi realizada? Qual o resultado?</b>
      <div class="hint">Escolha uma opção. O resultado fica registrado no histórico da rotina com responsável, data e hora.</div>
      <div class="res-opts mt8" id="exec-res-opts" role="radiogroup" aria-label="Resultado da execução da rotina">
        <label class="res-opt"><input type="radio" name="exec-result" value="done"><span><b>✅ Concluída</b><br><small class="muted">Realizada integralmente</small></span></label>
        <label class="res-opt"><input type="radio" name="exec-result" value="partial"><span><b>🟡 Concluída parcialmente</b><br><small class="muted">Parte ficou pendente (informe o que)</small></span></label>
        <label class="res-opt"><input type="radio" name="exec-result" value="not_done"><span><b>⛔ Não concluída</b><br><small class="muted">Não foi realizada — motivo obrigatório</small></span></label>
        <label class="res-opt"><input type="radio" name="exec-result" value="skipped"><span><b>⏭️ Não aplicável / ignorada</b><br><small class="muted">Justificativa obrigatória</small></span></label>
      </div>
      <label class="fld mt12" for="ev-notes"><span id="ev-notes-lbl">Observações (opcional)</span><textarea id="ev-notes" rows="3" placeholder="Observações (opcional)"></textarea></label>
      <div class="mt12"><b>Precisa indexar registro/evidência?</b> <small class="muted">(opcional — anexo não é obrigatório)</small>
        <div class="res-opts two mt8" id="ev-choice" role="radiogroup" aria-label="Precisa indexar registro ou evidência">
          <label class="res-opt on"><input type="radio" name="exec-ev" value="nao" checked><span><b>Não</b><br><small class="muted">Registrar o resultado sem anexar arquivo</small></span></label>
          <label class="res-opt"><input type="radio" name="exec-ev" value="sim"><span><b>Sim</b><br><small class="muted">Indexar PDF, foto ou registro assinado</small></span></label>
        </div>
      </div>
      <div id="ev-upload" class="card tight mt8" hidden>
        <b>Arquivo de evidência / registro</b>
        <div class="row mt8"><label class="btn">📎 Anexar PDF/foto<input type="file" id="ev-file" hidden accept=".pdf,.jpg,.jpeg,.png"></label><span id="ev-fname" class="hint">nenhum arquivo selecionado</span></div>
        <p class="hint mt8">O arquivo fica vinculado à rotina${tpl ? ' e ao RQ ' + esc(rqCode) : ''}. Formatos: PDF, JPG ou PNG (até 25 MB).</p>
      </div>
      <div id="ev-err" class="field-err mt8" role="alert" aria-live="assertive"></div>
      <p class="hint mt8" id="exec-sign-hint">🔒 Ao confirmar, será solicitada sua assinatura eletrônica (PIN ou senha), registrada com responsável, data e hora.</p>
    </div>`,
    foot: `<button class="btn" data-a="close">Fechar</button><button class="btn" data-a="skip">Ignorar com justificativa</button><button class="btn primary" data-a="ok" id="exec-ok">Assinar e registrar</button>`,
    onMount: (b, close) => {
      let fileId = null, fileName = '', fileSize = 0, fileType = '';
      const q = (s) => b.querySelector(s);
      const resRadios = [...b.querySelectorAll('[name=exec-result]')]; const evRadios = [...b.querySelectorAll('[name=exec-ev]')];
      const notes = q('#ev-notes'), lbl = q('#ev-notes-lbl'), errEl = q('#ev-err'), upload = q('#ev-upload'), ok = b.parentElement.querySelector('[data-a=ok]'), signHint = q('#exec-sign-hint');
      const errShow = (msg, focusEl) => { errEl.textContent = msg || ''; if (msg) { toast(msg, 'warn'); if (focusEl && focusEl.focus) { try { focusEl.focus(); } catch (e) {} } } };
      const curResult = () => { const c = resRadios.find((x) => x.checked); return c ? c.value : ''; };
      const isIndexing = () => (evRadios.find((x) => x.checked) || {}).value === 'sim';
      const sync = () => {
        b.querySelectorAll('.res-opt').forEach((l) => l.classList.toggle('on', !!(l.querySelector('input') && l.querySelector('input').checked)));
        const res = curResult(); const meta = NOTE_META[res] || NOTE_META[''];
        lbl.textContent = meta.label; notes.placeholder = meta.ph; notes.setAttribute('aria-required', res === 'not_done' || res === 'skipped' ? 'true' : 'false');
        ok.textContent = OK_LABEL[res] || OK_LABEL['']; ok.dataset.result = res;
        signHint.textContent = res === 'skipped' ? '⏭️ Ocorrência não aplicável/ignorada: registra a justificativa com responsável, data e hora (sem assinatura eletrônica).' : '🔒 Ao confirmar, será solicitada sua assinatura eletrônica (PIN ou senha), registrada com responsável, data e hora.';
        upload.hidden = !isIndexing();
      };
      resRadios.forEach((x) => (x.onchange = () => { errEl.textContent = ''; sync(); }));
      evRadios.forEach((x) => (x.onchange = () => { errEl.textContent = ''; sync(); }));
      notes.addEventListener('input', () => { if (errEl.textContent) errEl.textContent = ''; });
      const fi = q('#ev-file'); fi.onchange = async () => { const f = fi.files[0]; if (!f) { fileId = null; fileName = ''; q('#ev-fname').textContent = 'nenhum arquivo selecionado'; return; } if (f.size > 25 * 1024 * 1024) { toast('Arquivo acima de 25 MB: ' + f.name, 'err'); fi.value = ''; fileId = null; fileName = ''; return; } fileId = uid(); fileName = f.name; fileSize = f.size; fileType = f.type || 'file'; await fileStore.put(fileId, f); q('#ev-fname').textContent = f.name + ' (' + fmtNum(Math.max(1, Math.round(f.size / 1024))) + ' KB)'; errEl.textContent = ''; };
      b.parentElement.querySelector('[data-a=close]').onclick = close;
      b.parentElement.querySelector('[data-a=skip]').onclick = async () => { const why = await askReason('Justificativa para ignorar esta ocorrência:'); if (!why) return; try { await skipExecution(exec, why); close(); agendaRefreshAfterExecution('skipped', 'Ocorrência ignorada com justificativa registrada.', exec); } catch (e) { toast(e.message, 'err'); } };
      ok.onclick = async () => {
        errEl.textContent = '';
        const res = curResult();
        if (!res) { errShow('Selecione o resultado da rotina: Concluída, Concluída parcialmente, Não concluída ou Não aplicável/ignorada.', resRadios[0]); return; }
        const txt = notes.value.trim();
        if (res === 'not_done' && txt.length < 3) { errShow('Informe o motivo da não conclusão (obrigatório, mínimo 3 caracteres).', notes); return; }
        if (res === 'skipped' && txt.length < 5) { errShow('Informe a justificativa para ignorar/não aplicar (mínimo 5 caracteres).', notes); return; }
        const idxSim = isIndexing();
        if (idxSim && !fileId) { errShow('Você escolheu indexar um registro/evidência: anexe o arquivo (PDF ou foto) ou marque "Não".', fi); return; }
        if (res === 'skipped') { try { await skipExecution(exec, txt); close(); agendaRefreshAfterExecution('skipped', 'Ocorrência registrada como não aplicável/ignorada.', exec); } catch (e) { errShow(e.message || 'Não foi possível registrar.'); } return; }
        ok.disabled = true;
        try {
          const sig = await requestSignature({ meaning: ESIGN_MEANINGS.sign_routine, entity: 'routine_executions', id: exec.id, content: { routine: r.id, due: exec.due_date, result: res, notes: txt.slice(0, 500), evidence: idxSim && fileId ? fileId : null, indexed: !!idxSim }, title: `Assinatura — rotina ${ROUTINE_RESULT[res].label}` });
          await completeExecution(exec, { result: res, notes: txt, reason: res === 'not_done' ? txt : '', signature_id: sig.id, index_evidence: idxSim && !!fileId, evidence: idxSim && fileId ? { file_id: fileId, name: fileName, size: fileSize, type: fileType } : null });
          close();
          agendaRefreshAfterExecution(res, res === 'done' ? ('Rotina concluída e assinada.' + (idxSim && fileId ? ' Evidência indexada e vinculada.' : ' (sem anexo — evidência dispensada).')) : res === 'partial' ? ('Conclusão parcial registrada e assinada.' + (idxSim && fileId ? ' Evidência indexada.' : '')) : 'Não conclusão registrada com motivo e assinada.', exec);
        } catch (e) { ok.disabled = false; if (e && e.code !== 499) errShow(e.message || 'Não foi possível registrar o resultado.'); }
      };
      sync();
    } });
}
function routineForm(routine) {
  require('agenda', routine ? 'E' : 'C', routine ? 'Editar rotina' : 'Criar rotina'); const pop = routine && routine.source_version_id ? popOfRoutine(routine) : null; const pops = DB.state.documents.filter((d) => d.status === 'active' && d.doc_type !== 'RQ'); const tpls = DB.state.form_templates.filter((t) => t.is_active);
  modal({ title: routine ? 'Editar rotina' : 'Nova rotina (manual)', size: 'lg', body: `<p class="hint">${routine ? 'RN-004: ao alterar a periodicidade, apenas as ocorrências futuras são recalculadas; o histórico executado é preservado.' : 'Rotinas criadas por POPs aprovados na ingestão aparecem aqui automaticamente; este formulário cobre casos manuais.'}</p><div class="form-grid">${field('Título', inp('title', `value="${escAttr(routine ? routine.title : '')}"`))}${field('Periodicidade', `<select name="frequency_type">${Object.entries(FREQ_LABEL).map(([k, l]) => `<option value="${k}" ${routine && routine.frequency_type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Intervalo (dias)', `<input type="number" name="interval_days" min="1" value="${routine ? routine.interval_days : 30}">`)}${field('POP de origem', `<select name="pop"><option value="">— nenhum —</option>${pops.map((d) => { const v = activeVersionOf(d); return `<option value="${v.id}" ${pop && pop.version.id === v.id ? 'selected' : ''}>${esc(d.code)} ${esc(d.title)} (${esc(v.revision_code)})</option>`; }).join('')}</select>`)}${field('Responsável (cargo)', inp('responsible_role', `value="${escAttr(routine ? routine.responsible_role : '')}"`))}${field('Setor', inp('target_department', `value="${escAttr(routine ? routine.target_department : '')}"`))}${field('Início', `<input type="date" name="start_at" value="${escAttr(routine ? routine.start_at : todayISO())}">`)}${field('RQ associado (código, opcional)', inp('rq', `value="${escAttr(routine ? (routine.related_rq_codes || []).join(',') : '')}"`))}${field('Formulário digital', `<select name="tpl"><option value="">— nenhum —</option>${tpl.map((t) => `<option value="${t.id}" ${routine && routine.related_form_template_id === t.id ? 'selected' : ''}>${esc((docOfTemplate(t) || {}).code || '')} ${esc(t.name)}</option>`).join('')}</select>`)}</div><label class="fld mt8">Regra exata<textarea name="exact_rule">${esc(routine ? routine.exact_rule : '')}</textarea></label>`, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Salvar</button>`, onMount: (b, close) => {
    b.parentElement.querySelector('[data-a=c]').onclick = close;
    b.parentElement.querySelector('[data-a=ok]').onclick = async () => { try { const v = (n) => b.querySelector(`[name=${n}]`).value.trim(); if (!v('title')) throw new AppError('Informe o título.');
      const popId = v('pop'); await DB.tx(() => { const st = DB.state; const r = routine || { id: uid(), created_at: nowUTC(), is_active: true }; Object.assign(r, { title: v('title'), frequency_type: v('frequency_type'), interval_days: +v('interval_days') || 30, responsible_role: v('responsible_role'), target_department: v('target_department'), start_at: v('start_at') || todayISO(), related_rq_codes: v('rq') ? v('rq').split(',').map((x) => x.trim()).filter(Boolean) : [], related_form_template_id: v('tpl') || null, exact_rule: v('exact_rule'), source_version_id: popId || null, is_active: true });
        if (!routine) { st.routines.push(r); audit('create', 'routines', r.id, null, { title: r.title }, 'Rotina manual criada'); } else { audit('update', 'routines', r.id, null, { title: r.title, freq: r.frequency_type }, 'Rotina editada'); st.routine_executions.filter((e) => e.routine_id === r.id && e.status === 'pending' && e.due_date >= todayISO()).forEach((e) => { e.status = 'skipped'; e.notes = 'Ocorrência recalculada após edição da rotina'; }); } materializeRoutines(st, S().horizon_days); });
      close(); toast('Rotina salva e ocorrências futuras recalculadas.', 'ok'); route(); } catch (e) { toast(e.message, 'err'); } };
  } });
}
Routes.agenda = { module: 'agenda', render: async (p, q, main) => {
  require('agenda', 'V'); const s = DB.state; const readOnly = !can('agenda', 'C'); const eng = materializeRoutines(s, S().horizon_days); if (eng.created) await DB.save();
  const today = todayISO(); const tab = q.tab || 'lista';
  const situation = agendaSituationOf(q.status); // v2.6.3: padrão 'open' (abertas); histórico só quando escolhido no filtro "Situação"
  const filter = { dept: q.dept || '', status: situation, pop: q.pop || '', period: q.period || '30' };
  const baseExecs = agendaFilterExecs(s.routine_executions, { dept: filter.dept, status: 'all', pop: filter.pop, period: filter.period });
  const openExecs = baseExecs.filter((e) => AGENDA_SITUATIONS.open.statuses.includes(e.status));
  const execs = agendaFilterExecs(s.routine_executions, filter);
  const departments = [...new Set(s.routines.filter((r) => r.is_active).map((r) => r.target_department).filter(Boolean))]; const popCodes = [...new Set(s.routines.filter((r) => r.is_active && r.source_version_id).map((r) => (popOfRoutine(r) || {}).doc ? popOfRoutine(r).doc.code : null).filter(Boolean))];
  const openAll = s.routine_executions.filter((e) => AGENDA_SITUATIONS.open.statuses.includes(e.status)).filter((e) => { const r = routineOf(e); return r && r.is_active; });
  const overdue = openAll.filter((e) => e.status === 'overdue').length; const todayN = openAll.filter((e) => e.status === 'pending' && e.due_date === today).length; const weekN = openAll.filter((e) => e.status === 'pending' && e.due_date > today && e.due_date <= addDays(today, 7)).length;
  const tabs = [{ id: 'lista', label: 'Lista', count: openExecs.length }, { id: 'calendario', label: 'Calendário mensal' }, { id: 'anual', label: 'Visão anual consolidada' }, { id: 'eventos', label: 'Obrigações sob demanda', count: s.event_triggers.filter((t) => t.is_active).length }];
  main.innerHTML = `${crumbs([{ label: 'Agenda e Rotinas' }])}
    ${pageHead('Agenda de Rotinas e Obrigações', `${!readOnly ? '<button class="btn primary" id="new-r">＋ Nova rotina</button>' : ''}`, `${overdue ? badge(overdue + ' atrasada(s)', 'red') : badge('nenhuma atrasada', 'green')} ${badge(todayN + ' hoje', 'blue')} ${badge(weekN + ' na semana', 'gray')}`)}
    <div class="row gap16 mb12">${['30', '90', '365', 'all'].map((p) => `<label class="chk"><input type="radio" name="period" value="${p}" ${filter.period === p ? 'checked' : ''}> ${p === 'all' ? 'Todo o período' : '±' + p + ' dias'}</label>`).join('')}
      <select id="f-dept" style="max-width:170px;min-height:32px;padding:4px 8px"><option value="">Todos os setores/responsáveis</option>${departments.map((d) => `<option ${filter.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      <label class="chk" for="f-status" title="Filtrar por situação das tarefas">Situação
        <select id="f-status" aria-label="Situação das tarefas" style="max-width:240px;min-height:32px;padding:4px 8px">${Object.entries(AGENDA_SITUATIONS).map(([k, v]) => `<option value="${k}" ${situation === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
      </label>
      <select id="f-pop" style="max-width:200px;min-height:32px;padding:4px 8px"><option value="">Todos os POPs de origem</option>${popCodes.map((c) => `<option ${filter.pop === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <span class="hint">Notificações no sistema e por e-mail são enviadas quando uma rotina está próxima do vencimento ou atrasada (RF-012).</span></div>
    <div id="atabs"></div><div id="abody"></div>`;
  const tabsC = new Tabs('#atabs', tabs, (t) => render(t)); const go = (extra) => (location.hash = '#/agenda?' + new URLSearchParams({ ...q, tab, ...extra }).toString());
  const setQ = (k, v) => { q[k] = v; q.tab = tabsC.cur; location.hash = '#/agenda?' + new URLSearchParams(q).toString(); };
  main.querySelectorAll('[name=period]').forEach((r) => (r.onchange = () => setQ('period', r.value))); main.querySelector('#f-dept').onchange = (e) => setQ('dept', e.target.value); main.querySelector('#f-status').onchange = (e) => setQ('status', e.target.value); main.querySelector('#f-pop').onchange = (e) => setQ('pop', e.target.value);
  const nr = main.querySelector('#new-r'); if (nr) nr.onclick = () => routineForm(null);
  function render(t) {
    const b = main.querySelector('#abody'); tabsC.cur = t; tabsC.render();
    if (t === 'lista') {
      const cols = [{ key: 'due', label: 'Vencimento', render: (e) => `<b>${fmtDate(e.due_date)}</b>${e.due_date === today ? ' <span class="badge blue">hoje</span>' : ''}`, sortVal: (e) => e.due_date }, { key: 'r', label: 'Rotina', render: (e) => esc(routineOf(e).title) }, { key: 'pop', label: 'POP de origem', render: (e) => { const pop = popOfRoutine(routineOf(e)); return pop ? `<a href="#/documentos/${pop.doc.id}">${esc(pop.doc.code)} <small>${esc(pop.version.revision_code)}</small></a>` : '—'; } }, { key: 'f', label: 'Periodicidade', render: (e) => esc(FREQ_LABEL[routineOf(e).frequency_type] || '') }, { key: 'resp', label: 'Responsável / Setor', render: (e) => esc(routineOf(e).responsible_role || routineOf(e).target_department || '—') }, { key: 'st', label: 'Situação', render: (e) => `${routineResultBadge(e)}${['pending', 'overdue'].includes(e.status) ? '' : `<div class="hint">${esc(e.executed_by ? userName(e.executed_by) : '—')}${(e.completed_at || e.recorded_at) ? ' · ' + esc(fmtDateTime(e.completed_at || e.recorded_at)) : ''}</div>`}` }, { key: 'ev', label: 'Registro / evidência', render: (e) => e.form_submission_id ? `<a href="#/registros/${e.form_submission_id}">${badge('RQ assinado', 'green')}</a>${e.evidence_attachment_id ? ' ' + badge('evidência indexada', 'blue') : ''}` : e.evidence_attachment_id ? badge('evidência indexada', 'blue', `title="${escAttr(e.evidence_name || 'evidência')}"`) : e.status === 'not_done' ? `<span class="hint" title="${escAttr(e.result_reason || e.notes || '')}">Motivo: ${esc(String(e.result_reason || e.notes || '').slice(0, 60))}</span>` : ['done', 'skipped'].includes(e.status) ? (e.notes ? `<span class="hint" title="${escAttr(e.notes)}">${esc(e.notes.slice(0, 48))}</span>` : '<span class="hint">sem anexo (opcional)</span>') : '—' }, { key: 'a', label: 'Ações', render: (e) => ['pending', 'overdue'].includes(e.status) ? (readOnly ? '' : `<button class="btn xs primary" data-exec="${e.id}">Executar</button>`) : `<button class="btn xs" data-view="${e.id}">Ver histórico</button>` }];
      const sit = AGENDA_SITUATIONS[situation]; const isHist = situation !== 'open';
      b.innerHTML = `${isHist ? `<div class="alert info row mb8" style="align-items:center;gap:8px;flex-wrap:wrap"><span>🗂️ Histórico: exibindo <b>${esc(sit.label)}</b>.</span><button class="btn xs" id="back-open">← Voltar às abertas</button></div>` : ''}<div id="alist"></div>`;
      new DataTable('#alist', { columns: cols, rows: execs, pageSize: 25, searchPlaceholder: 'Buscar rotina…', csv: can('agenda', 'R'), empty: sit.empty });
      const bo = b.querySelector('#back-open'); if (bo) bo.onclick = () => setQ('status', 'open');
      b.querySelectorAll('[data-exec]').forEach((x) => (x.onclick = () => executionModal(s.routine_executions.find((e) => e.id === x.dataset.exec)))); b.querySelectorAll('[data-view]').forEach((x) => (x.onclick = () => executionModal(s.routine_executions.find((e) => e.id === x.dataset.view))));
    } else if (t === 'calendario') {
      const base = (q.month || today).slice(0, 7) + '-01'; const first = toDate(base); const y = first.getFullYear(), mo = first.getMonth(); const start = new Date(y, mo, 1); const offset = (start.getDay() + 6) % 7; const gridStart = new Date(y, mo, 1 - offset); const cells = []; for (let i = 0; i < 42; i++) { const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i); cells.push(d); }
      const byDay = {}; openExecs.forEach((e) => (byDay[e.due_date] = byDay[e.due_date] || []).push(e));
      const prev = addMonths(base, -1), next = addMonths(base, 1);
      b.innerHTML = `<div class="row mb8"><b>${new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(first)}</b><button class="btn sm" data-m="${prev}">‹ ${monthLabel(prev.slice(0, 7))}</button><button class="btn sm" data-m="${next}">${monthLabel(next.slice(0, 7))} ›</button><button class="btn sm" data-m="${today}">Hoje</button><span class="hint">As ocorrências abertas mostradas respeitam setor, POP e período selecionados.</span></div><div class="cal-wrap"><div class="calendar">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => `<div class="ch">${d}</div>`).join('')}${cells.map((d) => { const iso = isoOf(d); const list = byDay[iso] || []; return `<div class="cd ${d.getMonth() !== mo ? 'other' : ''} ${iso === today ? 'today' : ''}"><div class="n">${d.getDate()}</div>${list.slice(0, 3).map((e) => `<span class="ev ${e.status === 'overdue' ? 'late' : ''}" data-exec="${e.id}" title="${escAttr(routineOf(e).title)}">${esc(routineOf(e).title).slice(0, 22)}</span>`).join('')}${list.length > 3 ? `<span class="hint">+${list.length - 3}</span>` : ''}</div>`; }).join('')}</div></div>`;
      b.querySelectorAll('[data-m]').forEach((x) => (x.onclick = () => setQ('month', x.dataset.m))); b.querySelectorAll('[data-exec]').forEach((x) => (x.onclick = () => executionModal(s.routine_executions.find((e) => e.id === x.dataset.exec))));
    } else if (t === 'anual') {
      const year = q.year || today.slice(0, 4); const actives = s.routines.filter((r) => r.is_active); const all = s.routine_executions.filter((e) => e.due_date.startsWith(year)); const months = Array.from({ length: 12 }, (_, i) => year + '-' + pad2(i + 1));
      b.innerHTML = `<div class="row mb8"><b>Visão anual consolidada ${esc(year)}</b><button class="btn sm" data-y="${+year - 1}">‹ ${+year - 1}</button><button class="btn sm" data-y="${+year + 1}">${+year + 1} ›</button><span class="hint">Ocorrências por mês (P = pendente, A = atrasada, C = concluída). ${actives.length} rotinas ativas.</span></div><div class="tbl-wrap"><table class="tbl matrix"><thead><tr><th>Rotina</th><th>Periodicidade</th>${months.map((m) => `<th class="rot">${monthLabel(m)}</th>`).join('')}<th>Total</th></tr></thead><tbody>${actives.map((r) => { const ex = all.filter((e) => e.routine_id === r.id); const c = {}; ex.forEach((e) => (c[e.due_date.slice(0, 7)] = (c[e.due_date.slice(0, 7)] || 0) + 1)); return `<tr><td><a href="#" data-r="${r.id}">${esc(r.title)}</a></td><td>${esc(FREQ_LABEL[r.frequency_type] || '')}</td>${months.map((m) => `<td>${c[m] ? `<span class="badge ${c[m] > 20 ? 'amber' : 'blue'}">${c[m]}</span>` : ''}</td>`).join('')}<td><b>${ex.length}</b></td></tr>`; }).join('') || '<tr><td class="empty" colspan="15">Nenhuma rotina ativa.</td></tr>'}</tbody></table></div><p class="hint mt8">Total de ocorrências no ano: ${all.length} · atrasadas: ${all.filter((e) => e.status === 'overdue').length} · concluídas: ${all.filter((e) => e.status === 'done' && e.result !== 'partial').length} · concluídas parcialmente: ${all.filter((e) => e.result === 'partial').length} · não concluídas: ${all.filter((e) => e.status === 'not_done').length} · ignoradas/não aplicáveis: ${all.filter((e) => e.status === 'skipped').length}.</p>`;
      b.querySelectorAll('[data-y]').forEach((x) => (x.onclick = () => setQ('year', x.dataset.y))); b.querySelectorAll('[data-r]').forEach((x) => (x.onclick = (ev) => { ev.preventDefault(); routineForm(s.routines.find((r) => r.id === x.dataset.r)); }));
    } else {
      const triggers = s.event_triggers.filter((t) => t.is_active); const occ = s.event_occurrences;
      b.innerHTML = `<p class="hint">Ações obrigatórias disparadas por acontecimentos da fábrica (admissão, recebimento de matéria-prima, quebra de máquina, reclamação, ajuste pós-venda…). Clique em "Registrar Evento" para abrir o checklist e os RQs exigidos.</p><div class="kanban">${triggers.map((t) => { const src = by(s.document_versions, t.source_version_id); const tpl = t.related_form_template_id ? by(s.form_templates, t.related_form_template_id) : null; const n = occ.filter((o) => o.trigger_id === t.id && o.status !== 'closed').length; return `<div class="card kb"><h4>${esc(TRIGGER_LABEL[t.trigger_event] || t.trigger_event)} ${n ? badge(n + ' aberto(s)', 'amber') : ''}</h4><div class="b"><div class="kb-card" style="cursor:default">${esc(t.mandatory_action)}<br><small class="muted">${src ? esc((docOfVersion(src) || {}).code + ' ' + src.revision_code) : ''} · ${esc(t.responsible_role || '—')}${t.regulatory_deadline_rule ? ' · prazo citado: ' + esc(t.regulatory_deadline_rule) : ''}</small></small><br><small>RQs exigidos: ${(t.related_rq_codes || []).map(esc).join(', ') || '—'}</small></div>${!readOnly ? `<button class="btn primary sm" data-reg="${t.id}">Registrar Evento</button>` : ''}</div></div>`; }).join('') || '<p class="muted">Nenhuma obrigação por evento extraída ainda.</p>'}</div>
        ${occ.length ? `<h3 class="section-title">Ocorrências registradas</h3><table class="tbl"><thead><tr><th>Data</th><th>Evento</th><th>Descrição</th><th>RQs vinculados</th><th>Situação</th></tr></thead><tbody>${occ.slice().reverse().map((o) => { const t = by(s.event_triggers, o.trigger_id); return `<tr><td>${fmtDateTime(o.occurred_at)}</td><td>${esc(t ? TRIGGER_LABEL[t.trigger_event] : '—')}</td><td>${esc(o.notes)}</td><td>${(o.submissions || []).map((sid) => `<a href="#/registros/${sid}">${badge('RQ', 'green')}</a>`).join(' ') || '—'}</td><td>${badge(STATUS_LABEL[o.status] || o.status, o.status === 'closed' ? 'green' : 'amber')}</td></tr>`; }).join('')}</tbody></table>` : ''}`;
      b.querySelectorAll('[data-reg]').forEach((x) => (x.onclick = () => registerEvent(s.event_triggers.find((t) => t.id === x.dataset.reg))));
    }
  }
  render(q.tab || 'lista');
  if (q.exec) { const e = s.routine_executions.find((x) => x.id === q.exec); if (e) setTimeout(() => executionModal(e), 50); }
} };
function registerEvent(trigger) {
  require('agenda', 'C', 'Registrar evento'); const tpl = trigger.related_form_template_id ? by(DB.state.form_templates, trigger.related_form_template_id) : null;
  const occ = { id: uid(), trigger_id: trigger.id, occurred_at: spNowISO(), notes: '', submissions: [], created_by: Auth.current().id, status: 'open' };
  const m = modal({ title: 'Registrar Evento — ' + (TRIGGER_LABEL[trigger.trigger_event] || trigger.trigger_event), body: `<div class="alert info"><b>Ação obrigatória:</b> ${esc(trigger.mandatory_action)}${trigger.regulatory_deadline_rule ? `<br>Prazo citado no documento: ${esc(trigger.regulatory_deadline_rule)}` : ''}</div><div class="form-grid">${field('Data e hora do evento', `<input type="datetime-local" name="when" value="${escAttr(occ.occurred_at.slice(0, 16))}">`)}${field('Descrição (o que aconteceu)', inp('notes'))}</div><h4 class="mt12">Checklist de RQs exigidos</h4><ul style="margin:0 0 0 18px">${(trigger.related_rq_codes || []).map((c) => `<li>${esc(c)} — ${tpl ? 'formulário pronto' : activeDocByCode(c) ? 'cadastrado' : 'ainda não enviado'}</li>`).join('') || '<li>Nenhum RQ vinculado — registre a evidência na descrição.</li>'}</ul>`, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Registrar e abrir RQ</button>`, onMount: (b, close) => {
    b.parentElement.querySelector('[data-a=c]').onclick = close;
    b.parentElement.querySelector('[data-a=ok]').onclick = async () => { const notes = b.querySelector('[name=notes]').value.trim(); if (!notes) { toast('Descreva o evento.', 'warn'); return; } occ.notes = notes; occ.occurred_at = b.querySelector('[name=when]').value + ':00-03:00'; await DB.tx(() => { DB.state.event_occurrences.push(occ); audit('create', 'event_occurrences', occ.id, null, { trigger: trigger.trigger_event, notes }, 'Evento registrado (obrigação sob demanda)'); notify(usersWithRole('RT', 'GQ').map((u) => u.id), 'Evento registrado', `${TRIGGER_LABEL[trigger.trigger_event] || trigger.trigger_event}: ${notes.slice(0, 80)}`, { link: '#/agenda?tab=eventos' }); }); close(); toast('Evento registrado.', 'ok'); if (tpl) location.hash = '#/registros/novo/' + tpl.id + '?occ=' + occ.id; else route(); };
  } });
}
