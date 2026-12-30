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

test("aviso de cópia não controlada fica só no rodapé, sem tarja sobre o texto", () => {
  const wm = 'CÓPIA NÃO CONTROLADA PARA CONSULTA';
  for (const orientation of ['portrait', 'landscape']) {
    const d = new PDFDoc({ orientation, watermark: wm });
    d.text('Conteúdo de teste do documento', { size: 10 });
    d.text(Array.from({ length: 180 }, (_, i) => `parágrafo${i}`).join(' '), { size: 9.5 });
    d.build();
    for (const page of d.pages) {
      const ops = textOps(page);
      // nenhum texto rotacionado/diagonal (marca d'água sobre o corpo)
      assert.equal(page.some((op) => /-0\.574|-0\.819/.test(op)), false, 'não deve existir marca d\'água diagonal sobre o conteúdo');
      const notice = ops.find((o) => o.text === wm);
      assert.ok(notice, 'aviso de cópia deve aparecer no rodapé de todas as páginas');
      assert.ok(notice.y > 30 && notice.y <= 40, `aviso deve ficar na faixa do rodapé (y=${notice.y})`);
      assert.ok(notice.x >= d.margin - 0.5 && notice.x + notice.w <= d.W - d.margin + 0.5, 'aviso deve respeitar as margens');
      assert.equal(notice.font, 'F2');
      // todo o conteúdo do corpo fica acima da faixa do aviso
      const body = ops.filter((o) => o.text !== wm && !/^Página \d+ de \d+$/.test(o.text) && !o.text.startsWith('Emitido em') && o.text !== 'Moderat Confecções Ltda. · AFE 8.17664-2 · RDC 665/2022');
      assert.ok(body.length > 0 && Math.min(...body.map((o) => o.y)) > notice.y + 15, 'conteúdo não pode invadir a faixa do aviso');
    }
    assert.ok(textOps(d.pages[0]).some((o) => o.text === 'Página 1 de ' + d.pages.length), 'rodapé deve continuar presente');
  }
});

test('cópia controlada usa aviso próprio no rodapé', () => {
  const d = new PDFDoc({ orientation: 'portrait', watermark: 'CÓPIA CONTROLADA' });
  d.build();
  const notice = textOps(d.pages[0]).find((o) => o.text === 'CÓPIA CONTROLADA');
  assert.ok(notice);
  assert.ok(notice.y > 30 && notice.y <= 40);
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
