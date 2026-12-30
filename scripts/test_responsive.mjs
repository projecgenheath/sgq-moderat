#!/usr/bin/env node
/* Testes estáticos da responsividade global e do fluxo de volumes (v2.6.0), sem navegador:
   - CSS: grid sem estouro em larguras intermediárias, sticky restrito à matriz, drawer/backdrop,
     alvos de toque ≥44 px em ≤900 px, topbar compacta em ≤640 px, grids/filtros/modais/calendário;
   - UI: shell com backdrop, busca acessível por teclado, envoltório automático de tabelas .tbl;
   - Fluxo de matérias-primas: classes mf-* usadas pela página e pela auditoria;
   - Correções de regressão: carga de demonstração (loadDemo) e NC legada sem CAPA;
   - Build: index.html e SGQ-Moderat.html idênticos e com os tokens da versão v2.6.0;
   - Documentação: README/ASSUMPTIONS/plano de testes citam a versão e o fluxo.
   A verificação visual real (overflow/sobreposição/alvos em 360–1440 px) é feita no harness de
   auditoria em Chrome; os testes Playwright em Python não rodam neste ambiente sem Python/Playwright. */
import { readFileSync, statSync } from 'node:fs';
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
/* extrai o bloco { ... } de uma regra @media (balanceando chaves) */
const block = (txt, head) => { const i = txt.indexOf(head); if (i < 0) throw new Error('bloco ausente: ' + head); let j = txt.indexOf('{', i), depth = 0; for (let k = j; k < txt.length; k++) { if (txt[k] === '{') depth++; else if (txt[k] === '}') { depth--; if (depth === 0) return txt.slice(j + 1, k); } } throw new Error('bloco não fechado: ' + head); };

const css = src('style.css');
const ui = src('ui.js');
const app = src('app.js');
const seed = src('seed.js');
const nc = src('page_nc.js');
const eq = src('page_equip.js');
const agenda = src('page_agenda.js');
const pm = src('page_materiais.js');
const mf = src('material_flow.js');
const producao = src('page_producao.js');
const build = src('../scripts/build.mjs');

test('CSS: #app usa minmax(0,1fr) e sidebar recolhida também (sem estouro em 901–1280 px)', () => {
  has(css, '#app{display:grid;grid-template-columns:var(--sidebar-w) minmax(0,1fr);grid-template-rows:var(--topbar-h) 1fr;height:100vh}');
  has(css, '#app.sidebar-collapsed{grid-template-columns:60px minmax(0,1fr)}');
});
test('CSS: listas de definição (.kv) não estouram com tokens longos', () => {
  has(css, '.kv{display:grid;grid-template-columns:minmax(120px,170px) minmax(0,1fr)');
  match(css, /\.kv dd\{[^}]*min-width:0[^}]*overflow-wrap:anywhere/);
});
test('CSS: sticky da primeira coluna só em .tbl.sticky-first (FMEA e demais tabelas não fixam coluna)', () => {
  has(css, '.tbl.sticky-first th:first-child,.tbl.sticky-first td:first-child{position:sticky;left:0');
  match(css, /\[data-theme=dark\] \.tbl\.sticky-first td:first-child\{background:var\(--card\)\}/);
  if (/(^|[\s,}])\.tbl\s+(th|td):first-child\{[^}]*position:sticky/.test(css)) throw new Error('regra sticky global para primeira coluna de .tbl');
  if (/\.tbl td:first-child\{[^}]*position:sticky/.test(css)) throw new Error('td:first-child sticky sem .sticky-first');
});
test('CSS: topbar compacta em larguras intermediárias (≤1240 px some QR/Novo; ≤960 px some ws/env)', () => {
  const b1240 = block(css, '@media (max-width:1240px), (max-device-width:1240px){');
  has(b1240, '#topbar .btn.primary.hide-m,#topbar #btn-qr.hide-m{display:none}');
  has(b1240, '#topbar .ws small{display:none}');
  has(b1240, '#searchbox{flex:1 1 160px;min-width:0}');
  const b960 = block(css, '@media (max-width:960px), (max-device-width:960px){');
  has(b960, '#topbar .ws,#topbar .env-tag{display:none}');
  if (/max-width:960px\)\s*and\s*\(min-width:901px\)/.test(css)) throw new Error('regra presa a min-width:901px (falha em 900.x px)');
});
test('CSS ≤900 px: drawer com backdrop clicável e z-index acima do conteúdo', () => {
  has(css, '#sidebar-backdrop{display:none}');
  has(css, '#sidebar-backdrop{position:fixed;inset:0;background:rgba(17,24,39,.5);z-index:75');
  has(css, '#sidebar.open + #sidebar-backdrop{display:block}');
  has(css, '#sidebar nav a{min-height:44px;padding:11px 10px}');
  has(css, '#sidebar .close-side{width:44px;height:44px}');
  has(css, '#mobile-bar a{min-height:56px}');
});
test('CSS ≤900 px: alvos de toque ≥44 px vencem a especificidade das regras base (!important)', () => {
  has(css, '.btn{min-height:44px!important}');
  has(css, '.btn.sm{min-height:44px!important;padding:8px 12px}');
  has(css, '.btn.xs{min-height:44px!important;min-width:44px;padding:6px 10px}');
  has(css, 'button:not(.btn){min-height:44px!important}');
  has(css, '.tabs button{min-height:44px!important;padding:10px 12px}');
  has(css, '.pager button{min-height:44px!important;min-width:44px;padding:6px 12px}');
  has(css, '.asst-chip{min-height:44px!important}');
  has(css, '.m-foot .btn{min-height:46px!important}');
  match(css, /select,input:not\(\[type=checkbox\]\):not\(\[type=radio\]\):not\(\[type=submit\]\):not\(\[type=button\]\),textarea\{min-height:44px!important\}/);
  has(css, '.icon-btn{width:44px;height:44px;min-width:44px}');
});
test('CSS ≤760 px: ficha do volume em uma coluna e QR menor', () => {
  match(css, /@media \(max-width:760px\), \(max-device-width:760px\)\{\s*\.mf-ficha\{grid-template-columns:1fr\}/);
  has(css, '.mf-qr-box svg{max-width:200px;max-height:200px}');
});
test('CSS ≤640 px: busca vira botão 44×44, cards 2 col, ações full-width, filtros RDC e calendário rolável', () => {
  has(css, '#topbar .icon-btn{width:44px;height:44px;flex:0 0 auto}');
  match(css, /#searchbox\{flex:0 0 44px;width:44px;min-width:44px;height:44px;margin-left:auto/);
  match(css, /#searchbox input\{position:absolute;width:1px;height:1px;min-height:0!important/);
  has(css, '.mf-filters{grid-template-columns:1fr}');
  has(css, '.mf-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}');
  has(css, '.mf-actions .btn{min-height:48px!important}');
  has(css, '.tbl-tools input[type=text]{flex:1 1 100%;max-width:none}');
  has(css, '.rdc-filters>*{min-width:0;width:100%!important;max-width:100%!important}');
  has(css, '.rdc-links-lbl{min-width:0;flex:1 1 100%}');
  has(css, '.calendar{min-width:600px}');
  has(css, '.popover{position:fixed;left:8px;right:0!important;top:52px!important;width:auto;max-width:none;max-height:70vh}');
  match(css, /#toasts\{left:8px;right:8px;bottom:calc\(72px \+ env\(safe-area-inset-bottom\)\);max-width:none\}/);
  has(css, '.modal .m-body{padding:12px}');
  has(css, '.modal .m-foot{padding:10px 14px}');
});
test('CSS ≤360 px: cards em 1 coluna e tag de ambiente oculta', () => {
  match(css, /@media \(max-width:360px\), \(max-device-width:360px\)\{\s*\.mf-stats\{grid-template-columns:1fr\}\s*#topbar \.env-tag\{display:none\}\s*\}/);
});
test('CSS base v2.6.0: componentes mf-* e rolagem interna (abas, tabelas, calendário, popover)', () => {
  has(css, 'v2.6.0 — Recebimento de matéria-prima por caixas/volumes');
  has(css, '.tabs{overflow-x:auto;overflow-y:hidden');
  has(css, '.tbl-wrap{overflow:auto;max-width:100%');
  has(css, '.cal-wrap{overflow-x:auto;max-width:100%');
  has(css, '.dt-colmenu{max-width:calc(100vw - 32px);max-height:60vh;overflow:auto}');
  has(css, '.mf-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:10px}');
  has(css, '.mf-filters{display:grid;grid-template-columns:minmax(220px,2.2fr) repeat(4,minmax(130px,1fr));gap:8px;align-items:end}');
  has(css, '.mf-check-list{display:flex;flex-direction:column;gap:6px;max-height:min(46vh,380px);overflow:auto');
  has(css, '.mf-check{margin:0;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);align-items:flex-start;gap:10px;min-height:44px;white-space:normal}');
  has(css, '.mf-ficha{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:14px;align-items:start;margin-bottom:6px}');
  has(css, '.mf-qr-box{display:flex;align-items:center;justify-content:center;background:#fff;padding:10px;border:1px solid var(--line);border-radius:10px;width:100%;max-width:240px;margin:0 auto}');
  has(css, '.mf-qr-box svg{display:block;width:100%;height:auto;max-width:220px}');
  has(css, '.mf-actions{display:flex;flex-direction:column;gap:8px;width:100%;margin-top:6px}');
  has(css, '.mf-actions .btn{width:100%;white-space:normal;text-align:center}');
  const b1100 = block(css, '@media (max-width:1100px), (max-device-width:1100px){');
  has(b1100, '.mf-filters{grid-template-columns:repeat(2,minmax(0,1fr))}');
  has(b1100, '.mf-filters .fld:first-child{grid-column:1/-1}');
  match(css, /max-width:1380px\), \(max-device-width:1380px\)\{\.rdc-filters\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
});
test('UI: shell tem backdrop após a sidebar e fecha drawer por backdrop, botão, link e Escape', () => {
  has(ui, 'id="sidebar-backdrop"');
  match(ui, /<\/aside>\s*<div id="sidebar-backdrop"/);
  has(ui, "const closeSide = () =>");
  has(ui, "document.getElementById('close-side').onclick = closeSide;");
  has(ui, "if (sbBack) sbBack.onclick = closeSide;");
  has(ui, "sbEl.querySelectorAll('nav a').forEach((a) => a.addEventListener('click', closeSide));");
  has(ui, "document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSide(); })");
});
test('UI: #searchbox é botão acessível por teclado (role, tabindex, Enter/Espaço) e input fica fora da tabulação', () => {
  has(ui, 'id="searchbox" role="button" tabindex="0" aria-label="Busca global"');
  has(ui, 'tabindex="-1"');
  match(ui, /e\.key === 'Enter' \|\| e\.key === ' '\)\s*\{\s*e\.preventDefault\(\);\s*openSearch\(\)/);
});
test('UI: tabelas .tbl fora de .tbl-wrap são envolvidas automaticamente (MutationObserver) e menu de colunas tem classe própria', () => {
  has(ui, 'function wrapBareTables');
  has(ui, 'function ensureTableWrapObserver');
  has(ui, 'new MutationObserver');
  has(ui, ".tbl-wrap");
  has(ui, "table.tbl");
  has(ui, 'class="card tight dt-colmenu"');
});
test('UI/App: versão vigente (v2.6.6) no rodapé da sidebar e na barra de ambiente', () => {
  has(ui, 'v2.6.6 · ALCOA+');
  has(app, 'v2.6.6 · ambiente');
});
test('Agenda: calendário mensal dentro de .cal-wrap (rolagem horizontal em 360 px)', () => {
  has(agenda, 'class="cal-wrap"');
  has(agenda, '</div></div>');
});
test('Equipamentos: somente a matriz de equipamentos usa tbl matrix sticky-first', () => {
  has(eq, 'class="tbl matrix sticky-first" id="mx"');
  const count = (eq.match(/sticky-first/g) || []).length;
  if (count !== 1) throw new Error('sticky-first deve aparecer 1x em page_equip.js; apareceu ' + count);
});
test('Matérias-primas (UI): classes e componentes usados pela ficha, abas, aprovação em lote e rastreabilidade', () => {
  for (const k of ['mf-stats', 'mf-filters', 'mf-bulk', 'mf-check-list', 'mf-check', 'mf-ficha', 'mf-qr-card', 'mf-qr-box', 'mf-qr-code', 'mf-actions', 'mf-preview']) has(pm, k);
  for (const k of ['data-fstatus', 'data-vsel', 'data-vact="approve-sel"', 'data-vact="print"', 'data-vact="reject"', 'data-vact="reopen"', 'mf-approve-note', 'mf-reject-note', 'mf-sel-count', 'trace-q', 'trace-go', 'trace-out', '#/volumes/', 'volumeLabelsPDF', 'receiptForm', 'traceUI', 'Routes.volumes', 'Routes.volume_detalhe', 'MODERAT-SGQ|MP|']) has(pm, k);
  has(pm, "approveVolumeUI");
  has(pm, "rejectVolumeUI");
  has(pm, "reopenVolumeUI");
});
test('Produção/DHR: abas lotes/insumos/rastreio, modal de vínculo em .tbl-wrap e estorno por volume', () => {
  has(producao, 'id="ptabs"');
  has(producao, 'Insumos e volumes (FEFO)');
  has(producao, 'Rastreabilidade / recall');
  has(producao, 'data-rm=');
  has(producao, 'Estornar');
  has(producao, 'Vincular volume de matéria-prima ao lote');
  has(producao, 'blockedHint');
  for (const k of ['trace-inline-q', 'trace-inline-go', 'trace-inline-out', 'traceResultHTML']) has(producao, k);
  match(producao, /<details class="mt8"><summary class="hint">\$\{blocked\.length\} volume\(s\) bloqueado\(s\)/);
});
test('Domínio: códigos por volume, sequência por ano, QR único e migração de input_lots legados', () => {
  has(mf, 'MP-');
  has(mf, "mp_' + year");
  has(mf, 'mrec-leg-');
  has(mf, 'mvol-leg-');
  has(mf, 'material_receipts');
  has(mf, 'material_volumes');
  has(mf, 'material_volume_events');
  has(mf, "status: 'approved'");
  has(mf, 'legacy_input_lot_id: lot.id, migrated: true');
  has(mf, 'MV[A-F0-9]{18}');
});
test('Regressão: loadDemo não marca job.status="approved" antes de activateJob (carga de demonstração conclui)', () => {
  if (/job\.status\s*=\s*'approved'/.test(seed)) throw new Error('atribuição prematura job.status=\'approved\' reapareceu em seed.js');
  if (/upload\.upload_status\s*=\s*'approved'/.test(seed)) throw new Error('atribuição prematura upload.upload_status=\'approved\' reapareceu em seed.js');
  has(seed, 'await activateJob(');
  has(seed, "NC-001/2026");
  has(seed, "CAPA-");
});
test('Regressão: NC sem CAPA abre em modo somente-leitura e cria CAPA sob demanda ao adicionar/concluir ação', () => {
  has(nc, 'const ensureCapa = () => { if (!capa) { capa = { id: uid(), nc_id: nc.id, code: \'CAPA-\' + seq(\'capa\')');
  has(nc, "if (!capa) capa = { id: null, nc_id: nc.id, code: '—'");
  match(nc, /#add-act'\); if \(aa\) aa\.onclick = async \(\) => \{[^}]*Informe o quê e quem/);
  has(nc, 'ensureCapa().actions.push');
  has(nc, 'ensureCapa(); const a = capa.actions[+x.dataset.done]');
});
test('Build: ORDER inclui material_flow.js após domain.js e page_materiais.js após fornecedores/treinamentos', () => {
  const iOrder = build.indexOf('const ORDER = [');
  if (iOrder < 0) throw new Error('ORDER ausente em scripts/build.mjs');
  const orderBlock = build.slice(iOrder, build.indexOf('];', iOrder));
  const names = [...orderBlock.matchAll(/'([^']+\.js)'/g)].map((m) => m[1]);
  if (!names.includes('material_flow.js')) throw new Error('material_flow.js ausente no ORDER');
  if (!names.includes('page_materiais.js')) throw new Error('page_materiais.js ausente no ORDER');
  if (!(names.indexOf('material_flow.js') > names.indexOf('domain.js'))) throw new Error('material_flow.js deve vir depois de domain.js');
  if (!(names.indexOf('page_materiais.js') > names.indexOf('page_fornecedores_treinamentos.js'))) throw new Error('page_materiais.js deve vir depois de page_fornecedores_treinamentos.js');
});
test('Build: index.html e SGQ-Moderat.html idênticos, >1 MB e com tokens v2.6.0/v2.6.1/v2.6.2/v2.6.3/v2.6.4 (CSS, volumes, drawer, sticky-first, resultado de rotina, guarda de viewport, filtro de situação, QR público rolável)', () => {
  const idx = read('index.html'); const main = read('SGQ-Moderat.html');
  if (idx !== main) throw new Error('index.html e SGQ-Moderat.html divergem — rode scripts/build.mjs e scripts/build.mjs index.html');
  if (idx.length < 1000000) throw new Error('bundle pequeno demais: ' + idx.length);
  for (const k of ['v2.6.6 · ALCOA+', 'v2.6.6 · ambiente', 'sgq-public-root', 'enterPublicQRMode', 'exitPublicQRMode', 'AGENDA_SITUATIONS', 'Abertas (pendentes e atrasadas)', 'sidebar-backdrop', '@media (max-width:1240px), (max-device-width:1240px)', 'minmax(120px,170px)', '.icon-btn{width:44px;height:44px;min-width:44px}', 'tbl matrix sticky-first', 'wrapBareTables', 'material_volumes', 'material_volume_events', 'mf-stats', 'mf-check-list', 'const ensureCapa', 'MODERAT-SGQ|MP|', 'exec-result-card', 'res-opt', 'ROUTINE_RESULT', 'skipExecution', 'sign_routine', 'SGQViewport', 'sgq-device-mobile']) has(idx, k, 'token ausente no bundle');
  if (statSync(join(root, 'index.html')).size !== statSync(join(root, 'SGQ-Moderat.html')).size) throw new Error('tamanhos diferentes');
});
test('Documentação: README, ASSUMPTIONS e plano de testes registram v2.6.0, volumes/QR e responsividade', () => {
  const readme = read('README.md'); const assump = read('ASSUMPTIONS.md'); const plano = read('tests/plano-testes.md');
  for (const [name, txt] of [['README.md', readme], ['ASSUMPTIONS.md', assump], ['tests/plano-testes.md', plano]]) {
    has(txt, '2.6.0', name + ' sem versão 2.6.0');
  }
  has(readme, 'volumes', 'README sem fluxo de volumes');
  has(readme, 'responsividade', 'README sem responsividade');
  has(assump, 'MaterialFlow', 'ASSUMPTIONS sem MaterialFlow');
  has(assump, 'test_responsive.mjs', 'ASSUMPTIONS sem teste de responsividade');
  has(plano, 'test_responsive.mjs', 'plano de testes sem test_responsive.mjs');
  has(plano, 'test_material_flow.mjs', 'plano de testes sem test_material_flow.mjs');
});

console.log(`\n${ok} teste(s) OK, ${fails.length} falha(s).`);
if (fails.length) { for (const f of fails) console.log('  - ' + f.name + ': ' + f.msg); process.exit(1); }
