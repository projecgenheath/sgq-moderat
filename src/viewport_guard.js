/* ============================================================
   SGQ Moderat — proteção de viewport/tema (executado no <head>)
   1) Aplica o tema salvo antes da primeira pintura; sem preferência
      salva o padrão é SEMPRE claro (ignora o modo escuro do sistema).
   2) Detecta celular abrindo o site como "Site para computador"
      (screen.width pequeno + innerWidth > 900): reforça o meta viewport
      e recarrega UMA vez; se continuar em modo desktop, ativa o layout
      móvel forçado (.sgq-device-mobile) e mostra um aviso legível.
   ============================================================ */
(function () {
  var W = window, D = document, doc = D.documentElement;
  var RELOAD_KEY = 'sgq_viewport_reload';
  var BANNER_ID = 'sgq-desktop-warn';
  var dismissed = false;

  function storageGet(k) { try { return W.sessionStorage.getItem(k); } catch (e) { return null; } }
  function storageSet(k, v) { try { W.sessionStorage.setItem(k, v); } catch (e) {} }
  function storageDel(k) { try { W.sessionStorage.removeItem(k); } catch (e) {} }

  function smallDevice() {
    var sw = 0; try { sw = Number(W.screen && W.screen.width) || 0; } catch (e) {}
    if (!sw || sw > 1000) return false;
    if (sw <= 900) return true;
    try { return !!(W.matchMedia && W.matchMedia('(pointer: coarse)').matches); } catch (e) { return false; }
  }
  function innerW() { return Number(W.innerWidth) || 0; }
  function desktopMode() { return smallDevice() && innerW() > 900; }

  /* 1) tema salvo antes da pintura (sem preferência salva => claro) */
  try {
    var saved = null; try { saved = W.localStorage.getItem('sgq_theme'); } catch (e) {}
    doc.dataset.theme = saved === 'dark' ? 'dark' : 'light';
  } catch (e) {}

  /* 2) provável "Site para computador" / zoom em aparelho pequeno */
  var forced = desktopMode();
  if (forced) doc.classList.add('sgq-device-mobile');
  if (!forced) storageDel(RELOAD_KEY);
  else if (storageGet(RELOAD_KEY) !== '1') {
    try {
      var m = D.querySelector('meta[name="viewport"]');
      if (!m) { m = D.createElement('meta'); m.setAttribute('name', 'viewport'); (D.head || doc).appendChild(m); }
      m.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');
    } catch (e) {}
    storageSet(RELOAD_KEY, '1');
    try { W.location.reload(); } catch (e) {}
  }

  function hideBanner(user) {
    var b = D.getElementById(BANNER_ID);
    if (b && b.parentNode) b.parentNode.removeChild(b);
    doc.classList.remove('sgq-desktop-warn-on');
    try { doc.style.removeProperty('--sgq-warn-h'); } catch (e) {}
    if (user) dismissed = true; /* fechado pelo usuário: não reabre até recarregar a página */
  }

  function showBanner() {
    if (!desktopMode()) { hideBanner(false); return; }
    if (dismissed) return;
    if (D.getElementById(BANNER_ID)) { sizeBanner(); return; }
    var body = D.body; if (!body) return;
    var scale = Math.max(1, Math.min(4, innerW() / Math.max(320, Number(W.screen && W.screen.width) || 390)));
    var px = function (n) { return Math.round(n * scale) + 'px'; };
    var b = D.createElement('div');
    b.id = BANNER_ID;
    b.setAttribute('role', 'alert');
    b.setAttribute('aria-live', 'assertive');
    b.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483000;box-sizing:border-box;' +
      'background:#fef3c7;color:#78350f;border-bottom:' + px(4) + ' solid #d97706;' +
      'padding:' + px(14) + ' ' + px(16) + ';box-shadow:0 ' + px(4) + ' ' + px(16) + ' rgba(0,0,0,.35);' +
      'font-family:"Segoe UI",Roboto,Arial,sans-serif;font-size:' + px(16) + ';line-height:1.4;text-align:left;';
    b.innerHTML = '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:' + px(12) + '">' +
      '<div style="flex:1 1 ' + px(260) + ';min-width:0"><b style="display:block;font-size:' + px(17) + '">Seu navegador está abrindo o SGQ como site para computador.</b>' +
      '<span>Desative <b>Site para computador / Desktop site</b> no menu do navegador (menu ⋮ › Site para computador) e recarregue a página.</span></div>' +
      '<button type="button" id="sgq-warn-reload" style="min-height:' + px(44) + ';padding:' + px(8) + ' ' + px(16) + ';border:0;border-radius:8px;background:#92400e;color:#fff;font:inherit;font-size:' + px(15) + ';font-weight:700;cursor:pointer;flex:0 0 auto">Recarregar</button>' +
      '<button type="button" id="sgq-warn-close" aria-label="Fechar aviso" style="min-height:' + px(44) + ';min-width:' + px(44) + ';padding:' + px(8) + ' ' + px(14) + ';border:2px solid #92400e;border-radius:8px;background:transparent;color:#78350f;font:inherit;font-size:' + px(15) + ';font-weight:700;cursor:pointer;flex:0 0 auto">Fechar</button>' +
      '</div>';
    body.appendChild(b);
    /* recarga manual: mantém o marcador para não entrar em laço de recargas */
    D.getElementById('sgq-warn-reload').onclick = function () { try { storageSet(RELOAD_KEY, '1'); W.location.reload(); } catch (e) {} };
    D.getElementById('sgq-warn-close').onclick = function () { hideBanner(true); };
    doc.classList.add('sgq-desktop-warn-on');
    sizeBanner();
  }
  function sizeBanner() {
    var b = D.getElementById(BANNER_ID); if (!b) return;
    try {
      var h = Math.ceil(b.getBoundingClientRect().height || 0);
      doc.style.setProperty('--sgq-warn-h', h + 'px');
    } catch (e) {}
  }

  function bindObserver() {
    if (!D.body || typeof MutationObserver === 'undefined') return;
    /* boot()/renderLogin()/renderShell() substituem body.innerHTML: o aviso é reinserido
       (a menos que o usuário o tenha fechado com "Fechar"). */
    try {
      new MutationObserver(function () {
        if (desktopMode() && !dismissed && !D.getElementById(BANNER_ID)) showBanner();
      }).observe(D.body, { childList: true });
    } catch (e) {}
  }
  if (D.readyState === 'loading') {
    D.addEventListener('DOMContentLoaded', function () { bindObserver(); showBanner(); });
  } else { bindObserver(); showBanner(); }
  W.addEventListener('resize', function () {
    if (!desktopMode()) { hideBanner(false); doc.classList.remove('sgq-device-mobile'); return; }
    doc.classList.add('sgq-device-mobile'); showBanner(); sizeBanner();
  });

  W.SGQViewport = {
    smallDevice: smallDevice,
    desktopMode: desktopMode,
    forcedMobile: function () { return desktopMode() || doc.classList.contains('sgq-device-mobile'); },
    ensureNotice: showBanner,
    hideNotice: function () { hideBanner(false); }
  };
})();
