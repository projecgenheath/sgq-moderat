/* ============================================================
   INTERFACE — modal, toast, tabelas, drawer de atividades,
   busca global, shell (sidebar/topbar), roteador.
   ============================================================ */

/* v2.6.4: a página pública de validação via QR Code substitui o body e
   precisa rolar o documento; o CSS do app mantém body{overflow:hidden}
   porque a rolagem do sistema fica em #main. */
function enterPublicQRMode() {
  document.documentElement.classList.add('sgq-public-root');
  document.body.classList.add('sgq-public');
}
function exitPublicQRMode() {
  document.documentElement.classList.remove('sgq-public-root');
  document.body.classList.remove('sgq-public');
}

/* ---------- toast / modal / confirm ---------- */
function toast(msg, type = 'info', ms = 4200, action = null) {
  const box = document.getElementById('toasts'); if (!box) return;
  const t = document.createElement('div'); t.className = 'toast ' + type; t.setAttribute('role', type === 'err' ? 'alert' : 'status'); t.setAttribute('aria-live', 'polite');
  t.innerHTML = (type === 'err' ? '⛔ ' : type === 'ok' ? '✅ ' : type === 'warn' ? '⚠️ ' : 'ℹ️ ') + esc(msg) + (action && action.label ? ` <button class="btn xs" style="margin-left:10px">${esc(action.label)}</button>` : '');
  if (action && action.label) t.querySelector('button').onclick = () => { try { action.fn && action.fn(); } finally { t.remove(); } };
  box.appendChild(t); setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, ms);
}
let openModals = [];
function modal({ title = '', body = '', foot = '', size = '', onMount = null, closable = true }) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${size}" role="dialog" aria-modal="true"><div class="m-head"><span>${esc(title)}</span>${closable ? '<button class="icon-btn" data-act="x" aria-label="Fechar">✕</button>' : ''}</div><div class="m-body">${body}</div>${foot ? `<div class="m-foot">${foot}</div>` : ''}</div>`;
  document.body.appendChild(bg);
  const close = () => { bg.remove(); openModals = openModals.filter((x) => x !== close); document.removeEventListener('keydown', keyh); if (typeof Cloud !== 'undefined' && Cloud.onUiIdle) setTimeout(() => Cloud.onUiIdle(), 40); };
  const keyh = (e) => { if (e.key === 'Escape' && closable) close(); };
  document.addEventListener('keydown', keyh);
  const bEl = bg.querySelector('[data-act=x]'); if (bEl) bEl.onclick = close;
  bg.addEventListener('mousedown', (e) => { if (e.target === bg && closable) close(); });
  openModals.push(close);
  const bodyEl = bg.querySelector('.m-body');
  const first = bodyEl.querySelector('input,select,textarea'); if (first) setTimeout(() => first.focus(), 30);
  if (onMount) onMount(bodyEl, close);
  return { close, el: bg, body: bodyEl };
}
function confirmDlg(msg, opts = {}) {
  return new Promise((res) => { const m = modal({ title: opts.title || 'Confirmação', body: `<p>${msg}</p>`, foot: `<button class="btn" data-a="no">${esc(opts.no || 'Cancelar')}</button><button class="btn ${opts.danger ? 'danger' : 'primary'}" data-a="yes">${esc(opts.yes || 'Confirmar')}</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=no]').onclick = () => { close(); res(false); }; b.parentElement.querySelector('[data-a=yes]').onclick = () => { close(); res(true); }; } }); });
}
function promptPin({ title = 'Informe seu PIN de 6 dígitos', note = '' } = {}) {
  return new Promise((resolve, reject) => { const m = modal({ title, size: 'sm', body: `<p class="center">${esc(note)}</p><div class="pin-dots" id="pin-dots">${'<span></span>'.repeat(6)}</div><div class="pinpad" id="pinpad">${[1,2,3,4,5,6,7,8,9].map(n=>`<button data-k="${n}">${n}</button>`).join('')}<button data-k="C">Limpar</button><button data-k="0">0</button><button data-k="X">←</button></div>`, foot: `<button class="btn" data-act="cancel">Cancelar</button><button class="btn primary" data-act="ok" disabled>Confirmar</button>`, onMount: (b, close) => {
    let pin = ''; const ok = b.parentElement.querySelector('[data-act=ok]');
    b.querySelector('#pinpad').addEventListener('click', (e) => { const k = e.target.dataset.k; if (!k) return; if (k === 'C') pin = ''; else if (k === 'X') pin = pin.slice(0, -1); else if (pin.length < 6) pin += k; b.querySelectorAll('#pin-dots span').forEach((s, i) => s.classList.toggle('on', i < pin.length)); ok.disabled = pin.length !== 6; });
    ok.onclick = () => { close(); resolve(pin); }; b.parentElement.querySelector('[data-act=cancel]').onclick = () => { close(); reject(new AppError('Operação cancelada.', 499)); };
  } }); });
}

/* ---------- componentes ---------- */
const badge = (text, color = 'gray', extra = '') => `<span class="badge ${color}" ${extra}>${esc(text)}</span>`;
const statusBadge = (st) => badge(STATUS_LABEL[st] || st || '—', STATUS_COLOR[st] || 'gray');
const STATUS_LABEL = { active: 'Vigente', draft: 'Rascunho', in_review: 'Em Revisão', obsolete: 'Obsoleto', archived: 'Arquivado', pending: 'Pendente', done: 'Concluído', overdue: 'Atrasado', skipped: 'Ignorado', not_done: 'Não concluída', ok: 'Em dia', warn: 'Vence em breve', late: 'Atrasado', na: 'Não se aplica', pending_review: 'Aguardando revisão', approved: 'Aprovado', rejected: 'Rejeitado', edited: 'Editado', processing: 'Processando', queued: 'Na fila', failed: 'Falhou', ready_review: 'Pronto p/ revisão', cancelled: 'Excluído da fila', open: 'Aberta', closed: 'Fechada', voided: 'Baixada (cancelada)', contained: 'Contido', investigating: 'Em investigação', action: 'Plano de ação', verifying: 'Verificação de eficácia', signed: 'Assinado', rectified: 'Retificado', new: 'Novo', modified: 'Alterado', removed: 'Removido', unchanged: 'Inalterado', Activo: 'Ativo', active_eq: 'Ativo', maintenance: 'Em Manutenção', interdicted: 'Interditado', inactive: 'Inativo', resolved: 'Resolvida', high: 'Alta', medium: 'Média', low: 'Baixa', qualified: 'Qualificado', qualifying: 'Em qualificação', blocked: 'Bloqueado', released: 'Liberado', blocked_lot: 'Bloqueado', producing: 'Em produção', inspection: 'Em inspeção', received: 'Recebida', triage: 'Triagem', answering: 'Em resposta', answered: 'Respondida', recall: 'Recolhimento', planned: 'Planejada', running: 'Em execução', reported: 'Relatório emitido', converged: 'Converge', diverged: 'Diverge', onboarding: 'Integração pendente' };
const STATUS_COLOR = { active: 'green', draft: 'gray', in_review: 'amber', obsolete: 'gray', archived: 'gray', pending: 'blue', done: 'green', overdue: 'red', skipped: 'gray', not_done: 'red', ok: 'green', warn: 'amber', late: 'red', na: 'gray', pending_review: 'amber', approved: 'green', rejected: 'red', edited: 'blue', processing: 'blue', queued: 'gray', failed: 'red', ready_review: 'amber', cancelled: 'gray', open: 'amber', closed: 'green', voided: 'gray', contained: 'blue', investigating: 'purple', action: 'blue', verifying: 'amber', signed: 'green', rectified: 'amber', new: 'green', modified: 'amber', removed: 'red', unchanged: 'gray', Activo: 'green', maintenance: 'amber', interdicted: 'red', inactive: 'gray', resolved: 'green', high: 'red', medium: 'amber', low: 'gray', qualified: 'green', qualifying: 'amber', blocked: 'red', released: 'green', blocked_lot: 'red', producing: 'blue', inspection: 'amber', received: 'amber', triage: 'amber', answering: 'amber', answered: 'green', recall: 'red', planned: 'blue', running: 'blue', reported: 'green', converged: 'green', diverged: 'red', onboarding: 'amber' };
const confBadge = (c) => c >= 0.85 ? `<span class="conf high">Confiança alta ${Math.round(c * 100)}%</span>` : c >= 0.6 ? `<span class="conf mid">Confiança média ${Math.round(c * 100)}%</span>` : `<span class="conf low">Confiança baixa ${Math.round(c * 100)}% — CONFERIR</span>`;
const confClass = (c) => (c >= 0.85 ? 'high' : c >= 0.6 ? 'mid' : 'low');
const emptyState = (ico, msg, action = '') => `<div class="empty"><span class="ico">${ico}</span><div>${msg}</div>${action ? `<div class="mt12">${action}</div>` : ''}</div>`;
const crumbs = (list) => `<div class="breadcrumbs">${list.map((c, i) => (c.href && i < list.length - 1 ? `<a href="#${c.href}">${esc(c.label)}</a>` : i < list.length - 1 ? `<span>${esc(c.label)}</span>` : `<b>${esc(c.label)}</b>`)).join('<span>›</span>')}</div>`;
const pageHead = (title, actions = '', sub = '') => `<div class="page-head"><div><h1>${title}</h1>${sub ? `<div class="marquee">${sub}</div>` : ''}</div><div class="row" style="margin-left:auto">${actions}</div></div>`;
const field = (label, inputHTML, err = '') => `<label class="fld">${label}${inputHTML}${err ? `<span class="field-err">${esc(err)}</span>` : ''}</label>`;
const inp = (name, attrs = '') => `<input type="text" name="${name}" ${attrs}>`;

class Tabs {
  constructor(host, tabs, onChange) { this.host = host; this.tabs = tabs; this.onChange = onChange; this.cur = tabs[0].id; this.render(); }
  select(id) { this.cur = id; this.render(); this.onChange && this.onChange(id); }
  render() { const h = document.querySelector(this.host); if (!h) return; h.innerHTML = `<div class="tabs">${this.tabs.map((t) => `<button data-t="${escAttr(t.id)}" class="${t.id === this.cur ? 'active' : ''}">${esc(t.label)}${t.count != null ? `<span class="cnt">${t.count}</span>` : ''}</button>`).join('')}</div>`; h.querySelectorAll('button').forEach((b) => (b.onclick = () => this.select(b.dataset.t))); }
}

class DataTable {
  constructor(host, opts) {
    this.host = typeof host === 'string' ? document.querySelector(host) : host;
    this.o = Object.assign({ columns: [], rows: [], pageSize: 25, search: true, toggle: true, csv: true, onRow: null, rowAttr: () => '', empty: 'Nenhum registro encontrado.', tools: '', searchPlaceholder: 'Buscar…', key: 'dt_' + Math.random().toString(36).slice(2, 7) }, opts);
    this.q = ''; this.sort = null; this.dir = 1; this.page = 1; this.hidden = new Set();
    this.mount();
  }
  update(rows) { this.o.rows = rows; this.render(); }
  filtered() {
    const cols = this.o.columns.filter((c) => !this.hidden.has(c.key));
    let rows = this.o.rows;
    if (this.q) { const qq = this.q.toLowerCase(); rows = rows.filter((r) => cols.some((c) => String((c.searchVal ? c.searchVal(r) : r[c.key]) ?? '').toLowerCase().includes(qq))); }
    if (this.sort) { const c = this.o.columns.find((x) => x.key === this.sort); const sv = (r) => (c.sortVal ? c.sortVal(r) : r[c.key]); rows = [...rows].sort((a, b) => { const x = sv(a), y = sv(b); return (x > y ? 1 : x < y ? -1 : 0) * this.dir; }); }
    return rows;
  }
  mount() {
    const o = this.o; const cols = o.columns.filter((c) => !this.hidden.has(c.key));
    const rows = this.filtered(); const pages = Math.max(1, Math.ceil(rows.length / o.pageSize)); this.page = clamp(this.page, 1, pages);
    const start = (this.page - 1) * o.pageSize; const view = rows.slice(start, start + o.pageSize);
    const hasTools = o.search || o.toggle || o.csv || o.tools;
    this.host.innerHTML = `
      ${hasTools ? `<div class="tbl-tools">${o.search ? `<input type="text" placeholder="${escAttr(o.searchPlaceholder)}" value="${escAttr(this.q)}">` : ''}${o.tools || ''}${o.csv ? `<button class="btn sm" data-a="csv">⬇ CSV</button>` : ''}${o.toggle ? `<button class="btn sm" data-a="cols">☰ Colunas</button>` : ''}<span class="muted" style="margin-left:auto;font-size:12px">${rows.length} registro(s)</span></div>` : ''}
      <div class="tbl-wrap" style="${this.menuOpen ? '' : ''}"><table class="tbl ${o.cls || ''}"><thead><tr>${cols.map((c) => `<th data-k="${escAttr(c.key)}" class="${c.num ? 'num' : ''}" ${c.nowrap ? 'style="white-space:nowrap"' : ''}>${esc(c.label)}${this.sort === c.key ? (this.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
      <tbody>${view.length ? view.map((r, i) => { const extra = o.rowAttr(r, start + i); return `<tr data-i="${start + i}" class="${o.onRow ? 'clickable' : ''} ${extra.cls || ''}" ${extra.attrs || ''}>${cols.map((c) => `<td class="${c.num ? 'num' : ''}" ${c.nowrap ? 'style="white-space:nowrap"' : ''}>${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}</tr>`; }).join('') : `<tr><td class="empty" colspan="${cols.length}">${o.empty}</td></tr>`}</tbody></table>
      <div class="tbl-foot"><span class="muted">${rows.length} registro${rows.length === 1 ? '' : 's'}</span>${rows.length > o.pageSize ? `<div class="pager"><button data-a="prev">‹ Anterior</button><span>Página ${this.page} de ${pages}</span><button data-a="next">Próxima ›</button></div>` : ''}</div></div>
      ${this.menuOpen ? `<div class="card tight dt-colmenu" style="position:absolute;z-index:5;background:var(--card);box-shadow:var(--shadow-lg);margin-top:4px;display:inline-block">${this.o.columns.map((c) => `<label class="chk" style="display:flex;padding:3px 6px"><input type="checkbox" data-c="${escAttr(c.key)}" ${this.hidden.has(c.key) ? '' : 'checked'}> ${esc(c.label)}</label>`).join('')}</div>` : ''}`;
    this.host.style.position = 'relative';
    const si = this.host.querySelector('.tbl-tools input'); if (si) si.oninput = debounce(() => { this.q = si.value; this.page = 1; this.render(); }, 120);
    this.host.querySelectorAll('.tbl-tools [data-a]').forEach((b) => (b.onclick = () => this.toolAction(b.dataset.a, b)));
    this.host.querySelectorAll('th[data-k]').forEach((th) => (th.onclick = () => { const k = th.dataset.k; if (this.sort === k) this.dir = -this.dir; else { this.sort = k; this.dir = 1; } this.render(); }));
    this.host.querySelectorAll('.pager [data-a]').forEach((b) => (b.onclick = () => { this.page += b.dataset.a === 'next' ? 1 : -1; this.render(); }));
    if (o.onRow) this.host.querySelectorAll('tr.clickable').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('button,a,input,select')) return; o.onRow(this.filtered()[+tr.dataset.i], tr); }));
    this.host.querySelectorAll('input[data-c]').forEach((cb) => (cb.onchange = () => { cb.checked ? this.hidden.delete(cb.dataset.c) : this.hidden.add(cb.dataset.c); this.menuOpen = true; this.render(); }));
  }
  render() { this.mount(); }
  toolAction(a) {
    if (a === 'prev' || a === 'next') return;
    if (a === 'cols') { this.menuOpen = !this.menuOpen; this.render(); const cb = this.host.querySelector('input[data-c]'); if (cb) cb.focus(); return; }
    if (a === 'csv') { const cols = this.o.columns.filter((c) => !this.hidden.has(c.key)); const lines = [cols.map((c) => c.label).join(';')].concat(this.filtered().map((r) => cols.map((c) => String((c.csvVal ? c.csvVal(r) : r[c.key]) ?? '').replace(/[\n;]/g, ' ')).join(';'))); downloadBlob(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'exportacao.csv'); audit('export', 'csv', null, null, { rows: this.filtered().length }, 'Exportação CSV'); }
  }
}

/* ---------- download ---------- */
function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}

/* ---------- Drawer de atividades (auditoria + comentários + anexos) ---------- */
function openActivity(entity, id, title) {
  const host = document.createElement('div'); host.className = 'drawer'; document.body.appendChild(host);
  host.innerHTML = `<div class="d-head"><span>${esc(title || 'Atividade')} <button class="icon-btn" data-a="close">✕</button></div><div class="d-body"><div id="act-tabs"></div><div id="act-body"></div></div>`;
  host.querySelector('[data-a=close]').onclick = () => host.remove();
  const canComment = !Auth.isTempAuditor();
  const tabs = new Tabs('#act-tabs', [{ id: 'audit', label: 'Auditoria' }, { id: 'comments', label: 'Comentários' }, { id: 'files', label: 'Anexos' }], (t) => render(t));
  function render(t) {
    const b = host.querySelector('#act-body');
    if (t === 'audit') {
      const logs = DB.state.audit_logs.filter((l) => l.entity_name === entity && l.entity_id === id);
      b.innerHTML = logs.length ? `<div class="timeline">${logs.slice().reverse().map((l) => `<div class="tl-item"><div><b>${esc(l.actor_name)}</b> <span class="muted">${esc(humanAction(l.action))}</span> <span class="badge blue">${esc(l.sp_time.replace('T', ' ').slice(0, 16))}</span></div>${l.reason ? `<div class="small muted">Motivo: ${esc(l.reason)}</div>` : ''}${l.before_json || l.after_json ? `<details><summary class="hint">antes/depois</summary><pre class="mono" style="font-size:10px;white-space:pre-wrap">${esc('Antes: ' + (l.before_json || '—') + '\nDepois: ' + (l.after_json || '—'))}</pre></details>` : ''}</div>`).join('')}</div>` : '<p class="muted">Nenhum evento registrado.</p>';
    } else if (t === 'comments') {
      const cs = DB.state.comments.filter((c) => c.entity === entity && c.entity_id === id).sort((a, b2) => a.created_at.localeCompare(b2.created_at));
      b.innerHTML = `${cs.map((c) => `<div class="comment"><div class="who"><b>${esc(userName(c.user_id) || 'Sistema')}</b> · ${fmtDateTime(c.created_at)}</div><div>${formatComment(c.text)}</div></div>`).join('')}${canComment ? `<textarea id="cmt" placeholder="Escreva um comentário… use @nome para mencionar"></textarea><div class="row mt8"><button class="btn primary sm" id="cmt-send">Enviar</button></div>` : '<p class="hint">Somente leitura.</p>'}`;
      const send = b.querySelector('#cmt-send'); if (send) send.onclick = async () => {
        const text = b.querySelector('#cmt').value.trim(); if (!text) return;
        await DB.tx(() => { DB.state.comments.push({ id: uid(), entity, entity_id: id, user_id: Auth.current().id, text, created_at: nowUTC() }); audit('comment', entity, id, null, { text }, 'Comentário'); const mentioned = DB.state.users.filter((u) => text.includes('@' + u.first_name)); notify(mentioned.map((u) => u.id), 'Você foi mencionado', `${Auth.current().full_name} mencionou você em ${moduleName(entity)}`, { link: '#/' + routeForEntity(entity, id) }); });
        render('comments'); toast('Comentário enviado.', 'ok');
      };
    } else {
      const fs = DB.state.attachments.filter((a) => a.entity === entity && a.entity_id === id);
      b.innerHTML = `${fs.map(asyncMap(fs)).join('')}${canComment ? `<label class="btn sm">📎 Anexar arquivo<input type="file" id="att" hidden multiple></label>` : ''}`;
      const fi = b.querySelector('#att'); if (fi) fi.onchange = async () => { for (const f of fi.files) { if (f.size > 25 * 1024 * 1024) { toast('Arquivo acima de 25 MB: ' + f.name, 'err'); continue; } const fid = uid(); await fileStore.put(fid, f); await DB.tx(() => { DB.state.attachments.push({ id: uid(), entity, entity_id: id, file_id: fid, name: f.name, type: f.type, size: f.size, uploaded_by: Auth.current().id, created_at: nowUTC() }); audit('attach', entity, id, null, { name: f.name }, 'Anexo'); }); } render('files'); };
      b.querySelectorAll('[data-dl]').forEach((a) => (a.onclick = async () => { const at = DB.state.attachments.find((x) => x.id === a.dataset.dl); const blob = await fileStore.get(at.file_id); if (blob) downloadBlob(blob, at.name); }));
    }
  }
  const asyncMap = (fs) => fs.map((a) => `<div class="file-row">📎 <span class="grow">${esc(a.name)} <small>(${fmtNum(Math.round(a.size / 1024))} KB · ${fmtDate(a.created_at)} · ${esc(userName(a.uploaded_by))})</small></span><button class="btn xs" data-dl="${a.id}">Baixar</button></div>`).join('');
  render('audit');
}
const humanAction = (a) => ({ create: 'criou', update: 'alterou', approve: 'aprovou', reject: 'rejeitou', esign: 'assinou eletronicamente', archive: 'arquivou', export: 'exportou', 'access.denied': 'teve acesso negado', cancel: 'excluiu da fila (exclusão lógica)', void: 'deu baixa lógica (cancelamento)', login: 'entrou', logout: 'saiu', 'login.failed': 'tentou entrar (falha)', comment: 'comentou', attach: 'anexou', activate: 'ativou', submit: 'registrou', assign: 'atribuiu', notify: 'notificou', ai_call: 'enviou à IA', settings: 'alterou configurações', import: 'importou', release: 'liberou', close: 'encerrou', reopen: 'reabriu', status: 'alterou status', rectify: 'retificou' }[a] || a);
const formatComment = (t) => esc(t).replace(/@([\p{L}\.]+)/gu, '<span class="mention">@$1</span>');
function routeForEntity(entity, id) {
  const map = { documents: 'documentos/' + id, document_versions: 'documentos/' + (by(DB.state.document_versions, id) || {}).document_id, equipment: 'equipamentos/' + id, non_conformities: 'nc-capas/' + id, capas: 'nc-capas/' + id, complaints: 'reclamacoes/' + id, form_submissions: 'registros/' + id, extraction_jobs: 'ingestao/' + id, audits: 'auditorias/' + id, production_batches: 'producao/' + id, suppliers: 'fornecedores/' + id, change_controls: 'nc-capas/' + id, trainings: 'treinamentos/' + id, risk_assessments: 'auditorias/' + id, users: 'admin' };
  return map[entity] || 'meu-dia';
}

/* ---------- Busca global (Ctrl+K) ---------- */
function buildSearchIndex() {
  const s = DB.state; const idx = [];
  s.documents.forEach((d) => idx.push({ t: d.code + ' — ' + d.title, sub: DOC_TYPES[d.doc_type] + ' · ' + (STATUS_LABEL[d.status] || d.status), ico: '📄', href: '#/documentos/' + d.id }));
  s.equipment.forEach((e) => idx.push({ t: e.tag_code + ' — ' + e.name, sub: 'Equipamento · ' + (STATUS_LABEL[e.status] || e.status), ico: '🧵', href: '#/equipamentos/' + e.id }));
  s.production_batches.forEach((b) => idx.push({ t: 'Lote ' + b.batch_code + ' — ' + b.product_name, sub: 'Produção (DHR)', ico: '🧶', href: '#/producao/' + b.id }));
  s.non_conformities.forEach((n) => idx.push({ t: n.code + ' — ' + (n.description || '').slice(0, 60), sub: 'Não Conformidade', ico: '⚠️', href: '#/nc-capas/' + n.id }));
  s.suppliers.forEach((f) => idx.push({ t: f.name, sub: 'Fornecedor · ' + (STATUS_LABEL[f.qualification_status] || ''), ico: '🚚', href: '#/fornecedores/' + f.id }));
  s.complaints.forEach((c) => idx.push({ t: c.code + ' — ' + (c.description || '').slice(0, 60), sub: 'Reclamação', ico: '📩', href: '#/reclamacoes/' + c.id }));
  s.form_submissions.forEach((f) => { const tp = by(s.form_templates, f.form_template_id); idx.push({ t: (tp ? tp.name : 'RQ') + ' · ' + (f.sp_submitted_at || '').slice(0, 16), sub: 'Registro preenchido · ' + (STATUS_LABEL[f.status] || f.status), ico: '📝', href: '#/registros/' + f.id }); });
  s.users.forEach((u) => idx.push({ t: u.full_name, sub: u.role_name + ' · ' + u.department, ico: '👤', href: '#/admin' }));
  s.extraction_jobs.filter((j) => j.status !== 'cancelled').forEach((j) => idx.push({ t: 'Ingestão: ' + (by(s.document_uploads, j.upload_id) || {}).original_filename, sub: 'Job ' + j.job_version + ' · ' + (STATUS_LABEL[j.status] || j.status), ico: '✨', href: '#/ingestao/' + j.id }));
  return idx;
}
function openSearch() {
  if (document.querySelector('.search-palette')) return;
  const idx = buildSearchIndex();
  const bg = document.createElement('div'); bg.className = 'search-palette';
  bg.innerHTML = `<div class="box"><input placeholder="Buscar POP, RQ, OV.001, Lote, NC, fornecedor…" autocomplete="off"><div class="res"></div></div>`;
  document.body.appendChild(bg); const inp = bg.querySelector('input'); const res = bg.querySelector('.res'); let sel = 0;
  const run = () => { const qq = inp.value.trim().toLowerCase(); const hits = (qq ? idx.filter((x) => (x.t + ' ' + x.sub).toLowerCase().includes(qq)) : idx.filter((x) => ['📄', '🧵', '✨'].includes(x.ico))).slice(0, 12); sel = 0;
    res.innerHTML = hits.length ? hits.map((h, i) => `<div class="r ${i === 0 ? 'sel' : ''}" data-i="${i}"><span>${h.ico}</span><span class="grow"><b>${esc(h.t)}</b><br><small>${esc(h.sub)}</small></span></div>`).join('') : '<div class="empty">Nada encontrado.</div>';
    res.querySelectorAll('.r').forEach((r) => (r.onclick = () => go(hits[+r.dataset.i]))); res._hits = hits; };
  const go = (h) => { bg.remove(); if (h) location.hash = h.href; };
  inp.oninput = run; inp.onkeydown = (e) => { const hits = res._hits || []; if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, hits.length - 1); } else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); } else if (e.key === 'Enter') { e.preventDefault(); go(hits[sel]); } else if (e.key === 'Escape') { bg.remove(); } if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); res.querySelectorAll('.r').forEach((r, i) => r.classList.toggle('sel', i === sel)); } };
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) bg.remove(); }); setTimeout(() => inp.focus(), 10); run();
}

/* ---------- Shell ---------- */
function visibleModules() {
  const role = Auth.isTempAuditor() ? 'AUDITOR' : Auth.current().role;
  return MODULES.filter(([k]) => k === 'meu_dia' || permFor(k, role));
}
/* Responsividade global: qualquer tabela .tbl renderizada fora de um .tbl-wrap
   (inclusive em modais e em páginas legadas) é envolvida automaticamente num
   contêiner com rolagem horizontal, para nunca estourar a largura da tela. */
function wrapBareTables(root) {
  if (!root || root.nodeType !== 1) return;
  const list = [];
  if (root.matches && root.matches('table.tbl')) list.push(root);
  root.querySelectorAll && root.querySelectorAll('table.tbl').forEach((t) => list.push(t));
  list.forEach((t) => {
    if (!t.parentNode || (t.closest && t.closest('.tbl-wrap'))) return;
    const w = document.createElement('div'); w.className = 'tbl-wrap';
    t.parentNode.insertBefore(w, t); w.appendChild(t);
  });
}
let __tblWrapObs = null;
function ensureTableWrapObserver() {
  if (__tblWrapObs || typeof MutationObserver === 'undefined') return;
  __tblWrapObs = new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.closest && n.closest('.tbl-wrap')) continue;
      if (n.matches && n.matches('table.tbl')) { wrapBareTables(n.parentNode && n.parentNode.nodeType === 1 && !n.parentNode.closest('.tbl-wrap') ? n.parentNode : n); continue; }
      if (n.querySelector && n.querySelector('table.tbl')) wrapBareTables(n);
    }
  });
  __tblWrapObs.observe(document.body, { childList: true, subtree: true });
}
function renderShell() {
  exitPublicQRMode();
  const u = Auth.display(); const mods = visibleModules(); const env = S().env;
  if (idb.mem) setTimeout(() => toast('Armazenamento local bloqueado neste modo de exibição: os dados desta sessão NÃO serão salvos. Baixe o arquivo e abra direto no navegador.', 'warn', 9000), 600);
  const nav = mods.map(([k, label, ico]) => `<a href="#/${k.replace(/_/g, '-')}" data-m="${k}" title="${escAttr(label)}"><span class="ico">${ico}</span><span>${esc(label)}</span></a>`).join('');
  document.body.innerHTML = `
  <div id="app">
    <aside id="sidebar"><div class="brand"><span class="logo">M</span><b>SGQ Moderat</b><button class="icon-btn close-side" id="close-side">✕</button></div>
      <nav>${nav}</nav>
      <div class="foot">AFE ${esc(COMPANY.afe)} · RDC 665/2022<br>v2.6.8 · ALCOA+</div></aside>
    <div id="sidebar-backdrop" aria-hidden="true"></div>
    <header id="topbar">
      <button class="icon-btn" id="open-side" title="Menu">☰</button>
      <div class="ws"><b>${esc(COMPANY.name)}</b><small>Workspace · AFE ${esc(COMPANY.afe)}</small></div>
      <span class="env-tag ${esc(env)}">${esc(env)}</span>
      ${typeof Cloud !== 'undefined' && Cloud.connected() ? `<span id="rt-pill" class="rt-pill hide-m" data-status="${escAttr(Cloud.realtimeStatus())}" title="Sincronização em tempo real"><span class="rt-dot"></span><span class="rt-tx">${Cloud.realtimeStatus() === 'connected' ? 'Tempo real' : 'Conectando…'}</span></span>` : ''}
      <div id="searchbox" role="button" tabindex="0" aria-label="Busca global" title="Busca global (Ctrl+K)"><span class="ico">🔍</span><input placeholder="Buscar POP, RQ, OV.001, Lote…" readonly aria-label="Busca global" tabindex="-1"><kbd>Ctrl+K</kbd></div>
      ${can('ingestao', 'C') ? `<a class="btn primary hide-m" href="#/ingestao">＋ Enviar POP/RQ</a>` : ''}
      ${!Auth.isTempAuditor() ? `<button class="btn hide-m" id="btn-qr">▦ Ler QR Code</button>` : ''}
      <button class="icon-btn hide-m" id="btn-theme" title="Alternar tema claro/escuro" aria-label="Alternar tema claro/escuro">${THEME.get() === 'dark' ? '☀️' : '🌙'}</button>      <div class="bell hide-m"><button class="icon-btn" id="btn-bell" title="Notificações" aria-label="Notificações">🔔<span class="count hidden" id="bell-count"></span></button></div>
      <button class="icon-btn" id="btn-user" title="${escAttr(u.full_name)}">👤</button>
    </header>
    <main id="main"></main>
    <nav id="mobile-bar">
      <a href="#/meu-dia" data-m="meu_dia"><span class="ico">🏠</span>Meu Dia</a>
      <a href="#/ingestao" data-m="ingestao"><span class="ico">✨</span>Ingestão</a>
      <a href="#" id="m-qr"><span class="ico">▦</span>QR Code</a>
      <a href="#/formularios" data-m="formularios"><span class="ico">📝</span>Registros</a>
    </nav>
  </div><div id="toasts"></div>` + storageWarn('');
  const ap = document.getElementById('app'); const sbEl = document.getElementById('sidebar'); const sbBack = document.getElementById('sidebar-backdrop');
  const closeSide = () => { if (sbEl) sbEl.classList.remove('open'); };
  // Alinhado ao @media (max-width:900px): até 900 px inclusive a sidebar é drawer; acima, recolhe/expande.
  document.getElementById('open-side').onclick = () => { if (window.innerWidth <= 900 || (window.SGQViewport && window.SGQViewport.forcedMobile && window.SGQViewport.forcedMobile())) sbEl.classList.add('open'); else ap.classList.toggle('sidebar-collapsed'); };
  document.getElementById('close-side').onclick = closeSide;
  if (sbBack) sbBack.onclick = closeSide;
  sbEl.querySelectorAll('nav a').forEach((a) => a.addEventListener('click', closeSide));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSide(); });
  const sb = document.getElementById('searchbox'); sb.onclick = openSearch; sb.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSearch(); } };
  ensureTableWrapObserver(); wrapBareTables(document.body);
  document.getElementById('btn-bell').onclick = (e) => toggleBell(e.currentTarget);
  document.getElementById('btn-theme').onclick = (e) => { const t = THEME.toggle(); e.currentTarget.textContent = t === 'dark' ? '☀️' : '🌙'; };
  const qrHandler = () => Pages.qr.scan(); document.getElementById('btn-qr').onclick = qrHandler; document.getElementById('m-qr').onclick = (e) => { e.preventDefault(); qrHandler(); };
  document.getElementById('btn-user').onclick = (e) => { const b = e.currentTarget; if (document.getElementById('user-pop')) { document.getElementById('user-pop').remove(); return; }
    const p = document.createElement('div'); p.id = 'user-pop'; p.className = 'popover'; p.style.top = '48px'; p.innerHTML = `<div class="pop-head"><span>${esc(u.full_name)}</span></div><div style="padding:0 12px 10px;font-size:12.5px">${esc(u.role_name)}${u.registry ? ' · ' + esc(u.registry) : ''}<br><small class="muted">${esc(u.job_title || '')} ${u.department && u.department !== '—' ? '· ' + esc(u.department) : ''}</small></div><div class="pop-item" data-a="meu">🔑 Alterar minha senha / PIN</div><div class="pop-item" data-a="out">🚪 Sair</div>`;
    b.parentElement.appendChild(p); b.parentElement.style.position = 'relative'; p.style.right = '0';
    p.onclick = (ev) => { const a = ev.target.dataset.a; if (!a) return; p.remove(); if (a === 'meu') Pages.changeOwnSecret(); if (a === 'out') { Auth.logout('Logout pelo usuário'); boot(); } }; };
  updateBell(); window.addEventListener('hashchange', route); route();
  if (typeof Cloud !== 'undefined') { if (Cloud.connected()) { Cloud.realtimeEnsure(); setTimeout(() => Cloud.updateRealtimeBadge(), 0); } }
}
function updateBell() {
  const uidv = Auth.current() ? Auth.current().id : null; const n = uidv ? DB.state.notifications.filter((x) => x.user_id === uidv && !x.read).length : 0;
  const c = document.getElementById('bell-count'); if (c) { c.textContent = n > 99 ? '99+' : n; c.classList.toggle('hidden', n === 0); }
}
function toggleBell(btn) {
  const old = document.getElementById('bell-pop'); if (old) { old.remove(); return; }
  const uidv = Auth.current().id; const list = DB.state.notifications.filter((x) => x.user_id === uidv).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30);
  const p = document.createElement('div'); p.id = 'bell-pop'; p.className = 'popover'; p.style.position = 'absolute'; p.style.right = '0'; p.style.top = '44px';
  btn.parentElement.style.position = 'relative';
  p.innerHTML = `<div class="pop-head"><span>Notificações</span><button class="btn xs" id="bell-read">Marcar todas lidas</button></div>${list.length ? list.map((n) => `<div class="pop-item ${n.read ? '' : 'unread'}" data-id="${n.id}" data-link="${escAttr(n.link)}"><span>${n.severity === 'critical' ? '🔴' : n.severity === 'warn' ? '🟡' : '🔵'}</span><div><b>${esc(n.title)}</b><br><small>${esc(n.body)}</small><br><small class="muted">${fmtDateTime(n.created_at)}</small></div></div>`).join('') : '<div class="empty">Sem notificações.</div>'}`;
  btn.parentElement.appendChild(p);
  p.querySelector('#bell-read').onclick = async () => { list.forEach((n) => (n.read = true)); await DB.save(); p.remove(); updateBell(); };
  p.querySelectorAll('.pop-item').forEach((el) => (el.onclick = async () => { const n = by(DB.state.notifications, el.dataset.id); if (n) { n.read = true; await DB.save(); } p.remove(); updateBell(); if (el.dataset.link) location.hash = el.dataset.link; }));
  setTimeout(() => document.addEventListener('click', function h(e) { if (!p.contains(e.target) && e.target !== btn) { p.remove(); document.removeEventListener('click', h); } }), 50);
}

/* ---------- Roteador ---------- */
const Routes = {}; const Pages = {};
const DETAIL = { ingestao: ['ingestao_review'], documentos: ['documento_detalhe'], formularios: { novo: 'registro_novo', rapido: 'registro_rapido', _: 'registro_detalhe' }, registros: { novo: 'registro_novo', rapido: 'registro_rapido', _: 'registro_detalhe' }, equipamentos: ['equipamento_detalhe'], producao: ['producao_detalhe'], fornecedores: ['fornecedor_detalhe'], nc_capas: ['nc_detalhe'], reclamacoes: ['reclamacao_detalhe'], auditorias: { fmea: 'fmea_detalhe', _: 'auditoria_detalhe' } };
function parseHash() { const h = (location.hash || '#/meu-dia').replace(/^#\/?/, ''); const [path, qs] = h.split('?'); const seg = path.split('/').filter(Boolean); const params = {}; (qs || '').split('&').forEach((kv) => { if (!kv) return; const [k, v] = kv.split('='); params[decodeURIComponent(k)] = decodeURIComponent((v || '').replace(/\+/g, ' ')); }); return { seg, params }; }
function routeFor(module) { return module.replace(/_/g, '-'); }
let currentModule = 'meu_dia';
async function route() {
  if (!Auth.session) { boot(); return; }
  if (Auth.expired()) { Auth.logout('Sessão expirada por inatividade'); boot(); toast('Sessão expirada por inatividade. Faça login novamente.', 'warn'); return; }
  Auth.touch();
  let { seg, params } = parseHash(); const key = (seg[0] || 'meu-dia').replace(/-/g, '_');
  let r = Routes[key] || Routes.meu_dia;
  if (seg.length > 1 && DETAIL[key]) { const d = DETAIL[key]; if (Array.isArray(d)) r = Routes[d[0]] || r; else if (d[seg[1]]) { r = Routes[d[seg[1]]] || r; seg = [seg[0], ...seg.slice(2)]; } else r = Routes[d._] || r; }
  currentModule = r.module || key;
  document.querySelectorAll('#sidebar nav a, #mobile-bar a').forEach((a) => a.classList.toggle('active', a.dataset.m === currentModule));
  document.getElementById('sidebar').classList.remove('open');
  const main = document.getElementById('main'); main.scrollTop = 0;
  try { await r.render(seg.slice(1), params, main); } catch (e) { if (e instanceof AppError) main.innerHTML = `<div class="alert err">⛔ ${esc(e.message)}</div>`; else { console.error(e); main.innerHTML = `<div class="alert err">Erro inesperado: ${esc(e.message)}</div>`; } }
  updateBell();
}
