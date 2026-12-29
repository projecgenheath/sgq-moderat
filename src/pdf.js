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
    if (this.watermarkText) { const size = 44; const wdt = strW(this.watermarkText, size); const a = 0.819, b = 0.574; s.push(`q 0.06 rg BT /F2 ${size} Tf ${a} ${b} ${-b} ${a} ${(this.W / 2 - wdt / 2).toFixed(1)} ${(this.H / 2 - wdt * b / 2).toFixed(1)} Tm ${pdfStr(this.watermarkText)} Tj ET Q`); }
  }
  raw(text, x, y, size, font, color) { this.cur.push(`BT /${font || 'F1'} ${size} Tf ${col(color)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfStr(text)} Tj ET`); }
  wrap(text, size, width) { const out = []; String(text ?? '').split(/\r?\n/).forEach((para) => { let line = ''; for (const word of para.split(/\s+/)) { if (!word) continue; const t = line ? line + ' ' + word : word; if (strW(t, size) > width && line) { out.push(line); line = word; } else line = t; } out.push(line); }); return out; }
  text(text, opts = {}) {
    const size = opts.size || 9.5, x = opts.x || this.margin, w = opts.width || this.W - this.margin - x, lh = opts.lh || size * 1.35;
    const lines = opts.nowrap ? [String(text ?? '')] : this.wrap(text, size, w); const start = opts.y != null ? opts.y : this.y;
    if (opts.y == null) this.ensure(lines.length * lh);
    lines.forEach((ln, i) => { const cx = opts.align === 'center' ? x + (w - strW(ln, size)) / 2 : opts.align === 'right' ? this.W - this.margin - strW(ln, size) : x; this.raw(ln, cx, start - (i + 1) * lh + size * 0.25, size, opts.bold ? 'F2' : 'F1', opts.color); });
    if (opts.y == null) this.y = start - lines.length * lh - (opts.gap || 0); return opts.y == null ? this.y : start - lines.length * lh;
  }
  heading(text, size = 11) { this.ensure(size * 2.5); this.y -= 4; this.text(text, { size, bold: true, gap: 3 }); return this; }
  hr() { this.ensure(12); this.y -= 4; this.cur.push(`${col([0.7, 0.7, 0.75])} RG 0.6 w ${this.margin} ${this.y} m ${this.W - this.margin} ${this.y} l S`); this.y -= 8; return this; }
  rectStroke(x, y, w, h, c) { this.cur.push(`${col(c || [0.6, 0.6, 0.65])} RG 0.5 w ${x} ${y} ${w} ${h} re S`); }
  rect(x, y, w, h, fill) { this.cur.push(`${col(fill || '#ffffff')} rg ${x} ${y} ${w} ${h} re f`); }
  table(columns, rows, opts = {}) {
    const size = opts.size || 8.5, lh = size * 1.3, total = this.W - 2 * this.margin, widths = columns.map((c) => (c.w || 1) * total / columns.reduce((a, c) => a + (c.w || 1), 0)); const minH = opts.minH || lh + 4;
    const drawHead = () => { this.rect(this.margin, this.y - minH, total, minH, '#e8eef1'); this.rectStroke(this.margin, this.y - minH, total, minH); let x = this.margin; columns.forEach((c, i) => { this.raw(c.label, x + 3, this.y - minH + (minH - size) / 2 + 1, size, 'F2', [0.2, 0.22, 0.26]); x += widths[i]; }); this.y -= minH; };
    drawHead();
    rows.forEach((r, ri) => {
      const cellLines = columns.map((c, i) => this.wrap(r[i], size, widths[i] - 6)); const h = Math.max(minH, Math.max(...cellLines.map((l) => l.length)) * lh + 4);
      if (this.y - h < this.margin + 22) { this.addPage(); drawHead(); }
      if (opts.zebra && ri % 2) this.rect(this.margin, this.y - h, total, h, '#f7f9fa');
      let x = this.margin; columns.forEach((c, i) => { cellLines[i].forEach((ln, li) => { const wln = strW(ln, size); const cx = c.align === 'center' ? x + (widths[i] - wln) / 2 : c.align === 'right' ? x + widths[i] - wln - 3 : x + 3; this.raw(ln, cx, this.y - 3 - (li + 1) * lh + size * 0.25, size, 'F1', null); }); this.cur.push(`${col([0.85, 0.85, 0.88])} RG 0.5 w ${x} ${this.y - h} m ${x} ${this.y} l S`); x += widths[i]; });
      this.rectStroke(this.margin, this.y - h, total, h); this.y -= h;
    });
    this.y -= 8; return this;
  }
  signatures(sigs, opts = {}) {
    const n = Math.max(1, sigs.length); const gap = 8; const w = (this.W - 2 * this.margin - gap * (n - 1)) / n; this.ensure(70);
    const y0 = this.y - 38; sigs.forEach((s, i) => { const x = this.margin + i * (w + gap); this.cur.push(`${col([0.15, 0.15, 0.2])} RG 0.7 w ${x} ${y0} m ${x + w} ${y0} l S`); this.text(s.name || '', { x, y: y0 - 2, size: 8.5, bold: true, width: w, nowrap: true }); this.text(s.role ? s.role + (s.registry ? ' · ' + s.registry : '') : '', { x, y: y0 - 13, size: 7, width: w, nowrap: true, color: [0.3, 0.3, 0.35] }); if (s.meaning) this.text(s.meaning, { x, y: y0 - 22, size: 5.8, width: w, lh: 7 }); const base = s.meaning ? y0 - 22 - this.wrap(s.meaning, 5.8, w).length * 7 : y0 - 18; if (s.when) this.text(s.when, { x, y: base, size: 6.5, width: w, nowrap: true, color: [0.3, 0.3, 0.35] }); if (s.hash) this.text('Hash SHA-256: ' + s.hash.slice(0, 36) + '…', { x, y: base - 9, size: 5.8, width: w, nowrap: true, color: [0.45, 0.45, 0.5] }); this.y = Math.min(this.y, base - 9); });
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
function pdfHeader(title, sub, revision) {
  return (d) => {
    d.rect(d.margin, d.H - d.margin - 54, d.W - 2 * d.margin, 54, '#f1f6f7'); d.cur.push(`${col([0.1, 0.45, 0.45])} RG 1.2 w ${d.margin} ${d.H - d.margin - 54} m ${d.W - d.margin} ${d.H - d.margin - 54} l S`);
    d.raw(COMPANY.name.toUpperCase(), d.margin + 6, d.H - d.margin - 13, 9, 'F2', [0.1, 0.25, 0.25]);
    d.raw(`AFE ${COMPANY.afe} (Anvisa) · RDC Anvisa 665/2022 · RT: ${COMPANY.rt.name} (${COMPANY.rt.registry})`, d.margin + 6, d.H - d.margin - 23, 6.4, 'F1', [0.25, 0.25, 0.3]);
    d.raw(title, d.margin + 6, d.H - d.margin - 37, 9.5, 'F2'); if (sub) d.raw(sub.slice(0, 140), d.margin + 6, d.H - d.margin - 47, 7.2, 'F1', [0.3, 0.3, 0.35]);
    if (revision) { const r = 'Revisão: ' + revision; d.raw(r, d.W - d.margin - strW(r, 8), d.H - d.margin - 37, 8, 'F2'); }
    d.y = d.H - d.margin - 64;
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
