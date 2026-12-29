/* ============================================================
   NUVEM (Supabase) — persistência opcional multi-dispositivo
   do aplicativo de arquivo único. O workspace completo é
   sincronizado com a tabela `app_state` (jsonb) do projeto
   Supabase da empresa; cada usuário autentica com o próprio
   e-mail/senha (Supabase Auth). Anexos (PDF/fotos) permanecem
   locais por dispositivo — para o modelo completo multiusuário,
   use o pacote de produção (Next.js + migrations).

   SINCRONIZAÇÃO EM TEMPO REAL (v2.3):
   - Um gatilho em `app_state` grava um evento leve em
     `app_state_events` (sem o JSON do workspace, que pode passar de
     1 MB). O cliente ouve INSERTs dessa tabela pelo Supabase Realtime
     (WebSocket) e busca o estado completo pela API REST.
   - Alterações locais são enviadas ~0,7 s após a gravação local e
     aparecem nos outros dispositivos em seguida, sem recarregar a página.
   - Sem diálogo de conflito: se outro dispositivo gravou antes, o app
     combina as duas versões (merge de 3 vias sobre a última versão
     sincronizada), preserva o que cada lado mudou e reenvia o resultado.
   - Sem Realtime (rede bloqueada), uma checagem por REST ao voltar o
     foco e nas telas de equipamentos mantém a sincronização.
   ============================================================ */
/* Projeto público do SGQ: a URL e a chave publishable podem ficar no cliente.
   A chave secreta (sb_secret_…) NUNCA entra aqui nem no repositório. */
const CLOUD_DEFAULTS = Object.freeze({
  url: 'https://rkqjhfskacpolymkoqme.supabase.co',
  anon: 'sb_publishable_S-Wj7s-gdysgMq0UNo5xUw_bNyPhV3c'
});
const Cloud = {
  cfgKey: 'sb.cfg', sesKey: 'sb.session', syncKey: 'sb.sync', admKey: 'sb.admin',
  _idbBaseKey: 'cloud_base',
  workspace() { return 'moderat'; },
  _readLS(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
  cfg() {
    const c = this._readLS(this.cfgKey) || {};
    return {
      url: String(c.url || CLOUD_DEFAULTS.url).trim().replace(/\/+$/, ''),
      anon: String(c.anon || CLOUD_DEFAULTS.anon).trim()
    };
  },
  enabled() { const c = this.cfg(); return !!(c && c.url && c.anon); },
  session() { return this._readLS(this.sesKey); },
  connected() { return this.enabled() && !!this.session(); },
  adminKey() { const v = localStorage.getItem(this.admKey); return v || ''; },
  syncMeta() { return this._readLS(this.syncKey) || { base_ts: null, last_push: null, last_pull: null, last_realtime: null }; },
  setMeta(m) { localStorage.setItem(this.syncKey, JSON.stringify(Object.assign(this.syncMeta(), m))); },
  saveCfg(url, anon) { localStorage.setItem(this.cfgKey, JSON.stringify({ url: String(url || '').trim().replace(/\/+$/, ''), anon: String(anon || '').trim() })); },

  /* ---------- estado interno da sincronização ---------- */
  _pushing: false, _pending: false, _pulling: false, _booting: false,
  _applyingRemote: false, _dirty: false, _remotePending: null,
  _ownTsMap: {}, _base: null, _baseTs: null, _timer: null, _lastPullCheck: 0, _rt: null, _rtBackoffMs: 1000, _epoch: 0,
  _pendingUiReason: null, _typingWatch: null,

  _tsKey(v) { const n = Date.parse(v); return isNaN(n) ? String(v || '') : String(n); },
  _sameTs(a, b) { return !!a && !!b && this._tsKey(a) === this._tsKey(b); },
  _validState(st) { return !!(st && st.meta && Array.isArray(st.users) && st.users.length); },
  /* O que pode ir para a tabela compartilhada: chaves de API de IA ficam só no navegador. */
  _outbound(state) {
    const out = JSON.parse(JSON.stringify(state));
    if (out.settings && out.settings.ai) out.settings.ai.api_key = '';
    return out;
  },
  _ownAdd(v) {
    if (!v) return;
    const now = Date.now();
    this._ownTsMap[this._tsKey(v)] = now;
    const keys = Object.keys(this._ownTsMap);
    if (keys.length > 40) keys.forEach((k) => { if (now - this._ownTsMap[k] > 300000) delete this._ownTsMap[k]; });
  },
  _isOwn(v) { return !!v && !!this._ownTsMap[this._tsKey(v)]; },
  _byText(by) { const b = String(by || '').trim(); if (!b) return ''; return ' (' + b.split('@')[0] + ')'; },

  /* ============================================================
     MERGE DE 3 VIAS (base = última versão sincronizada)
     - O que só um lado mudou é aplicado; o que ambos mudaram no mesmo
       campo mantém a versão da nuvem (servidor é a referência).
     - Listas de registros com id (documentos, rotinas, usuários, trilha…)
       são unidas por id; nada é apagado fisicamente (RN-003).
     ============================================================ */
  _isPlainObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); },
  _has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); },
  _deepEqual(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return false;
    if (typeof a !== typeof b) return false;
    if (typeof a !== 'object') return false;
    const aa = Array.isArray(a), ba = Array.isArray(b);
    if (aa !== ba) return false;
    if (aa) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!this._deepEqual(a[i], b[i])) return false; return true; }
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) { if (!this._has(b, k) || !this._deepEqual(a[k], b[k])) return false; }
    return true;
  },
  _hasIdList(arr) { return Array.isArray(arr) && arr.every((x) => this._isPlainObj(x) && x.id != null); },

  _mergeNoBase(local, remote, stats) {
    if (this._deepEqual(local, remote)) return remote;
    if (this._hasIdList(local) && this._hasIdList(remote)) {
      const rMap = new Map(remote.map((x) => [String(x.id), x]));
      const out = remote.slice();
      for (const l of local) if (!rMap.has(String(l.id))) out.push(l);
      return out;
    }
    if (this._isPlainObj(local) && this._isPlainObj(remote)) {
      const out = {};
      const keys = new Set([...Object.keys(remote), ...Object.keys(local)]);
      for (const k of keys) {
        const inR = this._has(remote, k), inL = this._has(local, k);
        if (inR && inL) out[k] = this._mergeNoBase(local[k], remote[k], stats);
        else if (inR) out[k] = remote[k];
        else out[k] = local[k];
      }
      return out;
    }
    stats.conflicts++;
    return remote;
  },

  _mergeArrays(base, local, remote, stats) {
    if (!this._hasIdList(local) || !this._hasIdList(remote) || (Array.isArray(base) && base.length && !this._hasIdList(base))) {
      stats.conflicts++;
      return remote; // listas simples (ex.: lista de dias) em conflito: nuvem prevalece
    }
    const bMap = new Map((Array.isArray(base) ? base : []).map((x) => [String(x.id), x]));
    const lMap = new Map(local.map((x) => [String(x.id), x]));
    const rMap = new Map(remote.map((x) => [String(x.id), x]));
    const out = []; const seen = new Set();
    for (const r of remote) {
      const id = String(r.id); seen.add(id);
      const l = lMap.get(id);
      if (!l || this._deepEqual(l, r)) { out.push(r); continue; }
      if (bMap.has(id)) out.push(this._merge(bMap.get(id), l, r, stats));
      else out.push(this._mergeNoBase(l, r, stats));
    }
    for (const l of local) {
      const id = String(l.id); if (seen.has(id)) continue; seen.add(id);
      out.push(l); // registro novo deste dispositivo (ou que a nuvem não tem)
    }
    return out;
  },

  _merge(base, local, remote, stats) {
    if (this._deepEqual(local, remote)) return remote;
    if (this._deepEqual(local, base)) return remote; // só a nuvem mudou
    if (this._deepEqual(remote, base)) { stats.localApplied = true; return local; } // só este dispositivo mudou

    if (Array.isArray(local) && Array.isArray(remote)) return this._mergeArrays(base, local, remote, stats);

    if (this._isPlainObj(local) && this._isPlainObj(remote)) {
      const bObj = this._isPlainObj(base) ? base : {};
      const out = {};
      const keys = new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(bObj)]);
      for (const k of keys) {
        const inR = this._has(remote, k), inL = this._has(local, k), inB = this._has(bObj, k);
        if (k === 'api_key') { out[k] = inR && remote[k] ? remote[k] : (inL ? local[k] : remote[k]); continue; }
        if (!inB) {
          if (inR && inL) out[k] = this._mergeNoBase(local[k], remote[k], stats);
          else if (inR) out[k] = remote[k];
          else if (inL) { out[k] = local[k]; stats.localApplied = true; }
          continue;
        }
        if (!inR) { if (inL) { out[k] = local[k]; stats.localApplied = true; } continue; } // nuvem sem a chave: mantém a local
        if (!inL) { out[k] = remote[k]; continue; } // apagamento físico não existe no app: mantém o que veio da nuvem
        out[k] = this._merge(bObj[k], local[k], remote[k], stats);
      }
      return out;
    }
    stats.conflicts++;
    return remote; // mesmo campo alterado dos dois lados: nuvem prevalece
  },

  /* Combina o estado local com o remoto. Retorna também se sobrou algo local a reenviar. */
  _mergeStates(localState, remoteState, baseState) {
    const stats = { conflicts: 0, localApplied: false };
    const local = this._outbound(localState);
    const remote = this._outbound(remoteState);
    const base = this._validState(baseState) ? this._outbound(baseState) : null;
    const merged = base ? this._merge(base, local, remote, stats) : this._mergeNoBase(local, remote, stats);
    // Chaves de API locais nunca vêm da nuvem.
    if (localState && localState.settings && localState.settings.ai && localState.settings.ai.api_key) {
      merged.settings = merged.settings || {}; merged.settings.ai = merged.settings.ai || {};
      merged.settings.ai.api_key = localState.settings.ai.api_key;
    }
    if (localState && localState.settings && localState.settings.ai_v2) merged.settings.ai_v2 = localState.settings.ai_v2;
    const changed = !this._deepEqual(merged, remote);
    return { state: merged, changed, conflicts: stats.conflicts };
  },

  /* ---------- base persistida (IndexedDB) para mesclar após recarregar ---------- */
  async _getBase() {
    const meta = this.syncMeta(); if (!meta.base_ts) return null;
    const key = this._tsKey(meta.base_ts);
    if (this._base && this._baseTs === key) return this._base;
    try {
      if (typeof idb !== 'undefined' && idb && typeof idb.get === 'function' && (idb.db || idb.mem)) {
        const b = await idb.get('kv', this._idbBaseKey);
        if (b && b.ts && this._sameTs(b.ts, meta.base_ts) && this._validState(b.state)) { this._base = b.state; this._baseTs = key; return this._base; }
      }
    } catch (e) { /* sem IndexedDB: segue sem base */ }
    return null;
  },
  _rememberBase(ts, state) {
    try {
      const out = this._outbound(state);
      this._base = out; this._baseTs = this._tsKey(ts);
      if (typeof idb !== 'undefined' && idb && typeof idb.set === 'function' && (idb.db || idb.mem)) idb.set('kv', this._idbBaseKey, { ts: ts, state: out }).catch(() => {});
    } catch (e) { /* memória apenas */ }
  },

  /* ---------- HTTP básico (REST do Supabase) ---------- */
  async _fetch(path, opts = {}) {
    const c = this.cfg(); if (!c) throw new AppError('Nuvem não configurada.');
    const { headers: extra, apikey, ...rest } = opts;
    const headers = Object.assign({ apikey: apikey || c.anon, 'Content-Type': 'application/json' }, extra || {});
    if (apikey) headers.Authorization = 'Bearer ' + apikey;
    else if (!opts.noAuth && this.session()) headers.Authorization = 'Bearer ' + this.session().access_token;
    const r = await fetch(c.url + path, Object.assign({}, rest, { headers }));
    if (r.status === 401 && !opts.noAuth) { const ok = await this.refresh(); if (ok) return this._fetch(path, opts); }
    return r;
  },

  /* ---------- Autenticação (Supabase Auth, REST) ---------- */
  async signIn(email, password) {
    const c = this.cfg(); if (!c) throw new AppError('Nuvem não configurada.');
    const r = await fetch(c.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: c.anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: String(email).trim(), password: String(password) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new AppError(j.msg || j.error_description || j.error || ('Falha de autenticação na nuvem (' + r.status + ')'));
    const ses = { access_token: j.access_token, refresh_token: j.refresh_token, user: { id: (j.user || {}).id || null, email: ((j.user || {}).email || email || '').toLowerCase() }, expires_at: Date.now() + ((j.expires_in || 3600) * 1000) };
    try { localStorage.setItem(this.sesKey, JSON.stringify(ses)); } catch (e) {}
    return ses;
  },
  async refresh() {
    const c = this.cfg(); const ses = this.session(); if (!c || !ses || !ses.refresh_token) return false;
    try {
      const r = await fetch(c.url + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: c.anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: ses.refresh_token }) });
      if (!r.ok) { this.signOutLocal(); return false; }
      const j = await r.json();
      try { localStorage.setItem(this.sesKey, JSON.stringify({ access_token: j.access_token, refresh_token: j.refresh_token, user: ses.user, expires_at: Date.now() + ((j.expires_in || 3600) * 1000) })); } catch (e) {}
      return true;
    } catch (e) { return false; }
  },
  async signOut() { try { if (this.session()) await this._fetch('/auth/v1/logout', { method: 'POST' }).catch(() => {}); } catch (e) {} this.signOutLocal(); },
  signOutLocal() {
    this._epoch = (this._epoch || 0) + 1; // invalida buscas em andamento
    this.realtimeStop();
    this._dirty = false; this._pending = false; this._remotePending = null; this._pendingUiReason = null; this._hideRefreshChip(); this._base = null; this._baseTs = null;
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    try { localStorage.removeItem(this.sesKey); localStorage.removeItem(this.syncKey); } catch (e) {}
    try { if (typeof idb !== 'undefined' && idb && typeof idb.del === 'function' && (idb.db || idb.mem)) idb.del('kv', this._idbBaseKey).catch(() => {}); } catch (e) {}
  },
  /* Chamado pelo Auth.login com as credenciais do usuário do SGQ */
  async onAppLogin(email, password) {
    if (!this.enabled()) return null;
    try { const ses = await this.signIn(email, password); toast('☁ Nuvem conectada (' + ses.user.email + ') · tempo real ativo.', 'ok', 4000); return ses; }
    catch (e) { console.warn('Cloud login:', e); toast('⚠ Nuvem: não autenticado no Supabase (usuário não provisionado ou senha divergente). Sincronização desativada — veja Configurações › ☁ Nuvem.', 'warn', 9000); return null; }
  },

  /* ============================================================
     TEMPO REAL — Supabase Realtime (WebSocket) ouvindo INSERTs em
     `app_state_events`. O evento traz só workspace/data/autor; o
     estado completo é buscado por REST (o JSON pode ter > 1 MB).
     ============================================================ */
  _rtUrl() {
    const c = this.cfg();
    return c.url.replace(/^http/i, 'ws') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(c.anon) + '&vsn=1.0.0';
  },
  realtimeStatus() {
    if (!this.connected()) return 'offline';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    const rt = this._rt;
    return rt && rt.joined ? 'connected' : 'connecting';
  },
  _rtSend(ws, topic, event, payload) {
    const rt = this._rt; rt.ref = (rt.ref || 0) + 1;
    ws.send(JSON.stringify({ topic, event, payload: payload || {}, ref: String(rt.ref) }));
    return String(rt.ref);
  },
  realtimeStart() {
    if (!this.connected()) return;
    if (typeof WebSocket === 'undefined') return; // navegador antigo: segue com checagem por REST
    if (!this._rt) this._rt = { ws: null, topic: null, ref: 0, joined: false, retry: 0, retryTimer: null, hbTimer: null, lastMsg: 0, status: 'offline', opening: false };
    const rt = this._rt;
    if (rt.ws || rt.retryTimer || rt.opening) return;
    rt.opening = true; rt.status = 'connecting'; this.updateRealtimeBadge();
    const open = async () => {
      try {
        let ses = this.session(); if (!ses) { rt.opening = false; return; }
        if (ses.expires_at && ses.expires_at - 45000 < Date.now()) { const ok = await this.refresh(); if (!ok) { rt.opening = false; return; } ses = this.session(); }
        if (!this.connected() || rt.ws) { rt.opening = false; return; }
        const ws = new WebSocket(this._rtUrl());
        rt.opening = false;
        rt.ws = ws; rt.joined = false; rt.lastMsg = Date.now(); rt.topic = 'realtime:sgq:' + this.workspace() + ':' + Math.random().toString(36).slice(2, 10); rt.ref = 0;
        ws.onopen = () => {
          if (rt.ws !== ws) return;
          try {
            this._rtSend(ws, rt.topic, 'phx_join', {
              config: { broadcast: { self: false }, presence: { key: '' }, postgres_changes: [{ event: 'INSERT', schema: 'public', table: 'app_state_events', filter: 'workspace=eq.' + this.workspace() }] },
              access_token: (this.session() || {}).access_token || ''
            });
          } catch (e) { this._rtDrop(ws); return; }
          rt.hbTimer = setInterval(() => {
            if (rt.ws !== ws) return;
            if (!rt.joined) { if (Date.now() - rt.lastMsg > 20000) this._rtDrop(ws); return; }
            if (Date.now() - rt.lastMsg > 75000) { this._rtDrop(ws); return; }
            try { this._rtSend(ws, 'phoenix', 'heartbeat', {}); } catch (e) { this._rtDrop(ws); return; }
            const s = this.session();
            if (s && s.expires_at && s.expires_at - 120000 < Date.now()) {
              this.refresh().then((ok) => { if (ok && rt.ws === ws) { const ns = this.session(); if (ns) { try { this._rtSend(ws, rt.topic, 'access_token', { access_token: ns.access_token }); } catch (e) {} } } }).catch(() => {});
            }
          }, 25000);
        };
        ws.onmessage = (ev) => {
          if (rt.ws !== ws) return;
          rt.lastMsg = Date.now();
          let m; try { m = JSON.parse(String(ev.data)); } catch (e) { return; }
          this._rtOnMessage(m, ws, rt);
        };
        ws.onclose = () => { if (rt.ws !== ws) return; this._rtDrop(ws); };
        ws.onerror = () => { try { ws.close(); } catch (e) {} };
      } catch (e) { rt.opening = false; console.warn('Cloud realtime:', e); this._rtScheduleReconnect(); }
    };
    open();
  },
  _rtOnMessage(m, ws, rt) {
    if (!m || typeof m !== 'object') return;
    if (m.event === 'phx_reply') {
      if (String(m.ref) === '1' && m.topic === rt.topic) {
        if (m.payload && m.payload.status === 'ok') {
          rt.joined = true; rt.retry = 0; rt.status = 'connected';
          this.setMeta({ last_realtime: nowUTC() }); this.updateRealtimeBadge();
          // Ao (re)conectar, busca algo que possa ter passado enquanto o socket estava fora.
          this.pullIfNewer(true);
        } else {
          console.warn('Cloud realtime: assinatura recusada', m.payload);
          this._rtDrop(ws);
        }
      }
      return;
    }
    if (m.event === 'postgres_changes') {
      const d = (m.payload && m.payload.data) || {};
      if (d.table !== 'app_state_events') return;
      const rec = d.record || d.new || {};
      if (rec.workspace !== this.workspace()) return;
      this._onRealtimeChange(rec);
      return;
    }
    if (m.event === 'phx_error' || m.event === 'phx_close') this._rtDrop(ws);
  },
  _rtDrop(ws) {
    const rt = this._rt; if (!rt) return;
    if (ws && rt.ws && rt.ws !== ws) return;
    try { if (ws && ws.readyState <= 1) ws.close(); } catch (e) {}
    if (rt.ws !== ws && rt.ws) return;
    rt.ws = null; rt.joined = false;
    if (rt.hbTimer) { clearInterval(rt.hbTimer); rt.hbTimer = null; }
    this.updateRealtimeBadge();
    if (this.connected()) this._rtScheduleReconnect();
  },
  _rtScheduleReconnect() {
    const rt = this._rt; if (!rt || !this.connected() || rt.retryTimer) return;
    const delay = Math.min(this._rtBackoffMs * 30, this._rtBackoffMs * Math.pow(2, Math.min(rt.retry || 0, 5)));
    rt.retry = (rt.retry || 0) + 1; rt.status = 'connecting'; this.updateRealtimeBadge();
    rt.retryTimer = setTimeout(() => { rt.retryTimer = null; if (!rt.ws && this.connected()) this.realtimeStart(); }, delay);
  },
  realtimeStop() {
    const rt = this._rt; if (!rt) return;
    if (rt.retryTimer) { clearTimeout(rt.retryTimer); rt.retryTimer = null; }
    if (rt.hbTimer) { clearInterval(rt.hbTimer); rt.hbTimer = null; }
    try { if (rt.ws) rt.ws.close(); } catch (e) {}
    rt.ws = null; rt.joined = false; rt.opening = false; rt.status = 'offline'; rt.retry = 0;
    this.updateRealtimeBadge();
  },
  /* Garante o socket (ex.: ao voltar o foco ou ao reconectar a rede). */
  realtimeEnsure() {
    if (!this.connected()) return;
    if (this._rt && this._rt.ws) return;
    if (this._rt && this._rt.retryTimer) return;
    this.realtimeStart();
  },
  /* Volta a rede/foco: cancela o backoff e tenta conectar imediatamente. */
  realtimeReconnectNow() {
    if (!this.connected()) return;
    const rt = this._rt;
    if (rt) {
      if (rt.retryTimer) { clearTimeout(rt.retryTimer); rt.retryTimer = null; }
      rt.retry = 0;
      if (rt.opening) return;
      if (rt.ws) {
        const old = rt.ws; rt.ws = null; rt.joined = false;
        if (rt.hbTimer) { clearInterval(rt.hbTimer); rt.hbTimer = null; }
        try { old.close(); } catch (e) {}
      }
    }
    this.realtimeStart();
  },
  updateRealtimeBadge() {
    if (typeof document === 'undefined') return;
    let el = document.getElementById('rt-pill');
    if (!this.connected()) { if (el) el.remove(); return; }
    if (!el) {
      // O login na nuvem termina depois do primeiro renderShell: cria a pílula na topbar se faltar.
      const topbar = document.getElementById('topbar'); if (!topbar) return;
      el = document.createElement('span'); el.id = 'rt-pill'; el.className = 'rt-pill hide-m';
      el.innerHTML = '<span class="rt-dot"></span><span class="rt-tx"></span>';
      const env = topbar.querySelector('.env-tag');
      if (env && env.insertAdjacentElement) env.insertAdjacentElement('afterend', el); else topbar.appendChild(el);
    }
    const st = this.realtimeStatus();
    el.dataset.status = st;
    el.title = st === 'connected' ? 'Sincronização em tempo real conectada' : (st === 'connecting' ? 'Conectando à sincronização em tempo real…' : 'Tempo real desconectado: reconectando…');
    const tx = el.querySelector('.rt-tx'); if (tx) tx.textContent = st === 'connected' ? 'Tempo real' : (st === 'connecting' ? 'Conectando…' : 'Reconectando…');
  },
  /* Chamado quando uma janela (modal) fecha ou o usuário para de digitar. */
  onUiIdle() {
    if (!this._pendingUiReason || typeof document === 'undefined') return;
    if (typeof openModals !== 'undefined' && openModals && openModals.length) return;
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#main') && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) { this._watchTyping(); return; }
    this._pendingUiReason = null;
    this._refreshUI('idle');
  },
  _watchTyping() {
    if (this._typingWatch || typeof document === 'undefined') return;
    const h = () => { clearTimeout(this._typingWatch); this._typingWatch = setTimeout(() => { this._typingWatch = null; this.onUiIdle(); }, 450); };
    this._typingWatch = 0; document.addEventListener('focusout', h, true); document.addEventListener('keydown', (e) => { if (e.key === 'Escape') h(); }, true);
  },
  _showRefreshChip(msg) {
    if (typeof document === 'undefined') return;
    let el = document.getElementById('cloud-refresh-chip');
    if (!el) {
      el = document.createElement('button'); el.id = 'cloud-refresh-chip'; el.type = 'button'; el.className = 'cloud-refresh-chip';
      el.onclick = () => { this._pendingUiReason = null; this._refreshUI('manual'); if (typeof toast === 'function') toast('Tela atualizada com os dados mais recentes.', 'ok', 1800); };
      document.body.appendChild(el);
    }
    el.textContent = '☁ ' + msg + ' · Atualizar agora';
  },
  _hideRefreshChip() { if (typeof document === 'undefined') return; const el = document.getElementById('cloud-refresh-chip'); if (el) el.remove(); },
  /* Atualiza a tela sem atrapalhar quem está digitando ou com uma janela aberta. */
  async _refreshUI(reason) {
    if (typeof document === 'undefined') { if (typeof renderShell === 'function') renderShell(); if (typeof route === 'function') route(); return; }
    if (!document.getElementById('app')) return;
    if (typeof openModals !== 'undefined' && openModals && openModals.length) { this._pendingUiReason = reason || 'sync'; this._showRefreshChip('Dados atualizados na nuvem. Feche a janela para ver'); return; }
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#main') && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) {
      this._pendingUiReason = reason || 'sync'; this._showRefreshChip('Dados atualizados na nuvem. Continue digitando'); this._watchTyping(); return;
    }
    this._pendingUiReason = null; this._hideRefreshChip();
    const main = document.getElementById('main'); const sc = main ? main.scrollTop : 0;
    if (typeof renderShell === 'function') renderShell();
    if (typeof route === 'function') route();
    if (sc) { setTimeout(() => { const m = document.getElementById('main'); if (m && m.scrollTop === 0) m.scrollTop = sc; }, 90); setTimeout(() => { const m = document.getElementById('main'); if (m && m.scrollTop === 0) m.scrollTop = sc; }, 450); }
    this.updateRealtimeBadge();
  },

  /* ---------- Dados (tabela app_state) ---------- */
  async pull() {
    const r = await this._fetch('/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + '&select=data,updated_at,updated_by');
    if (!r.ok) { const t = await r.text(); throw new AppError('Supabase ' + r.status + ': ' + t.slice(0, 120)); }
    const rows = await r.json();
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },
  async _remoteMeta() {
    const r = await this._fetch('/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + '&select=updated_at,updated_by');
    if (!r.ok) { const t = await r.text().catch(() => ''); throw new AppError('Supabase ' + r.status + ': ' + t.slice(0, 120)); }
    const rows = await r.json();
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },
  /* Grava o estado local. Se a nuvem mudou antes, combina as versões e reenvia
     (sem diálogo de conflito). Retorna true quando o servidor está em dia. */
  async push(interactive) {
    if (!this.connected()) { if (interactive) toast('Nuvem não conectada: configure em Configurações › ☁ Nuvem e entre com um usuário provisionado.', 'warn', 7000); return false; }
    // Um pull/merge em andamento decide o que reenviar; nunca enviar por cima dele (perderia a mescla).
    if (this._pulling || this._applyingRemote) { this._pending = true; this._dirty = true; return true; }
    if (this._pushing) { this._pending = true; this._dirty = true; return true; }
    this._pushing = true;
    let hadLocal = this._dirty || !!interactive;
    this._dirty = false;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const meta = this.syncMeta();
        let srv = null;
        try { srv = await this._remoteMeta(); } catch (e) { if (interactive) throw e; console.warn('Cloud push (checagem):', e); }
        let baseTs = meta.base_ts || (srv ? srv.updated_at : null);
        if (srv && baseTs && !this._sameTs(srv.updated_at, baseTs) && !this._isOwn(srv.updated_at)) {
          // Outro dispositivo gravou depois da nossa última sincronização.
          const row = await this.pull();
          if (this._validState(row && row.data)) {
            if (hadLocal || this._dirty || interactive) {
              const info = await this._mergeAndAdopt(row, 'push-merge');
              if (!info.changed) {
                this._dirty = false;
                if (interactive) toast('☁ Dados sincronizados com a versão mais recente da nuvem.', 'ok');
                return true;
              }
              // O estado mesclado virou a base local; o laço reenvia o resultado.
              this._dirty = true; hadLocal = true;
              continue;
            }
            await this.adopt(row, { source: 'push-adopt' });
            if (interactive) toast('☁ Dados atualizados da nuvem.', 'ok');
            return true;
          }
          // Nuvem ainda sem workspace válido (data='{}'): envia o estado local usando a trava atual.
          if (row && row.updated_at) { baseTs = row.updated_at; this.setMeta({ base_ts: baseTs }); }
        } else if (srv && !meta.base_ts) {
          baseTs = srv.updated_at; this.setMeta({ base_ts: baseTs });
        }
        const outbound = this._outbound(DB.state);
        const sentTs = new Date().toISOString();
        const ses = this.session();
        const url = '/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + (baseTs ? '&updated_at=eq.' + encodeURIComponent(baseTs) : '');
        this._ownAdd(sentTs);
        const r = await this._fetch(url, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ data: outbound, updated_at: sentTs, updated_by: (ses.user || {}).email || 'app' }) });
        if (!r.ok) { const t = await r.text(); throw new AppError('Supabase ' + r.status + ': ' + t.slice(0, 120)); }
        const rows = await r.json();
        if (!Array.isArray(rows) || !rows.length) {
          // Corrida: alguém gravou entre a checagem e o PATCH. Busca, mescla e tenta de novo.
          const row = await this.pull();
          if (!this._validState(row && row.data)) { this._dirty = true; return false; }
          const info = await this._mergeAndAdopt(row, 'push-race');
          if (!info.changed) {
            this._dirty = false;
            if (interactive) toast('☁ A nuvem já tinha a versão mais recente; nada a reenviar.', 'ok');
            return true;
          }
          this._dirty = true; hadLocal = true;
          continue;
        }
        const saved = rows[0];
        this._ownAdd(saved.updated_at);
        this.setMeta({ base_ts: saved.updated_at, last_push: nowUTC() });
        this._rememberBase(saved.updated_at, outbound && outbound.meta ? outbound : DB.state);
        if (interactive) toast('☁ Enviado para a nuvem às ' + spDateTime(saved.updated_at) + '.', 'ok');
        return true;
      }
      toast('⚠ Nuvem: muitas alterações simultâneas; a sincronização tentará novamente em instantes.', 'warn', 6000);
      this._dirty = true; this.schedulePush(2000);
      return false;
    } catch (e) {
      if (!interactive) {
        this._dirty = true;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (!offline && this.connected()) this.schedulePush(6000);
      }
      throw e;
    } finally {
      this._pushing = false;
      const pend = this._pending; this._pending = false;
      if (this._remotePending) { const ev = this._remotePending; this._remotePending = null; setTimeout(() => this._onRealtimeChange(ev), 120); }
      else if (pend && this._dirty) this.schedulePush(300);
    }
  },
  /* Mescla o estado local atual com a linha remota e adota o resultado. */
  async _mergeAndAdopt(row, source) {
    const base = await this._getBase();
    const info = this._mergeStates(DB.state, row.data, base);
    await this.adopt({ data: info.state, updated_at: row.updated_at, updated_by: row.updated_by }, { source: source || 'merge' });
    // A base passa a ser exatamente o que está na nuvem; o que ficou diferente é local e será reenviado.
    this._rememberBase(row.updated_at, row.data);
    return info;
  },
  async adopt(row, opts = {}) { // substitui o estado local pela versão do servidor
    const st = row && row.data; if (!st || !st.meta) throw new AppError('Dados do servidor inválidos (meta ausente).');
    migrateSettings(st);
    // Em dispositivo novo, o seed local gera outro id para o mesmo e-mail; preserva a sessão
    // religando-a ao usuário do workspace restaurado (senão Auth.current() fica nulo).
    const prevUser = (typeof Auth !== 'undefined' && Auth.session && !Auth.session.temp) ? DB.state.users.find((x) => x.id === Auth.session.user_id) : null;
    const prevAiKey = (DB.state && DB.state.settings && DB.state.settings.ai && DB.state.settings.ai.api_key) || '';
    this._applyingRemote = true;
    try {
      DB.state = st; migrateSettings(DB.state);
      // A chave de API de IA de provedores externos vive só neste navegador; a nuvem nunca a devolve.
      if (prevAiKey && DB.state.settings && DB.state.settings.ai && !DB.state.settings.ai.api_key) DB.state.settings.ai.api_key = prevAiKey;
      if (prevUser && typeof Auth !== 'undefined' && Auth.session && !Auth.session.temp && !DB.state.users.some((x) => x.id === Auth.session.user_id)) {
        const match = DB.state.users.find((x) => String(x.email || '').toLowerCase() === String(prevUser.email || '').toLowerCase());
        if (match) {
          Auth.session.user_id = match.id;
          try { localStorage.setItem('sgq_session', JSON.stringify(Auth.session)); } catch (e) {}
        }
      }
      await DB.persist();
    } finally { this._applyingRemote = false; }
    this.setMeta({ base_ts: row.updated_at, last_pull: nowUTC() });
    this._rememberBase(row.updated_at, st);
    await this._refreshUI(opts.source || 'sync');
    // Um evento que chegou durante a aplicação (janela de poucos ms) é processado em seguida.
    if (this._remotePending && !this._pulling && !this._pushing && !this._booting) { const ev = this._remotePending; this._remotePending = null; setTimeout(() => this._onRealtimeChange(ev), 120); }
  },
  /* Sincronização inicial pós-login: restaura em dispositivo novo e combina divergências sem perguntar. */
  async bootstrap() {
    if (!this.connected() || this._booting) return;
    this._booting = true;
    try {
      this.realtimeStart();
      const row = await this.pull();
      const meta = this.syncMeta();
      const serverHas = !!(row && row.data && Array.isArray(row.data.users) && row.data.users.length);
      const localFresh = isSeededEmpty(); // instalação nova (seed mínimo) — restaurar sem perguntar
      if (serverHas && localFresh) { await this.adopt(row, { source: 'bootstrap' }); toast('☁ Dados restaurados do servidor (' + row.data.users.length + ' usuários, ' + row.data.equipment.length + ' equipamentos).', 'ok', 7000); return; }
      if (serverHas) {
        if (!meta.base_ts || this._sameTs(row.updated_at, meta.base_ts)) {
          this.setMeta({ base_ts: row.updated_at, last_pull: nowUTC() });
          this._rememberBase(row.updated_at, this._outbound(row.data));
          return;
        }
        // A nuvem mudou enquanto este navegador estava fora: combina automaticamente.
        const info = await this._mergeAndAdopt(row, 'bootstrap');
        if (info.changed) { this._dirty = true; toast('☁ Dados combinados: alterações deste dispositivo e da nuvem foram mantidas.', 'ok', 6000); this.schedulePush(250); }
        else toast('☁ Dados atualizados da nuvem.', 'ok', 5000);
        return;
      }
      // Nuvem ainda sem workspace (data='{}'): envia o estado local, inclusive a instalação inicial,
      // para que o primeiro dispositivo já deixe os dados salvos e os próximos possam restaurá-los.
      if (!serverHas && DB.state.users.length) { const ok = await this.push(false); if (ok) { this._rememberBase(this.syncMeta().base_ts, DB.state); toast('☁ Primeiro envio para a nuvem concluído — os dados agora existem em todos os dispositivos conectados.', 'ok', 7000); } }
    } catch (e) {
      console.warn('Cloud bootstrap:', e);
      if (String((e && e.message) || e).includes('Failed to fetch')) toast('⚠ Nuvem: sem conexão com o Supabase agora — o app continua funcionando e sincroniza quando voltar.', 'warn', 6000);
      else toast('⚠ Nuvem: ' + ((e && e.message) || e).slice(0, 120), 'warn', 6000);
    }
    finally {
      this._booting = false;
      if (this._remotePending) { const ev = this._remotePending; this._remotePending = null; setTimeout(() => this._onRealtimeChange(ev), 120); }
      else if (this._dirty && !this._timer) this.schedulePush(1200);
    }
  },
  /* Aviso vindo do Realtime: outro dispositivo gravou. */
  _onRealtimeChange(rec) {
    if (!rec || !rec.updated_at) return;
    const meta = this.syncMeta();
    if (this._sameTs(rec.updated_at, meta.base_ts) || this._isOwn(rec.updated_at)) return; // eco do próprio envio
    if (this._pushing || this._pulling || this._booting || this._applyingRemote) { this._remotePending = rec; return; }
    this.pullIfNewer(true, rec);
  },
  /* Busca o estado mais novo da nuvem e aplica. Usado pelo Realtime e como reforço por REST. */
  async pullIfNewer(force = false, ev = null) {
    if (!this.connected() || this._pushing || this._booting || this._pulling || this._applyingRemote) { if (ev) this._remotePending = ev; return false; }
    const now = Date.now();
    if (!force && now - this._lastPullCheck < 4000) return false;
    this._lastPullCheck = now;
    this._pulling = true;
    const epoch = this._epoch;
    try {
      const meta = this.syncMeta();
      let srvTs = ev && ev.updated_at ? ev.updated_at : null;
      if (!srvTs) {
        const r = await this._fetch('/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + '&select=updated_at');
        if (!r.ok || epoch !== this._epoch) return false;
        const rows = await r.json();
        srvTs = Array.isArray(rows) && rows.length ? rows[0].updated_at : null;
      }
      if (!srvTs || this._sameTs(srvTs, meta.base_ts) || this._isOwn(srvTs)) return false;
      const full = await this.pull();
      if (epoch !== this._epoch) return false; // logout/login durante a busca
      if (!this._validState(full && full.data)) return false;
      if (this._sameTs(full.updated_at, this.syncMeta().base_ts) || this._isOwn(full.updated_at)) return false;
      if (this._dirty) {
        const info = await this._mergeAndAdopt(full, 'realtime');
        if (info.changed) { this._dirty = true; this.schedulePush(300); toast('☁ Dados combinados em tempo real: suas alterações e as de outro dispositivo foram mantidas.', 'ok', 5000); }
        else { this._dirty = false; toast('☁ Atualizado em tempo real' + this._byText(full.updated_by) + '.', 'info', 3000); }
      } else {
        await this.adopt(full, { source: 'realtime' });
        toast('☁ Atualizado em tempo real' + this._byText(full.updated_by) + '.', 'info', 3000);
      }
      return true;
    } catch (e) { console.warn('Cloud pullIfNewer:', e); return false; }
    finally {
      this._pulling = false;
      const p = this._remotePending; this._remotePending = null;
      if (p) setTimeout(() => this._onRealtimeChange(p), 150);
      else if (this._dirty && !this._pushing && !this._timer) this.schedulePush(600);
    }
  },
  /* ---------- IA SGQ: proxy seguro no Supabase (a chave fica nos secrets do servidor) ---------- */
  async aiChat(payload) {
    const c = this.cfg();
    if (!this.enabled()) throw new AppError('IA SGQ indisponível: nuvem não configurada.');
    if (!this.session()) throw new AppError('IA SGQ: entre com um usuário conectado à nuvem (Configurações › ☁ Nuvem) para usar a IA.', 401);
    const call = () => fetch(c.url + '/functions/v1/ai-proxy', {
      method: 'POST',
      headers: { apikey: c.anon, Authorization: 'Bearer ' + this.session().access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    let r = await call();
    if (r.status === 401 && await this.refresh()) r = await call();
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = r.status === 401 ? 'IA SGQ: sua sessão na nuvem expirou ou o usuário não está provisionado. Entre novamente para usar a IA.' : (j.error || ('IA SGQ respondeu com erro HTTP ' + r.status + '.'));
      const err = new AppError(msg, r.status === 401 ? 401 : 502); err.httpStatus = r.status; err.providerStatus = r.status; err.retry = r.status !== 401 && (j.retry === true || r.status === 429 || r.status >= 500); throw err;
    }
    return j;
  },
  /* Envio automático com atraso curto (a cada alteração salva). */
  schedulePush(delay = 700) {
    if (!this.connected() || this._applyingRemote) return;
    this._dirty = true;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { this._timer = null; this.push(false).catch((e) => console.warn('Cloud push:', e)); }, delay);
  },
  async testConnection() {
    const c = this.cfg(); if (!c || !c.url || !c.anon) throw new AppError('Informe o URL do projeto e a chave pública.');
    const r = await fetch(c.url + '/rest/v1/app_state?select=workspace&limit=1', { headers: { apikey: c.anon } });
    const t = await r.text().catch(() => '');
    // A chave publishable/anon é aceita, mas a RLS/revogação nega a leitura: isso prova que a tabela existe e está protegida.
    if ((r.status === 401 || r.status === 403) && (t.includes('42501') || /permission denied/i.test(t))) return true;
    if (r.status === 401 || r.status === 403) throw new AppError('Chave pública (anon/publishable) recusada pelo Supabase.');
    if (r.status === 404 || t.includes('PGRST205')) throw new AppError('Tabela app_state não encontrada: execute o script sql/setup-supabase.sql no SQL Editor do projeto.');
    if (!r.ok) throw new AppError('Supabase ' + r.status + ': ' + t.slice(0, 100));
    return true; // tabela existe e responde (RLS oculta o conteúdo de quem não é autenticado)
  },

  /* ---------- Provisionamento de usuários (chave secreta, opcional) ---------- */
  async adminCreateUser(email, password, metadata) {
    const k = this.adminKey(); if (!k) throw new AppError('Chave de administrador não configurada (Configurações › ☁ Nuvem).');
    const r = await this._fetch('/auth/v1/admin/users', { method: 'POST', apikey: k, body: JSON.stringify({ email: String(email).trim(), password: String(password), email_confirm: true, user_metadata: metadata || {} }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new AppError((j.msg || j.error_description || j.message || ('Supabase ' + r.status)).slice(0, 120));
    return j;
  },
  async adminSetPassword(email, password) {
    const k = this.adminKey(); if (!k) throw new AppError('Chave de administrador não configurada.');
    const r = await this._fetch('/auth/v1/admin/users?page=1&per_page=1000', { apikey: k });
    if (!r.ok) throw new AppError('Não foi possível listar usuários da nuvem (' + r.status + ').');
    const users = (await r.json()).users || [];
    const alvo = users.find((u) => String(u.email || '').toLowerCase() === String(email).trim().toLowerCase());
    if (!alvo) throw new AppError('Usuário ' + email + ' não existe na nuvem — provisione antes (salve a senha ao criar).');
    const r2 = await this._fetch('/auth/v1/admin/users/' + alvo.id, { method: 'PUT', apikey: k, body: JSON.stringify({ password: String(password) }) });
    if (!r2.ok) throw new AppError('Falha ao atualizar a senha na nuvem (' + r2.status + ').');
    return true;
  }
};
/* Envio automático a cada gravação local (IndexedDB). Gravações feitas pelo próprio
   sync remoto (adopt/merge) não disparam novo envio, evitando ping-pong entre aparelhos. */
(() => { const orig = DB.persist.bind(DB); DB.persist = async function () { const r = await orig(); if (!Cloud._applyingRemote && Cloud.connected()) Cloud.schedulePush(); return r; }; })();
document.addEventListener('visibilitychange', () => {
  if (!Cloud.connected()) return;
  if (document.visibilityState === 'hidden') {
    if (Cloud._timer) { clearTimeout(Cloud._timer); Cloud._timer = null; Cloud.push(false).catch(() => {}); }
  } else {
    Cloud.realtimeReconnectNow();
    Cloud.pullIfNewer(true);
    if (Cloud._dirty && !Cloud._pushing) Cloud.schedulePush(400);
    setTimeout(() => Cloud.updateRealtimeBadge(), 50);
  }
});
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { if (Cloud.connected()) { Cloud.realtimeReconnectNow(); Cloud.pullIfNewer(true); if (Cloud._dirty) Cloud.schedulePush(300); setTimeout(() => Cloud.updateRealtimeBadge(), 50); } });
  window.addEventListener('offline', () => { if (Cloud.connected()) Cloud.updateRealtimeBadge(); });
}
