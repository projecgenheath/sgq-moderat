/* Testes do leitor limpo de POP/MAN/RQ (docFlowNormalize + popContentHTML), sem navegador:
   - remove blocos de cabeçalho/rodapé repetidos da leitura (mantendo-os nos dados brutos);
   - reorganiza tabelas com linha de título mesclada (colspan), cabeçalho e dados;
   - reclassifica frases longas que vieram como título no Word;
   - marca checkboxes apenas nos passos da seção de detalhamento;
   - escapa HTML, transforma URLs em links e renderiza referências clicáveis. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const parsers = src('parsers.js');
const docSrc = src('page_documentos.js');
const popSrc = docSrc.slice(docSrc.indexOf('function popInlineHTML'));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = new Function('esc', 'activeDocByCode', `${parsers}\n${popSrc}\n; return { docFlowNormalize, popContentHTML, popTableHTML, popCellHTML };`)(esc, null);
const { docFlowNormalize, popContentHTML } = api;

let ok = 0, fail = 0;
function test(name, fn) { try { fn(); console.log('OK', name); ok++; } catch (e) { console.log('FALHA', name, '-', e.message); fail++; } }

const sampleBlocks = [
  { id: 'footer2', type: 'h', level: 0, text: 'Rodapé: Moderat Confecções Ltda. | POP-019 – Rev. 03 | DOCUMENTO CONTROLADO' },
  { id: 'header2', type: 'h', level: 0, text: 'Cabeçalho: PROCEDIMENTO | N.: POP-019 | Revisão: 03' },
  { id: 't1', type: 'table', rows: [
    ['HISTÓRICO DAS ALTERAÇÕES'],
    ['Data', 'Revisão', 'Itens revisados e documentos afetados', 'Assinatura e data manual ou eletrônica'],
    ['28/12/26', '03', 'Revisão geral.', '']
  ] },
  { id: 'p1', type: 'h', level: 1, text: 'OBJETIVO' },
  { id: 'p2', type: 'h', level: 1, text: 'O objetivo deste procedimento é definir o processo de tratativa de não conformidades da empresa.' },
  { id: 'p3', type: 'h', level: 1, text: 'DOCUMENTOS DE REFERÊNCIA' },
  { id: 'p4', type: 'h', level: 1, text: 'RESOLUÇÃO DA DIRETORIA COLEGIADA - RDC Nº 665/2022 - https://anvisa.gov.br/exemplo.' },
  { id: 'p5', type: 'h', level: 1, text: 'DETALHAMENTO' },
  { id: 'p6', type: 'h', level: 2, text: 'Informações gerais' },
  { id: 'p7', type: 'p', level: 1, text: 'I - analisar processos e registrar <evidências>.' },
  { id: 'p8', type: 'p', level: 1, text: 'II - verificar a eficácia da ação.' },
  { id: 'p9', type: 'h', level: 1, text: 'REGISTROS' },
  { id: 'p10', type: 'p', level: 1, text: 'O RQ-038 é arquivado no diretório de BPF.' },
  { id: 'p11', type: 'h', level: 1, text: 'ROTINAS OPERACIONAIS RELACIONADAS' },
  { id: 'p12', type: 'h', level: 1, text: 'POP-001-Revisão Gerencial' }
];

test('remove cabeçalho e rodapé da leitura humana', () => {
  const flow = docFlowNormalize(sampleBlocks);
  assert.equal(flow.some((it) => /Cabeçalho:|Rodapé:/i.test(it.text || '')), false);
  assert.equal(flow[0].kind, 'table');
});

test('tabela com linha de título vira título mesclado + cabeçalho + dados', () => {
  const flow = docFlowNormalize(sampleBlocks);
  const t = flow.find((it) => it.kind === 'table');
  assert.equal(t.title, 'HISTÓRICO DAS ALTERAÇÕES');
  assert.deepEqual(t.header, ['Data', 'Revisão', 'Itens revisados e documentos afetados', 'Assinatura e data manual ou eletrônica']);
  assert.equal(t.rows.length, 1);
  assert.equal(t.cols, 4);
});

test('frase longa com estilo de título volta a ser parágrafo', () => {
  const flow = docFlowNormalize(sampleBlocks);
  const obj = flow.find((it) => it.text && it.text.startsWith('O objetivo'));
  assert.equal(obj.kind, 'para');
  const rdc = flow.find((it) => it.text && it.text.includes('RDC Nº 665/2022'));
  assert.equal(rdc.kind, 'para');
});

test('checkboxes apenas nos passos do DETALHAMENTO (texto de leitura fica sem marcação)', () => {
  const flow = docFlowNormalize(sampleBlocks);
  const steps = flow.filter((it) => it.kind === 'para' && it.step).map((it) => it.text);
  assert.deepEqual(steps, ['I - analisar processos e registrar <evidências>.', 'II - verificar a eficácia da ação.']);
  assert.equal(flow.find((it) => it.text && it.text.startsWith('O objetivo')).step, undefined);
  assert.equal(flow.find((it) => it.text && it.text.startsWith('O RQ-038')).step, undefined);
});

test('documento sem seção de detalhamento mantém todos os parágrafos marcáveis (fallback)', () => {
  const flow = docFlowNormalize([{ id: 'p1', type: 'p', text: 'Primeiro passo.' }, { id: 'p2', type: 'p', text: 'Segundo passo.' }]);
  assert.equal(flow.filter((it) => it.kind === 'para' && it.step).length, 2);
});

test('HTML: cabeçalho/rodapé fora, tabela com colspan, sem sobreposição e HTML escapado', () => {
  const html = popContentHTML(sampleBlocks, { checks: {} });
  assert.equal(html.includes('Cabeçalho:'), false);
  assert.equal(html.includes('Rodapé:'), false);
  assert.ok(html.includes('<div class="pop-table-wrap"><table class="pop-table"'));
  assert.ok(html.includes('<tr class="pop-table-title"><th colspan="4">HISTÓRICO DAS ALTERAÇÕES</th></tr>'));
  assert.ok(html.includes('<td class="pop-empty">—</td>'));
  assert.ok(html.includes('&lt;evidências&gt;'));
  assert.equal((html.match(/data-chk="/g) || []).length, 2);
  assert.ok(html.includes('0 de 2 passos marcados'));
  assert.ok(html.includes('class="pop-h2">Informações gerais</h4>'));
  assert.ok(html.includes('<ul class="pop-refs"><li><b>POP-001</b> — Revisão Gerencial</li></ul>'));
});

test('HTML: URLs viram links seguros e quebram linha; estado marcado é preservado', () => {
  const html = popContentHTML(sampleBlocks, { checks: { 9: true } });
  assert.ok(html.includes('<a class="pop-link" href="https://anvisa.gov.br/exemplo" target="_blank" rel="noopener noreferrer">https://anvisa.gov.br/exemplo</a>.'));
  assert.ok(html.includes('data-chk="9" checked'));
  assert.ok(html.includes('pop-step'));
});

test('HTML sem checklist (ex.: manual e modal de ciência) não mostra caixas nem progresso', () => {
  const html = popContentHTML(sampleBlocks, { checklist: false });
  assert.equal(html.includes('data-chk'), false);
  assert.equal(html.includes('pop-progress'), false);
  assert.ok(html.includes('Conteúdo do documento organizado para leitura.'));
  const bare = popContentHTML(sampleBlocks, { checklist: false, bare: true });
  assert.equal(bare.includes('pop-top'), false);
  assert.ok(bare.includes('pop-reader bare'));
});

test('tabela de 7 colunas recebe largura mínima com rolagem horizontal no celular', () => {
  const t = { kind: 'table', cols: 7, title: null, header: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], rows: [['1', '2', '3', '4', '5', '6', '7']] };
  const html = api.popTableHTML(t);
  assert.ok(html.includes('min-width:920px'));
  assert.ok(html.includes('<div class="pop-table-wrap">'));
  assert.equal(api.popCellHTML('Elaboração / Revisão Técnica'), 'Elaboração<br>Revisão Técnica');
});

test('build publicado contém o leitor limpo (CSS e funções) e index.html idêntico', () => {
  const bundle = readFileSync(join(root, 'SGQ-Moderat.html'), 'utf8');
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  assert.equal(bundle, index);
  for (const token of ['function docFlowNormalize', 'function popContentHTML', '.pop-table-wrap', '.pop-reader.bare', 'checklist: doc.doc_type !== \'MAN\'']) assert.ok(bundle.includes(token), 'token ausente: ' + token);
});

console.log(`\n${ok} teste(s) OK, ${fail} falha(s).`);
if (fail) process.exit(1);
