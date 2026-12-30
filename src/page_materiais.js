/* ============================================================
   PÁGINAS — Recebimento de matéria-prima por caixas/volumes,
   aprovação individual/em lote, rótulos QR, ficha do volume e
   rastreabilidade bidirecional (produto final ↔ matéria-prima).
   Integra Fornecedores/Compras, Produtos/Matérias-primas e Produção/DHR.
   ============================================================ */
const MF_ACT_LABEL = { created: 'Recebimento criado (quarentena)', approved: 'Aprovado / liberado para produção', rejected: 'Reprovado / bloqueado', reopened: 'Reaberto para quarentena', consumed: 'Consumido em produção', consumption_reversed: 'Consumo estornado (saldo devolvido)', label_printed: 'Rótulo impresso (1ª via)', label_reprinted: 'Rótulo reimpresso' };

function volStatusBadge(vol) {
  const st = MaterialFlow.statusOf(vol); const consumed = MaterialFlow.consumedQty(vol.id);
  let html = badge(st.label, st.color, `title="${escAttr(st.help || '')}"`);
  if (vol.status === 'approved' && consumed > 0 && st.key === 'approved') html += ' ' + badge('parcial', 'blue');
  return html;
}
function volQrPayload(vol) {
  let base = (S().qr_base_url || '').trim();
  if (!base && typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) base = window.location.origin + window.location.pathname;
  if (base) { if (!base.endsWith('/')) base += '/'; return `${base}#/qr/${vol.qr_token}`; }
  return `MODERAT-SGQ|MP|${vol.code}|${vol.qr_token}`;
}
function volQrSvg(vol, cellSize = 3) {
  try { const q = qrcode(0, 'M'); q.addData(volQrPayload(vol)); q.make(); return q.createSvgTag({ cellSize: cellSize || 3, margin: 2 }); } catch (e) { return '<span class="badge red">QR indisponível</span>'; }
}
function volQtyText(vol) { const av = MaterialFlow.availableQty(vol); return `${fmtNum(av)} / ${fmtNum(vol.qty)} ${esc(vol.unit || 'un')}`; }

/* ---------- PDF de rótulos (A4: 8 ou 4 etiquetas por folha) ---------- */
async function volumeLabelsPDF(volumes, layout) {
  const lyt = layout === 'a4-4' ? 'a4-4' : 'a4-8'; const per = lyt === 'a4-4' ? 4 : 8; const cols = 2, rows = lyt === 'a4-4' ? 2 : 4;
  const d = new PDFDoc({ orientation: 'portrait', title: 'Rótulos de matéria-prima — ' + COMPANY.name, footerLeft: 'Rótulos QR de volumes · ' + COMPANY.name + ' · AFE ' + COMPANY.afe });
  const M = 25, W = 262, Hh = lyt === 'a4-4' ? 372 : 184, GX = 21, GY = 10;
  const clip = (s, n) => { const t = String(s == null ? '' : s); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const draw = (v, x, top) => {
    const y = top - Hh;
    d.rect(x, y, W, Hh, '#ffffff'); d.cur.push('0.1 0.1 0.15 RG 1 w ' + x + ' ' + y + ' ' + W + ' ' + Hh + ' re S');
    d.raw(clip(COMPANY.name, 44), x + 8, top - 12, 7, 'F2', [0.06, 0.22, 0.22]); d.raw('CONTROLE DE MATÉRIA-PRIMA · ' + (v.receipt_code || '—'), x + 8, top - 21, 5.8, 'F1', [0.35, 0.35, 0.4]);
    if (lyt === 'a4-8') {
      const qs = 96; d.qr(x + 10, top - 28 - qs, qs, volQrPayload(v));
      const tx = x + 116, tw = W - 122;
      d.raw(clip(v.code, 22), tx, top - 42, 12.5, 'F2');
      d.text(clip(v.material_name, 46), { x: tx, y: top - 52, size: 7.5, width: tw, nowrap: true });
      d.raw(clip('Lote forn.: ' + (v.supplier_lot || '—'), 30), tx, top - 69, 7, 'F1');
      d.raw(clip('Fornecedor: ' + (v.supplier_name || '—'), 32), tx, top - 80, 6.6, 'F1', [0.3, 0.3, 0.35]);
      d.raw('Validade: ' + fmtDate(v.expiry_date), tx, top - 96, 8.5, 'F2');
      d.raw('Volume ' + (v.seq || 1) + ' de ' + (((MaterialFlow.receiptById(v.receipt_id) || {}).volumes_count) || 1) + ' · ' + fmtNum(v.qty) + ' ' + (v.unit || 'un'), tx, top - 109, 6.6, 'F1');
      d.raw('Recebido em ' + fmtDate(v.received_at), tx, top - 120, 6.2, 'F1', [0.35, 0.35, 0.4]);
      d.raw('QR ' + String(v.qr_token || '').slice(0, 20), tx, top - 131, 5.8, 'F1', [0.45, 0.45, 0.5]);
      d.cur.push('0.75 0.75 0.8 RG 0.5 w ' + (x + 8) + ' ' + (y + 26) + ' m ' + (x + W - 8) + ' ' + (y + 26) + ' l S');
      d.raw('Aponte a câmera: ficha do volume, aprovar/reprovar e rastreabilidade.', x + 8, y + 16, 5.8, 'F1', [0.35, 0.35, 0.4]);
      d.raw('Impresso em ' + spDateTime(nowUTC()).slice(0, 16) + ' · ' + (v.prints ? ((+v.prints + 1) + 'ª via') : '1ª via'), x + 8, y + 6, 5.6, 'F1', [0.45, 0.45, 0.5]);
      return;
    }
    const qs = 170; d.qr(x + (W - qs) / 2, top - 36 - qs, qs, volQrPayload(v));
    const cw = strW(v.code, 17); d.raw(v.code, x + Math.max(6, (W - cw) / 2), top - 230, 17, 'F2');
    const m1 = clip(v.material_name, 40); d.raw(m1, x + Math.max(6, (W - strW(m1, 8.5)) / 2), top - 246, 8.5, 'F1');
    const l1 = clip('Lote do fornecedor: ' + (v.supplier_lot || '—'), 46); d.raw(l1, x + Math.max(6, (W - strW(l1, 7.5)) / 2), top - 260, 7.5, 'F1', [0.3, 0.3, 0.35]);
    const f1 = clip('Fornecedor: ' + (v.supplier_name || '—'), 46); d.raw(f1, x + Math.max(6, (W - strW(f1, 7.5)) / 2), top - 273, 7.5, 'F1', [0.3, 0.3, 0.35]);
    const e1 = 'Validade: ' + fmtDate(v.expiry_date) + ' · Volume ' + (v.seq || 1) + ' de ' + (((MaterialFlow.receiptById(v.receipt_id) || {}).volumes_count) || 1) + ' · ' + fmtNum(v.qty) + ' ' + (v.unit || 'un');
    d.raw(e1, x + Math.max(6, (W - strW(e1, 8)) / 2), top - 292, 8, 'F2');
    const h1 = 'Aponte a câmera: ficha do volume, aprovar/reprovar e rastreabilidade.'; d.raw(h1, x + Math.max(6, (W - strW(h1, 6.2)) / 2), top - 332, 6.2, 'F1', [0.4, 0.4, 0.45]);
    d.raw('Impresso em ' + spDateTime(nowUTC()).slice(0, 16) + ' · ' + (v.prints ? ((+v.prints + 1) + 'ª via') : '1ª via'), x + 8, y + 7, 5.8, 'F1', [0.45, 0.45, 0.5]);
  };
  volumes.forEach((v, n) => { if (n && n % per === 0) d.addPage(); const k = n % per; draw(v, M + (k % cols) * (W + GX), d.H - 24 - Math.floor(k / cols) * (Hh + GY)); });
  return d.build();
}
async function printVolumeLabels(volumes, opts = {}) {
  require('fornecedores', 'R', 'Imprimir rótulos de volumes');
  const list = (volumes || []).filter(Boolean); if (!list.length) { toast('Selecione ao menos um volume para imprimir.', 'warn'); return null; }
  const layout = opts.layout === 'a4-4' ? 'a4-4' : 'a4-8';
  const pdf = await volumeLabelsPDF(list, layout);
  const name = list.length === 1 ? 'Rotulo_MP_' + sanitizeFileName(list[0].code) + '.pdf' : 'Rotulos_MP_' + list.length + '_volumes.pdf';
  savePDF(pdf, name);
  const done = await MaterialFlow.registerPrint(list.map((v) => v.id), { layout, reprint: !!opts.reprint });
  toast(`${done.length} rótulo(s) ${done.every((v) => (+v.prints || 0) > 1) ? 'reimpresso(s)' : 'impresso(s)'} (${layout === 'a4-4' ? 'A4 · 4 etiquetas' : 'A4 · 8 etiquetas'}).`, 'ok');
  return done;
}

/* ---------- Aprovação / reprovação / reabertura ---------- */
function approveVolumeUI(volumes, opts = {}) {
  require('fornecedores', 'A', 'Aprovar volumes'); const list = (volumes || []).filter((v) => v && v.status === 'quarantine');
  if (!list.length) { toast('Nenhum volume em "Aguardando aprovação" na seleção.', 'warn'); return; }
  modal({ title: `Aprovar ${list.length === 1 ? 'volume' : list.length + ' volumes'} e liberar para produção`, size: 'lg',
    body: `<div class="alert info">A aprovação é registrada individualmente por volume/QR, com responsável, data/hora e observação. Somente os volumes marcados abaixo serão aprovados; os não marcados continuam em quarentena.</div>
      <div class="mf-check-list mt12">${list.map((v) => `<label class="chk mf-check"><input type="checkbox" data-approve="${v.id}" checked><span class="grow"><b class="mono">${esc(v.code)}</b> · ${esc(v.material_name)}<br><small>Lote do fornecedor ${esc(v.supplier_lot || '—')} · val. ${fmtDate(v.expiry_date)} · ${fmtNum(v.qty)} ${esc(v.unit || 'un')} · ${esc(v.supplier_name || '—')}</small></span></label>`).join('')}</div>
      <div class="row mt8"><button class="btn sm" id="mf-sel-all" type="button">Marcar todos</button><button class="btn sm" id="mf-sel-none" type="button">Desmarcar todos</button><span class="hint" id="mf-sel-count"></span></div>
      <label class="fld mt12">Observação da aprovação (opcional)<input type="text" name="note" id="mf-approve-note" placeholder="Ex.: inspeção visual conforme POP-004, certificado do fornecedor conferido"></label>`,
    foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Aprovar e liberar selecionados</button>`,
    onMount: (b, close) => {
      const count = () => { const n = b.querySelectorAll('[data-approve]:checked').length; const c = b.querySelector('#mf-sel-count'); if (c) c.textContent = `${n} de ${list.length} marcado(s)`; const ok = b.parentElement.querySelector('[data-a=ok]'); if (ok) { ok.disabled = n === 0; ok.textContent = n ? `Aprovar e liberar ${n} volume(s)` : 'Selecione volumes'; } return n; };
      b.querySelectorAll('[data-approve]').forEach((cb) => (cb.onchange = count)); count();
      b.querySelector('#mf-sel-all').onclick = () => { b.querySelectorAll('[data-approve]').forEach((cb) => (cb.checked = true)); count(); };
      b.querySelector('#mf-sel-none').onclick = () => { b.querySelectorAll('[data-approve]').forEach((cb) => (cb.checked = false)); count(); };
      b.parentElement.querySelector('[data-a=c]').onclick = close;
      b.parentElement.querySelector('[data-a=ok]').onclick = async () => {
        const ids = [...b.querySelectorAll('[data-approve]:checked')].map((cb) => cb.dataset.approve); const note = b.querySelector('#mf-approve-note').value.trim();
        if (!ids.length) { toast('Marque ao menos um volume.', 'warn'); return; }
        try { const res = await MaterialFlow.approveVolumes(ids, { note }); close(); toast(`${res.approved.length} volume(s) aprovado(s) e liberado(s): ${res.approved.map((v) => v.code).join(', ')}${res.skipped.length ? ` · ${res.skipped.length} ignorado(s) (${res.skipped.map((s) => s.code || s.id).join(', ')})` : ''}`, res.skipped.length ? 'warn' : 'ok', 7000); route(); } catch (e) { toast(e.message, 'err'); }
      };
    } });
}
function rejectVolumeUI(vol) {
  require('fornecedores', 'A', 'Reprovar volume');
  modal({ title: 'Reprovar e bloquear volume ' + vol.code, body: `<div class="alert err">O volume será marcado como <b>Reprovado / Bloqueado</b> e não poderá ser consumido em Produção/DHR. Uma Não Conformidade (NC) será aberta automaticamente e ficará vinculada ao volume e ao fornecedor.</div><label class="fld mt12">Motivo / observação da reprovação *<textarea name="note" id="mf-reject-note" placeholder="Ex.: embalagem violada, validade divergente da NF, desvio visual no tecido…"></textarea></label>`, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn danger" data-a="ok">Reprovar volume e abrir NC</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = close; b.parentElement.querySelector('[data-a=ok]').onclick = async () => { const note = b.querySelector('#mf-reject-note').value.trim(); if (note.length < 3) { toast('Informe o motivo da reprovação.', 'warn'); return; } try { const res = await MaterialFlow.rejectVolume(vol.id, note); close(); toast(`Volume ${vol.code} reprovado e bloqueado.${res.nc ? ' NC ' + res.nc.code + ' aberta automaticamente.' : ''}`, 'warn', 7000); route(); } catch (e) { toast(e.message, 'err'); } }; } });
}
function reopenVolumeUI(vol) {
  require('fornecedores', 'A', 'Reabrir volume');
  modal({ title: 'Reabrir volume ' + vol.code + ' para quarentena', body: `<p class="hint">O volume volta para "Aguardando aprovação" e poderá ser aprovado ou reprovado novamente. O histórico e a NC eventualmente aberta são preservados.</p><label class="fld mt12">Motivo da reabertura *<input type="text" name="note" id="mf-reopen-note" placeholder="Ex.: laudo do fornecedor reavaliado pelo RT"></label>`, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Reabrir para quarentena</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = close; b.parentElement.querySelector('[data-a=ok]').onclick = async () => { const note = b.querySelector('#mf-reopen-note').value.trim(); if (note.length < 3) { toast('Informe o motivo da reabertura.', 'warn'); return; } try { await MaterialFlow.reopenVolume(vol.id, note); close(); toast(`Volume ${vol.code} reaberto para quarentena.`, 'ok'); route(); } catch (e) { toast(e.message, 'err'); } }; } });
}

/* ---------- Ficha do volume (rota #/volumes/:id e QR #/qr/:token) ---------- */
function volumeFichaHTML(vol) {
  const s = DB.state; const receipt = MaterialFlow.receiptById(vol.receipt_id) || {}; const st = MaterialFlow.statusOf(vol); const events = MaterialFlow.historyOf(vol.id).slice().reverse(); const batches = MaterialFlow.batchesOfVolume(vol);
  const canA = can('fornecedores', 'A'); const canR = can('fornecedores', 'R'); const canC = can('fornecedores', 'C'); const left = vol.expiry_date ? daysBetween(todayISO(), vol.expiry_date) : null;
  const actions = [];
  if (vol.status === 'quarantine' && canA) actions.push(`<button class="btn primary big" data-vact="approve">✅ Aprovar / liberar</button><button class="btn danger big" data-vact="reject">⛔ Reprovar / bloquear</button>`);
  if (vol.status === 'rejected' && canA) actions.push(`<button class="btn big" data-vact="reopen">↩ Reabrir para quarentena</button>`);
  if (canR) actions.push(`<button class="btn big" data-vact="print">🖨 ${vol.prints ? 'Reimprimir rótulo' : 'Imprimir rótulo'}</button>`);
  if (canC && vol.status !== 'rejected') actions.push(`<button class="btn big" data-vact="trace">🔎 Onde foi usado (recall)</button>`);
  return `${crumbs([{ label: 'Fornecedores', href: '#/fornecedores' }, { label: 'Volumes', href: '#/fornecedores?tab=volumes' }, { label: vol.code }])}
    ${pageHead(`<span class="mono">${esc(vol.code)}</span> ${volStatusBadge(vol)}`, '', `${esc(vol.material_name)} · Recebimento <a href="#/fornecedores?tab=recebimentos&amp;rec=${encodeURIComponent(vol.receipt_id)}" class="mono">${esc(vol.receipt_code || receipt.code || '—')}</a> · Lote do fornecedor <b class="mono">${esc(vol.supplier_lot || '—')}</b>`)}
    ${vol.status === 'quarantine' ? `<div class="alert warn mb12">⏳ <b>Aguardando aprovação:</b> este volume está em quarentena e <b>não pode ser consumido</b> em Produção/DHR/ordem de produção até ser Aprovado/Liberado.</div>` : ''}
    ${vol.status === 'rejected' ? `<div class="alert err mb12">⛔ <b>Reprovado / Bloqueado:</b> consumo bloqueado em Produção/DHR.${vol.nc_id && by(s.non_conformities, vol.nc_id) ? ` NC vinculada: <a href="#/nc-capas/${vol.nc_id}">${esc(by(s.non_conformities, vol.nc_id).code)}</a>.` : ''}${vol.rejection_note ? ` Motivo: ${esc(vol.rejection_note)}.` : ''}</div>` : ''}
    ${st.key === 'expired' ? `<div class="alert err mb12">⛔ <b>Volume vencido</b> em ${fmtDate(vol.expiry_date)}: consumo bloqueado pelo FEFO.</div>` : (st.key === 'approved' && left != null && left <= 15 ? `<div class="alert warn mb12">⚠️ Validade próxima: vence em ${fmtDate(vol.expiry_date)} (${left} dia(s)).</div>` : '')}
    <div class="mf-ficha">
      <div class="card mf-qr-card"><div class="mf-qr-box">${volQrSvg(vol, 4)}</div><div class="mono mf-qr-code">${esc(vol.code)}</div><div class="hint center">QR único deste volume<br>Escaneie para abrir esta ficha</div>${actions.length ? `<div class="mf-actions">${actions.join('')}</div>` : ''}</div>
      <div class="card"><h2>Dados do volume</h2><dl class="kv">
        <dt>Matéria-prima / produto</dt><dd>${esc(vol.material_name)}</dd>
        <dt>Fornecedor</dt><dd>${vol.supplier_id ? `<a href="#/fornecedores/${vol.supplier_id}">${esc(vol.supplier_name || '—')}</a>` : esc(vol.supplier_name || '—')}</dd>
        <dt>Lote do fornecedor</dt><dd class="mono">${esc(vol.supplier_lot || '—')}</dd>
        <dt>Nota fiscal / recebimento</dt><dd>${esc(vol.nf_number || '—')} · ${esc(vol.receipt_code || '—')} (recebido em ${fmtDate(vol.received_at)})</dd>
        <dt>Fabricação / validade</dt><dd>${vol.manufacture_date ? fmtDate(vol.manufacture_date) + ' · ' : ''}<b>${fmtDate(vol.expiry_date)}</b>${left != null ? ` (${left < 0 ? 'vencido há ' + Math.abs(left) + ' dia(s)' : left + ' dia(s) restante(s)'})` : ''}</dd>
        <dt>Quantidade</dt><dd><b>${fmtNum(vol.qty)} ${esc(vol.unit || 'un')}</b> neste volume · disponível <b>${fmtNum(MaterialFlow.availableQty(vol))}</b> · consumido ${fmtNum(MaterialFlow.consumedQty(vol.id))} · <span class="mono">${esc(String(vol.seq || 1) + '/' + (receipt.volumes_count || '?'))}</span> no recebimento</dd>
        <dt>Situação</dt><dd>${volStatusBadge(vol)}</dd>
        <dt>Aprovação / reprovação</dt><dd>${vol.status === 'approved' ? `${esc(vol.approved_by_name || '—')} em ${fmtDateTime(vol.approved_at)}${vol.approval_note ? ' · ' + esc(vol.approval_note) : ''}` : vol.status === 'rejected' ? `${esc(vol.rejected_by_name || '—')} em ${fmtDateTime(vol.rejected_at)}${vol.rejection_note ? ' · ' + esc(vol.rejection_note) : ''}` : 'Pendente de aprovação do responsável'}${vol.legacy_input_lot_id ? '<br><small class="muted">Volume migrado do cadastro legado de insumos (input_lots) — vínculo preservado.</small>' : ''}</dd>
        <dt>Rótulo / QR</dt><dd>${vol.prints ? `${vol.prints} via(s) · última em ${fmtDateTime(vol.last_printed_at)} por ${esc(vol.last_printed_by_name || userName(vol.last_printed_by) || '—')}` : 'Ainda não impresso'} · token <span class="mono">${esc(vol.qr_token || '—')}</span></dd>
        ${receipt.notes ? `<dt>Observações do recebimento</dt><dd>${esc(receipt.notes)}</dd>` : ''}
      </dl></div>
    </div>
    <h3 class="section-title">Rastreabilidade — produto final que consumiu este volume <small>(recall por volume / lote / fornecedor)</small></h3>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Lote do produto final</th><th>Produto</th><th>OP</th><th>Quantidade consumida</th><th>Consumido em</th><th>Situação do lote</th></tr></thead><tbody>${batches.length ? batches.map((b) => { const inp = (b.inputs || []).find((i) => i.volume_id === vol.id || (!i.volume_id && vol.legacy_input_lot_id && i.input_lot_id === vol.legacy_input_lot_id)) || {}; return `<tr><td><a href="#/producao/${b.id}" class="mono"><b>${esc(b.batch_code)}</b></a></td><td>${esc(b.product_name || '—')}</td><td>${esc(b.erp_op_number || '—')}</td><td>${fmtNum(inp.qty)} ${esc(vol.unit || 'un')}</td><td>${fmtDateTime(inp.consumed_at)}</td><td>${badge(BATCH_STATUS_LABEL[b.status] || b.status, STATUS_COLOR[b.status] || 'gray')}</td></tr>`; }).join('') : `<tr><td class="empty" colspan="6">Este volume ainda não foi consumido em nenhum lote de produção.${st.key === 'quarantine' || st.key === 'rejected' ? ' O consumo está bloqueado enquanto não estiver Aprovado/Liberado.' : ''}</td></tr>`}</tbody></table></div>
    <h3 class="section-title">Histórico do volume <small>(append-only · responsável, data/hora e observação)</small></h3>
    ${events.length ? `<div class="timeline">${events.map((e) => `<div class="tl-item"><div><b>${esc(MF_ACT_LABEL[e.action] || e.action)}</b> <span class="badge blue">${esc(String(e.sp_at || e.at || '').replace('T', ' ').slice(0, 16))}</span> <span class="muted">por ${esc(e.by_name || '—')}</span></div>${e.note ? `<div class="small">${esc(e.note)}</div>` : ''}</div>`).join('')}</div>` : '<p class="muted">Sem eventos.</p>'}`;
}
function bindVolumeActions(root, vol) {
  root.querySelectorAll('[data-vact]').forEach((btn) => (btn.onclick = async () => {
    const a = btn.dataset.vact;
    try {
      if (a === 'approve') return approveVolumeUI([MaterialFlow.volumeById(vol.id)]);
      if (a === 'reject') return rejectVolumeUI(MaterialFlow.volumeById(vol.id));
      if (a === 'reopen') return reopenVolumeUI(MaterialFlow.volumeById(vol.id));
      if (a === 'print') return printVolumeLabels([MaterialFlow.volumeById(vol.id)], { reprint: (+vol.prints || 0) > 0 }).then(() => route());
      if (a === 'trace') return traceUI(vol.code);
    } catch (e) { if (e.code !== 499) toast(e.message, 'err'); }
  }));
}
Routes.volumes = { module: 'fornecedores', render: async (p, q, main) => { require('fornecedores', 'V'); const vol = MaterialFlow.volumeById(p[0]); if (!vol) throw new AppError('Volume não encontrado.'); main.innerHTML = volumeFichaHTML(vol); bindVolumeActions(main, vol); } };
Routes.volume_detalhe = { module: 'fornecedores', render: async (p, q, main) => Routes.volumes.render(p, q, main) };

/* ---------- Formulário de recebimento (gera 1 volume + QR por caixa) ---------- */
function receiptForm(prefill = {}) {
  require('fornecedores', 'C', 'Registrar recebimento de matéria-prima'); const s = DB.state; const sups = (s.suppliers || []).filter((x) => x.is_active !== false);
  const mats = [...new Set([...(s.material_volumes || []).map((v) => v.material_name), ...(s.input_lots || []).map((l) => l.input_name), ...sups.map((x) => x.supplied_item)].filter(Boolean))].sort();
  if (!sups.length) { toast('Cadastre um fornecedor antes de registrar o recebimento.', 'warn'); return supplierForm(null); }
  modal({ title: 'Receber matéria-prima — controle por caixas/volumes', size: 'lg',
    body: `<div class="alert info mb12">Cada caixa/volume gera um <b>código sequencial único</b> (ex.: <span class="mono">MP-${todayISO().slice(0, 4)}-0001-01</span>, <span class="mono">-02</span>, <span class="mono">-03</span>) e um <b>QR próprio</b>, mesmo compartilhando o lote do fornecedor. Todos nascem <b>Aguardando aprovação</b> — o consumo em produção fica bloqueado até a aprovação individual ou em lote.</div>
      <div class="form-grid">
        ${field('Fornecedor *', `<select name="supplier_id"><option value="">Selecione…</option>${sups.map((x) => `<option value="${x.id}" ${prefill.supplier_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`)}
        ${field('Matéria-prima / produto *', `<input type="text" name="material_name" list="mf-materials" value="${escAttr(prefill.material_name || '')}" placeholder="Ex.: Malha de poliamida com elastano" autocomplete="off"><datalist id="mf-materials">${mats.map((m) => `<option value="${escAttr(m)}"></option>`).join('')}</datalist>`)}
        ${field('Lote do fornecedor *', inp('supplier_lot', `placeholder="Ex.: MP-2026/1180"`))}
        ${field('Nota fiscal (NF)', inp('nf_number', `placeholder="Ex.: 001234"`))}
        ${field('Data de fabricação', `<input type="date" name="manufacture_date">`)}
        ${field('Validade *', `<input type="date" name="expiry_date">`)}
        ${field('Data de recebimento *', `<input type="date" name="received_at" value="${todayISO()}">`)}
        ${field('Nº de caixas / volumes *', `<input type="number" name="volumes_count" min="1" max="200" step="1" value="1">`)}
        ${field('Quantidade por volume *', `<input type="number" name="qty_per_volume" min="0.001" step="0.001" placeholder="Ex.: 40">`)}
        ${field('Unidade', `<select name="unit">${['un', 'kg', 'g', 'm', 'rolo', 'caixa', 'par'].map((u) => `<option>${u}</option>`).join('')}</select>`)}
      </div>
      <div id="mf-preview" class="mf-preview mt12"></div>
      <label class="fld mt12">Observações do recebimento<input type="text" name="notes" placeholder="Ex.: conferido lacre e certificado do fornecedor"></label>`,
    foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Gerar volumes, códigos e QRs</button>`,
    onMount: (b, close) => {
      const get = (n) => b.querySelector(`[name=${n}]`).value.trim();
      const preview = () => { const n = Math.min(200, Math.max(0, Math.round(+get('volumes_count') || 0))); const q = +get('qty_per_volume') || 0; const y = (get('received_at') || todayISO()).slice(0, 4); const p = b.querySelector('#mf-preview'); if (!p) return; if (!n) { p.innerHTML = ''; return; } const codes = Array.from({ length: Math.min(n, 6) }, (_, i) => `MP-${y}-(próximo)-${pad2(i + 1)}`); p.innerHTML = `<div class="alert ok"><b>${n} volume(s)</b> serão criados, cada um com código e QR exclusivos${q ? ` · ${fmtNum(n * q)} ${esc(get('unit') || 'un')} no total` : ''}.<br><span class="mono">${esc(codes.join(' · '))}${n > 6 ? ' · …' : ''}</span></div>`; };
      b.querySelectorAll('[name=volumes_count],[name=qty_per_volume],[name=received_at],[name=unit]').forEach((el) => el.addEventListener('input', preview)); preview();
      b.parentElement.querySelector('[data-a=c]').onclick = close;
      b.parentElement.querySelector('[data-a=ok]').onclick = async () => {
        try {
          const res = await MaterialFlow.createReceipt({ supplier_id: get('supplier_id'), material_name: get('material_name'), supplier_lot: get('supplier_lot'), nf_number: get('nf_number'), manufacture_date: get('manufacture_date'), expiry_date: get('expiry_date'), received_at: get('received_at'), volumes_count: +get('volumes_count'), qty_per_volume: +get('qty_per_volume'), unit: get('unit'), notes: get('notes') });
          close(); toast(`Recebimento ${res.receipt.code} criado: ${res.volumes.length} volume(s) em quarentena.`, 'ok', 6000); route(); receiptResultUI(res);
        } catch (e) { toast(e.message, 'err'); }
      };
    } });
}
function receiptResultUI(res) {
  modal({ title: `Recebimento ${res.receipt.code} — volumes gerados`, size: 'lg',
    body: `<div class="alert warn mb12">⏳ Os ${res.volumes.length} volume(s) abaixo estão <b>Aguardando aprovação</b>. Imprima os rótulos e aprove individualmente ou em lote (RT/Diretoria) para liberar o consumo.</div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Volume</th><th>QR (token)</th><th>Status</th></tr></thead><tbody>${res.volumes.map((v) => `<tr><td><a href="#/volumes/${v.id}" class="mono"><b>${esc(v.code)}</b></a></td><td class="mono">${esc(v.qr_token)}</td><td>${volStatusBadge(v)}</td></tr>`).join('')}</tbody></table></div>
      <p class="hint mt8">${esc(res.receipt.material_name)} · lote do fornecedor ${esc(res.receipt.supplier_lot)} · ${esc(res.receipt.supplier_name)} · validade ${fmtDate(res.receipt.expiry_date)}</p>`,
    foot: `${can('fornecedores', 'R') ? '<button class="btn primary" data-a="print">🖨 Imprimir rótulos dos volumes</button>' : ''}<button class="btn" data-a="c">Fechar</button>`,
    onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = close; const pr = b.parentElement.querySelector('[data-a=print]'); if (pr) pr.onclick = async () => { try { await printVolumeLabels(res.volumes); close(); route(); } catch (e) { toast(e.message, 'err'); } }; } });
}

/* ---------- Aba "Volumes e aprovação" ---------- */
function renderVolumesTab(host, q) {
  const s = DB.state; const canA = can('fornecedores', 'A'); const canR = can('fornecedores', 'R'); const canC = can('fornecedores', 'C');
  const st = MaterialFlow.stats(); const sups = (s.suppliers || []).filter((x) => (s.material_volumes || []).some((v) => v.supplier_id === x.id));
  const sel = new Set(); const qs = String(q.q || '').trim().toLowerCase();
  host.innerHTML = `<div class="mf-stats">
      <div class="card tight stat warn" data-fstatus="quarantine"><span class="lbl">Aguardando aprovação</span><span class="val">${st.quarantine}</span><span class="sub">consumo bloqueado</span></div>
      <div class="card tight stat ok" data-fstatus="approved"><span class="lbl">Aprovados / liberados</span><span class="val">${st.approved}</span><span class="sub">disponíveis p/ produção</span></div>
      <div class="card tight stat late" data-fstatus="rejected"><span class="lbl">Reprovados / bloqueados</span><span class="val">${st.rejected}</span><span class="sub">com NC automática</span></div>
      <div class="card tight stat info" data-fstatus="consumed"><span class="lbl">Consumidos / vencidos</span><span class="val">${st.consumed + st.expired}</span><span class="sub">${st.consumed} consumido(s) · ${st.expired} vencido(s)</span></div>
    </div>
    <div class="card tight mb8 mf-filters">
      <label class="fld">Buscar (código, material, lote, fornecedor, QR)<input type="text" id="vf-q" value="${escAttr(q.q || '')}" placeholder="Ex.: MP-2026-0001-02, lote MP-2026/1180, malha…"></label>
      <label class="fld">Situação<select id="vf-status"><option value="">Todas</option>${Object.keys(MaterialFlow.STATUS).map((k) => `<option value="${k}" ${(q.status || '') === k ? 'selected' : ''}>${esc(MaterialFlow.STATUS[k].label)}</option>`).join('')}</select></label>
      <label class="fld">Fornecedor<select id="vf-sup"><option value="">Todos</option>${sups.map((x) => `<option value="${x.id}" ${q.sup === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label class="fld">Matéria-prima<select id="vf-mat"><option value="">Todas</option>${[...new Set((s.material_volumes || []).map((v) => v.material_name))].sort().map((m) => `<option value="${escAttr(m)}" ${q.mat === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
      <label class="fld">Recebimento<select id="vf-rec"><option value="">Todos</option>${(s.material_receipts || []).slice().sort((a, b) => b.code.localeCompare(a.code)).map((r) => `<option value="${r.id}" ${q.rec === r.id ? 'selected' : ''}>${esc(r.code)} · ${esc(r.material_name)}</option>`).join('')}</select></label>
    </div>
    <div class="row mb8 mf-bulk"><label class="chk"><input type="checkbox" id="vf-selall"> Selecionar todos em “Aguardando aprovação” (filtro atual)</label><span class="hint grow" id="vf-selinfo"></span></div>
    <div id="vlist"></div>
    <p class="hint mt8">Fluxo: <b>Recebido/Em quarentena</b> → <b>Aguardando aprovação</b> → <b>Aprovado/Liberado</b> (consumo permitido em Produção/DHR) ou <b>Reprovado/Bloqueado</b> (NC automática). A aprovação em lote registra cada volume individualmente com responsável, data/hora e observação.</p>`;
  const hostList = host.querySelector('#vlist');
  const cols = [
    { key: 'sel', label: '☐', render: (v) => `<input type="checkbox" data-vsel="${v.id}" ${v.status === 'quarantine' ? '' : 'disabled'} ${sel.has(v.id) ? 'checked' : ''} aria-label="Selecionar ${escAttr(v.code)}">`, csvVal: () => '' },
    { key: 'code', label: 'Volume / QR', render: (v) => `<a href="#/volumes/${v.id}" class="mono"><b>${esc(v.code)}</b></a><br><small class="muted">${esc(v.receipt_code || '')}${v.prints ? ' · ' + v.prints + 'ª via' : ''}</small>`, csvVal: (v) => v.code },
    { key: 'material_name', label: 'Matéria-prima', render: (v) => esc(v.material_name) },
    { key: 'supplier', label: 'Fornecedor / lote do fornecedor', render: (v) => `${esc(v.supplier_name || '—')}<br><small class="muted mono">Lote ${esc(v.supplier_lot || '—')}${v.nf_number ? ' · NF ' + esc(v.nf_number) : ''}</small>`, csvVal: (v) => `${v.supplier_name || ''} ${v.supplier_lot || ''}` },
    { key: 'expiry_date', label: 'Validade', render: (v) => { const d = v.expiry_date ? daysBetween(todayISO(), v.expiry_date) : null; return `${fmtDate(v.expiry_date)}${d != null ? ' ' + badge(d < 0 ? 'vencido' : d + 'd', d < 0 ? 'red' : d <= 15 ? 'amber' : 'green') : ''}`; }, csvVal: (v) => v.expiry_date || '' },
    { key: 'qty', label: 'Disponível / total', num: false, render: (v) => volQtyText(v), csvVal: (v) => `${MaterialFlow.availableQty(v)}/${v.qty}` },
    { key: 'status', label: 'Situação', render: (v) => volStatusBadge(v) + (v.approved_by_name && v.status === 'approved' ? `<br><small class="muted">${esc(v.approved_by_name)} · ${esc(String(v.approved_at || '').slice(0, 10).split('-').reverse().join('/'))}</small>` : ''), csvVal: (v) => MaterialFlow.statusOf(v).label },
    { key: 'acoes', label: 'Ações', render: (v) => `<div class="row gap4">${v.status === 'quarantine' && canA ? `<button class="btn xs primary" data-vrow="approve" data-id="${v.id}">Aprovar</button><button class="btn xs danger" data-vrow="reject" data-id="${v.id}">Reprovar</button>` : ''}${canR ? `<button class="btn xs" data-vrow="print" data-id="${v.id}">${v.prints ? 'Reimprimir' : 'Imprimir'}</button>` : ''}<a class="btn xs" href="#/volumes/${v.id}">Ficha</a></div>`, csvVal: () => '' }
  ];
  const tools = `${canC ? '<button class="btn sm primary" data-vact="new">＋ Receber matéria-prima</button>' : ''}${canA ? '<button class="btn sm" data-vact="approve-sel" disabled>Aprovar selecionados</button>' : ''}${canR ? '<button class="btn sm" data-vact="print-sel" disabled>Imprimir rótulos</button>' : ''}`;
  const dt = new DataTable(hostList, { columns: cols, rows: [], pageSize: 20, search: false, toggle: true, csv: can('fornecedores', 'R'), tools, empty: 'Nenhum volume encontrado para os filtros. Use “＋ Receber matéria-prima” para gerar volumes com código e QR únicos.' });
  const getFilters = () => ({ q: host.querySelector('#vf-q').value.trim(), status: host.querySelector('#vf-status').value, sup: host.querySelector('#vf-sup').value, mat: host.querySelector('#vf-mat').value, rec: host.querySelector('#vf-rec').value });
  const syncUrl = (f) => { const p = new URLSearchParams(); if (f.q) p.set('q', f.q); if (f.status) p.set('status', f.status); if (f.sup) p.set('sup', f.sup); if (f.mat) p.set('mat', f.mat); if (f.rec) p.set('rec', f.rec); try { history.replaceState(null, '', '#/fornecedores?tab=volumes' + (p.toString() ? '&' + p.toString() : '')); } catch (e) { /* ambientes sem history */ } };
  const filtered = () => { const f = getFilters(); return (s.material_volumes || []).filter((v) => { if (f.status && MaterialFlow.statusOf(v).key !== f.status) return false; if (f.sup && v.supplier_id !== f.sup) return false; if (f.mat && v.material_name !== f.mat) return false; if (f.rec && v.receipt_id !== f.rec) return false; if (f.q) { const hay = `${v.code} ${v.qr_token} ${v.material_name} ${v.supplier_name} ${v.supplier_lot} ${v.receipt_code} ${v.nf_number}`.toLowerCase(); if (!f.q.toLowerCase().split(/\s+/).every((t) => hay.includes(t))) return false; } return true; }).sort((a, b) => (a.status === 'quarantine' ? 0 : 1) - (b.status === 'quarantine' ? 0 : 1) || String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(a.code).localeCompare(String(b.code))); };
  const updateBulk = () => { const n = sel.size; const info = host.querySelector('#vf-selinfo'); if (info) info.textContent = n ? `${n} volume(s) selecionado(s)` : 'Marque volumes em “Aguardando aprovação”.'; const ap = hostList.querySelector('[data-vact=approve-sel]'); if (ap) { ap.disabled = n === 0; ap.textContent = n ? `Aprovar selecionados (${n})` : 'Aprovar selecionados'; } const pr = hostList.querySelector('[data-vact=print-sel]'); if (pr) { pr.disabled = n === 0; pr.textContent = n ? `Imprimir rótulos (${n})` : 'Imprimir rótulos'; } const all = host.querySelector('#vf-selall'); if (all) { const qs2 = filtered().filter((v) => v.status === 'quarantine'); all.checked = qs2.length > 0 && qs2.every((v) => sel.has(v.id)); } };
  const refresh = () => { dt.update(filtered()); updateBulk(); };
  const applyFilters = () => { syncUrl(getFilters()); sel.clear(); refresh(); };
  ['#vf-status', '#vf-sup', '#vf-mat', '#vf-rec'].forEach((selx) => (host.querySelector(selx).onchange = applyFilters));
  host.querySelector('#vf-q').addEventListener('input', debounce(applyFilters, 200));
  host.querySelector('#vf-selall').onchange = (e) => { const rows = filtered().filter((v) => v.status === 'quarantine'); rows.forEach((v) => (e.target.checked ? sel.add(v.id) : sel.delete(v.id))); refresh(); };
  host.querySelectorAll('[data-fstatus]').forEach((card) => (card.onclick = () => { host.querySelector('#vf-status').value = card.dataset.fstatus === 'consumed' ? 'consumed' : card.dataset.fstatus; applyFilters(); hostList.scrollIntoView({ block: 'start', behavior: 'smooth' }); }));
  hostList.addEventListener('change', (e) => { const cb = e.target.closest('[data-vsel]'); if (!cb || cb.disabled) return; if (cb.checked) sel.add(cb.dataset.vsel); else sel.delete(cb.dataset.vsel); updateBulk(); });
  hostList.addEventListener('click', async (e) => {
    const rowBtn = e.target.closest('[data-vrow]'); if (rowBtn) { e.preventDefault(); const v = MaterialFlow.volumeById(rowBtn.dataset.id); if (!v) return; try { if (rowBtn.dataset.vrow === 'approve') approveVolumeUI([v]); else if (rowBtn.dataset.vrow === 'reject') rejectVolumeUI(v); else if (rowBtn.dataset.vrow === 'print') { await printVolumeLabels([v], { reprint: (+v.prints || 0) > 0 }); } } catch (err) { if (err.code !== 499) toast(err.message, 'err'); } return; }
    const act = e.target.closest('[data-vact]'); if (!act) return; const a = act.dataset.vact;
    try { if (a === 'new') receiptForm({ material_name: getFilters().mat || '' }); else if (a === 'approve-sel') { const vols = [...sel].map((id) => MaterialFlow.volumeById(id)).filter((v) => v && v.status === 'quarantine'); if (!vols.length) { toast('Nenhum volume em “Aguardando aprovação” na seleção.', 'warn'); return; } approveVolumeUI(vols); } else if (a === 'print-sel') { const vols = [...sel].map((id) => MaterialFlow.volumeById(id)).filter(Boolean); if (!vols.length) { toast('Selecione volumes para imprimir.', 'warn'); return; } await printVolumeLabels(vols); refresh(); } } catch (err) { if (err.code !== 499) toast(err.message, 'err'); }
  });
  refresh();
}

/* ---------- Aba "Recebimentos" ---------- */
function renderRecebimentosTab(host, q) {
  const s = DB.state; const canC = can('fornecedores', 'C'); const canR = can('fornecedores', 'R');
  const recs = (s.material_receipts || []).slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(b.code).localeCompare(String(a.code)));
  host.innerHTML = `<div class="row mb8"><span class="hint grow">Cada recebimento gera um registro por caixa/volume, com código e QR exclusivos. Clique em um recebimento para ver/aprovar seus volumes.</span>${canC ? '<button class="btn primary sm" id="r-new">＋ Receber matéria-prima</button>' : ''}</div>
    ${recs.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Recebimento</th><th>Data</th><th>Fornecedor</th><th>Matéria-prima</th><th>Lote do fornecedor</th><th>NF</th><th>Volumes e situação</th><th>Ações</th></tr></thead><tbody>${recs.map((r) => { const c = MaterialFlow.receiptSummary(r.id); const vols = MaterialFlow.volumesOfReceipt(r.id); return `<tr data-rec="${r.id}"><td><b class="mono">${esc(r.code)}</b>${r.migrated ? '<br><small class="muted">migrado do legado</small>' : ''}</td><td>${fmtDate(r.received_at)}</td><td>${r.supplier_id ? `<a href="#/fornecedores/${r.supplier_id}">${esc(r.supplier_name)}</a>` : esc(r.supplier_name || '—')}</td><td>${esc(r.material_name)}</td><td class="mono">${esc(r.supplier_lot || '—')}</td><td>${esc(r.nf_number || '—')}</td><td><b>${c.total}</b> volume(s)${c.quarantine ? ' ' + badge(c.quarantine + ' aguardando', 'amber') : ''}${c.approved ? ' ' + badge(c.approved + ' liberado(s)', 'green') : ''}${c.rejected ? ' ' + badge(c.rejected + ' reprovado(s)', 'red') : ''}${c.consumed ? ' ' + badge(c.consumed + ' consumido(s)', 'blue') : ''}${c.expired ? ' ' + badge(c.expired + ' vencido(s)', 'red') : ''}<br><small class="muted">${fmtNum(r.qty_per_volume)} ${esc(r.unit || 'un')} por volume · validade ${fmtDate(r.expiry_date)}</small></td><td><div class="row gap4"><a class="btn xs" href="#/fornecedores?tab=volumes&amp;rec=${encodeURIComponent(r.id)}">Ver volumes</a>${vols.length === 1 ? `<a class="btn xs" href="#/volumes/${vols[0].id}">Ficha</a>` : ''}${canR ? `<button class="btn xs" data-print-rec="${r.id}">${vols.some((v) => v.prints) ? 'Reimprimir' : 'Imprimir'} rótulos</button>` : ''}${r.quarantine ? '' : ''}</div></td></tr>`; }).join('')}</tbody></table></div>` : emptyState('📦', 'Nenhum recebimento registrado. Registre a entrada da matéria-prima informando o número de caixas/volumes — cada uma recebe código e QR próprios.', canC ? '<button class="btn primary" id="r-new2">＋ Receber matéria-prima</button>' : '')}`;
  const open = () => receiptForm();
  const nw = host.querySelector('#r-new'); if (nw) nw.onclick = open; const nw2 = host.querySelector('#r-new2'); if (nw2) nw2.onclick = open;
  host.querySelectorAll('[data-print-rec]').forEach((b) => (b.onclick = async (e) => { e.stopPropagation(); try { await printVolumeLabels(MaterialFlow.volumesOfReceipt(b.dataset.printRec), { reprint: true }); renderRecebimentosTab(host, q); } catch (err) { toast(err.message, 'err'); } }));
  host.querySelectorAll('tr[data-rec]').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('button,a,input,select')) return; const r = MaterialFlow.receiptById(tr.dataset.rec); if (r) receiptDetailUI(r); }));
}
function receiptDetailUI(receipt) {
  const vols = MaterialFlow.volumesOfReceipt(receipt.id);
  modal({ title: `Recebimento ${receipt.code} — ${receipt.material_name}`, size: 'lg', body: `<p class="hint">${esc(receipt.supplier_name)} · lote do fornecedor <b class="mono">${esc(receipt.supplier_lot)}</b> · NF ${esc(receipt.nf_number || '—')} · recebido em ${fmtDate(receipt.received_at)} · validade ${fmtDate(receipt.expiry_date)}${receipt.notes ? ' · ' + esc(receipt.notes) : ''}</p><div class="tbl-wrap mt8"><table class="tbl"><thead><tr><th>Volume</th><th>QR (token)</th><th>Disponível / total</th><th>Situação</th><th>Ações</th></tr></thead><tbody>${vols.map((v) => `<tr><td><a href="#/volumes/${v.id}" class="mono"><b>${esc(v.code)}</b></a></td><td class="mono">${esc(v.qr_token)}</td><td>${volQtyText(v)}</td><td>${volStatusBadge(v)}</td><td><div class="row gap4"><a class="btn xs" href="#/volumes/${v.id}">Ficha</a>${v.status === 'quarantine' && can('fornecedores', 'A') ? `<button class="btn xs primary" data-rap="${v.id}">Aprovar</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>`, foot: `${can('fornecedores', 'R') ? '<button class="btn" data-a="print">🖨 Imprimir rótulos de todos</button>' : ''}<button class="btn" data-a="c">Fechar</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = close; const pr = b.parentElement.querySelector('[data-a=print]'); if (pr) pr.onclick = async () => { try { await printVolumeLabels(vols, { reprint: true }); close(); route(); } catch (e) { toast(e.message, 'err'); } }; b.querySelectorAll('[data-rap]').forEach((x) => (x.onclick = () => { close(); approveVolumeUI([MaterialFlow.volumeById(x.dataset.rap)]); })); } });
}

/* ---------- Aba "Produtos e matérias-primas" ---------- */
function renderMateriaisTab(host) {
  const s = DB.state; const canC = can('fornecedores', 'C'); const vols = s.material_volumes || [];
  const mats = {}; vols.forEach((v) => { const k = (v.material_name || '—').trim(); mats[k] = mats[k] || { name: k, suppliers: new Set(), lots: new Set(), total: 0, quarantine: 0, approved: 0, rejected: 0, consumed: 0, expired: 0 }; const m = mats[k]; m.total++; m.suppliers.add(v.supplier_name || '—'); m.lots.add(v.supplier_lot || '—'); const st = MaterialFlow.statusOf(v).key; if (m[st] != null) m[st]++; });
  const matRows = Object.values(mats).sort((a, b) => a.name.localeCompare(b.name));
  const prods = {}; (s.production_batches || []).forEach((b) => { const k = (b.product_name || '—').trim(); prods[k] = prods[k] || { name: k, batches: 0, released: 0, releasedInputs: 0, materials: new Set(), lots: new Set() }; const p = prods[k]; p.batches++; if (b.status === 'released') p.released++; (b.inputs || []).forEach((i) => { p.releasedInputs++; const v = i.volume_id ? vols.find((x) => x.id === i.volume_id) : null; if (i.material_name || (v && v.material_name)) p.materials.add(i.material_name || v.material_name); if (i.supplier_lot || (v && v.supplier_lot)) p.lots.add(i.supplier_lot || v.supplier_lot); }); });
  const prodRows = Object.values(prods).sort((a, b) => a.name.localeCompare(b.name));
  host.innerHTML = `<h3 class="section-title">Matérias-primas recebidas <small>(produtos de entrada controlados por volumes/lotes)</small></h3>
    ${matRows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Matéria-prima</th><th>Fornecedor(es)</th><th>Lotes do fornecedor</th><th>Volumes</th><th>Situação dos volumes</th><th>Ações</th></tr></thead><tbody>${matRows.map((m) => `<tr><td><b>${esc(m.name)}</b></td><td>${[...m.suppliers].map(esc).join(', ')}</td><td class="mono">${[...m.lots].slice(0, 6).map(esc).join(', ')}${m.lots.size > 6 ? ' +' + (m.lots.size - 6) : ''}</td><td><b>${m.total}</b></td><td>${m.quarantine ? badge(m.quarantine + ' aguardando', 'amber') + ' ' : ''}${m.approved ? badge(m.approved + ' liberado(s)', 'green') + ' ' : ''}${m.rejected ? badge(m.rejected + ' reprovado(s)', 'red') + ' ' : ''}${m.consumed ? badge(m.consumed + ' consumido(s)', 'blue') + ' ' : ''}${m.expired ? badge(m.expired + ' vencido(s)', 'red') : ''}${!m.quarantine && !m.approved && !m.rejected && !m.consumed && !m.expired ? '—' : ''}</td><td><div class="row gap4"><a class="btn xs" href="#/fornecedores?tab=volumes&amp;mat=${encodeURIComponent(m.name)}">Ver volumes / lotes</a>${canC ? `<button class="btn xs primary" data-mat-recv="${escAttr(m.name)}">＋ Receber</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>` : emptyState('🧵', 'Nenhuma matéria-prima recebida ainda. Registre um recebimento para criar os volumes com QR e acompanhar lotes e fornecedores.', canC ? '<button class="btn primary" id="mat-new">＋ Receber matéria-prima</button>' : '')}
    <h3 class="section-title">Produtos finais e matérias-primas utilizadas <small>(rastreabilidade para recall)</small></h3>
    ${prodRows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Produto final</th><th>Lotes de produção</th><th>Liberados p/ venda</th><th>Matérias-primas usadas</th><th>Lotes de fornecedor usados</th><th>Ações</th></tr></thead><tbody>${prodRows.map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${p.batches}</td><td>${p.released}</td><td>${p.materials.size ? [...p.materials].map(esc).join(', ') : '—'}</td><td class="mono">${p.lots.size ? [...p.lots].map(esc).join(', ') : '—'}</td><td><div class="row gap4"><a class="btn xs" href="#/producao">Ver lotes (DHR)</a><button class="btn xs" data-trace-prod="${escAttr(p.name)}">🔎 Rastrear</button></div></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nenhum lote de produção cadastrado. Ao vincular volumes aprovados aos lotes em Produção/DHR, o vínculo produto final ↔ matéria-prima aparece aqui e na ficha de cada volume.</p>'}
    <p class="hint mt8">A consulta bidirecional também está disponível em <b>Produção (DHR) › Rastreabilidade</b> ou pelo botão 🔎 no topo da tela.</p>`;
  const nw = host.querySelector('#mat-new'); if (nw) nw.onclick = () => receiptForm();
  host.querySelectorAll('[data-mat-recv]').forEach((b) => (b.onclick = () => receiptForm({ material_name: b.dataset.matRecv })));
  host.querySelectorAll('[data-trace-prod]').forEach((b) => (b.onclick = () => traceUI(b.dataset.traceProd)));
}

/* ---------- Consulta de rastreabilidade bidirecional ---------- */
function traceResultHTML(res) {
  if (!res || !res.query) return '<p class="hint">Digite o código/QR do produto final (lote de produção ou OP) ou o código/QR/lote do volume de matéria-prima.</p>';
  if (!res.batches.length && !res.volumes.length) return `<div class="alert warn">Nenhum registro encontrado para <b>${esc(res.query)}</b>. Verifique o código do lote do produto final, o código do volume (ex.: MP-2026-0001-01), o token do QR ou o lote do fornecedor.</div>`;
  const stB = (b) => badge(BATCH_STATUS_LABEL[b.status] || b.status, STATUS_COLOR[b.status] || 'gray');
  const volRows = res.volumes.map((v) => `<tr><td><a href="#/volumes/${v.id}" class="mono"><b>${esc(v.code)}</b></a><br><small class="muted">${esc(v.receipt_code || '')}</small></td><td>${esc(v.material_name)}</td><td class="mono">${esc(v.supplier_lot || '—')}</td><td>${esc(v.supplier_name || '—')}</td><td>${fmtDate(v.expiry_date)}</td><td>${volStatusBadge(v)}</td><td><a class="btn xs" href="#/volumes/${v.id}">Ficha</a></td></tr>`).join('');
  const batchRows = res.batches.map((b) => `<tr><td><a href="#/producao/${b.id}" class="mono"><b>${esc(b.batch_code)}</b></a></td><td>${esc(b.product_name || '—')}</td><td>${esc(b.erp_op_number || '—')}</td><td>${fmtDate(b.finished_at || b.started_at)}</td><td>${stB(b)}</td></tr>`).join('');
  const linkRows = res.links.map((l) => `<tr><td><a href="#/producao/${l.batch_id}" class="mono"><b>${esc(l.batch_code)}</b></a><br><small class="muted">${esc(l.product_name || '')}</small></td><td>${l.volume_id ? `<a href="#/volumes/${l.volume_id}" class="mono"><b>${esc(l.volume_code)}</b></a>` : `<span class="mono">${esc(l.volume_code)}</span>`}</td><td class="mono">${esc(l.supplier_lot || '—')}</td><td>${esc(l.supplier_name || '—')}</td><td>${fmtNum(l.qty)}</td><td>${fmtDateTime(l.consumed_at)}</td></tr>`).join('');
  return `<div class="row mb8">${badge(res.kind === 'batch' ? 'Consulta por produto final' : res.kind === 'volume' ? 'Consulta por volume/QR' : 'Consulta por lote/fornecedor', 'teal')}<span class="hint">${res.kind === 'batch' ? 'Produto final → matérias-primas, volumes, lotes e fornecedores usados.' : 'Matéria-prima / volume → produtos finais em que foi usado (recall).'}</span></div>
    <h4>Matérias-primas / volumes envolvidos (${res.volumes.length})</h4>
    ${res.volumes.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Volume</th><th>Matéria-prima</th><th>Lote do fornecedor</th><th>Fornecedor</th><th>Validade</th><th>Situação</th><th></th></tr></thead><tbody>${volRows}</tbody></table></div>` : '<p class="muted">Nenhum volume de matéria-prima vinculado (lote legado sem volume migrado ou lote sem insumos).</p>'}
    <h4 class="mt12">Produtos finais envolvidos (${res.batches.length})</h4>
    ${res.batches.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Lote do produto final</th><th>Produto</th><th>OP</th><th>Data</th><th>Situação</th></tr></thead><tbody>${batchRows}</tbody></table></div>` : '<p class="muted">Nenhum lote de produção consumiu este(s) volume(s) até o momento.</p>'}
    <h4 class="mt12">Vínculos de consumo (${res.links.length})</h4>
    ${res.links.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Produto final</th><th>Volume consumido</th><th>Lote do fornecedor</th><th>Fornecedor</th><th>Qtde</th><th>Consumido em</th></tr></thead><tbody>${linkRows}</tbody></table></div>` : ''}`;
}
function traceUI(initialQuery) {
  require('fornecedores', 'V'); const q0 = initialQuery || '';
  modal({ title: '🔎 Rastreabilidade bidirecional — produto final ↔ matéria-prima', size: 'xl',
    body: `<div class="row mb8"><input type="text" id="trace-q" class="grow" style="min-width:200px" placeholder="Lote do produto final (ex.: L2026/0451), OP, código/QR do volume (MP-2026-0001-01) ou lote do fornecedor" value="${escAttr(q0)}"><button class="btn primary" id="trace-go">Consultar</button></div>
      <div class="row gap6 mb8"><span class="hint">Exemplos:</span><button class="btn xs" data-trace-ex="MP-">ver volumes…</button></div>
      <div id="trace-out">${traceResultHTML(null)}</div>`,
    foot: '<button class="btn" data-a="c">Fechar</button>',
    onMount: (b, close) => {
      const out = b.querySelector('#trace-out'); const input = b.querySelector('#trace-q'); const ex = b.querySelector('[data-trace-ex]');
      const run = () => { const res = MaterialFlow.trace(input.value); out.innerHTML = traceResultHTML(res); };
      b.parentElement.querySelector('[data-a=c]').onclick = close; b.querySelector('#trace-go').onclick = run; input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
      if (ex) { const v = (DB.state.material_volumes || [])[0]; if (v) { ex.textContent = v.code; ex.dataset.traceEx = v.code; } else ex.classList.add('hidden'); }
      b.querySelectorAll('[data-trace-ex]').forEach((x) => (x.onclick = () => { if (x.dataset.traceEx) { input.value = x.dataset.traceEx; run(); } }));
      if (q0) run();
    } });
}
