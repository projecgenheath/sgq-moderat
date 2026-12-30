/* Testes de layout do gerador de PDF (src/pdf.js), sem navegador:
   - cabeçalhos de tabela quebram linha dentro da própria coluna (sem invadir a vizinha);
   - parágrafos longos que quebram de página continuam sendo desenhados dentro da página;
   - bloco de assinatura pendente não sobrepõe cargo e "pendente de assinatura";
   - marca d'água é desenhada atrás do conteúdo, clara e dentro dos limites da página;
   - cabeçalho oficial encurta título longo para não colidir com a revisão. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pdfSrc = readFileSync(join(root, 'src', 'pdf.js'), 'utf8');
const COMPANY = { name: 'Moderat Confecções Ltda.', afe: '8.17664-2', rt: { name: 'Alisson de Santana Siqueira', registry: 'CRBM3-23578' } };
const api = new Function('COMPANY', 'spDateTime', 'nowUTC', 'qrcode', 'downloadBlob', 'audit', 'signatureFor', 'DB', `${pdfSrc}\n; return { PDFDoc, pdfHeader, fitStr, strW, pdfAutoColumns };`)(COMPANY, (s) => String(s), () => '2026-12-30T12:00:00Z', null, () => {}, () => {}, () => null, { state: {} });
const { PDFDoc, pdfHeader, fitStr, strW, pdfAutoColumns } = api;

let ok = 0, fail = 0;
function test(name, fn) { try { fn(); console.log('OK', name); ok++; } catch (e) { console.log('FALHA', name, '-', e.message); fail++; } }

const TEXT_RE = /BT \/(F\d) ([\d.]+) Tf [\d.]+ [\d.]+ [\d.]+ rg 1 0 0 1 ([\d.-]+) ([\d.-]+) Tm \(((?:\\.|[^\\()])*)\) Tj ET/g;
function textOps(page) {
  const out = []; const s = page.join('\n'); let m;
  while ((m = TEXT_RE.exec(s))) {
    const WINANSI = { 0x85: '…', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—' };
    const raw = m[5].replace(/\\([0-7]{3}|[()\\])/g, (_, e) => (e.length === 3 ? (WINANSI[parseInt(e, 8)] || String.fromCharCode(parseInt(e, 8))) : e));
    out.push({ font: m[1], size: +m[2], x: +m[3], y: +m[4], text: raw, w: strW(raw, +m[2]) });
  }
  return out;
}

test('cabeçalho de tabela com texto longo quebra em várias linhas dentro da coluna', () => {
  const d = new PDFDoc({ orientation: 'portrait', margin: 36 });
  const cols = [{ label: 'Data', w: 1 }, { label: 'Itens revisados e documentos afetados', w: 1 }, { label: 'Assinatura e data manual ou eletrônica', w: 1 }, { label: 'Revisão', w: 1 }];
  const rows = [['28/12/2026', 'Revisão geral para conformidade com a RDC 665/2022, atualização do Responsável Técnico.', 'Elaboração · Revisão Técnica · Aprovação · 28/12/2026', 'R02']];
  d.table(cols, rows, { size: 7.5 });
  d.build();
  const ops = textOps(d.pages[0]);
  const total = d.W - 2 * d.margin, colW = total / 4;
  const head = ops.filter((o) => o.font === 'F2' && o.size === 7.5);
  assert.ok(head.length >= 6, 'cabeçalho deve ocupar mais de uma linha nas colunas longas');
  for (const op of head) {
    const i = Math.max(0, Math.min(3, Math.floor((op.x - d.margin + 0.5) / colW)));
    const left = d.margin + i * colW, right = left + colW;
    assert.ok(op.x >= left + 2.5, `texto "${op.text}" começa antes da coluna ${i}`);
    assert.ok(op.x + op.w <= right - 2.5, `texto "${op.text}" invade a coluna vizinha`);
  }
  const body = ops.filter((o) => o.font === 'F1' && o.size === 7.5);
  assert.ok(body.length > 0);
  const minHeadY = Math.min(...head.map((o) => o.y));
  const maxBodyY = Math.max(...body.map((o) => o.y));
  assert.ok(minHeadY > maxBodyY, 'linhas de dados não podem subir sobre o cabeçalho');
});

test('pdfAutoColumns dá mais largura a colunas com textos mais longos', () => {
  const cols = pdfAutoColumns(['Código', 'Descrição detalhada do item'], [['RQ-001', 'Texto bem mais longo da descrição do item revisado']]);
  assert.ok(cols[1].w > cols[0].w, 'coluna de descrição deve ficar mais larga que a de código');
  assert.ok(cols.every((c) => c.w >= 0.55 && c.w <= 3.4));
});

test('parágrafo longo que quebra de página continua dentro dos limites (sem sumir/cortar)', () => {
  const d = new PDFDoc({ orientation: 'portrait', margin: 36, header: (doc) => { doc.y = doc.H - doc.margin - 64; } });
  d.y = d.margin + 40;
  d.text(Array.from({ length: 1600 }, (_, i) => `palavra${i}`).join(' '), { size: 9.5 });
  d.build();
  assert.ok(d.pages.length >= 2, 'texto longo deve gerar várias páginas');
  const opsAll = d.pages.flatMap((p) => textOps(p));
  assert.ok(opsAll.length >= 120);
  for (const op of opsAll) {
    assert.ok(op.x >= d.margin - 1, `texto fora da margem esquerda: ${op.text}`);
    assert.ok(op.x + op.w <= d.W - d.margin + 1, `texto cortado à direita: ${op.text}`);
    assert.ok(op.y >= 18 && op.y <= d.H - d.margin + 2, `texto fora da área vertical: ${op.text} y=${op.y}`);
  }
  // todas as páginas depois da primeira precisam começar no topo (não herdam o y baixo da página anterior)
  for (let i = 1; i < d.pages.length; i++) {
    const body = textOps(d.pages[i]).filter((o) => o.y > 30);
    assert.ok(Math.max(...body.map((o) => o.y)) > d.H - 130, `página ${i + 1} não recomeçou no topo`);
  }
});

test('assinatura pendente não sobrepõe cargo e texto e não imprime underscores', () => {
  const d = new PDFDoc({ orientation: 'portrait' });
  d.signatures([{ name: '________________________________', role: 'Responsável Técnico', when: 'Pendente de assinatura eletrônica' }]);
  d.build();
  const ops = textOps(d.pages[0]);
  assert.equal(ops.some((o) => /^_+$/.test(o.text.trim())), false, 'placeholder de underscores não deve ser desenhado');
  const role = ops.find((o) => o.text.startsWith('Responsável Técnico'));
  const when = ops.find((o) => o.text.startsWith('Pendente de assinatura'));
  assert.ok(role && when);
  assert.ok(role.y - when.y >= 8, `cargo (${role.y}) e pendência (${when.y}) sobrepostos`);
});

test("marca d'água fica atrás do conteúdo, clara e sem cortar na borda", () => {
  const wm = 'CÓPIA NÃO CONTROLADA PARA CONSULTA';
  const d = new PDFDoc({ orientation: 'portrait', watermark: wm });
  d.text('Conteúdo de teste', { size: 10 });
  d.build();
  const page = d.pages[0];
  assert.ok(page[0].startsWith('q 0.9 g BT /F2 '), 'marca d\'água deve ser o primeiro desenho (atrás do conteúdo) e em cinza claro');
  const m = /^q 0\.9 g BT \/F2 ([\d.]+) Tf 0\.819 0\.574 -0\.574 0\.819 ([\d.-]+) ([\d.-]+) Tm / .exec(page[0]);
  assert.ok(m, 'formato da marca d\'água inesperado');
  const size = +m[1], x = +m[2], y = +m[3];
  const wdt = strW(wm, size), a = 0.819, b = 0.574;
  assert.ok(x >= 0 && x + wdt * a <= d.W - 4, 'marca d\'água não pode ser cortada à direita');
  assert.ok(y >= 0 && y + wdt * b <= d.H - 4, 'marca d\'água não pode ser cortada no topo');
  assert.ok(size >= 18 && size <= 38);
  assert.ok(textOps(page).some((o) => o.text === 'Conteúdo de teste'));
  assert.ok(textOps(page).some((o) => o.text === 'Página 1 de 1'), 'rodapé deve continuar presente');
});

test('cabeçalho oficial encurta título longo sem colidir com a revisão', () => {
  const d = new PDFDoc({ orientation: 'portrait', header: pdfHeader('Procedimento Operacional Padrão: POP-020 — ' + 'Técnicas estatísticas aplicadas ao monitoramento '.repeat(3), 'Área: Qualidade · Emissão 28/12/2026 · Validade 28/12/2028 · Elaborado por: Diretoria/RT · ' + 'observação extensa '.repeat(6), 'R02') });
  d.build();
  const ops = textOps(d.pages[0]);
  const rev = ops.find((o) => o.text === 'Revisão: R02');
  const title = ops.find((o) => o.text.startsWith('Procedimento Operacional Padrão: POP-020'));
  assert.ok(rev && title);
  assert.ok(title.x + title.w <= rev.x - 4, 'título do cabeçalho invade a revisão');
  assert.ok(title.text.endsWith('…'), 'título longo deve ser encurtado com reticências');
  const sub = ops.find((o) => o.text.startsWith('Área: Qualidade'));
  assert.ok(sub && sub.x + sub.w <= d.W - d.margin - 5, 'linha de área/emissão não pode passar da margem direita');
});

test('fitStr respeita a largura máxima e sinaliza corte com reticências', () => {
  const s = fitStr('Texto muito longo para caber em uma coluna estreita de tabela', 8, 90);
  assert.ok(strW(s, 8) <= 90);
  assert.ok(s.endsWith('…'));
  assert.equal(fitStr('Curto', 8, 90), 'Curto');
});

console.log(`\n${ok} ok, ${fail} falhas`);
if (fail) process.exit(1);
