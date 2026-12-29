/* ============================================================
   ASSISTENTE IA DO SGQ - INTERFACE NA INGESTAO
   Barra de pesquisa/conversa abaixo do cabecalho e acima do upload.
   - Busca local imediata (links diretos, filtrada por permissao).
   - Conversa em painel com bolhas, loading, erro, sugestoes e limpar.
   - Cartoes de confirmacao com diff antes/depois e resultado.
   - Conversa mantida em memoria por usuario durante a sessao.
   ============================================================ */

function asstInline(s) {
  return esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
function asstReplyHtml(text) {
  return String(text || '').split(/\r?\n/).map((line) => {
    if (!line.trim()) return '<div class="asst-gap"></div>';
    const li = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) return `<div class="asst-li">${asstInline(li[1])}</div>`;
    if (/^#{1,4}\s+/.test(line)) return `<div class="asst-h">${asstInline(line.replace(/^#{1,4}\s+/, ''))}</div>`;
    return `<div>${asstInline(line)}</div>`;
  }).join('');
}
function asstLocalResultsHtml(results, title = 'Resultados da busca local') {
  if (!results || !results.length) return '';
  return `<div class="asst-sources"><div class="asst-sources-title">${esc(title)}</div>${results.map((r) => `<a class="asst-source" href="${escAttr(r.href)}"><span class="asst-source-ico" aria-hidden="true">${esc(r.icon || '•')}</span><span class="asst-source-txt"><b>${esc(r.title)}</b><small>${esc(r.group || '')}${r.sub ? ' · ' + esc(r.sub) : ''}</small></span></a>`).join('')}</div>`;
}
function asstTextDiffHtml(td) {
  if (!td || !td.lines || !td.lines.length) return '';
  const lines = td.lines.map((l) => {
    const cls = l.t === '+' ? 'add' : l.t === '-' ? 'del' : l.t === '…' ? 'gap' : 'eq'; const mark = l.t === ' ' ? ' ' : l.t;
    return `<span class="asst-dl ${cls}">${esc(mark)} ${esc(l.s)}</span>`;
  }).join('\n');
  return `<div class="asst-textdiff"><div class="asst-dl-title">Diff do conteúdo</div><pre>${lines}</pre>${td.omitted ? `<div class="hint">… ${td.omitted} linha(s) omitida(s) do diff.</div>` : ''}</div>`;
}
function asstDiffHtml(plan) {
  const rows = (plan.diff || []).map((d) => `<div class="asst-diff-row"><div class="asst-diff-label">${esc(d.label || '')}</div><div class="asst-diff-cols"><div class="asst-diff-before"><span class="asst-diff-tag">Antes</span><div>${esc(d.before ?? '—')}</div></div><div class="asst-diff-arrow" aria-hidden="true">→</div><div class="asst-diff-after"><span class="asst-diff-tag">Depois</span><div>${esc(d.after ?? '—')}</div></div></div></div>`).join('');
  return `${rows}${asstTextDiffHtml(plan.textDiff)}`;
}
function asstProposalCardHtml(msg, p) {
  const plan = p.plan || {};
  if (!plan.ok) {
    return `<div class="asst-card asst-rejected"><div class="asst-card-head"><b>${esc(plan.title || 'Proposta não executável')}</b><span class="badge gray">Não executável</span></div>${plan.summary ? `<div class="hint mb8">${esc(plan.summary)}</div>` : ''}<div class="asst-reject-msg">${esc(plan.error || 'Esta proposta não pode ser executada.')}</div></div>`;
  }
  const title = esc(plan.title || 'Alteração proposta');
  if (p.status === 'cancelled') {
    return `<div class="asst-card asst-cancelled"><div class="asst-card-head"><b>${title}</b><span class="badge gray">Cancelada</span></div><div class="hint">${esc(plan.summary || '')} Nenhuma alteração foi aplicada.</div></div>`;
  }
  if (p.status === 'applying') {
    return `<div class="asst-card"><div class="asst-card-head"><b>${title}</b><span class="badge blue">Aplicando…</span></div><div class="hint">${esc(plan.summary || '')}</div></div>`;
  }
  if (p.status === 'error') {
    return `<div class="asst-card asst-card-error"><div class="asst-card-head"><b>${title}</b><span class="badge red">Não aplicada</span></div><div class="asst-reject-msg">${esc(p.error || 'Falha ao aplicar a alteração. Nada foi alterado.')}</div></div>`;
  }
  if (p.status === 'applied') {
    const r = p.result || {};
    return `<div class="asst-card asst-applied"><div class="asst-card-head"><b>${title}</b><span class="badge green">Aplicada</span></div><div class="asst-result-msg">${esc(r.message || 'Alteração aplicada com auditoria.')}</div><div class="row gap8 mt8">${r.href ? `<a class="btn sm" href="${escAttr(r.href)}">Abrir ${r.kind && /routine/.test(r.kind) ? 'Agenda' : /revision|draft/.test(r.kind || '') ? 'documento' : 'registro'}</a>` : ''}${r.requiresSignature && r.canActivate && AssistantActions.canApproveRevision() ? `<button class="btn primary sm" data-asst-activate="${escAttr(msg.id + ':' + p.id)}" ${p.activating ? 'disabled' : ''}>${p.activating ? 'Aguardando assinatura…' : 'Aprovar e assinar'}</button>` : ''}${r.requiresSignature && !r.activated ? `<span class="hint">Pendente de assinatura do RT. A revisão vigente anterior segue intacta até a assinatura.</span>` : ''}</div></div>`;
  }
  /* pending */
  const warn = (plan.warnings || []).length ? `<ul class="asst-warnings">${plan.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
  return `<div class="asst-card"><div class="asst-card-head"><b>${title}</b><span class="badge amber">Aguarda sua confirmação</span></div>${plan.summary ? `<div class="asst-card-summary">${esc(plan.summary)}</div>` : ''}<div class="asst-diff">${asstDiffHtml(plan)}</div>${warn}<div class="asst-card-foot"><span class="hint">${plan.requiresSignature ? 'Documento vigente não será sobrescrito: será criada nova revisão pendente de assinatura do RT.' : 'A alteração será gravada com trilha de auditoria.'}</span><button class="btn sm" data-asst-cancel="${escAttr(msg.id + ':' + p.id)}">Cancelar</button><button class="btn primary sm" data-asst-confirm="${escAttr(msg.id + ':' + p.id)}">Confirmar e aplicar</button></div></div>`;
}

const AssistantUI = {
  sessions: new Map(),
  state: null,
  main: null,
  mounted: false,
  _sending: false,
  _docClick: null,

  sessionKey() {
    const ses = (typeof Auth !== 'undefined' && Auth.session) || null;
    if (ses && ses.temp) return 'temp:' + (ses.temp_id || 'anon');
    const u = (typeof Auth !== 'undefined' && Auth.current && Auth.current()) || null;
    return 'user:' + ((ses && ses.user_id) || (u && u.id) || 'anon');
  },
  session() {
    const k = this.sessionKey(); let s = this.sessions.get(k);
    if (!s) { s = { key: k, messages: [], createdAt: nowUTC() }; this.sessions.set(k, s); }
    this.state = s; return s;
  },
  resetSessionCache() { this.state = null; },
  historyFor(s) {
    return (s.messages || []).filter((m) => !m.loading && !m.error && String(m.text || '').trim()).map((m) => ({ role: m.role, content: m.text }));
  },

  mount(main) {
    this.main = main; this.mounted = true; this.resetSessionCache();
    const host = main.querySelector('#assistant-bar'); if (!host) return;
    host.innerHTML = `<div class="asst-shell">
      <div class="asst-search card tight">
        <div class="asst-search-row"><span class="asst-ico" aria-hidden="true">✨</span><input id="asst-q" type="text" autocomplete="off" spellcheck="false" aria-label="Pesquisar ou conversar com o Assistente IA do SGQ" placeholder="Pesquise ou converse com a IA do SGQ... Ex.: resuma o POP-001, crie uma rotina de limpeza semanal"><button class="btn primary" id="asst-send" type="button">Perguntar</button></div>
        <div class="asst-sub"><span class="hint">Busca local instantânea nos documentos, rotinas, equipamentos, NCs e mais. Também aceita pedidos de alteração: a IA apenas propõe, você confirma e o SGQ aplica com auditoria.</span><span class="badge teal">Assistente IA</span></div>
      </div>
      <div id="asst-results" class="asst-results card" hidden></div>
      <div id="asst-suggest" class="asst-suggest-row"></div>
    </div>
    <div id="asst-panel" class="asst-panel card" hidden>
      <div class="asst-panel-head"><div class="row gap8"><b>Conversa com o Assistente IA</b><span id="asst-panel-meta" class="hint"></span></div><button class="btn xs ghost" id="asst-clear" type="button" title="Apagar apenas as mensagens desta conversa">Limpar conversa</button></div>
      <div id="asst-messages" class="asst-messages" aria-live="polite"></div>
    </div>`;
    const q = host.querySelector('#asst-q'); const send = host.querySelector('#asst-send'); const results = host.querySelector('#asst-results'); const messages = host.querySelector('#asst-messages');
    const hideResults = () => { results.hidden = true; results.innerHTML = ''; };
    this.showResults = (query) => {
      if (!query || !query.trim()) { hideResults(); return; }
      const list = AssistantContext.search(query.trim(), 6);
      if (!list.length) { hideResults(); return; }
      results.innerHTML = asstLocalResultsHtml(list, 'Busca local no workspace') + `<div class="hint asst-results-foot">Pressione Enter ou clique em Perguntar para enviar a pergunta à IA.</div>`;
      results.hidden = false;
    };
    this._hideResults = hideResults;
    q.addEventListener('input', () => this.showResults(q.value));
    q.addEventListener('focus', () => { if (q.value.trim()) this.showResults(q.value); });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.send(q.value); } if (e.key === 'Escape') hideResults(); });
    send.onclick = () => this.send(q.value);
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-asst-suggest]'); if (b) { e.preventDefault(); this.send(b.dataset.asstSuggest); return; }
      if (!e.target.closest('.asst-search') && !e.target.closest('#asst-results')) hideResults();
    });
    host.querySelector('#asst-clear').onclick = () => { this.clear(); q.focus(); };
    messages.addEventListener('click', (e) => {
      const b = e.target.closest('[data-asst-confirm],[data-asst-cancel],[data-asst-confirm-all],[data-asst-activate]'); if (!b) return;
      e.preventDefault();
      if (b.dataset.asstConfirm) this.confirmOne(b.dataset.asstConfirm);
      else if (b.dataset.asstCancel) this.cancelOne(b.dataset.asstCancel);
      else if (b.dataset.asstConfirmAll) this.confirmAll(b.dataset.asstConfirmAll);
      else if (b.dataset.asstActivate) this.activateRevision(b.dataset.asstActivate);
    });
    if (this._docClick) document.removeEventListener('click', this._docClick);
    this._docClick = (e) => { if (this.mounted && this.main && this.main.isConnected && !e.target.closest('.asst-shell')) hideResults(); };
    document.addEventListener('click', this._docClick);
    this.render();
  },

  render() {
    if (!this.main || !this.main.isConnected) return;
    const host = this.main.querySelector('#assistant-bar'); if (!host || !host.querySelector('#asst-messages')) return;
    const s = this.session(); const input = host.querySelector('#asst-q'); const sendBtn = host.querySelector('#asst-send');
    if (input) input.disabled = this._sending; if (sendBtn) { sendBtn.disabled = this._sending; sendBtn.textContent = this._sending ? 'Consultando…' : 'Perguntar'; }
    host.querySelector('#asst-suggest').innerHTML = AssistantContext.SUGGESTIONS.map((x) => `<button type="button" class="asst-chip" data-asst-suggest="${escAttr(x)}" ${this._sending ? 'disabled' : ''}>${esc(x)}</button>`).join('');
    const panel = host.querySelector('#asst-panel'); const box = host.querySelector('#asst-messages'); const meta = host.querySelector('#asst-panel-meta');
    if (!s.messages.length) { panel.hidden = true; box.innerHTML = ''; return; }
    panel.hidden = false;
    const lastMeta = [...s.messages].reverse().find((m) => m.meta);
    meta.textContent = lastMeta && lastMeta.meta ? `${lastMeta.meta.provider === 'cloud' ? 'IA SGQ (nuvem)' : lastMeta.meta.provider} · ${lastMeta.meta.model || ''}${lastMeta.meta.contextTruncated ? ' · contexto compactado' : ''}` : '';
    box.innerHTML = s.messages.map((msg) => this.msgHtml(msg)).join('');
    box.scrollTop = box.scrollHeight;
  },

  msgHtml(msg) {
    if (msg.role === 'user') return `<div class="asst-msg user"><div class="asst-bubble">${asstReplyHtml(msg.text)}</div></div>`;
    let inner = '';
    if (msg.loading) inner += `<div class="asst-bubble asst-loading"><span class="asst-dots"><i></i><i></i><i></i></span> Analisando o workspace e preparando a resposta…</div>`;
    else if (msg.error) inner += `<div class="asst-bubble asst-error"><b>Não foi possível concluir.</b><br>${asstReplyHtml(msg.text || 'Tente novamente em instantes.')}</div>`;
    else inner += `<div class="asst-bubble">${asstReplyHtml(msg.text)}</div>`;
    if (msg.localResults && msg.localResults.length) inner += asstLocalResultsHtml(msg.localResults, msg.localOnly ? 'Busca local (funciona sem IA na nuvem)' : 'Resultados da busca local');
    if (msg.meta && msg.meta.truncated) inner += `<div class="hint asst-trunc">Contexto compactado para caber no limite: alguns itens foram omitidos e os totais foram preservados.</div>`;
    const proposals = msg.proposals || []; const okPending = proposals.filter((p) => p.status === 'pending' && p.plan && p.plan.ok);
    if (okPending.length > 1) inner += `<div class="asst-batch"><button class="btn primary sm" type="button" data-asst-confirm-all="${escAttr(msg.id)}">Confirmar todas (${okPending.length})</button><span class="hint">Ou confirme uma a uma nos cartões abaixo.</span></div>`;
    if (proposals.length) inner += `<div class="asst-cards">${proposals.map((p) => asstProposalCardHtml(msg, p)).join('')}</div>`;
    if (msg.meta && msg.meta.usage && msg.meta.usage.total_tokens) inner += `<div class="hint asst-usage">Consumo desta resposta: ${fmtNum(msg.meta.usage.input_tokens)} tokens de entrada + ${fmtNum(msg.meta.usage.output_tokens)} de saída.</div>`;
    return `<div class="asst-msg assistant" data-msg="${escAttr(msg.id)}"><div class="asst-avatar" aria-hidden="true">IA</div><div class="asst-body">${inner}</div></div>`;
  },

  async send(raw) {
    if (this._sending) return;
    const text = String(raw ?? '').trim(); if (!text) { const el = this.main && this.main.querySelector('#asst-q'); if (el) el.focus(); return; }
    const s = this.session(); const history = this.historyFor(s);
    const input = this.main && this.main.querySelector('#asst-q'); const q = text;
    s.messages.push({ id: uid(), role: 'user', text: q, at: nowUTC() });
    const reply = { id: uid(), role: 'assistant', loading: true, text: '', proposals: [], localResults: [], at: nowUTC() };
    s.messages.push(reply); this._sending = true;
    if (input) input.value = ''; if (this._hideResults) this._hideResults();
    this.render();
    try {
      const res = await AssistantAI.ask(q, history);
      reply.loading = false; reply.text = res.reply || 'Sem resposta.';
      reply.localOnly = !!res.localOnly; reply.localResults = res.localResults || [];
      reply.proposals = (res.actions || []).map((a) => ({ id: uid(), action: a, plan: AssistantActions.prepare(a), status: 'pending', result: null, error: '' }));
      reply.meta = { provider: res.provider, model: res.model, usage: res.usage || null, attempts: res.attempts || 1, truncated: !!(res.context && res.context.truncated), contextTruncated: !!(res.context && res.context.truncated) };
    } catch (e) {
      reply.loading = false; reply.error = true; reply.text = (e && e.message) || 'Não foi possível consultar o assistente. Tente novamente.';
      reply.localResults = AssistantContext.search(q, 6);
    } finally {
      this._sending = false; this.render();
      const el = this.main && this.main.querySelector('#asst-q'); if (el && this.main.isConnected) el.focus();
      const panel = this.main && this.main.querySelector('#asst-panel'); if (panel && this.main.isConnected) { try { panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {} }
    }
  },

  clear() {
    const s = this.session(); s.messages = []; this.render();
    const el = this.main && this.main.querySelector('#asst-q'); if (el) { el.value = ''; el.focus(); }
    if (this._hideResults) this._hideResults();
  },

  find(msgId, propId) {
    const s = this.session(); const msg = s.messages.find((m) => m.id === msgId); if (!msg) return {};
    const p = (msg.proposals || []).find((x) => x.id === propId); return { msg, p };
  },

  async confirmOne(key) {
    const [msgId, propId] = String(key).split(':'); const { msg, p } = this.find(msgId, propId); if (!msg || !p) return;
    const ok = await this.applyOne(msg, p, false); if (ok) this.render();
  },
  async applyOne(msg, p, silent) {
    if (!p || p.status !== 'pending' || !p.plan || !p.plan.ok) return false;
    p.status = 'applying'; this.render();
    try {
      const res = await AssistantActions.apply(p.plan);
      p.status = 'applied'; p.result = res || {};
      if (!silent) toast(res && res.message ? res.message : 'Alteração aplicada com auditoria.', 'ok', 7000);
      return true;
    } catch (e) {
      p.status = 'error'; p.error = (e && e.message) || 'Falha ao aplicar a alteração. Nada foi alterado.';
      if (!silent) toast(p.error, 'err', 8000);
      return false;
    } finally { this.render(); }
  },
  async confirmAll(msgId) {
    const s = this.session(); const msg = s.messages.find((m) => m.id === msgId); if (!msg) return;
    const targets = (msg.proposals || []).filter((p) => p.status === 'pending' && p.plan && p.plan.ok);
    if (!targets.length) return;
    let ok = 0, fail = 0;
    for (const p of targets) { const r = await this.applyOne(msg, p, true); if (r) ok++; else fail++; }
    if (ok) toast(`${ok} alteração(ões) aplicada(s) com auditoria.${fail ? ' ' + fail + ' não puderam ser aplicadas: veja o cartão.' : ''}`, fail ? 'warn' : 'ok', 7000);
  },
  cancelOne(key) {
    const [msgId, propId] = String(key).split(':'); const { p } = this.find(msgId, propId); if (!p || p.status !== 'pending') return;
    p.status = 'cancelled'; this.render(); toast('Proposta cancelada. Nenhuma alteração foi aplicada.', 'info', 4000);
  },
  async activateRevision(key) {
    const [msgId, propId] = String(key).split(':'); const { p } = this.find(msgId, propId); if (!p || !p.result) return;
    p.activating = true; this.render();
    try {
      const res = await AssistantActions.activateRevision(p.result.docId, p.result.versionId);
      p.activating = false; p.result = Object.assign({}, p.result, res, { activated: true, requiresSignature: false, canActivate: false });
      toast(res.message || 'Nova revisão aprovada e vigente.', 'ok', 8000);
    } catch (e) {
      p.activating = false;
      if (e && e.code === 499) toast('Assinatura cancelada. A nova revisão continua pendente do RT.', 'info', 5000);
      else toast((e && e.message) || 'Não foi possível aprovar a revisão.', 'err', 8000);
    }
    this.render();
  }
};
