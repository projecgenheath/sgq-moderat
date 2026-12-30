/* ============================================================
   GERADORES LOCAIS — PDF (A4 retrato/paisagem, cabeçalho oficial,
   marca d'água, tabelas, bloco de assinaturas, QR), ZIP e etiquetas.
   Nenhum serviço externo é utilizado.
   ============================================================ */

/* ---------- larguras Helvetica (unidades/1000) para quebra de linha ---------- */
const HW = { 32:278,33:278,34:355,35:556,36:556,37:889,38:667,39:191,40:333,41:333,42:389,43:584,44:278,45:333,46:278,47:278,58:278,59:278,60:584,61:584,62:584,63:556,64:1015,91:278,92:278,93:278,94:469,95:556,96:333,123:334,124:260,125:334,126:584 };
for (let i = 48; i <= 57; i++) HW[i] = 556;
Object.assign(HW, { 65:667,66:667,67:722,68:722,69:667,70:611,71:778,72:722,73:278,74:500,75:667,76:556,77:833,78:722,79:778,80:667,81:778,82:722,83:667,84:611,85:722,86:667,87:944,88:667,89:667,90:611,97:556,98:556,99:500,100:556,101:556,102:278,103:556,104:556,105:222,106:222,107:500,108:222,109:833,110:556,111:556,112:556,113:556,114:333,115:500,116:278,117:556,118:500,119:722,120:500,121:500,122:500 });
const charW = (ch, size) => { let c = ch.charCodeAt(0); if (c > 126) { const b = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')[0]; c = b ? b.charCodeAt(0) : 110; } return (HW[c] || 556) * size / 1000; };
const strW = (s, size) => [...String(s)].reduce((a, c) => a + charW(c, size), 0);
/* Encurta um texto com reticências para caber numa largura (evita cortes e sobreposição em cabeçalhos/rodapés). */
const fitStr = (text, size, maxW) => {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (strW(s, size) <= maxW) return s;
  while (s.length > 1 && strW(s + '…', size) > maxW) s = s.slice(0, -1);
  return s.replace(/[\s,;:·—–-]+$/, '') + '…';
};
const PDF_SPECIAL = { '\u2013': '\\226', '\u2014': '\\227', '\u2018': '\\221', '\u2019': '\\222', '\u201c': '\\223', '\u201d': '\\224', '\u2026': '\\205', '\u2022': '\\225', '\u00a0': ' ' };
const pdfStr = (s) => { let out = ''; for (const ch of String(s ?? '')) { const c = ch.codePointAt(0); if (ch === '\\' || ch === '(' || ch === ')') out += '\\' + ch; else if (PDF_SPECIAL[ch] !== undefined) out += PDF_SPECIAL[ch]; else if (c > 126 && c < 256) out += '\\' + c.toString(8).padStart(3, '0'); else if (c > 255) { const m = { '\u2265': '>=', '\u2264': '<=', '\u2192': '->', '\u00d7': 'x', '\u2010': '-', '\u2011': '-' }[ch]; out += m !== undefined ? m : '?'; } else out += ch; } return '(' + out + ')'; };
const byteLen = (s) => { let n = 0; for (let i = 0; i < s.length; i++) n += s.charCodeAt(i) < 256 ? 1 : 2; return n; };
const col = (c) => { if (!c) return '0.1 0.1 0.12'; if (Array.isArray(c)) return c.map((x) => (+x).toFixed(3)).join(' '); const h = String(c).replace('#', ''); return [0, 2, 4].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(' '); };

class PDFDoc {
  constructor(opts = {}) {
    this.orientation = opts.orientation || 'portrait';
    this.W = this.orientation === 'landscape' ? 841.89 : 595.28; this.H = this.orientation === 'landscape' ? 595.28 : 841.89;
    this.margin = opts.margin || 36; this.title = opts.title || ''; this.watermarkText = opts.watermark || ''; this.onHeader = opts.header || null; this.footerLeft = opts.footerLeft || ''; this.pages = [];
    this.addPage();
  }
  addPage() { this.cur = []; this.pages.push(this.cur); this.y = this.H - this.margin; this.pageNo = this.pages.length; if (this.onHeader) this.onHeader(this); return this; }
  ensure(h) { if (this.y - h < this.margin + 22) { this.addPage(); return true; } return false; }
  footer() {
    const s = this.cur; const y = 20; s.push(`${col([0.25, 0.25, 0.3])} RG 0.5 w ${this.margin} ${y + 9} m ${this.W - this.margin} ${y + 9} l S`);
    this.raw(this.footerLeft || 'Moderat Confecções Ltda. · AFE 8.17664-2 · RDC 665/2022', this.margin, y, 6.5, 'F1', [0.35, 0.35, 0.4]);
    const t = `Página ${this.pageNo} de ${this.pages.length}`; this.raw(t, this.W - this.margin - strW(t, 6.5), y, 6.5, 'F1', [0.35, 0.35, 0.4]);
    const now = spDateTime(nowUTC()).replace(' de ', ' ');
    this.raw('Emitido em ' + now, this.W / 2 - strW('Emitido em ' + now, 6.5) / 2, y, 6.5, 'F1', [0.35, 0.35, 0.4]);
    if (this.watermarkText) {
      // Marca d'água clara e dimensionada para caber na diagonal da página; fica no início do stream (atrás do conteúdo).
      const a = 0.819, b = 0.574, w100 = strW(this.watermarkText, 100);
      const size = Math.max(18, Math.min(38, (this.W - 24) * 100 / (w100 * a))), wdt = w100 * size / 100;
      // Origem do texto rotacionado: centraliza a projeção horizontal (wdt*a) e vertical (wdt*b) na página.
      s.unshift(`q 0.9 g BT /F2 ${size} Tf ${a} ${b} ${-b} ${a} ${(this.W / 2 - wdt * a / 2).toFixed(1)} ${(this.H / 2 - wdt * b / 2).toFixed(1)} Tm ${pdfStr(this.watermarkText)} Tj ET Q`);
    }
  }
  raw(text, x, y, size, font, color) { this.cur.push(`BT /${font || 'F1'} ${size} Tf ${col(color)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfStr(text)} Tj ET`); }
  wrap(text, size, width) {
    const out = [], maxW = Math.max(8, width);
    const breakWord = (word) => { let chunk = ''; for (const ch of word) { if (strW(chunk + ch, size) > maxW && chunk) { out.push(chunk); chunk = ch; } else chunk += ch; } return chunk; };
    String(text ?? '').replace(/\r\n?/g, '\n').split('\n').forEach((para) => {
      const words = para.split(/\s+/).filter(Boolean); let line = '';
      if (!words.length) { out.push(''); return; }
      for (const word of words) {
        const t = line ? line + ' ' + word : word;
        if (strW(t, size) <= maxW) { line = t; continue; }
        if (line) { out.push(line); line = ''; }
        line = strW(word, size) <= maxW ? word : breakWord(word);
      }
      if (line) out.push(line);
    });
    return out.length ? out : [''];
  }
  text(text, opts = {}) {
    const size = opts.size || 9.5, x = opts.x || this.margin, w = opts.width || this.W - this.margin - x, lh = opts.lh || size * 1.35;
    const lines = opts.nowrap ? [String(text ?? '')] : this.wrap(text, size, w);
    const drawLine = (ln, yy) => { const cx = opts.align === 'center' ? x + (w - strW(ln, size)) / 2 : opts.align === 'right' ? this.W - this.margin - strW(ln, size) : x; this.raw(ln, cx, yy, size, opts.bold ? 'F2' : 'F1', opts.color); };
    if (opts.y != null) { lines.forEach((ln, i) => drawLine(ln, opts.y - (i + 1) * lh + size * 0.25)); return opts.y - lines.length * lh; }
    // Mantém o parágrafo junto quando cabe numa página; se não couber no espaço restante, começa na página nova
    // (antes o texto era desenhado na coordenada antiga e sumia/cortava após a quebra de página).
    const maxContentH = this.H - 2 * this.margin - 86;
    if (lines.length * lh <= maxContentH) this.ensure(lines.length * lh);
    let rest = lines;
    while (rest.length) {
      const top = this.y, avail = Math.max(1, Math.floor((top - (this.margin + 22)) / lh));
      const chunk = rest.slice(0, avail);
      chunk.forEach((ln, i) => drawLine(ln, top - (i + 1) * lh + size * 0.25));
      this.y = top - chunk.length * lh; rest = rest.slice(chunk.length);
      if (rest.length) this.addPage();
    }
    this.y -= (opts.gap || 0); return this.y;
  }
  heading(text, size = 11) {
    // Evita título "órfão" no rodapé da página: exige espaço para o título e ao menos duas linhas seguintes.
    const lines = this.wrap(String(text ?? ''), size, this.W - 2 * this.margin).length;
    this.ensure(lines * size * 1.35 + 4 + 3 + 22);
    this.y -= 4; this.text(text, { size, bold: true, gap: 3 }); return this;
  }
  hr() { this.ensure(12); this.y -= 4; this.cur.push(`${col([0.7, 0.7, 0.75])} RG 0.6 w ${this.margin} ${this.y} m ${this.W - this.margin} ${this.y} l S`); this.y -= 8; return this; }
  rectStroke(x, y, w, h, c) { this.cur.push(`${col(c || [0.6, 0.6, 0.65])} RG 0.5 w ${x} ${y} ${w} ${h} re S`); }
  rect(x, y, w, h, fill) { this.cur.push(`${col(fill || '#ffffff')} rg ${x} ${y} ${w} ${h} re f`); }
  table(columns, rows, opts = {}) {
    columns = (columns || []).map((c) => (c && typeof c === 'object' ? c : { label: String(c ?? '') }));
    if (!columns.length) return this;
    const size = opts.size || 8.5, lh = size * 1.3, total = this.W - 2 * this.margin, minH = opts.minH || lh + 4;
    const weights = columns.map((c) => (Number(c.w) > 0 ? Number(c.w) : 1)), sumW = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => w * total / sumW);
    const colW = (i) => Math.max(10, widths[i] - 6);
    const cxFor = (c, x, i, textW) => c.align === 'center' ? x + (widths[i] - textW) / 2 : c.align === 'right' ? x + widths[i] - textW - 3 : x + 3;
    // Cabeçalho com quebra de linha real: títulos longos nunca invadem a coluna vizinha.
    const headLines = columns.map((c, i) => this.wrap(String(c.label ?? ''), size, colW(i)));
    const headH = Math.max(minH, Math.max(1, ...headLines.map((l) => l.length)) * lh + 4);
    const drawHead = () => {
      this.rect(this.margin, this.y - headH, total, headH, '#e8eef1'); this.rectStroke(this.margin, this.y - headH, total, headH);
      let x = this.margin;
      columns.forEach((c, i) => {
        headLines[i].forEach((ln, li) => { const wln = strW(ln, size); this.raw(ln, cxFor(c, x, i, wln), this.y - 3 - (li + 1) * lh + size * 0.25, size, 'F2', [0.2, 0.22, 0.26]); });
        if (i > 0) this.cur.push(`${col([0.8, 0.82, 0.86])} RG 0.5 w ${x} ${this.y - headH} m ${x} ${this.y} l S`);
        x += widths[i];
      });
      this.y -= headH;
    };
    if (this.y - headH - minH < this.margin + 22) this.addPage();
    drawHead();
    (rows || []).forEach((r, ri) => {
      const cellLines = columns.map((c, i) => this.wrap(r && r[i] != null ? r[i] : '', size, colW(i)));
      const h = Math.max(minH, Math.max(1, ...cellLines.map((l) => l.length)) * lh + 4);
      if (this.y - h < this.margin + 22) { this.addPage(); drawHead(); }
      if (opts.zebra && ri % 2) this.rect(this.margin, this.y - h, total, h, '#f7f9fa');
      let x = this.margin;
      columns.forEach((c, i) => {
        cellLines[i].forEach((ln, li) => { const wln = strW(ln, size); this.raw(ln, cxFor(c, x, i, wln), this.y - 3 - (li + 1) * lh + size * 0.25, size, 'F1', null); });
        if (i > 0) this.cur.push(`${col([0.85, 0.85, 0.88])} RG 0.5 w ${x} ${this.y - h} m ${x} ${this.y} l S`);
        x += widths[i];
      });
      this.rectStroke(this.margin, this.y - h, total, h); this.y -= h;
    });
    this.y -= 8; return this;
  }
  signatures(sigs, opts = {}) {
    const n = Math.max(1, sigs.length); const gap = 8; const w = (this.W - 2 * this.margin - gap * (n - 1)) / n; this.ensure(70);
    const y0 = this.y - 38; sigs.forEach((s, i) => {
      const x = this.margin + i * (w + gap); this.cur.push(`${col([0.15, 0.15, 0.2])} RG 0.7 w ${x} ${y0} m ${x + w} ${y0} l S`);
      // Placeholder de linha em branco (underscores) não é impresso: a própria linha de assinatura já o representa.
      const nm = String(s.name || '').trim(); const drawName = nm && !/^_+$/.test(nm);
      if (drawName) this.text(fitStr(nm, 8.5, w), { x, y: y0 - 2, size: 8.5, bold: true, width: w, nowrap: true });
      const roleTxt = s.role ? s.role + (s.registry ? ' · ' + s.registry : '') : '';
      if (roleTxt) this.text(fitStr(roleTxt, 7, w), { x, y: y0 - 13, size: 7, width: w, nowrap: true, color: [0.3, 0.3, 0.35] });
      let base;
      if (s.meaning) { this.text(s.meaning, { x, y: y0 - 22, size: 5.8, width: w, lh: 7 }); base = y0 - 22 - this.wrap(s.meaning, 5.8, w).length * 7; }
      else base = y0 - 23; // sem "meaning": mantém folga abaixo do cargo (antes "when" colidia com a linha do cargo)
      if (s.when) this.text(fitStr(s.when, 6.5, w), { x, y: base, size: 6.5, width: w, nowrap: true, color: [0.3, 0.3, 0.35] });
      if (s.hash) this.text(fitStr('Hash SHA-256: ' + s.hash.slice(0, 36) + '…', 5.8, w), { x, y: base - 9, size: 5.8, width: w, nowrap: true, color: [0.45, 0.45, 0.5] });
      this.y = Math.min(this.y, base - 9);
    });
    this.y = Math.min(this.y, y0) - 34; return this;
  }
  qr(x, y, size, text) { const q = qrcode(0, 'M'); q.addData(String(text)); q.make(); const n = q.getModuleCount(); const m = size / n; this.rect(x - 6, y - 6, size + 12, size + 12, '#ffffff'); this.cur.push('0 0 0 rg'); for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) this.cur.push(`${(x + c * m).toFixed(2)} ${(y + size - (r + 1) * m).toFixed(2)} ${m.toFixed(3)} ${m.toFixed(3)} re f`); return this; }
  build() {
    this.pages.forEach((p, i) => { this.cur = p; this.pageNo = i + 1; this.footer(); });
    const objs = []; const add = (s) => { objs.push(s); return objs.length; };
    add('<< /Type /Catalog /Pages 2 0 R >>');
    const kids = this.pages.map((p, i) => `${5 + i * 2} 0 R`).join(' ');
    add(`<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`);
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.pages.forEach((p, i) => { add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`); const stream = p.join('\n'); add(`<< /Length ${byteLen(stream)} >>\nstream\n${stream}\nendstream`); });
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(byteLen(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = byteLen(out); out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Title (${pdfStr(this.title).slice(1, -1)}) /Producer (SGQ Moderat v2.1) >> >>\nstartxref\n${xref}\n%%EOF`;
    const buf = new Uint8Array(byteLen(out)); for (let i = 0; i < out.length; i++) buf[i] = out.charCodeAt(i) & 0xff; return buf.buffer;
  }
}
function pdfAutoColumns(labels, rows) {
  return (labels || []).map((label, i) => {
    let maxLen = String(label ?? '').length;
    (rows || []).slice(0, 80).forEach((r) => { const cell = String(Array.isArray(r) ? (r[i] ?? '') : '').split(/\s+\/\s+|\r?\n/).join(' '); if (cell.length > maxLen) maxLen = Math.min(cell.length, 90); });
    return { label: String(label ?? '').replace(/\s+/g, ' ').trim(), w: Math.max(0.55, Math.min(3.4, Math.sqrt(maxLen / 6))) };
  });
}
function pdfHeader(title, sub, revision) {
  return (d) => {
    const boxX = d.margin, boxW = d.W - 2 * d.margin, top = d.H - d.margin;
    d.rect(boxX, top - 54, boxW, 54, '#f1f6f7');
    d.cur.push(`${col([0.1, 0.45, 0.45])} RG 1.2 w ${boxX} ${top - 54} m ${d.W - d.margin} ${top - 54} l S`);
    d.raw(fitStr(COMPANY.name.toUpperCase(), 9, boxW - 12), boxX + 6, top - 13, 9, 'F2', [0.1, 0.25, 0.25]);
    d.raw(fitStr(`AFE ${COMPANY.afe} (Anvisa) · RDC Anvisa 665/2022 · RT: ${COMPANY.rt.name} (${COMPANY.rt.registry})`, 6.4, boxW - 12), boxX + 6, top - 23, 6.4, 'F1', [0.25, 0.25, 0.3]);
    const revTxt = revision ? ('Revisão: ' + revision) : '', revW = revTxt ? strW(revTxt, 8) : 0;
    const maxTitleW = Math.max(60, boxW - 12 - (revW ? revW + 10 : 0));
    let tSize = 9.5; const titleStr = String(title ?? '');
    while (tSize > 7 && strW(titleStr, tSize) > maxTitleW) tSize -= 0.25;
    d.raw(fitStr(titleStr, tSize, maxTitleW), boxX + 6, top - 37, tSize, 'F2');
    if (revTxt) d.raw(revTxt, d.W - d.margin - revW, top - 37, 8, 'F2');
    if (sub) {
      const subStr = String(sub); const maxSubW = boxW - 12; let sSize = 7.2;
      while (sSize > 6.2 && strW(subStr, sSize) > maxSubW) sSize -= 0.2;
      d.raw(fitStr(subStr, sSize, maxSubW), boxX + 6, top - 47, sSize, 'F1', [0.3, 0.3, 0.35]);
    }
    d.y = top - 64;
  };
}
function sigBlock(entity, id, extraRole) { const s = signatureFor(entity, id); if (s) return [{ name: s.user_full_name, role: s.user_role_name || s.user_role, registry: s.user_registry, meaning: s.meaning, when: spDateTime(s.signed_at) + ' (UTC-3) · via ' + (s.auth_method === 'pin' ? 'PIN' : 'senha'), hash: s.content_sha256 }]; return [{ name: '________________________________', role: extraRole || 'Responsável Técnico', when: 'Pendente de assinatura eletrônica' }]; }
function savePDF(buf, name) { downloadBlob(new Blob([buf], { type: 'application/pdf' }), name.endsWith('.pdf') ? name : name + '.pdf'); audit('export', 'pdf', null, null, { file: name }, 'Exportação PDF'); }

/* ---------- ZIP (método armazenar, com CRC32) ---------- */
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (bytes) => { let c = -1; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const u16 = (n) => [n & 255, (n >>> 8) & 255]; const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const u8 = (s) => new TextEncoder().encode(String(s));
function buildZIP(files) { // files: [{name, data:Uint8Array|ArrayBuffer|string}]
  const parts = []; const central = []; let offset = 0; const d = new Date(); const t = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31); const dt = ((d.getFullYear() - 1980) & 127) << 9 | ((d.getMonth() + 1) & 15) << 5 | (d.getDate() & 31);
  files.forEach((f) => { const data = f.data instanceof Uint8Array ? f.data : f.data instanceof ArrayBuffer ? new Uint8Array(f.data) : u8(f.data); const name = u8(f.name); const crc = crc32(data);
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x800), ...u16(0), ...u16(t), ...u16(dt), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...name]); parts.push(lh, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x800), ...u16(0), ...u16(t), ...u16(dt), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name])); offset += lh.length + data.length; });
  const cdStart = offset; let cdSize = 0; central.forEach((c) => (cdSize += c.length));
  const all = [...parts, ...central, new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length), ...u32(cdSize), ...u32(cdStart), ...u16(0)])];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0)); let o = 0; all.forEach((p) => { out.set(p, o); o += p.length; }); return out.buffer;
}
function saveZIP(buf, name) { downloadBlob(new Blob([buf], { type: 'application/zip' }), name.endsWith('.zip') ? name : name + '.zip'); audit('export', 'zip', null, null, { file: name }, 'Exportação ZIP'); }

/* ---------- rótulos curtos para colunas de manutenção ---------- */
const MT_SHORT = { cleaning_daily: 'Limp. Diária', cleaning_weekly: 'Limp. Semanal', oil_change_yearly: 'Óleo Anual', preventive: 'Prev. Semestral', calibration: 'Calibração', thermal_check: 'Verif. Térmica', corrective: 'Corretiva' };
const mtShort = (type, label) => MT_SHORT[type] || (label ? label.slice(0, 16) : type);
/* ---------- Etiquetas QR Code (4 por folha A4) ---------- */
function qrPayload(eq) {
  let base = (S().qr_base_url || '').trim();
  if (!base && typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    base = window.location.origin + window.location.pathname;
  }
  if (base) {
    if (!base.endsWith('/')) base += '/';
    return `${base}#/qr/${eq.qr_token}`;
  }
  return `MODERAT-SGQ|${eq.tag_code}|${eq.qr_token}`;
}
async function equipmentQRLabels(equipment) {
  const d = new PDFDoc({ orientation: 'portrait', title: 'Etiquetas QR Code', footerLeft: 'Etiquetas QR Code · ' + COMPANY.name }); const per = 4;
  const draw = (eq, x, y) => { const w = 248, h = 375; d.rectStroke(x, y - h, w, h, [0.15, 0.15, 0.2]); d.cur.push('1.2 w ' + x + ' ' + (y - h) + ' ' + w + ' ' + h + ' re S'); d.raw(COMPANY.name, x + 10, y - 16, 8, 'F2', [0.1, 0.25, 0.25]); d.raw('SGQ · AFE ' + COMPANY.afe, x + 10, y - 26, 6.5, 'F1', [0.3, 0.3, 0.35]);
    d.qr(x + (w - 170) / 2, y - 232, 170, qrPayload(eq)); const tw = strW(eq.tag_code, 20); d.raw(eq.tag_code, x + (w - tw) / 2, y - 254, 20, 'F2'); const name = eq.name.length > 32 ? eq.name.slice(0, 30) + '…' : eq.name; d.raw(name, x + (w - strW(name, 10)) / 2, y - 268, 10, 'F1'); const info = `${eq.department || '—'}${eq.category ? ' · ' + eq.category : ''}`.slice(0, 50); d.raw(info, x + (w - strW(info, 7.5)) / 2, y - 282, 7.5, 'F1', [0.3, 0.3, 0.35]); const hint = 'Aponte a câmera do celular: ficha + ações rápidas'; d.raw(hint, x + (w - strW(hint, 6.5)) / 2, y - 335, 6.5, 'F1', [0.45, 0.45, 0.5]); };
  equipment.forEach((eq, n) => { if (n && n % per === 0) d.addPage(); const i = n % per; draw(eq, 40 + (i % 2) * 272, d.H - 30 - Math.floor(i / 2) * 397); });
  return d.build();
}
