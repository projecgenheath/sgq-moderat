#!/usr/bin/env node
/* Testes de regressão do tema e da proteção de viewport (v2.6.2), sem navegador:
   - THEME.get(): sem preferência salva => CLARO mesmo com o sistema em modo escuro;
     preferência salva (dark/light) prevalece; toggle salva e alterna; storage bloqueado => claro.
   - CSS: nenhum fundo claro fixo (#fff/#f9fafb/...) fora das exceções (folha de RQ, etiqueta QR,
     caixa do QR, logo, impressão); tokens escuros completos; contraste >= 4.5:1 nos pares de
     texto/fundo do tema escuro (inputs, botões, tabelas, topbar, popovers, modais, drawers,
     calendário, login, abas, badges, alertas, avisos, cartões etc.).
   - Estilos inline críticos em JS sem fundo branco fixo / texto branco sobre --primary.
   - viewport_guard.js: padrão claro antes da pintura, detecção por screen.width, reload único com
     sessionStorage, aviso legível com Recarregar/Fechar, classe de layout móvel forçado.
   - Build: guarda no <head> antes do CSS e presente em index.html/SGQ-Moderat.html. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');

let ok = 0; const fails = [];
function test(name, fn) { try { fn(); ok++; console.log('OK  ' + name); } catch (e) { fails.push({ name, msg: e.message }); console.log('FAIL ' + name + ' — ' + (e.message || e)); } }
const has = (hay, needle, msg) => { if (!hay.includes(needle)) throw new Error((msg || 'trecho ausente') + ': ' + needle.slice(0, 90)); };
const match = (hay, re, msg) => { if (!re.test(hay)) throw new Error((msg || 'padrão ausente') + ': ' + String(re).slice(0, 90)); };
const not = (hay, needle, msg) => { if (hay.includes(needle)) throw new Error((msg || 'trecho inesperado') + ': ' + needle.slice(0, 90)); };

function lum(h) { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map((c) => c + c).join(''); const a = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) / 255).map((c) => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; }
function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function parseVars(blockText) { const out = {}; for (const m of blockText.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}]+)/gi)) out[m[1]] = m[2].trim(); return out; }

const core = src('core.js');
const css = src('style.css');
const guard = src('viewport_guard.js');
const build = src('../scripts/build.mjs');
const idx = read('index.html');

/* ---------- THEME ---------- */
function loadTheme({ saved = null, systemDark = false, throwStorage = false } = {}) {
  const m = core.match(/const THEME = \{[\s\S]*?\n\};/);
  if (!m) throw new Error('THEME não encontrado em src/core.js');
  const store = {}; if (saved != null) store.sgq_theme = saved;
  const localStorage = {
    getItem(k) { if (throwStorage) throw new Error('blocked'); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { if (throwStorage) throw new Error('blocked'); store[k] = String(v); }
  };
  const document = { documentElement: { dataset: {} } };
  const matchMedia = (q) => ({ matches: systemDark && /prefers-color-scheme:\s*dark/.test(q) });
  const THEME = new Function('localStorage', 'document', 'matchMedia', m[0] + '\nreturn THEME;')(localStorage, document, matchMedia);
  return { THEME, store, document };
}
test('THEME: sem preferência salva inicia CLARO mesmo com o sistema em modo escuro', () => {
  const t = loadTheme({ saved: null, systemDark: true });
  if (t.THEME.get() !== 'light') throw new Error('get() deveria ser light, veio ' + t.THEME.get());
  t.THEME.apply(); if (t.document.documentElement.dataset.theme !== 'light') throw new Error('data-theme não aplicado como light');
});
test('THEME: preferência salva prevalece sobre o sistema (dark continua funcionando)', () => {
  const dark = loadTheme({ saved: 'dark', systemDark: false });
  if (dark.THEME.get() !== 'dark') throw new Error('dark salvo deveria prevalecer');
  dark.THEME.apply(); if (dark.document.documentElement.dataset.theme !== 'dark') throw new Error('data-theme deveria ser dark');
  const light = loadTheme({ saved: 'light', systemDark: true });
  if (light.THEME.get() !== 'light') throw new Error('light salvo deveria prevalecer');
});
test('THEME: toggle alterna claro → escuro → claro, salva em sgq_theme e aplica data-theme', () => {
  const t = loadTheme({ saved: null, systemDark: true });
  const a = t.THEME.toggle(); if (a !== 'dark' || t.store.sgq_theme !== 'dark' || t.document.documentElement.dataset.theme !== 'dark') throw new Error('primeiro toggle deveria virar dark e salvar');
  const b = t.THEME.toggle(); if (b !== 'light' || t.store.sgq_theme !== 'light' || t.document.documentElement.dataset.theme !== 'light') throw new Error('segundo toggle deveria voltar para light e salvar');
});
test('THEME: com localStorage bloqueado não quebra e inicia claro', () => {
  const t = loadTheme({ throwStorage: true, systemDark: true });
  if (t.THEME.get() !== 'light') throw new Error('deveria ser light com storage bloqueado');
  if (t.THEME.toggle() !== 'dark') throw new Error('toggle deveria funcionar mesmo sem storage');
});
test('THEME: prefers-color-scheme não é mais usado para escolher o tema inicial', () => {
  const m = core.match(/const THEME = \{[\s\S]*?\n\};/)[0];
  not(m, 'prefers-color-scheme', 'THEME.get ainda consulta prefers-color-scheme');
  not(m, 'matchMedia', 'THEME.get ainda usa matchMedia');
});

/* ---------- CSS: tokens e contraste do tema escuro ---------- */
const darkMatch = css.match(/\[data-theme=dark\]\s*\{([^}]*)\}/);
const dark = darkMatch ? parseVars(darkMatch[1]) : {};
const lightRoot = parseVars((css.match(/:root\s*\{([^}]*)\}/) || ['', ''])[1]);
test('CSS: bloco [data-theme=dark] define os tokens de superfície, texto, acento e "on-solid"', () => {
  for (const k of ['--bg', '--card', '--line', '--line-2', '--gray-l', '--ink', '--ink-2', '--ink-3', '--ink-4', '--primary', '--primary-d', '--primary-l', '--primary-ll', '--green', '--green-l', '--amber', '--amber-l', '--red', '--red-l', '--blue', '--blue-l', '--purple', '--purple-l', '--on-solid', '--hover', '--locked-bg', '--warn-bg', '--warn-ink', '--warn-line']) {
    if (!dark[k]) throw new Error('token ausente no dark: ' + k);
  }
  if (dark['--on-solid'] === lightRoot['--on-solid']) throw new Error('--on-solid deve mudar no dark (texto escuro sobre acento claro)');
  if (dark['--on-solid'] === '#ffffff' || dark['--on-solid'] === '#fff') throw new Error('--on-solid branco no dark');
});
test('CSS dark: contraste >= 4.5:1 nos textos sobre cards, fundo, tabelas, inputs, botões, badges, alertas e avisos', () => {
  const pairs = [
    ['--ink', '--card'], ['--ink', '--bg'], ['--ink', '--hover'], ['--ink', '--gray-l'],
    ['--ink-2', '--card'], ['--ink-2', '--bg'], ['--ink-2', '--gray-l'], ['--ink-2', '--hover'],
    ['--ink-3', '--card'], ['--ink-3', '--bg'], ['--ink-3', '--gray-l'], ['--ink-3', '--hover'],
    ['--ink-4', '--card'], ['--ink-4', '--gray-l'], ['--ink-4', '--hover'], ['--ink-4', '--bg'],
    ['--primary', '--card'], ['--primary', '--bg'], ['--primary', '--gray-l'], ['--primary', '--hover'],
    ['--primary-d', '--primary-l'], ['--primary-d', '--primary-ll'],
    ['--green', '--green-l'], ['--amber', '--amber-l'], ['--red', '--red-l'], ['--blue', '--blue-l'], ['--purple', '--purple-l'],
    ['--on-solid', '--primary'], ['--on-solid', '--primary-d'], ['--on-solid', '--green'], ['--on-solid', '--red'],
    ['--warn-ink', '--warn-bg']
  ];
  const bad = [];
  for (const [fg, bg] of pairs) {
    if (!dark[fg] || !dark[bg]) { bad.push(`${fg}/${bg} sem token`); continue; }
    const c = contrast(dark[fg], dark[bg]);
    if (c < 4.5) bad.push(`${fg} (${dark[fg]}) sobre ${bg} (${dark[bg]}) = ${c.toFixed(2)}:1`);
  }
  if (bad.length) throw new Error('contraste insuficiente: ' + bad.join(' | '));
});
test('CSS dark: sidebar (sempre verde-escura) e hero do login mantêm contraste >= 4.5:1', () => {
  const pairs = [['#d6e8e6', '#0f3d3a'], ['#ffffff', '#0f766e'], ['#9fbdb9', '#0f3d3a'], ['#ffffff', '#0f3d3a'], ['#cfe3e0', '#0f3d3a'], ['#ffffff', '#92400e'], ['#78350f', '#fef3c7']];
  const bad = pairs.filter(([a, b]) => contrast(a, b) < 4.5).map(([a, b]) => `${a}/${b}=${contrast(a, b).toFixed(2)}`);
  if (bad.length) throw new Error('contraste insuficiente: ' + bad.join(', '));
});
test('CSS dark: regras específicas de contraste para botões sólidos, badges, alertas e bolha do assistente', () => {
  has(css, '.btn.primary{background:var(--primary);border-color:var(--primary);color:var(--on-solid)}');
  has(css, '.btn.danger{background:var(--red);border-color:var(--red);color:var(--on-solid)}');
  has(css, '.btn.success{background:var(--green);border-color:var(--green);color:var(--on-solid)}');
  has(css, '[data-theme=dark] .btn.danger:hover{background:#dc2626;color:var(--on-solid)}');
  has(css, '.bell .count{position:absolute;top:2px;right:2px;background:var(--red);color:var(--on-solid)');
  for (const a of ['ok', 'warn', 'err', 'info']) has(css, `[data-theme=dark] .alert.${a}{color:var(--${a === 'ok' ? 'green' : a === 'warn' ? 'amber' : a === 'err' ? 'red' : 'blue'});border-color:`, 'alerta dark sem cor de texto tokenizada: ' + a);
  for (const a of ['green', 'amber', 'red', 'blue', 'purple', 'teal']) has(css, `[data-theme=dark] .badge.${a}{border-color:`, 'borda de badge dark ausente: ' + a);
  has(css, '.alert.ok{background:var(--green-l);color:#14532d;border:1px solid #bbf7d0}');
  has(css, '.asst-msg.user .asst-bubble{background:var(--primary);color:var(--on-solid)');
  has(css, '[data-theme=dark] .asst-msg.user .asst-bubble{color:var(--on-solid)}');
  has(css, '[data-theme=dark] .asst-msg.user .asst-bubble code{background:rgba(0,0,0,.16);color:var(--on-solid)}');
});
test('CSS dark: superfícies usam tokens (inputs, botões, tabelas, topbar, popover, modal, drawer, calendário, login, mobile-bar)', () => {
  const expected = [
    ['botão', /\.btn\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['inputs/select/textarea', /select,textarea\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['placeholder', /input::placeholder,textarea::placeholder\{color:var\(--ink-3\);opacity:1\}/],
    ['option', /select option\{background:var\(--card\);color:var\(--ink\)\}/],
    ['tbl-wrap', /\.tbl-wrap\{overflow:auto;border:1px solid var\(--line\);border-radius:8px;background:var\(--card\)\}/],
    ['tbl th', /\.tbl th\{position:sticky;top:0;background:var\(--gray-l\)/],
    ['tbl hover', /\.tbl tr:hover td\{background:var\(--hover\)\}/],
    ['tbl tfoot', /\.tbl tfoot td\{background:var\(--gray-l\);font-weight:600\}/],
    ['pager', /\.pager button\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['topbar', /#topbar\{[^}]*background:var\(--card\)/],
    ['searchbox kbd', /#searchbox kbd\{[^}]*background:var\(--card\)/],
    ['popover', /\.popover\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['action-list', /\.action-list \.act\{[^}]*background:var\(--card\)/],
    ['step', /\.step\{[^}]*background:var\(--card\)/],
    ['split pane', /\.split \.pane\{background:var\(--card\)/],
    ['pane-head', /\.pane-head\{[^}]*background:var\(--card\)/],
    ['item-card', /\.item-card\{[^}]*background:var\(--card\)/],
    ['modal', /\.modal\{background:var\(--card\);color:var\(--ink\)/],
    ['drawer', /\.drawer\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['comment', /\.comment\{[^}]*background:var\(--gray-l\)\}/],
    ['drop', /\.drop\{[^}]*background:var\(--bg\)/],
    ['file-row', /\.file-row\{[^}]*background:var\(--card\)/],
    ['search palette', /\.search-palette \.box\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['kb-card', /\.kb-card\{[^}]*background:var\(--card\)/],
    ['calendar ch', /\.calendar \.ch\{background:var\(--gray-l\)/],
    ['calendar cd', /\.calendar \.cd\{background:var\(--card\)/],
    ['calendar other', /\.calendar \.cd\.other\{background:var\(--gray-l\)/],
    ['list-group', /\.list-group \.li\{[^}]*background:var\(--card\)/],
    ['login-card', /\.login-card\{background:var\(--card\);color:var\(--ink\)/],
    ['profile-pick', /\.profile-pick button\{[^}]*background:var\(--card\);color:var\(--ink\)/],
    ['mobile-bar', /#mobile-bar\{[^}]*background:var\(--card\)/]
  ];
  const bad = expected.filter(([, re]) => !re.test(css)).map(([n]) => n);
  if (bad.length) throw new Error('sem token: ' + bad.join(', '));
});
test('CSS: nenhum fundo claro fixo (#fff, #f9fafb, #fafafa, #fafcfb, #f3f4f6, #fffbeb, white) fora das exceções', () => {
  const allowed = [
    /^\.form-sheet\{background:#fff/,           // folha de RQ (papel branco)
    /^\.qr-label\{.*background:#fff/,           // etiqueta QR
    /^\.mf-qr-box\{.*background:#fff/,          // caixa do QR (só imagem)
    /^\[data-theme=dark\] \.mf-qr-box\{background:#fff\}/,
    /^\[data-theme=dark\] \.form-sheet,\[data-theme=dark\] \.qr-label\{/,
    /^#sidebar \.brand \.logo\{.*background:#fff/, // logo no menu verde
    /^\.logo-big\{.*background:#fff/,           // logo no hero do login
    /^body,#app\{.*background:#fff\}/,          // impressão
    /^background:#fff;color:#1f2937;border-color:var\(--line\);$/ // corpo do bloco de remapeamento .form-sheet/.qr-label
  ];
  const lines = css.split('\n'); const offending = []; let inPrint = false; let depth = 0;
  lines.forEach((raw, i) => {
    const ln = raw.trim();
    if (/^@media print\{/.test(ln)) inPrint = true;
    if (inPrint) { depth += (ln.match(/\{/g) || []).length - (ln.match(/\}/g) || []).length; if (depth <= 0) { inPrint = false; depth = 0; } }
    if (!/background(?:-color)?:\s*(#fff(?:fff)?|#f9fafb|#f3f4f6|#fafafa|#fafcfb|#fffbeb|white)\b/i.test(ln)) return;
    if (inPrint) return;
    if (allowed.some((re) => re.test(ln))) return;
    offending.push(`L${i + 1}: ${ln.slice(0, 90)}`);
  });
  if (offending.length) throw new Error('fundos claros fixos encontrados: ' + offending.join(' | '));
});
test('CSS dark: exceções "papel branco" (folha de RQ e etiqueta QR) remapeiam tokens para o tema claro e mantêm texto escuro', () => {
  const m = css.match(/\[data-theme=dark\] \.form-sheet,\[data-theme=dark\] \.qr-label\{([^}]*)\}/);
  if (!m) throw new Error('bloco de remapeamento ausente');
  const v = parseVars(m[1]);
  if (v['--ink'] !== '#1f2937') throw new Error('--ink da folha deveria ser #1f2937');
  if (v['--card'] !== '#ffffff' || v['--gray-l'] !== '#f3f4f6') throw new Error('tokens de superfície da folha deveriam ser claros');
  if (contrast(v['--ink'], '#ffffff') < 4.5) throw new Error('texto escuro sobre papel branco com contraste insuficiente');
  if (contrast(v['--ink-3'], '#ffffff') < 4.5) throw new Error('texto secundário sobre papel branco com contraste insuficiente');
  has(m[1], 'background:#fff;color:#1f2937');
  has(css, '[data-theme=dark] .qr-label{border-color:#1f2937}');
  has(css, '[data-theme=dark] .form-sheet .locked:after{background:rgba(255,255,255,.86);color:#374151}');
});
test('CSS dark: variáveis de alerta/armazenamento e overlay de bloqueio têm contraste no escuro', () => {
  has(css, '#storage-warn{position:fixed;top:var(--topbar-h);left:0;right:0;z-index:59;padding:10px 16px;background:var(--warn-bg);color:var(--warn-ink);border-bottom:2px solid var(--warn-line)');
  if (contrast(dark['--warn-ink'], dark['--warn-bg']) < 4.5) throw new Error('aviso de armazenamento sem contraste no dark');
  has(css, '.locked:after{content:"🔒 Registro assinado — bloqueado contra edição";position:absolute;inset:0;background:var(--locked-bg)');
});
test('JS inline: sem fundo branco fixo na revisão da ingestão nem alerta âmbar claro fixo', () => {
  const ing = src('page_ingestao.js');
  not(ing, 'background:#fff', 'fundo branco inline restante em page_ingestao.js');
  not(ing, 'background:#fffbeb', 'fundo âmbar claro inline restante em page_ingestao.js');
  has(ing, 'position:sticky;top:0;background:var(--card)');
  has(ing, 'class="card tight mt16 alert warn"');
});
test('JS inline: cartões com fundo --primary usam --on-solid (texto escuro no dark) e sparkline usa token', () => {
  const meudia = src('page_meudia.js');
  not(meudia, 'background:var(--primary);color:#fff', 'cartão com texto branco fixo sobre --primary');
  not(meudia, 'style="color:#fff', 'título branco fixo em cartão --primary');
  has(meudia, 'background:var(--primary);color:var(--on-solid)');
  has(meudia, 'color:var(--on-solid);margin:0');
  has(meudia, 'color:var(--on-solid);margin:2px 0');
  const kpi = src('page_kpis_dossie.js');
  not(kpi, 'stroke="#0f766e"'); not(kpi, 'fill="#0f766e"');
  has(kpi, 'stroke="var(--primary)"');
});
test('CSS: media queries móveis incluem (max-device-width) e fallback html.sgq-device-mobile cobre drawer/cards', () => {
  for (const w of ['1240', '960', '900', '760', '720', '640', '520', '360', '1100']) has(css, `(max-width:${w}px), (max-device-width:${w}px){`, 'media query sem max-device-width: ' + w);
  match(css, /@media \(max-width:1380px\), \(max-device-width:1380px\)\{\.rdc-filters\{/);
  for (const k of ['html.sgq-device-mobile #app{grid-template-columns:minmax(0,1fr)}', 'html.sgq-device-mobile #sidebar{position:fixed', 'html.sgq-device-mobile #mobile-bar{display:grid', 'html.sgq-device-mobile .grid2,html.sgq-device-mobile .grid3,html.sgq-device-mobile .grid4{grid-template-columns:1fr}', 'html.sgq-device-mobile .login-card{grid-template-columns:1fr}', 'html.sgq-desktop-warn-on #app{height:calc(100vh - var(--sgq-warn-h,0px))']) has(css, k);
  has(css, 'html.sgq-device-mobile .popover{position:fixed');
  // impressão: tokens claros forçados mesmo no tema escuro
  const printBlock = css.slice(css.lastIndexOf('@media print{'));
  has(printBlock, ':root,[data-theme=dark]{color-scheme:light;--primary:#0f766e;');
  has(printBlock, '--ink:#1f2937;--ink-2:#374151;');
  has(printBlock, '--bg:#ffffff;--card:#ffffff;');
  has(printBlock, '#sgq-desktop-warn{display:none!important}');
});
test('CSS: media query combinada de 3 colunas (760–900 px) não é afetada pelo modo forçado', () => {
  has(css, '@media (max-width:900px) and (min-width:760px){.grid3,.grid4{grid-template-columns:repeat(3,1fr)}}');
});

/* ---------- viewport_guard.js ---------- */
test('Viewport guard: aplica tema salvo/claro antes da pintura e nunca usa prefers-color-scheme', () => {
  has(guard, "saved = W.localStorage.getItem('sgq_theme')");
  has(guard, "doc.dataset.theme = saved === 'dark' ? 'dark' : 'light'");
  not(guard, 'prefers-color-scheme');
});
test('Viewport guard: detecta aparelho pequeno com viewport > 900, reforça meta viewport e recarrega só uma vez', () => {
  has(guard, 'function smallDevice()');
  has(guard, 'sw <= 900');
  has(guard, 'function desktopMode() { return smallDevice() && innerW() > 900; }');
  has(guard, "var RELOAD_KEY = 'sgq_viewport_reload'");
  has(guard, 'meta[name="viewport"]');
  has(guard, "m.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover')");
  has(guard, "else if (storageGet(RELOAD_KEY) !== '1')");
  has(guard, 'storageSet(RELOAD_KEY, \'1\')');
  has(guard, 'W.location.reload()');
  has(guard, "if (!forced) storageDel(RELOAD_KEY)");
  has(guard, "doc.classList.add('sgq-device-mobile')");
});
test('Viewport guard: aviso legível (role=alert), proporcional à escala, com Recarregar e Fechar', () => {
  has(guard, "Seu navegador está abrindo o SGQ como site para computador.");
  has(guard, "Desative <b>Site para computador / Desktop site</b> no menu do navegador");
  has(guard, 'b.setAttribute(\'role\', \'alert\')');
  has(guard, 'b.setAttribute(\'aria-live\', \'assertive\')');
  has(guard, "id=\"sgq-warn-reload\"");
  has(guard, "id=\"sgq-warn-close\" aria-label=\"Fechar aviso\"");
  has(guard, "font-size:' + px(16) + '");
  has(guard, 'var scale = Math.max(1, Math.min(4, innerW() / Math.max(320, Number(W.screen && W.screen.width) || 390)))');
  has(guard, 'new MutationObserver');
  has(guard, 'W.SGQViewport = {');
});
test('Build: guarda embutida no <head> antes do CSS e presente no bundle publicado', () => {
  has(build, "const guard = readFileSync(join(src, 'viewport_guard.js'), 'utf8');");
  const iGuard = build.indexOf('${guard}'); const iStyle = build.indexOf('<style>'); const iCss = build.indexOf('${css}');
  if (!(iGuard > 0 && iStyle > iGuard && iCss > iStyle)) throw new Error('guarda deveria estar antes de <style> no template do build');
  has(idx, 'SGQViewport');
  has(idx, 'sgq-device-mobile');
  has(idx, 'Seu navegador está abrindo o SGQ como site para computador.');
  const iIdxGuard = idx.indexOf('var RELOAD_KEY');
  const iIdxStyle = idx.indexOf('<style>');
  if (!(iIdxGuard > 0 && iIdxStyle > iIdxGuard)) throw new Error('guarda deveria estar antes do <style> em index.html');
  has(idx, 'v2.6.2 · ALCOA+'); has(idx, 'v2.6.2 · ambiente');
});

console.log(`\n${ok} teste(s) OK, ${fails.length} falha(s).`);
if (fails.length) { for (const f of fails) console.log('  - ' + f.name + ': ' + f.msg); process.exit(1); }
