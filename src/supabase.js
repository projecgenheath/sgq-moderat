/* ============================================================
   NUVEM (Supabase) — persistência opcional multi-dispositivo
   do aplicativo de arquivo único. O workspace completo é
   sincronizado com a tabela `app_state` (jsonb) do projeto
   Supabase da empresa; cada usuário autentica com o próprio
   e-mail/senha (Supabase Auth). Anexos (PDF/fotos) permanecem
   locais por dispositivo — para o modelo completo multiusuário,
   use o pacote de produção (Next.js + migrations).
   ============================================================ */
/* Projeto público do SGQ: a URL e a chave publishable podem ficar no cliente.
   A chave secreta (sb_secret_…) NUNCA entra aqui nem no repositório. */
const CLOUD_DEFAULTS = Object.freeze({
  url: 'https://rkqjhfskacpolymkoqme.supabase.co',
  anon: 'sb_publishable_S-Wj7s-gdysgMq0UNo5xUw_bNyPhV3c'
});
const Cloud = {
  cfgKey: 'sb.cfg', sesKey: 'sb.session', syncKey: 'sb.sync', admKey: 'sb.admin',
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
  syncMeta() { return this._readLS(this.syncKey) || { base_ts: null, last_push: null, last_pull: null }; },
  setMeta(m) { localStorage.setItem(this.syncKey, JSON.stringify(Object.assign(this.syncMeta(), m))); },
  saveCfg(url, anon) { localStorage.setItem(this.cfgKey, JSON.stringify({ url: String(url || '').trim().replace(/\/+$/, ''), anon: String(anon || '').trim() })); },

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
  signOutLocal() { try { localStorage.removeItem(this.sesKey); localStorage.removeItem(this.syncKey); } catch (e) {} },
  /* Chamado pelo Auth.login com as credenciais do usuário do SGQ */
  async onAppLogin(email, password) {
    if (!this.enabled()) return null;
    try { const ses = await this.signIn(email, password); toast('☁ Nuvem conectada (' + ses.user.email + ').', 'ok', 4000); return ses; }
    catch (e) { console.warn('Cloud login:', e); toast('⚠ Nuvem: não autenticado no Supabase (usuário não provisionado ou senha divergente). Sincronização desativada — veja Configurações › ☁ Nuvem.', 'warn', 9000); return null; }
  },

  /* ---------- Dados (tabela app_state) ---------- */
  async pull() {
    const r = await this._fetch('/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + '&select=data,updated_at,updated_by');
    if (!r.ok) { const t = await r.text(); throw new AppError('Supabase ' + r.status + ': ' + t.slice(0, 120)); }
    const rows = await r.json();
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },
  async push(interactive) {
    if (!this.connected()) { if (interactive) toast('Nuvem não conectada: configure em Configurações › ☁ Nuvem e entre com um usuário provisionado.', 'warn', 7000); return false; }
    if (this._pushing) { this._pending = true; return true; }
    this._pushing = true;
    try {
      const meta = this.syncMeta(); const ses = this.session();
      const url = '/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + (meta.base_ts ? '&updated_at=eq.' + encodeURIComponent(meta.base_ts) : '');
      // Chaves de API nunca vão para a tabela compartilhada: a IA SGQ usa os secrets do servidor.
      const outbound = JSON.parse(JSON.stringify(DB.state));
      if (outbound.settings && outbound.settings.ai) outbound.settings.ai.api_key = '';
      const r = await this._fetch(url, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ data: outbound, updated_at: new Date().toISOString(), updated_by: (ses.user || {}).email || 'app' }) });
      if (!r.ok) { const t = await r.text(); throw new AppError('Supabase ' + r.status + ': ' + t.slice(0, 120)); }
      const rows = await r.json();
      if (!Array.isArray(rows) || !rows.length) { // trava otimista: outro dispositivo gravou antes
        const row = await this.pull();
        if (interactive) {
          const restaurar = await confirmDlg('Conflito: outro dispositivo atualizou os dados na nuvem mais recentemente. Restaurar a versão do servidor agora?', { title: 'Conflito de sincronização', yes: 'Restaurar do servidor', no: 'Enviar a minha versão' });
          if (restaurar && row) { await this.adopt(row); return true; }
          this.setMeta({ base_ts: row ? row.updated_at : null });
          return await this.push(false);
        }
        toast('⚠ Nuvem: conflito de sincronização (outro dispositivo gravou antes). Resolva em Configurações › ☁ Nuvem › Sincronizar agora.', 'warn', 8000);
        return false;
      }
      this.setMeta({ base_ts: rows[0].updated_at, last_push: nowUTC() });
      if (interactive) toast('☁ Enviado para a nuvem às ' + spDateTime(rows[0].updated_at) + '.', 'ok');
      return true;
    } finally { this._pushing = false; if (this._pending) { this._pending = false; this.schedulePush(1500); } }
  },
  async adopt(row) { // substitui o estado local pela versão do servidor
    const st = row.data; if (!st || !st.meta) throw new AppError('Dados do servidor inválidos (meta ausente).');
    migrateSettings(st);
    // Em dispositivo novo, o seed local gera outro id para o mesmo e-mail; preserva a sessão
    // religando-a ao usuário do workspace restaurado (senão Auth.current() fica nulo).
    const prevUser = (typeof Auth !== 'undefined' && Auth.session && !Auth.session.temp) ? DB.state.users.find((x) => x.id === Auth.session.user_id) : null;
    DB.state = st; migrateSettings(DB.state);
    if (prevUser && typeof Auth !== 'undefined' && Auth.session && !Auth.session.temp && !DB.state.users.some((x) => x.id === Auth.session.user_id)) {
      const match = DB.state.users.find((x) => String(x.email || '').toLowerCase() === String(prevUser.email || '').toLowerCase());
      if (match) {
        Auth.session.user_id = match.id;
        try { localStorage.setItem('sgq_session', JSON.stringify(Auth.session)); } catch (e) {}
      }
    }
    await DB.persist();
    this.setMeta({ base_ts: row.updated_at, last_pull: nowUTC() });
    renderShell(); route();
  },
  /* Sincronização inicial pós-login: restaura em dispositivo novo, resolve divergência com pergunta */
  async bootstrap() {
    if (!this.connected() || this._booting) return;
    this._booting = true;
    try {
      const row = await this.pull();
      const meta = this.syncMeta();
      const serverHas = !!(row && row.data && Array.isArray(row.data.users) && row.data.users.length);
      const localFresh = isSeededEmpty(); // instalação nova (seed mínimo) — restaurar sem perguntar
      if (serverHas && localFresh) { await this.adopt(row); toast('☁ Dados restaurados do servidor (' + row.data.users.length + ' usuários, ' + row.data.equipment.length + ' equipamentos).', 'ok', 7000); return; }
      if (serverHas && meta.base_ts && row.updated_at !== meta.base_ts) {
        const restaurar = await confirmDlg('A nuvem tem uma versão dos dados mais recente (atualizada por outro dispositivo). Restaurar a versão da nuvem agora? Os dados deste navegador serão substituídos.', { title: 'Sincronização — versão mais recente na nuvem', yes: 'Restaurar da nuvem', no: 'Manter e enviar a minha versão' });
        if (restaurar) { await this.adopt(row); toast('☁ Dados restaurados da nuvem.', 'ok'); }
        else { await this.push(false); }
        return;
      }
      if (serverHas) { this.setMeta({ base_ts: row.updated_at, last_pull: nowUTC() }); return; }
      // Nuvem ainda sem workspace (data='{}'): envia o estado local, inclusive a instalação inicial,
      // para que o primeiro dispositivo já deixe os dados salvos e os próximos possam restaurá-los.
      if (!serverHas && DB.state.users.length) { const ok = await this.push(false); if (ok) toast('☁ Primeiro envio para a nuvem concluído — os dados agora existem em todos os dispositivos conectados.', 'ok', 7000); }
    } catch (e) { console.warn('Cloud bootstrap:', e); if (String((e && e.message) || e).includes('Failed to fetch')) toast('⚠ Nuvem: sem conexão com o Supabase agora — o app continua funcionando e sincroniza quando voltar.', 'warn', 6000); else toast('⚠ Nuvem: ' + ((e && e.message) || e).slice(0, 120), 'warn', 6000); }
    finally { this._booting = false; }
  },
  /* Envio automático com atraso (a cada alteração salva) */
  _timer: null,
  _lastPullCheck: 0,
  async pullIfNewer(force = false) {
    if (!this.connected() || this._pushing || this._booting || this._pulling) return false;
    const now = Date.now();
    if (!force && now - this._lastPullCheck < 4000) return false;
    this._lastPullCheck = now;
    this._pulling = true;
    try {
      const r = await this._fetch('/rest/v1/app_state?workspace=eq.' + encodeURIComponent(this.workspace()) + '&select=updated_at');
      if (!r.ok) return false;
      const rows = await r.json();
      const srvTs = Array.isArray(rows) && rows.length ? rows[0].updated_at : null;
      const meta = this.syncMeta();
      if (srvTs && srvTs !== meta.base_ts) {
        const full = await this.pull();
        if (full && full.data && Array.isArray(full.data.users) && full.data.users.length) {
          await this.adopt(full);
          toast('☁ Dados atualizados da nuvem.', 'ok', 3000);
          return true;
        }
      }
      return false;
    } catch (e) { console.warn('Cloud pullIfNewer:', e); return false; }
    finally { this._pulling = false; }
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
  schedulePush(delay = 5000) {
    if (!this.connected()) return;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.push(false).catch((e) => console.warn('Cloud push:', e)), delay);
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
/* Envio automático a cada gravação local (IndexedDB) */
(() => { const orig = DB.persist.bind(DB); DB.persist = async function () { const r = await orig(); if (Cloud.connected()) Cloud.schedulePush(); return r; }; })();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && Cloud.connected() && Cloud._timer) Cloud.push(false).catch(() => {}); });
