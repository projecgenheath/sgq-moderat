#!/usr/bin/env node
/* Testes de regressão da rolagem da página pública de validação via QR Code (v2.6.4), sem navegador:
   - O app mantém body{overflow:hidden} (a rolagem do sistema fica em #main);
   - A página pública (renderPublicQR) entra em modo rolável: html.sgq-public-root + body.sgq-public,
     com height:auto e overflow-y:visible!important (vence body{overflow:hidden}) e overflow-x:clip;
   - O aviso de "Site para computador" não cobre o topo da página pública;
   - boot(), renderLogin() e renderShell() saem do modo público (classes removidas);
   - Build: index.html e SGQ-Moderat.html idênticos e com as regras/funções. */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const read = (f) => readFileSync(join(root, f), 'utf8');

let ok = 0; const fails = [];
function test(name, fn) { try { fn(); ok++; console.log('OK  ' + name); } catch (e) { fails.push({ name, msg: e.message }); console.log('FAIL ' + name + ' — ' + (e.message || e)); } }
const has = (hay, needle, msg) => { if (!hay.includes(needle)) throw new Error((msg || 'trecho ausente') + ': ' + needle.slice(0, 100)); };
const match = (hay, re, msg) => { if (!re.test(hay)) throw new Error((msg || 'padrão ausente') + ': ' + String(re).slice(0, 100)); };
const before = (hay, a, b, msg) => { const ia = hay.indexOf(a), ib = hay.indexOf(b); if (!(ia >= 0 && ib >= 0 && ia < ib)) throw new Error(msg || ('esperava ' + a.slice(0, 40) + ' antes de ' + b.slice(0, 40))); };

const css = src('style.css');
const ui = src('ui.js');
const app = src('app.js');
const meudia = src('page_meudia.js');
const idx = read('index.html');
const bundle = read('SGQ-Moderat.html');

test('CSS: o app mantém body{overflow:hidden} (rolagem interna em #main)', () => {
  has(css, 'body{overflow:hidden}', 'regra base do app ausente');
  has(css, '#main{grid-column:2;overflow:auto;', 'rolagem do app em #main ausente');
});
test('CSS: página pública tem regra depois da regra global, com especificidade maior e !important', () => {
  const iBase = css.indexOf('body{overflow:hidden}');
  const iPub = css.indexOf('html.sgq-public-root,html.sgq-public-root body{height:auto!important;min-height:100%}');
  if (!(iBase >= 0 && iPub > iBase)) throw new Error('regra pública deveria vir depois de body{overflow:hidden}');
  has(css, 'html.sgq-public-root body{overflow-y:visible!important;overflow-x:clip!important;-webkit-overflow-scrolling:touch}');
  if (/html\.sgq-public-root body\{[^}]*overflow(-y)?\s*:\s*hidden/.test(css)) throw new Error('regra pública não pode manter overflow hidden no eixo vertical');
});
test('CSS: aviso de "site para computador" não cobre o topo da página pública', () => {
  has(css, 'html.sgq-desktop-warn-on body.sgq-public{padding-top:var(--sgq-warn-h,0px)}');
});
test('CSS: tela de login rola dentro de #login em celulares baixos (body continua overflow hidden) e não corta o topo do cartão', () => {
  has(css, '#login{height:100vh;overflow-y:auto;-webkit-overflow-scrolling:touch;place-items:start center}');
  has(css, '#login>*{margin-block:auto}');
  has(css, '#login{min-height:100vh;display:grid;place-items:center;background:linear-gradient(135deg,#0f3d3a 0%,#0f766e 100%);padding:16px}');
});
test('UI: funções de modo público adicionam/removem as classes corretas no html e no body', () => {
  function fakeDoc() {
    const mk = () => { const s = new Set(); return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c), list: () => [...s].sort() }; };
    return { documentElement: { classList: mk() }, body: { classList: mk() } };
  }
  const grab = (name) => { const m = ui.match(new RegExp('function ' + name + '\\(\\) \\{[^}]*\\}')); if (!m) throw new Error('função ' + name + ' ausente em src/ui.js'); return m[0]; };
  const document = fakeDoc();
  const api = new Function('document', grab('enterPublicQRMode') + '\n' + grab('exitPublicQRMode') + '\nreturn { enterPublicQRMode, exitPublicQRMode };')(document);
  api.enterPublicQRMode();
  if (!document.documentElement.classList.contains('sgq-public-root') || !document.body.classList.contains('sgq-public')) throw new Error('enterPublicQRMode não adicionou as classes');
  api.exitPublicQRMode();
  if (document.documentElement.classList.contains('sgq-public-root') || document.body.classList.contains('sgq-public')) throw new Error('exitPublicQRMode não removeu as classes');
});
test('UI: renderShell sai do modo público antes de montar o app', () => {
  before(ui, 'function renderShell() {', 'exitPublicQRMode();', 'renderShell sem exitPublicQRMode');
});
test('App: boot() e renderLogin() saem do modo público', () => {
  match(app, /async function boot\(\) \{\s*exitPublicQRMode\(\);/);
  match(app, /function renderLogin\(msg\) \{\s*exitPublicQRMode\(\);/);
});
test('Page Meu Dia: renderPublicQR entra no modo público antes de substituir o body', () => {
  before(meudia, 'async function renderPublicQR(token) {', 'enterPublicQRMode()', 'renderPublicQR sem enterPublicQRMode');
  before(meudia, 'enterPublicQRMode()', 'document.body.innerHTML =', 'classes públicas devem ser aplicadas antes do conteúdo');
  has(meudia, "document.documentElement.classList.add('sgq-public-root')", 'fallback sem ui.js ausente');
});
test('Build: index.html e SGQ-Moderat.html idênticos, com as regras/funções e versão v2.6.5', () => {
  if (idx !== bundle) throw new Error('index.html e SGQ-Moderat.html divergem — rode o build');
  if (statSync(join(root, 'index.html')).size !== statSync(join(root, 'SGQ-Moderat.html')).size) throw new Error('tamanhos diferentes');
  for (const k of ['sgq-public-root', 'body.sgq-public', 'enterPublicQRMode', 'exitPublicQRMode', 'overflow-y:visible!important;overflow-x:clip!important', 'v2.6.7 · ALCOA+', 'v2.6.7 · ambiente']) has(bundle, k, 'token ausente no bundle');
});
test('Documentação: README/ASSUMPTIONS/plano de testes registram a v2.6.4 e a v2.6.5', () => {
  const readme = read('README.md'), assump = read('ASSUMPTIONS.md'), plano = read('tests/plano-testes.md');
  has(readme, '3.20'); has(readme, 'v2.6.4'); has(readme, 'test_public_qr_scroll.mjs');
  has(assump, 'v2.6.4'); has(assump, 'G24'); has(assump, 'test_public_qr_scroll.mjs');
  has(plano, 'v2.6.4'); has(plano, 'test_public_qr_scroll.mjs');
});

console.log(`\n${ok} teste(s) OK, ${fails.length} falha(s).`);
if (fails.length) { for (const f of fails) console.log('  - ' + f.name + ': ' + f.msg); process.exit(1); }
