/* ============================================================
   PARSERS DE DOCUMENTO — leitura local de .docx, .xlsx, .pdf
   (texto digital), imagens (OCR) e PDFs escaneados (OCR por página).
   Cada bloco extraído recebe uma âncora de origem (página, parágrafo,
   tabela, linha, célula) usada na revisão lado a lado (Etapa 3).
   ============================================================ */
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MIME_DEFS = {
  docx: { ext: ['docx'], label: 'Word (.docx)' }, xlsx: { ext: ['xlsx'], label: 'Excel (.xlsx)' }, pdf: { ext: ['pdf'], label: 'PDF (.pdf)' },
  jpg: { ext: ['jpg', 'jpeg'], label: 'Imagem (.jpg)' }, png: { ext: ['png'], label: 'Imagem (.png)' }
};
function detectMime(u8, name) {
  const h = (i) => (u8[i] | 0); const ext = (name.split('.').pop() || '').toLowerCase();
  if (u8[0] === 0x50 && u8[1] === 0x4b && (u8[2] === 3 || u8[2] === 5 || u8[2] === 7)) { // ZIP: docx ou xlsx?
    const head = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 4000))); return 'zip';
  }
  if (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) return 'pdf';
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpg';
  if (u8[0] === 0x89 && u8[2] === 0x4e && u8[3] === 0x47) return 'png';
  if (u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) return 'ole'; // .doc/.xls antigos
  return 'unknown';
}
async function sniffOffice(u8) {
  const z = await readZip(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
  const names = Object.keys(z.entries); if (names.some((n) => n.startsWith('word/'))) return 'docx'; if (names.some((n) => n.startsWith('xl/'))) return 'xlsx'; return 'zip';
}

/* ---------- leitor ZIP mínimo (stored + deflate-raw) ---------- */
async function readZip(buf) {
  const u8 = new Uint8Array(buf); const dv = new DataView(buf);
  let eocd = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new AppError('Arquivo corrompido ou em formato não reconhecido.');
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true); const entries = {}; let encrypted = false;
  for (let i = 0; i < count && p + 46 <= u8.length; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true); const method = dv.getUint16(p + 10, true); const csize = dv.getUint32(p + 20, true); const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true); const elen = dv.getUint16(p + 30, true); const clen = dv.getUint16(p + 32, true); const lho = dv.getUint32(p + 42, true);
    if (flags & 1) encrypted = true;
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen)); if (!name.endsWith('/')) entries[name] = { method, csize, usize, lho, flags };
    p += 46 + nlen + elen + clen;
  }
  const extract = async (name) => {
    const e = entries[name]; if (!e) return null; const q = e.lho; const nlen = dv.getUint16(q + 26, true); const elen = dv.getUint16(q + 28, true); const start = q + 30 + nlen + elen;
    const data = u8.subarray(start, start + e.csize); if (e.method === 0) return data;
    if (e.method === 8) { const ds = new DecompressionStream('deflate-raw'); const w = ds.writable.getWriter(); w.write(data); w.close(); return new Uint8Array(await new Response(ds.readable).arrayBuffer()); }
    throw new AppError('Método de compressão não suportado no arquivo.');
  };
  return { entries, extract, encrypted };
}
const xmlText = (u8) => new TextDecoder('utf-8').decode(u8).replace(/^(\uFEFF|\uFFFE)/, '');

/* ---------- DOCX ---------- */
async function parseDocx(buf) {
  const z = await readZip(buf); if (z.encrypted) throw new AppError('Arquivo protegido por senha. Remova a proteção e envie novamente.');
  if (!z.entries['word/document.xml']) throw new AppError('O arquivo não é um documento Word válido.');
  const doc = new DOMParser().parseFromString(xmlText(await z.extract('word/document.xml')), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new AppError('Não foi possível ler o conteúdo do Word (XML inválido).');
  const textOf = (el) => { let s = ''; const walk = (n) => { if (n.nodeType === 3) s += n.nodeValue; else if (n.nodeType === 1) { const t = n.localName; if (t === 't' || t === 'delText') s += n.textContent; else if (t === 'tab') s += '\t'; else if (t === 'br' || t === 'cr') s += '\n'; else for (const c of n.childNodes) walk(c); } }; walk(el); return s.replace(/[ \t]+/g, ' ').trim(); };
  const blocks = []; let pIdx = 0, tIdx = 0;
  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0]; if (!body) throw new AppError('Documento Word sem corpo de texto.');
  for (const child of [...body.children]) {
    const tag = child.localName;
    if (tag === 'p') {
      pIdx++; const st = child.getElementsByTagNameNS(W_NS, 'pStyle')[0]; const style = st ? st.getAttributeNS(W_NS, 'val') || '' : ''; const ol = child.getElementsByTagNameNS(W_NS, 'outlineLvl')[0];
      const text = textOf(child); if (!text) continue;
      // Parágrafos longos com estilo de título no Word (textos de norma, definições, escopo) são corpo de texto.
      const isHead = text.length <= 110 && !/[.;!?]$/.test(text) && (/heading|title|ttulo|cabecalho|subttulo/i.test(style) || (ol && +ol.getAttributeNS(W_NS, 'val') < 9));
      blocks.push({ id: 'p' + pIdx, type: isHead ? 'h' : 'p', level: ol ? +ol.getAttributeNS(W_NS, 'val') + 1 : 1, text });
    } else if (tag === 'tbl') {
      tIdx++; const rows = [...child.children].filter((c) => c.localName === 'tr').map((tr) => [...tr.children].filter((c) => c.localName === 'tc').map((tc) => [...tc.children].filter((c) => c.localName === 'p').map((p) => textOf(p)).filter(Boolean).join(' / ')));
      blocks.push({ id: 't' + tIdx, type: 'table', rows });
    } else if (tag === 'sdt') { // controles de conteúdo
      for (const p of child.getElementsByTagNameNS(W_NS, 'p')) { pIdx++; const text = textOf(p); if (text) blocks.push({ id: 'p' + pIdx, type: 'p', level: 1, text }); }
    }
  }
  // Cabeçalhos e rodapés de todas as seções: o código, o título e a revisão vigentes ficam no header padrão
  // (ex.: word/header2.xml) e no rodapé; o header1 costuma ser apenas a capa/primeira página.
  const hfBlocks = [];
  const hfNames = Object.keys(z.entries).filter((n) => /^word\/(header|footer)\d*\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  // Extrai cabeçalho/rodapé preservando a separação entre células da tabela (ex.: "PROCEDIMENTO | N.: POP-019 | Revisão: 03")
  // e remove códigos de campo do Word (PAGE / NUMPAGES) que às vezes vazam como texto literal.
  const hfTextOf = (root) => {
    const parts = [];
    const collect = (el) => { for (const c of [...(el.children || [])]) { const tag = c.localName;
      if (tag === 'tbl') { for (const tr of [...c.children].filter((x) => x.localName === 'tr')) { const cells = [...tr.children].filter((x) => x.localName === 'tc').map((tc) => [...tc.children].filter((x) => x.localName === 'p').map((p) => textOf(p)).filter(Boolean).join(' ')).filter(Boolean); if (cells.length) parts.push(cells.join(' | ')); } }
      else if (tag === 'p') { const t = textOf(c); if (t) parts.push(t); }
      else if (tag === 'sdt' || tag === 'sdtContent' || tag === 'hdr' || tag === 'ftr' || tag === 'txbxContent') collect(c);
    } };
    collect(root);
    return parts.join(' | ').replace(/\b(?:PAGE|NUMPAGES|SECTIONPAGES|SECTION|DATE|TIME)\b\s*\\\*\s*(?:ARABIC|ROMAN|MERGEFORMAT|ALPHABETIC)\b\s*/gi, '').replace(/\s+/g, ' ').replace(/\s*\|\s*/g, ' | ').trim();
  };
  for (const name of hfNames) {
    const raw = await z.extract(name); if (!raw) continue;
    const ht = hfTextOf(new DOMParser().parseFromString(xmlText(raw), 'application/xml').documentElement); if (!ht) continue;
    const base = name.split('/').pop().replace('.xml', '');
    hfBlocks.push({ id: base, type: 'h', level: 0, role: base.startsWith('header') ? 'header' : 'footer', text: (base.startsWith('header') ? 'Cabeçalho: ' : 'Rodapé: ') + ht });
  }
  if (hfBlocks.length) blocks.unshift(...hfBlocks);
  const approxPages = Math.max(1, Math.ceil(blocks.reduce((a, b) => a + (b.type === 'table' ? b.rows.length * 0.3 : 0.08), 0)));
  return { kind: 'docx', blocks, pages: approxPages, textLength: blocks.reduce((a, b) => a + (b.text || (b.rows || []).flat().join(' ')).length, 0) };
}

/* ---------- XLSX ---------- */
async function parseXlsx(buf) {
  const z = await readZip(buf); if (z.encrypted) throw new AppError('Arquivo protegido por senha. Remova a proteção e envie novamente.');
  if (!z.entries['xl/workbook.xml']) throw new AppError('O arquivo não é uma planilha Excel válida.');
  const parse = (u8) => new DOMParser().parseFromString(xmlText(u8), 'application/xml');
  const rels = parse(await z.extract('xl/_rels/workbook.xml.rels')); const relMap = {}; [...rels.getElementsByTagName('Relationship')].forEach((r) => (relMap[r.getAttribute('Id')] = r.getAttribute('Target')));
  const shared = []; if (z.entries['xl/sharedStrings.xml']) [...parse(await z.extract('xl/sharedStrings.xml')).getElementsByTagName('si')].forEach((si) => shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join('')));
  const wb = parse(await z.extract('xl/workbook.xml')); const blocks = []; let pIdx = 0;
  for (const sh of [...wb.getElementsByTagName('sheet')]) {
    const name = sh.getAttribute('name'); const target = relMap[sh.getAttribute('r:id')] || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'); if (!target) continue;
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target; const u8 = await z.extract(path); if (!u8) continue;
    const sx = parse(u8); const colOf = (ref) => { const m = /^([A-Z]+)(\d+)/.exec(ref || ''); return m ? { col: m[1].split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1, row: +m[2] } : null; };
    const letter = (n) => { let s = ''; do { s = String.fromCharCode(65 + n % 26) + s; n = Math.floor(n / 26) - 1; } while (n >= 0); return s; };
    [...sx.getElementsByTagName('row')].forEach((row) => { const cells = []; const rowN = +row.getAttribute('r') || pIdx + 1;
      for (const c of [...row.children]) { if (c.localName !== 'c') continue; const pos = colOf(c.getAttribute('r')) || { col: cells.length, row: rowN }; const t = c.getAttribute('t'); let v = ''; const vn = c.getElementsByTagName('v')[0]; const isn = c.getElementsByTagName('is')[0];
        if (t === 's' && vn) v = shared[+vn.textContent] ?? ''; else if (t === 'inlineStr' && isn) v = [...isn.getElementsByTagName('t')].map((x) => x.textContent).join(''); else if (vn) v = vn.textContent; else if (isn) v = isn.textContent;
        v = String(v).trim(); if (v) cells.push({ ref: letter(pos.col) + rowN, value: v, numeric: t !== 's' && t !== 'inlineStr' && t !== 'str' && v !== '' && !isNaN(+v) }); }
      pIdx++; if (cells.length) blocks.push({ id: `${path.split('/').pop().replace('.xml', '')}r${rowN}`, type: 'row', sheet: name, row_index: rowN, cells, text: cells.map((c) => c.value).join(' | ') }); });
  }
  return { kind: 'xlsx', blocks, pages: Math.max(1, Math.ceil(blocks.length / 50)), sheets: [...wb.getElementsByTagName('sheet')].map((s) => s.getAttribute('name')), textLength: blocks.reduce((a, b) => a + b.text.length, 0) };
}

/* ---------- PDF (texto digital, com ToUnicode) ---------- */
async function parsePdfText(buf) {
  const u8 = new Uint8Array(buf); const latin = new TextDecoder('latin1').decode(u8);
  if (/\/Encrypt\b/.test(latin)) throw new AppError('PDF protegido por senha ou criptografado. Remova a proteção e envie novamente.');
  const objs = {}; const re = /(\d+)\s+\d+\s+obj\b/g; let m; while ((m = re.exec(latin))) { const end = latin.indexOf('endobj', m.index); objs[+m[1]] = { start: m.index + m[0].length, end: end > 0 ? end : latin.length }; }
  const body = (n) => { const o = objs[n]; return o ? latin.slice(o.start, o.end) : ''; };
  const utf16hex = (h) => { let out = ''; for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return out; };
    const parseCMap = (s) => { const map = {}; const bc = /beginbfchar\s*([\s\S]*?)endbfchar/g; let k; while ((k = bc.exec(s))) { const pairs = k[1].match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g) || []; pairs.forEach((p) => { const [a, b] = p.split(/\s+/); map[parseInt(a.slice(1, -1), 16)] = utf16hex(b.slice(1, -1)); }); }
    const br = /beginbfrange\s*([\s\S]*?)endbfrange/g; while ((k = br.exec(s))) { const tri = k[1].match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g) || []; tri.forEach((t) => { const [a, b, c] = t.split(/\s+/); const lo = parseInt(a.slice(1, -1), 16), hi = parseInt(b.slice(1, -1), 16), dst = c.slice(1, -1); for (let i = lo; i <= hi && i - lo < 65535; i++) { if (dst.length <= 4) map[i] = String.fromCharCode((parseInt(dst, 16) || 0) + i - lo); else { const units = []; for (let j = 0; j + 4 <= dst.length; j += 4) units.push(parseInt(dst.slice(j, j + 4), 16)); units[units.length - 1] += i - lo; map[i] = String.fromCharCode(...units); } } }); } return map; };
  const inflate = async (b) => { for (const cut of [0, 1, 2, 3, 4]) { const slice = cut ? b.subarray(0, b.length - cut) : b; try { const ds = new DecompressionStream('deflate'); const w = ds.writable.getWriter(); w.write(slice); w.close(); const out = new Uint8Array(await new Response(ds.readable).arrayBuffer()); if (out.length) return out; } catch (e) { /* bytes residuais após o fim do zlib: tenta o próximo recorte */ } } return b; };
  const streamData = async (n) => { const s = body(n); const sm = /stream\r?\n([\s\S]*?)\r?\nendstream/.exec(s); if (!sm) return new Uint8Array(); const head = sm[0].match(/stream\r?\n/)[0]; const start = objs[n].start + s.indexOf(sm[0]) + sm[0].indexOf(head) + head.length; const data = u8.subarray(start, start + sm[1].length); return /\/FlateDecode/.test(s) ? inflate(data) : data; };
  const fontCache = {}; const fontInfo = async (ref) => { if (fontCache[ref]) return fontCache[ref]; const s = body(ref); const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(s); let cmap = null; if (tu) { cmap = parseCMap(new TextDecoder('latin1').decode(await streamData(+tu[1]))); if (!Object.keys(cmap).length) cmap = null; } const type0 = /\/Subtype\s*\/Type0/.test(s); const simple = /\/Subtype\s*\/Type1|\/Subtype\s*\/TrueType/.test(s); const fd = { cmap, type0, simple, encoding: /\/Encoding\s*\/(WinAnsi|MacRoman|Standard)/.exec(s)?.[1] }; fontCache[ref] = fd; return fd; };
  // árvore de páginas
  const pagesList = []; const seen = new Set(); const walkPages = (ref) => { const s = body(ref); if (!s || seen.has(ref)) return; seen.add(ref); if (/\/Type\s*\/Pages/.test(s)) { const kids = /\/Kids\s*\[([^\]]*)\]/.exec(s)?.[1] || []; for (const k of kids.matchAll(/(\d+)\s+0\s+R/g)) walkPages(+k[1]); } else pagesList.push(ref); };
  const rootMatch = /\/Type\s*\/Catalog[\s\S]*?\/Pages\s+(\d+)\s+0\s+R/.exec(latin) || /\/Pages\s+(\d+)\s+0\s+R[\s\S]*?\/Type\s*\/Catalog/.exec(latin); if (rootMatch) walkPages(+rootMatch[1]);
  if (!pagesList.length) throw new AppError('Não foi possível interpretar a estrutura do PDF.');
  const decodeStr = (tok, font) => {
    if (tok.startsWith('<')) { const hex = tok.slice(1, -1).replace(/\s/g, ''); const bytes = []; for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16)); if (font && font.type0) { let out = ''; for (let i = 0; i + 1 < bytes.length; i += 2) { const cid = (bytes[i] << 8) | bytes[i + 1]; out += font.cmap ? font.cmap[cid] || '?' : '?'; } return out; } if (font && font.cmap) return bytes.map((b) => font.cmap[b] || '?').join(''); return bytes.map((b) => String.fromCharCode(b)).join(''); }
    let s = tok.slice(1, -1); let out = ''; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '\\') { const n = s[i + 1]; i++; if (/[0-7]/.test(n)) { let o = n; for (let j = 0; j < 2 && /[0-7]/.test(s[i + 1] || ''); j++) { o += s[i + 1]; i++; } out += String.fromCharCode(parseInt(o, 8) & 255); } else out += ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[n] || n); } else out += c; }
    if (font && font.cmap) return [...out].map((c) => font.cmap[c.charCodeAt(0)] || c).join(''); return out;
  };
  const blocks = []; let total = 0, bad = 0;
  for (let pi = 0; pi < pagesList.length; pi++) {
    const pageObj = body(pagesList[pi]); const fontDict = {}; const res = /\/Resources\s+(\d+)\s+0\s+R/.exec(pageObj); const resText = res ? body(+res[1]) : pageObj;
    const fd = /\/Font\s*(?:<<(.*?)>>|(\d+)\s+0\s+R)/.exec(resText); const fdText = fd ? (fd[2] ? body(+fd[2]) : fd[1]) : ''; for (const f of fdText.matchAll(/\/([A-Za-z0-9+._-]+)\s+(\d+)\s+0\s+R/g)) fontDict['/' + f[1]] = await fontInfo(+f[2]);
    const cs = /\/Contents\s*(?:\[([^\]]*)\]|(\d+)\s+0\s+R)/.exec(pageObj); const refs = cs ? (cs[1] ? [...cs[1].matchAll(/(\d+)\s+0\s+R/g)].map((x) => +x[1]) : [+cs[2]]) : [];
    let content = ''; for (const r of refs) content += new TextDecoder('latin1').decode(await streamData(r)) + '\n';
    const toks = content.match(/<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\)|\/[^\s/\[\]()<>]+|[-+]?\d*\.?\d+|[A-Za-z'"*]+|\[|\]/g) || [];
    let font = null, operand = [], lastY = null, y = 0, x = 0, line = '', page = pi + 1, ln = 0, arr = null;
    const flush = () => { if (line.trim()) { blocks.push({ id: `pg${page}l${++ln}`, type: 'p', level: 1, text: line.trim(), page }); total += line.trim().length; } line = ''; };
    for (const t of toks) {
      if (t === '[') { arr = []; continue; } if (t === ']') { operand.push(arr); arr = null; continue; }
      if (/^[-+]?\d*\.?\d*$/.test(t) && t !== '' && t !== '-' && t !== '+') { if (arr) arr.push(+t); else operand.push(+t); continue; }
      if (t[0] === '(' || t[0] === '<') { if (arr) arr.push(t); else operand.push(t); continue; }
      if (t[0] === '/') { operand.push(t); continue; }
      switch (t) {
        case 'Tf': font = fontDict[operand[0]] || null; break;
        case 'Td': case 'TD': { y += (operand[1] || 0); x += operand[0] || 0; if (lastY === null) lastY = y; if (Math.abs(y - lastY) > 0.5) { flush(); lastY = y; } break; }
        case 'Tm': { const ny = operand[5] || 0; if (lastY === null || Math.abs(ny - lastY) > 0.5) flush(); lastY = ny; y = ny; x = operand[4] || 0; break; }
        case 'T*': flush(); break;
        case 'Tj': { const s = decodeStr(operand[0] || '', font); line += s; break; }
        case "'": flush(); line += decodeStr(operand[0] || '', font); break;
        case '"': flush(); line += decodeStr(operand[2] || '', font); break;
        case 'TJ': { const a = operand[0]; if (Array.isArray(a)) for (const e of a) { if (typeof e === 'string') line += decodeStr(e, font); else if (typeof e === 'number' && e < -250) line += ' '; } break; }
        case 'ET': flush(); break;
      }
      operand = [];
    }
    flush();
  }
  const text = blocks.map((b) => b.text).join(''); const letters = (text.match(/[A-Za-zÀ-ÿ0-9]/g) || []).length; bad = (text.match(/\?/g) || []).length;
  return { kind: 'pdf', blocks, pages: pagesList.length, textLength: text.length, quality: text.length ? letters / text.length : 0, needsOcr: !text.trim() || letters / Math.max(1, text.length) < 0.35 || bad > letters * 0.2 };
}

/* ---------- OCR (Tesseract.js via CDN) e renderização de PDF escaneado (pdf.js via CDN) ---------- */
let _tess = null;
async function loadTesseract() {
  if (window.Tesseract) return window.Tesseract;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'; s.onload = res; s.onerror = () => rej(new AppError('Reconhecimento óptico (OCR) indisponível: não foi possível baixar o motor de OCR. Verifique a conexão com a internet e tente novamente.')); document.head.appendChild(s); });
  if (!window.Tesseract) throw new AppError('Motor de OCR não carregado.'); return window.Tesseract;
}
async function ocrImage(fileOrBlob, label = 'Imagem') {
  const T = await loadTesseract(); const r = await T.recognize(fileOrBlob, 'por', { logger: () => {} });
  const lines = (r.data.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean); const quality = (r.data.confidence || 0) / 100;
  return { kind: 'image', blocks: lines.map((t, i) => ({ id: 'l' + (i + 1), type: 'p', level: i === 0 ? 0 : 1, text: t, page: 1 })), pages: 1, textLength: lines.join('').length, ocr: { used: true, quality_score: quality, low_pages: quality < 0.6 ? [1] : [] }, sourceImage: true };
}
async function renderPdfPages(file, maxPages) {
  const url = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs';
  let pdfjs; try { pdfjs = await import(url); pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs'; } catch (e) { throw new AppError('Este PDF não contém texto digital (escaneado) e o renderizador de páginas não pôde ser baixado. Conecte-se à internet, envie a foto da página ou um PDF com texto selecionável.'); }
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; const out = []; const n = Math.min(pdf.numPages, maxPages);
  for (let i = 1; i <= n; i++) { const pg = await pdf.getPage(i); const vp = pg.getViewport({ scale: 2 }); const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; out.push({ n: i, blob: await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9)) }); }
  return { pages: out, total: pdf.numPages };
}
async function ocrPdf(file, maxPages) {
  const T = await loadTesseract(); const rendered = await renderPdfPages(file, maxPages); const blocks = []; const low = []; const scores = [];
  for (const p of rendered.pages) { const r = await T.recognize(p.blob, 'por', { logger: () => {} }); const q = (r.data.confidence || 0) / 100; scores.push(q); if (q < 0.6) low.push(p.n); (r.data.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((t, i, arr) => blocks.push({ id: `pg${p.n}l${i + 1}`, type: 'p', level: 1, text: t, page: p.n })); }
  return { kind: 'pdf', blocks, pages: rendered.total, textLength: blocks.reduce((a, b) => a + b.text.length, 0), ocr: { used: true, quality_score: scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length), low_pages: low, truncated: rendered.total > rendered.pages.length } };
}
/* Extrai o conteúdo estruturado de um arquivo, escolhendo o parser e acionando OCR quando não há texto selecionável (Etapa 2). */
async function extractContent(file, limits) {
  const buf = await file.arrayBuffer(); const u8 = new Uint8Array(buf); const name = file.name || 'arquivo'; const kind0 = detectMime(u8, name);
  let kind = kind0; if (kind === 'zip') kind = await sniffOffice(u8);
  const ext = (name.split('.').pop() || '').toLowerCase();
  const known = { docx: 1, xlsx: 1, pdf: 1, jpg: 1, png: 1 };
  if (!known[kind]) throw new AppError(kind === 'ole' ? 'Formato antigo do Office (.doc/.xls) não é suportado. Salve o arquivo como .docx/.xlsx e reenvie.' : 'Formato de arquivo inválido ou corrompido. Formatos aceitos: .docx, .xlsx, .pdf, .jpg, .png.');
  const expected = { docx: ['docx'], xlsx: ['xlsx'], pdf: ['pdf'], jpg: ['jpg', 'jpeg'], png: ['png'] }[kind]; if (!expected.includes(ext)) throw new AppError(`O conteúdo do arquivo não corresponde à extensão .${ext} (tipo real: ${kind}). Renomeie corretamente e reenvie.`);
  let res;
  if (kind === 'docx') res = await parseDocx(buf);
  else if (kind === 'xlsx') res = await parseXlsx(buf);
  else if (kind === 'pdf') { res = await parsePdfText(buf); if (res.pages > limits.max_pages) throw new AppError(`PDF com ${res.pages} páginas excede o limite de ${limits.max_pages} páginas por arquivo.`); if (res.needsOcr) res = await ocrPdf(file, limits.max_pages); }
  else res = await ocrImage(file, name);
  if (!res.blocks.length) throw new AppError('Nenhum texto pôde ser lido do arquivo. Se for uma foto, envie uma imagem mais nítida e completa.');
  res.kind = kind; res.ext = ext; return res;
}

/* ============================================================
   LEITURA LIMPA DO CONTEÚDO EXTRAÍDO (POP/MAN/RQ)
   Os blocos brutos guardam o texto fiel da extração (inclusive cabeçalhos
   e rodapés repetidos, usados para detectar código/revisão). Para leitura
   humana, removemos essas faixas, reclassificamos parágrafos longos que
   vieram com estilo de título e organizamos tabelas (linha de título
   mesclada + linha de cabeçalho + linhas de dados).
   ============================================================ */
function docFlowIsMetaBlock(b) {
  if (!b) return true;
  const id = String(b.id || ''), text = String(b.text || '').trim();
  if (b.type !== 'table' && b.type !== 'row' && /^(header|footer)/i.test(id)) return true;
  return /^(Cabeçalho|Rodapé)\s*:/i.test(text);
}
function docFlowTableHasHeader(row, cols, titled) {
  if (titled) return true;
  if (cols >= 3) return true;
  if (cols === 2) {
    const a = String(row[0] || '').trim(), b = String(row[1] || '').trim();
    if (!a) return false;
    if (!b) return true;
    return /^(atividad|fun[çc][ãa]o|[áa]rea|cargo|nome|registro|documento|c[óo]digo|item|tipo|par[âa]metro|requisito|etapa|descri[çc][ãa]o|n[º°o]|data|respons[áa]vel|insumo|equipamento|processo)/i.test(a) || /^(fun[çc][ãa]o|[áa]rea|respons[áa]vel|descri[çc][ãa]o|registro)/i.test(b);
  }
  return false;
}
function docFlowNormalize(blocks) {
  const list = Array.isArray(blocks) ? blocks : []; const out = [];
  list.forEach((b, idx) => {
    if (!b || docFlowIsMetaBlock(b)) return;
    if (b.type === 'table') {
      const clean = (c) => String(c == null ? '' : c).replace(/[ \t]+/g, ' ').replace(/ *\r?\n */g, '\n').trim();
      const raw = (b.rows || []).map((r) => (Array.isArray(r) ? r : [r]).map(clean)).filter((r) => r.length && r.some(Boolean));
      if (!raw.length) return;
      const cols = Math.max(...raw.map((r) => r.length));
      if (cols <= 1) { const text = raw.map((r) => r.filter(Boolean).join(' ')).filter(Boolean).join('\n'); if (text) out.push({ kind: 'note', idx, text }); return; }
      let title = null, rows = raw;
      if (rows[0].length === 1 && cols > 1) { title = rows[0][0] || null; rows = rows.slice(1); }
      let header = null;
      if (rows.length && docFlowTableHasHeader(rows[0], cols, !!title)) { header = rows[0]; rows = rows.slice(1); }
      const fit = (r) => { const x = r.slice(0, cols); while (x.length < cols) x.push(''); return x; };
      out.push({ kind: 'table', idx, title, header: header ? fit(header) : null, rows: rows.map(fit), cols });
      return;
    }
    const text = String(b.text == null ? '' : b.text).replace(/[ \t]+/g, ' ').trim(); if (!text) return;
    if (b.type === 'h') {
      const isRef = text.length <= 100 && /^(POP|MAN|RQ|RDC|LEI|ISO|ANVISA|IN\s)/i.test(text);
      if (isRef) { out.push({ kind: 'ref', idx, text }); return; }
      const heading = text.length <= 90 && !/[.;!?]$/.test(text);
      if (heading) { out.push({ kind: 'heading', idx, level: text === text.toUpperCase() ? 1 : 2, text }); return; }
    }
    out.push({ kind: 'para', idx, text });
  });
  // Os passos executáveis ficam na seção de detalhamento do procedimento; objetivo, referências,
  // definições, registros etc. são texto de leitura e não recebem caixa de marcação.
  const DET = /^(DETALHAMENTO|DESCRI[ÇC][ÃA]O\s+DO\s+PROCESSO|PROCEDIMENTO|ROTINA|PASSOS|MODO\s+DE\s+FAZER)\b/i;
  let inSteps = false, marked = 0;
  out.forEach((it) => {
    if (it.kind === 'heading') { if (DET.test(it.text)) inSteps = true; else if (it.level === 1) inSteps = false; }
    if (it.kind === 'para' && inSteps) { it.step = true; marked++; }
  });
  if (!marked) out.forEach((it) => { if (it.kind === 'para') it.step = true; });
  return out;
}
