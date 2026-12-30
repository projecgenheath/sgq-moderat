/* ============================================================
   BOOT — inicialização, tela de login (senha, perfis de demonstração,
   acesso temporário de auditor), expiração por inatividade e atalhos.
   ============================================================ */
async function boot() {
  exitPublicQRMode();
  THEME.apply();
  if (window.SGQViewport && window.SGQViewport.ensureNotice) { try { window.SGQViewport.ensureNotice(); } catch (e) {} }
  document.body.innerHTML = '<div id="login"><div class="card">Carregando SGQ Moderat…</div></div>';
  try {
    await idb.open(); await DB.load();
    if (!DB.state.users.length) await seedInitial();
    /* Catálogo RQ (45 códigos): em estado já carregado (com documentos), cria apenas o que falta
       (documento RQ ativo + versão R00 + formulário), preserva existentes e preenche vínculos nulos. */
    if (typeof RQCatalog !== 'undefined' && Array.isArray(DB.state.documents) && DB.state.documents.length) {
      try {
        const rqRt = DB.state.users.find((u) => u.role === 'RT' && u.is_active !== false) || null;
        const rqSum = RQCatalog.ensure(DB.state, { actor: rqRt ? { id: rqRt.id, name: rqRt.full_name, role: rqRt.role } : null });
        if (rqSum && rqSum.changed) await DB.save();
      } catch (e) { console.error('Falha ao inicializar catálogo RQ:', e); }
    }
    if (!DB.state.controlled_copies) DB.state.controlled_copies = [];
    if (!DB.state.event_occurrences) DB.state.event_occurrences = [];
    Auth.init();
    const qrMatch = /^#\/qr\/([A-Za-z0-9_-]+)/.exec(location.hash || '');
    if (Auth.session && !Auth.expired()) { renderShell(); if (typeof Cloud !== "undefined") Cloud.bootstrap(); return; }
    if (Auth.session) Auth.logout('Sessão expirada');
    if (qrMatch) { await renderPublicQR(qrMatch[1]); return; }
    renderLogin();
  } catch (e) {
    console.error('Falha no boot:', e);
    document.body.innerHTML = `<div id="login"><div class="card"><h2>Não foi possível iniciar o SGQ Moderat</h2><p class="mt8">${esc(((e && e.message) || String(e)).slice(0, 300))}</p><p class="hint mt12">1) Baixe o arquivo <b>SGQ-Moderat.html</b> e abra direto no Chrome, Edge ou Firefox (a pré-visualização dentro de aplicativos pode bloquear o armazenamento).<br>2) Se persistir, gere o arquivo novamente com <code>node scripts/build.mjs</code>.</p></div></div>`;
  }
}
function renderLogin(msg) {
  exitPublicQRMode();
  const demoUsers = DB.state.users.filter((u) => u.is_active && u.role !== 'RT');
  document.body.innerHTML = `<div id="login"><div class="login-card">
    <div class="hero"><div class="logo-big">M</div><h1>SGQ Moderat</h1><p>Sistema Web de Gestão da Qualidade da <b>${esc(COMPANY.name)}</b> — fabricante de malhas e vestimentas de compressão pós-cirúrgicas (produtos médicos).</p>
      <div class="row"><span class="badge teal">RDC Anvisa 665/2022</span><span class="badge teal">AFE ${esc(COMPANY.afe)}</span><span class="badge teal">ALCOA+</span><span class="badge teal">LGPD</span></div>
      <p>Ingestão inteligente de POPs e RQs por IA com revisão humana · Trilha de auditoria imutável · Assinatura eletrônica · Agenda de rotinas · Equipamentos com QR Code · Dossiê de inspeção.</p>
      <small>RT: ${esc(COMPANY.rt.name)} (${esc(COMPANY.rt.registry)}) · Representante Legal: ${esc(COMPANY.legal.name)} · v2.6.6 · ambiente: ${esc(S().env)}</small></div>
    <div class="form"><h2>Entrar no workspace</h2>${storageWarn('margin:0 0 12px')}${msg ? `<div class="alert err mb12">${esc(msg)}</div>` : ''}
      <div class="col gap4"><label class="fld">E-mail institucional<input type="email" id="li-email" autocomplete="username" value="${escAttr(DB.state.users[0] ? DB.state.users[0].email : '')}"></label><label class="fld">Senha<input type="password" id="li-pw" autocomplete="current-password"></label><button class="btn primary big w100" id="li-go">Entrar</button></div>
      ${demoUsers.length ? `<div class="mt16"><b>Perfis de demonstração</b> <small class="muted">(1 clique — senha de teste "${DEMO_PASSWORD}", PIN ${DEMO_PIN})</small><div class="profile-pick mt8">${demoUsers.map((u) => `<button data-demo="${u.id}">${badge(u.role, 'teal')}<span><b>${esc(u.first_name)}</b><br><small>${esc(u.job_title || u.department)}</small></span></button>`).join('')}</div></div>` : `<p class="hint mt12">Primeiro acesso: <b>${esc(COMPANY.email)}</b> com a senha inicial <code>${DEMO_PASSWORD}</code> (altere em Configurações › Meu acesso). A senha/PIN de demonstração são padrão da instalação.</p>`}
      <div class="mt16"><b>Acesso de auditor externo</b> <small class="muted">(somente leitura, com validade)</small><div class="row mt8"><input type="text" id="li-code" placeholder="Código (ex.: AUD-XXXXXXXX)"><button class="btn" id="li-aud">Entrar como auditor</button></div></div>
      <p class="hint mt12">Sessão expira após ${S().session_timeout_min} min de inatividade. Dados armazenados localmente neste navegador (IndexedDB) — exporte backups em Configurações.${typeof Cloud !== "undefined" && Cloud.enabled() ? '<br>☁ Persistência em nuvem configurada: os dados sincronizam com o Supabase ao entrar.' : ''}</p></div></div><button id="li-theme" class="icon-btn" title="Alternar tema claro/escuro" aria-label="Alternar tema claro/escuro" style="position:fixed;top:14px;right:14px;z-index:20;background:rgba(255,255,255,.15);color:#fff;border-color:rgba(255,255,255,.3)">${THEME.get() === 'dark' ? '☀️' : '🌙'}</button></div>`;
  const go = async () => { try { await Auth.login(main().email.value, main().pw.value); renderShell(); toast('Bem-vindo, ' + Auth.current().first_name + '!', 'ok'); } catch (e) { toast(e.message, 'err'); } };
  const main = () => ({ email: document.getElementById('li-email'), pw: document.getElementById('li-pw') });
  document.getElementById('li-go').onclick = go; document.getElementById('li-pw').addEventListener('keydown', (e) => e.key === 'Enter' && go());
  document.querySelectorAll('[data-demo]').forEach((b) => (b.onclick = async () => { try { const u = userById(b.dataset.demo); await Auth.login(u.email, DEMO_PASSWORD); renderShell(); toast('Bem-vindo, ' + u.first_name + '! (perfil de demonstração)', 'ok'); } catch (e) { toast(e.message, 'err'); } }));
  document.getElementById('li-aud').onclick = async () => { try { await Auth.loginTemp(document.getElementById('li-code').value); renderShell(); toast('Acesso temporário somente leitura ativo.', 'ok'); } catch (e) { toast(e.message, 'err'); } };
  const th = document.getElementById('li-theme'); if (th) th.onclick = () => { const t = THEME.toggle(); th.textContent = t === 'dark' ? '☀️' : '🌙'; };
}
window.addEventListener('error', (e) => { console.error(e.error || e.message); toast('Erro: ' + (e.message || '').slice(0, 160), 'err', 6000); });
window.addEventListener('unhandledrejection', (e) => { const m = (e.reason && e.reason.message) || String(e.reason); if (e.reason && e.reason.code === 499) return; console.error(e.reason); toast('Erro: ' + m.slice(0, 160), 'err', 6000); });
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (Auth.session && !document.getElementById('login')) openSearch(); } });
setInterval(() => {
  if (!Auth.session || document.getElementById('login')) return;
  if (Auth.expired()) { Auth.logout('Sessão expirada por inatividade'); boot(); toast('Sessão expirada por inatividade (' + S().session_timeout_min + ' min). Faça login novamente.', 'warn', 8000); window.__sessWarned = false; return; }
  const rem = Auth.remaining();
  if (rem != null && rem <= 120000 && !window.__sessWarned) {
    window.__sessWarned = true;
    toast('Sua sessão expira em até 2 minutos por inatividade.', 'warn', 130000, { label: 'Continuar sessão', fn: () => { Auth.touch(); window.__sessWarned = false; toast('Sessão estendida.', 'ok'); } });
  }
}, 30000);
window.addEventListener('beforeunload', () => { try { localStorage.setItem('sgq_session', JSON.stringify(Auth.session)); } catch (e) {} });
document.addEventListener('DOMContentLoaded', boot);
if (document.readyState !== 'loading') boot();
