/* ============================================================
   RECEBIMENTO DE MATÉRIA-PRIMA POR VOLUMES/CAIXAS — DOMÍNIO
   - material_receipts: cabeçalho da entrada (fornecedor, material,
     lote do fornecedor, NF, fabricação/validade, data de recebimento).
   - material_volumes: um registro por caixa/volume, com código único
     (MP-AAAA-NNNN-CX) e QR token próprio. O status controla o consumo:
       quarantine (Aguardando aprovação) → approved (Liberado) | rejected (Bloqueado)
     Volume aprovado consumido em produção tem o saldo derivado dos
     vínculos em production_batches.inputs (nada é apagado).
   - material_volume_events: histórico append-only de criação, aprovação,
     reprovação, reabertura, consumo, estorno e impressão/reimpressão.
   - Rastreabilidade bidirecional: produto final → volumes/lotes/fornecedor
     e volume/lote/QR → produtos finais (recall).
   - Compatibilidade: input_lots legados são migrados uma única vez
     (ensure) para recibos/volumes já aprovados, preservando o id original
     em legacy_input_lot_id para que vínculos antigos continuem rastreáveis.
   ============================================================ */
const MaterialFlow = (() => {
  const RECEIPT_PREFIX = 'REC';
  const VOLUME_PREFIX = 'MP';
  const STATUS = {
    quarantine: { label: 'Aguardando aprovação', color: 'amber', help: 'Recebido / em quarentena: não pode ser consumido até a aprovação.' },
    approved: { label: 'Aprovado / Liberado', color: 'green', help: 'Liberado para produção (sujeito a saldo e validade).' },
    rejected: { label: 'Reprovado / Bloqueado', color: 'red', help: 'Reprovado no recebimento: consumo bloqueado.' },
    consumed: { label: 'Consumido', color: 'blue', help: 'Saldo do volume totalmente consumido em produção.' },
    expired: { label: 'Vencido / Bloqueado', color: 'red', help: 'Volume aprovado, porém vencido: consumo bloqueado pelo FEFO.' }
  };
  const pad4 = (n) => String(n).padStart(4, '0');
  const num = (n) => Math.round((+n || 0) * 1000) / 1000;
  const qfmt = (n) => { const v = num(n); return Number.isInteger(v) ? fmtNum(v) : fmtNum(v, 3).replace(/,?0+$/, ''); };
  const state = () => DB.state;
  const actor = () => { const u = (typeof Auth !== 'undefined' && Auth.display && Auth.display()) || null; return { id: u ? u.id : null, name: u ? u.full_name : 'Sistema' }; };
  const norm = (s) => String(s == null ? '' : s).trim();
  const low = (s) => norm(s).toLowerCase();
  const sameText = (a, b) => low(a) === low(b);
  const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

  function freshToken(s) {
    let t = '';
    for (let i = 0; i < 20; i++) {
      let hex = '';
      try { hex = randomHex(9).toUpperCase(); } catch (e) { hex = Array.from({ length: 18 }, () => '0123456789ABCDEF'[Math.floor(Math.random() * 16)]).join(''); }
      t = 'MV' + hex;
      if (!(s.material_volumes || []).some((v) => v.qr_token === t) && !(s.equipment || []).some((e) => e.qr_token === t)) break;
    }
    return t;
  }
  function nextSeq(s, year) {
    s.meta = s.meta || {}; s.meta.seq = s.meta.seq || {};
    const k = 'mp_' + year; let cur = +s.meta.seq[k] || 0;
    // proteção contra colisão após sincronização em nuvem (meta.seq pode vir de outro dispositivo)
    (s.material_receipts || []).forEach((r) => { if (String(r.year) === String(year)) cur = Math.max(cur, +r.seq_no || 0); });
    (s.material_volumes || []).forEach((v) => { const m = /^MP-(\d{4})-(\d+)-(\d+)$/.exec(v.code || ''); if (m && m[1] === String(year)) cur = Math.max(cur, +m[2] || 0); });
    s.meta.seq[k] = cur + 1;
    return s.meta.seq[k];
  }
  const receiptCode = (year, n) => `${RECEIPT_PREFIX}-${year}-${pad4(n)}`;
  const volumeCode = (year, n, i) => `${VOLUME_PREFIX}-${year}-${pad4(n)}-${pad2(i)}`;

  function event(s, vol, action, note, meta) {
    const a = actor();
    const e = { id: uid(), volume_id: vol.id, receipt_id: vol.receipt_id, volume_code: vol.code, action, note: note || '', meta: meta || null, by: a.id, by_name: a.name, at: nowUTC(), sp_at: spNowISO() };
    s.material_volume_events.push(e); return e;
  }

  /* ---------- leitura / derivações ---------- */
  function volumeById(idOrCode) {
    const s = state(); const q = norm(idOrCode); if (!q) return null;
    return (s.material_volumes || []).find((v) => v.id === q) || (s.material_volumes || []).find((v) => sameText(v.code, q)) || (s.material_volumes || []).find((v) => sameText(v.qr_token, q)) || null;
  }
  function volumeByToken(token) {
    const s = state(); const raw = String(token || '');
    const m = /#\/qr\/([A-Za-z0-9_-]+)/.exec(raw) || /qr\/([A-Za-z0-9_-]+)/.exec(raw);
    let t = m ? m[1] : raw;
    if (!m && raw.includes('|')) { const parts = raw.split('|').map((x) => x.trim()).filter(Boolean); const last = parts[parts.length - 1] || ''; if (/^MV[A-F0-9]{18}$/i.test(last)) t = last; }
    t = t.trim().toUpperCase();
    return (s.material_volumes || []).find((v) => String(v.qr_token || '').toUpperCase() === t) || null;
  }
  function receiptById(id) { return (state().material_receipts || []).find((r) => r.id === id) || null; }
  function volumesOfReceipt(receiptId) { return (state().material_volumes || []).filter((v) => v.receipt_id === receiptId).sort((a, b) => (a.code > b.code ? 1 : -1)); }
  function batchesOfVolume(vol) {
    const s = state(); const id = typeof vol === 'string' ? vol : vol.id; const legacy = typeof vol === 'string' ? null : vol.legacy_input_lot_id;
    return (s.production_batches || []).filter((b) => (b.inputs || []).some((i) => i.volume_id === id || (legacy && !i.volume_id && i.input_lot_id === legacy)));
  }
  function consumedQty(volumeId) {
    const s = state(); const vol = by(s.material_volumes || [], volumeId); if (!vol) return 0;
    return num((s.production_batches || []).reduce((acc, b) => acc + (b.inputs || []).reduce((a, i) => a + ((i.volume_id === vol.id || (!i.volume_id && vol.legacy_input_lot_id && i.input_lot_id === vol.legacy_input_lot_id)) ? (+i.qty || 0) : 0), 0), 0));
  }
  function availableQty(vol) { if (!vol) return 0; return Math.max(0, num((+vol.qty || 0) - consumedQty(vol.id))); }
  function statusOf(vol) {
    if (!vol) return { key: 'rejected', label: '—', color: 'gray', help: '' };
    if (vol.status === 'quarantine') return { key: 'quarantine', ...STATUS.quarantine };
    if (vol.status === 'rejected') return { key: 'rejected', ...STATUS.rejected };
    if (vol.status === 'approved') {
      if (vol.expiry_date && vol.expiry_date < todayISO()) return { key: 'expired', ...STATUS.expired };
      if (availableQty(vol) <= 0) return { key: 'consumed', ...STATUS.consumed };
      return { key: 'approved', ...STATUS.approved };
    }
    return { key: 'rejected', label: vol.status || '—', color: 'gray', help: '' };
  }
  const isConsumable = (vol) => { const st = statusOf(vol); return st.key === 'approved' || st.key === 'partial'; };
  function consumableVolumes(materialName) {
    return (state().material_volumes || []).filter((v) => v.status === 'approved' && (!materialName || sameText(v.material_name, materialName)) && availableQty(v) > 0 && !(v.expiry_date && v.expiry_date < todayISO())).sort((a, b) => String(a.expiry_date || '9999').localeCompare(String(b.expiry_date || '9999')) || String(a.code).localeCompare(String(b.code)));
  }
  function fefoCheck(vol) {
    const others = consumableVolumes(vol.material_name).filter((x) => x.id !== vol.id);
    const earliest = others[0] || null;
    const expired = !!(vol.expiry_date && vol.expiry_date < todayISO());
    const skipped = !!(earliest && earliest.expiry_date && vol.expiry_date && earliest.expiry_date < vol.expiry_date && availableQty(earliest) > 0);
    return { expired, skipped, earliest };
  }
  function historyOf(volumeOrId) {
    const id = typeof volumeOrId === 'string' ? volumeOrId : (volumeOrId && volumeOrId.id);
    return (state().material_volume_events || []).filter((e) => e.volume_id === id).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }
  function receiptSummary(receiptOrId) {
    const id = typeof receiptOrId === 'string' ? receiptOrId : (receiptOrId && receiptOrId.id);
    const vols = volumesOfReceipt(id); const c = { total: vols.length, quarantine: 0, approved: 0, rejected: 0, consumed: 0, expired: 0 };
    vols.forEach((v) => { const k = statusOf(v).key; if (c[k] != null) c[k]++; });
    return c;
  }
  function supplierOf(vol) { return vol ? { id: vol.supplier_id || null, name: vol.supplier_name || '—' } : { id: null, name: '—' }; }
  function volRef(ref) {
    const s = state(); const q = norm(ref);
    const v = volumeById(q);
    if (v) return { kind: 'volume', volume: v };
    const lot = (s.input_lots || []).find((l) => sameText(l.lot_code, q) || l.id === q);
    if (lot) return { kind: 'lot', lot };
    return null;
  }
  /* Consulta bidirecional: lote/código/QR do produto final → matérias-primas;
     código/QR/lote do volume → produtos finais em que foi usado (recall). */
  function trace(query) {
    const s = state(); const raw = String(query == null ? '' : query).trim(); const q = raw.toLowerCase();
    const out = { query: raw, kind: 'none', batches: [], volumes: [], links: [], receipts: [] };
    if (!q) return out;
    const mtok = /#\/qr\/([A-Za-z0-9_-]+)/.exec(raw);
    const mp = raw.includes('|') ? raw.split('|').map((x) => x.trim()).filter(Boolean) : []; const mpLast = mp.length ? mp[mp.length - 1] : '';
    const rawTok = /^MV[A-F0-9]{18}$/i.test(raw) ? raw : (/^MV[A-F0-9]{18}$/i.test(mpLast) ? mpLast : null);
    const token = mtok ? mtok[1].toUpperCase() : (rawTok ? rawTok.toUpperCase() : null);
    const volumes = s.material_volumes || []; const batches = s.production_batches || []; const receipts = s.material_receipts || [];
    const eq = (a, b) => String(a == null ? '' : a).trim().toLowerCase() === b;
    const has = (a, b) => String(a == null ? '' : a).trim().toLowerCase().includes(b);
    const vSet = new Map(); const bSet = new Map(); const batchHits = new Set();
    // 1) produto final (lote / OP)
    batches.forEach((b) => { if (eq(b.batch_code, q) || eq(b.erp_op_number, q) || (q.length >= 3 && (has(b.batch_code, q) || has(b.erp_op_number, q)))) { bSet.set(b.id, b); batchHits.add(b.id); out.kind = 'batch'; } });
    // 2) volume (código, QR ou id) e 3) lote do fornecedor / NF / recibo
    volumes.forEach((v) => {
      if (eq(v.code, q) || (token && String(v.qr_token || '').toUpperCase() === token) || eq(v.id, q)) { vSet.set(v.id, v); if (out.kind === 'none') out.kind = 'volume'; }
    });
    if (!vSet.size) {
      let lotHit = false;
      receipts.forEach((r) => { if (eq(r.code, q) || (q.length >= 3 && eq(r.nf_number, q))) { lotHit = true; volumes.filter((v) => v.receipt_id === r.id).forEach((v) => vSet.set(v.id, v)); } });
      volumes.forEach((v) => { if (v.supplier_lot && (eq(v.supplier_lot, q) || (q.length >= 3 && has(v.supplier_lot, q)))) { vSet.set(v.id, v); lotHit = true; } });
      if (lotHit && out.kind === 'none') out.kind = 'lot';
    }
    // 4) produtos finais que consumiram os volumes encontrados
    if (vSet.size) {
      const ids = new Set([...vSet.values()].map((v) => v.id)); const legs = new Set([...vSet.values()].map((v) => v.legacy_input_lot_id).filter(Boolean));
      batches.forEach((b) => { if ((b.inputs || []).some((i) => ids.has(i.volume_id) || (i.input_lot_id && legs.has(i.input_lot_id)))) bSet.set(b.id, b); });
    }
    const vById = new Map(volumes.map((v) => [v.id, v])); const vByLegacy = new Map(volumes.filter((v) => v.legacy_input_lot_id).map((v) => [v.legacy_input_lot_id, v]));
    const volOfInput = (i) => (i.volume_id ? vById.get(i.volume_id) : (i.input_lot_id ? vByLegacy.get(i.input_lot_id) : null)) || null;
    // 5) matérias-primas dos lotes encontrados (inclui caso legado sem volume migrado)
    [...bSet.values()].forEach((b) => { if (!batchHits.has(b.id)) return; (b.inputs || []).forEach((i) => { const v = volOfInput(i); if (v) vSet.set(v.id, v); }); });
    // 6) vínculos relevantes: todos os insumos de lotes encontrados por lote/OP + insumos dos volumes encontrados
    out.batches = [...bSet.values()]; out.volumes = [...vSet.values()];
    out.batches.forEach((b) => (b.inputs || []).forEach((i) => {
      const v = volOfInput(i);
      const include = batchHits.has(b.id) ? true : !!(v && vSet.has(v.id));
      if (!include) return;
      const leg = i.input_lot_id ? (s.input_lots || []).find((l) => l.id === i.input_lot_id) : null;
      out.links.push({ batch_id: b.id, batch_code: b.batch_code, product_name: b.product_name, batch_status: b.status, finished_at: b.finished_at || null, volume_id: v ? v.id : null, volume_code: v ? v.code : (i.volume_code || '—'), volume_status: v ? statusOf(v).key : null, supplier_lot: v ? v.supplier_lot : (leg ? leg.lot_code : ''), supplier_name: v ? v.supplier_name : '', expiry_date: v ? v.expiry_date : (leg ? leg.expiry_date : null), qty: +i.qty || 0, consumed_at: i.consumed_at || null });
    }));
    receipts.forEach((r) => { if (volumesOfReceipt(r.id).some((v) => vSet.has(v.id)) && out.receipts.length < 20) out.receipts.push(r); });
    return out;
  }

  /* ---------- escrita ---------- */
  function ensure(st) {
    if (!st) return st;
    st.meta = st.meta || {}; st.meta.seq = st.meta.seq || {};
    if (!Array.isArray(st.material_receipts)) st.material_receipts = [];
    if (!Array.isArray(st.material_volumes)) st.material_volumes = [];
    if (!Array.isArray(st.material_volume_events)) st.material_volume_events = [];
    if (!Array.isArray(st.input_lots)) st.input_lots = [];
    // remove ids duplicados (mantém o primeiro)
    ['material_receipts', 'material_volumes', 'material_volume_events'].forEach((k) => { const seen = new Set(); st[k] = st[k].filter((x) => { if (!x || x.id == null) return false; if (seen.has(x.id)) return false; seen.add(x.id); return true; }); });
    // migração única de lotes legados (input_lots) para recibos/volumes já aprovados
    st.input_lots.forEach((lot) => {
      if (!lot || !lot.id) return;
      if (st.material_volumes.some((v) => v.legacy_input_lot_id === lot.id)) return;
      const year = String(lot.created_at || lot.expiry_date || todayISO()).slice(0, 4);
      const n = nextSeq(st, year); const rc = receiptCode(year, n); const vc = volumeCode(year, n, 1);
      const receivedAt = lot.received_at || (lot.created_at ? String(lot.created_at).slice(0, 10) : todayISO());
      const rid = 'mrec-leg-' + lot.id; const vid = 'mvol-leg-' + lot.id;
      const sup = (st.suppliers || []).find((x) => x.id === lot.supplier_id) || null;
      const receipt = { id: rid, code: rc, seq_no: n, year, supplier_id: lot.supplier_id || null, supplier_name: sup ? sup.name : '', material_name: lot.input_name || 'Insumo', nf_number: '', supplier_lot: lot.lot_code || ('LEG-' + lot.id), manufacture_date: null, expiry_date: lot.expiry_date || null, received_at: receivedAt, received_by: null, received_by_name: 'Migração', volumes_count: 1, qty_per_volume: +lot.qty || 0, unit: 'un', notes: 'Migrado automaticamente do cadastro legado de insumos (input_lots).', legacy_input_lot_id: lot.id, migrated: true, created_at: lot.created_at || nowUTC() };
      const vol = { id: vid, receipt_id: rid, receipt_code: rc, code: vc, seq: 1, qr_token: freshToken(st), material_name: receipt.material_name, supplier_id: lot.supplier_id || null, supplier_name: receipt.supplier_name, supplier_lot: receipt.supplier_lot, nf_number: '', manufacture_date: null, expiry_date: lot.expiry_date || null, received_at: receivedAt, qty: num(lot.qty), unit: 'un', status: 'approved', approved_by: null, approved_by_name: 'Migração (cadastro legado)', approved_at: lot.created_at || nowUTC(), approval_note: 'Volume legado já disponível para consumo — migrado para o controle por volumes.', rejected_by: null, rejected_by_name: null, rejected_at: null, rejection_note: null, legacy_input_lot_id: lot.id, migrated: true, prints: 0, last_printed_at: null, last_printed_by: null, created_at: lot.created_at || nowUTC() };
      st.material_receipts.push(receipt); st.material_volumes.push(vol);
      st.material_volume_events.push({ id: uid(), volume_id: vid, receipt_id: rid, volume_code: vc, action: 'created', note: 'Migração automática do cadastro legado (input_lots).', meta: { legacy_input_lot_id: lot.id }, by: null, by_name: 'Migração', at: lot.created_at || nowUTC(), sp_at: spNowISO() });
      st.material_volume_events.push({ id: uid(), volume_id: vid, receipt_id: rid, volume_code: vc, action: 'approved', note: 'Volume legado considerado disponível para consumo (compatibilidade).', meta: { legacy: true }, by: null, by_name: 'Migração', at: lot.created_at || nowUTC(), sp_at: spNowISO() });
    });
    return st;
  }

  async function createReceipt(data) {
    if (typeof require === 'function') require('fornecedores', 'C', 'Registrar recebimento de matéria-prima');
    const s = state(); ensure(s);
    const supplierId = norm(data.supplier_id); const sup = (s.suppliers || []).find((x) => x.id === supplierId);
    if (!sup) throw new AppError('Selecione um fornecedor cadastrado.', 400);
    const material = norm(data.material_name); if (!material) throw new AppError('Informe a matéria-prima / produto recebido.', 400);
    const lot = norm(data.supplier_lot); if (!lot) throw new AppError('Informe o lote do fornecedor.', 400);
    const expiry = norm(data.expiry_date); if (!validDate(expiry)) throw new AppError('Informe a validade do material (AAAA-MM-DD).', 400);
    const mfg = norm(data.manufacture_date) || null; if (mfg && !validDate(mfg)) throw new AppError('Data de fabricação inválida.', 400);
    if (mfg && mfg > expiry) throw new AppError('A fabricação não pode ser posterior à validade.', 400);
    const receivedAt = norm(data.received_at) || todayISO(); if (!validDate(receivedAt)) throw new AppError('Data de recebimento inválida.', 400);
    const count = Math.round(+data.volumes_count || 0); if (!(count >= 1 && count <= 200)) throw new AppError('Número de caixas/volumes deve ser entre 1 e 200.', 400);
    const qty = num(data.qty_per_volume != null && data.qty_per_volume !== '' ? data.qty_per_volume : data.qty); if (!(qty > 0)) throw new AppError('Informe a quantidade por volume (maior que zero).', 400);
    const unit = norm(data.unit) || 'un'; const year = receivedAt.slice(0, 4);
    return DB.tx(() => {
      const n = nextSeq(s, year); const rc = receiptCode(year, n); const a = actor();
      const receipt = { id: uid(), code: rc, seq_no: n, year, supplier_id: sup.id, supplier_name: sup.name, material_name: material, nf_number: norm(data.nf_number), supplier_lot: lot, manufacture_date: mfg, expiry_date: expiry, received_at: receivedAt, received_by: a.id, received_by_name: a.name, volumes_count: count, qty_per_volume: qty, unit, notes: norm(data.notes), created_at: nowUTC() };
      s.material_receipts.push(receipt);
      const vols = [];
      for (let i = 1; i <= count; i++) {
        const vol = { id: uid(), receipt_id: receipt.id, receipt_code: rc, code: volumeCode(year, n, i), seq: i, qr_token: freshToken(s), material_name: material, supplier_id: sup.id, supplier_name: sup.name, supplier_lot: lot, nf_number: receipt.nf_number, manufacture_date: mfg, expiry_date: expiry, received_at: receivedAt, qty, unit, status: 'quarantine', approved_by: null, approved_by_name: null, approved_at: null, approval_note: null, rejected_by: null, rejected_by_name: null, rejected_at: null, rejection_note: null, prints: 0, last_printed_at: null, last_printed_by: null, created_at: nowUTC() };
        s.material_volumes.push(vol); vols.push(vol);
        event(s, vol, 'created', `Recebimento ${rc} criado: ${material}, lote do fornecedor ${lot}, ${count} volume(s) — aguardando aprovação.`);
      }
      audit('create', 'material_receipts', receipt.id, null, { code: rc, supplier: sup.name, material, supplier_lot: lot, volumes: count, nf: receipt.nf_number }, 'Recebimento de matéria-prima registrado');
      audit('create', 'material_volumes', receipt.id, null, { codes: vols.map((v) => v.code), status: 'quarantine' }, `${count} volume(s) criado(s) com QR próprio — aguardando aprovação`);
      if (typeof notify === 'function') { try { notify((s.users || []).filter((u) => u.is_active && ['RT', 'DIRETORIA'].includes(u.role)).map((u) => u.id), 'Recebimento aguardando aprovação', `${count} volume(s) de ${material} (lote ${lot}) recebido(s) de ${sup.name} — ${rc}.`, { severity: 'info', link: '#/fornecedores?tab=volumes', noEmail: true }); } catch (e) { /* notificação é acessória */ } }
      return { receipt, volumes: vols };
    });
  }

  async function approveVolumes(ids, opts = {}) {
    if (typeof require === 'function') require('fornecedores', 'A', 'Aprovar volume de matéria-prima');
    const s = state(); ensure(s); const list = [...new Set((ids || []).filter(Boolean))]; if (!list.length) throw new AppError('Selecione ao menos um volume para aprovar.', 400);
    const note = norm(opts.note); const a = actor();
    return DB.tx(() => {
      const approved = []; const skipped = [];
      list.forEach((id) => {
        const v = s.material_volumes.find((x) => x.id === id || sameText(x.code, id));
        if (!v) { skipped.push({ id, reason: 'não encontrado' }); return; }
        if (v.status !== 'quarantine') { skipped.push({ id: v.id, code: v.code, reason: `status atual: ${STATUS[v.status] ? STATUS[v.status].label : v.status}` }); return; }
        if (v.expiry_date && v.expiry_date < todayISO()) { skipped.push({ id: v.id, code: v.code, reason: `vencido em ${fmtDate(v.expiry_date)} — não pode ser liberado` }); return; }
        const before = v.status; v.status = 'approved'; v.approved_by = a.id; v.approved_by_name = a.name; v.approved_at = nowUTC(); v.approval_note = note || 'Aprovado no recebimento';
        event(s, v, 'approved', note || 'Volume aprovado e liberado para produção.');
        audit('approve', 'material_volumes', v.id, { status: before }, { status: 'approved', code: v.code, receipt: v.receipt_code, lot: v.supplier_lot, note: note || null }, `Volume ${v.code} aprovado e liberado para produção`);
        approved.push(v);
      });
      if (!approved.length) throw new AppError('Nenhum volume pôde ser aprovado — nada foi alterado.' + (skipped.length ? ' Motivos: ' + skipped.map((x) => `${x.code || x.id}: ${x.reason}`).join('; ') + '.' : ''), 409);
      return { approved, skipped };
    });
  }

  async function rejectVolume(id, note) {
    if (typeof require === 'function') require('fornecedores', 'A', 'Reprovar volume de matéria-prima');
    const s = state(); ensure(s); const why = norm(note); if (why.length < 3) throw new AppError('Informe a observação/motivo da reprovação.', 400);
    const a = actor();
    return DB.tx(async () => {
      const v = s.material_volumes.find((x) => x.id === id || sameText(x.code, id)); if (!v) throw new AppError('Volume não encontrado.', 404);
      if (v.status !== 'quarantine') throw new AppError(`Somente volumes "Aguardando aprovação" podem ser reprovados (status atual: ${STATUS[v.status] ? STATUS[v.status].label : v.status}).`, 409);
      const before = v.status; v.status = 'rejected'; v.rejected_by = a.id; v.rejected_by_name = a.name; v.rejected_at = nowUTC(); v.rejection_note = why;
      event(s, v, 'rejected', why);
      audit('reject', 'material_volumes', v.id, { status: before }, { status: 'rejected', code: v.code, lot: v.supplier_lot, note: why }, `Volume ${v.code} reprovado e bloqueado para produção`);
      let nc = null;
      if (typeof createNC === 'function') nc = await createNC({ origin_type: 'Recebimento', description: `Volume ${v.code} (${v.material_name}, lote do fornecedor ${v.supplier_lot}, fornecedor ${v.supplier_name || '—'}, recebimento ${v.receipt_code}) reprovado no recebimento. Motivo: ${why}`, severity: 'Alta', opened_by: a.id, source: 'Reprovação de volume no recebimento de matéria-prima' });
      s.receiving_inspections = s.receiving_inspections || [];
      const insp = { id: uid(), supplier_id: v.supplier_id || null, input_lot_id: v.legacy_input_lot_id || null, volume_id: v.id, volume_code: v.code, date: todayISO(), result: 'Reprovado', notes: why, nc_id: nc ? nc.id : null, created_at: nowUTC() };
      s.receiving_inspections.push(insp); v.inspection_id = insp.id; v.nc_id = nc ? nc.id : null;
      return { volume: v, nc };
    });
  }

  async function reopenVolume(id, note) {
    if (typeof require === 'function') require('fornecedores', 'A', 'Reabrir volume reprovado');
    const s = state(); ensure(s); const why = norm(note); if (why.length < 3) throw new AppError('Informe o motivo da reabertura para quarentena.', 400);
    const a = actor();
    return DB.tx(() => {
      const v = s.material_volumes.find((x) => x.id === id || sameText(x.code, id)); if (!v) throw new AppError('Volume não encontrado.', 404);
      if (v.status !== 'rejected') throw new AppError('Somente volumes reprovados podem ser reabertos para quarentena.', 409);
      v.status = 'quarantine'; v.reopened_by = a.id; v.reopened_at = nowUTC(); v.reopen_note = why; v.rejected_by = null; v.rejected_by_name = null; v.rejected_at = null; v.rejection_note = null;
      event(s, v, 'reopened', why);
      audit('reopen', 'material_volumes', v.id, { status: 'rejected' }, { status: 'quarantine', note: why }, `Volume ${v.code} reaberto para quarentena`);
      return v;
    });
  }

  async function consumeVolume(batchRef, volumeRef, qty, opts = {}) {
    if (typeof require === 'function') require('producao', 'C', 'Vincular matéria-prima ao lote de produção');
    const s = state(); ensure(s);
    // sempre resolve contra o estado atual (após sincronização/realtime o DB.state pode ser substituído e a UI guardar referências antigas)
    const batch = typeof batchRef === 'string' ? (s.production_batches || []).find((b) => b.id === batchRef || sameText(b.batch_code, batchRef)) : ((s.production_batches || []).includes(batchRef) ? batchRef : (s.production_batches || []).find((b) => b.id === (batchRef && batchRef.id)));
    if (!batch) throw new AppError('Lote de produção não encontrado.', 404);
    const volRefId = volumeRef && typeof volumeRef === 'object' ? volumeRef.id : volumeRef;
    const vol = volumeById(volRefId) || (volumeRef && typeof volumeRef === 'object' ? volumeRef : null);
    if (!vol) throw new AppError('Volume de matéria-prima não encontrado.', 404);
    const a = actor(); const code = vol.code || vol.id;
    if (vol.status === 'quarantine' || vol.status === 'rejected' || vol.status !== 'approved') {
      const st = statusOf(vol); if (typeof audit === 'function') audit('consumption.blocked', 'material_volumes', vol.id, { status: vol.status }, { batch: batch.batch_code, attempted_qty: qty }, `Tentativa de consumir volume não liberado (${st.label})`);
      throw new AppError(`Volume ${code} está "${st.label}" e não pode ser consumido em produção. Somente volumes Aprovados/Liberados podem ser vinculados ao lote.`, 422);
    }
    if (vol.expiry_date && vol.expiry_date < todayISO()) {
      if (typeof audit === 'function') audit('consumption.blocked', 'material_volumes', vol.id, { expiry: vol.expiry_date }, { batch: batch.batch_code }, 'Tentativa de consumir volume vencido');
      throw new AppError(`Volume ${code} está vencido (${fmtDate(vol.expiry_date)}) e não pode ser consumido (FEFO).`, 422);
    }
    if (statusOf(vol).key === 'consumed') throw new AppError(`Volume ${code} já foi totalmente consumido — não há saldo disponível.`, 422);
    const q = num(qty); if (!(q > 0)) throw new AppError('Informe a quantidade consumida (maior que zero).', 400);
    return DB.tx(() => {
      const avail = availableQty(vol); if (q > avail + 1e-9) throw new AppError(`Quantidade insuficiente no volume ${code}: disponível ${qfmt(avail)} ${vol.unit || 'un'}, solicitado ${qfmt(q)}.`, 400);
      batch.inputs = batch.inputs || [];
      let inp = batch.inputs.find((i) => i.volume_id === vol.id);
      const before = inp ? inp.qty : 0;
      if (inp) inp.qty = num((+inp.qty || 0) + q);
      else { inp = { input_lot_id: vol.legacy_input_lot_id || null, volume_id: vol.id, volume_code: vol.code, qr_token: vol.qr_token, supplier_lot: vol.supplier_lot, supplier_id: vol.supplier_id || null, supplier_name: vol.supplier_name || '', material_name: vol.material_name, expiry_date: vol.expiry_date || null, qty: q, consumed_at: nowUTC(), consumed_by: a.id }; batch.inputs.push(inp); }
      event(s, vol, 'consumed', `Consumido no lote de produção ${batch.batch_code} (${batch.product_name || '—'}): ${qfmt(q)} ${vol.unit || 'un'}.`, { batch_id: batch.id, batch_code: batch.batch_code, qty: q, input_lot_id: vol.legacy_input_lot_id || null });
      audit('update', 'production_batches', batch.id, { input_qty: before }, { volume: vol.code, qr_token: vol.qr_token, supplier_lot: vol.supplier_lot, supplier: vol.supplier_name, qty: q, batch: batch.batch_code }, 'Volume de matéria-prima vinculado ao lote de produção');
      return { batch, volume: vol, input: inp, available: availableQty(vol) };
    });
  }

  async function reverseConsumption(batchRef, ref, reason) {
    if (typeof require === 'function') require('producao', 'C', 'Estornar consumo de matéria-prima');
    const s = state(); ensure(s);
    const batch = typeof batchRef === 'string' ? (s.production_batches || []).find((b) => b.id === batchRef || sameText(b.batch_code, batchRef)) : ((s.production_batches || []).includes(batchRef) ? batchRef : (s.production_batches || []).find((b) => b.id === (batchRef && batchRef.id)));
    if (!batch) throw new AppError('Lote de produção não encontrado.', 404);
    const inputs = batch.inputs || []; const idx = inputs.findIndex((i) => i.volume_id === ref || (ref && i.input_lot_id === ref) || (ref && i.volume_code === ref));
    return DB.tx(() => {
      const i = idx >= 0 ? inputs[idx] : null; if (!i) throw new AppError('Vínculo de insumo não encontrado no lote.', 404);
      inputs.splice(idx, 1);
      const vol = i.volume_id ? by(s.material_volumes || [], i.volume_id) : (s.material_volumes || []).find((v) => v.legacy_input_lot_id && v.legacy_input_lot_id === i.input_lot_id);
      if (vol) event(s, vol, 'consumption_reversed', `Estorno do consumo no lote ${batch.batch_code}: ${qfmt(i.qty)} ${vol.unit || 'un'} devolvido(s) ao saldo.${reason ? ' Motivo: ' + reason : ''}`, { batch_id: batch.id, batch_code: batch.batch_code, qty: +i.qty || 0 });
      audit('update', 'production_batches', batch.id, { input_qty: +i.qty || 0 }, { removed: i.volume_code || i.input_lot_id, batch: batch.batch_code, reason: reason || null }, 'Vínculo de insumo estornado do lote');
      return { batch, removed: i, volume: vol || null };
    });
  }

  async function registerPrint(ids, opts = {}) {
    if (typeof require === 'function') require('fornecedores', 'R', 'Imprimir rótulos de volumes');
    const s = state(); ensure(s); const list = [...new Set((ids || []).filter(Boolean))]; if (!list.length) throw new AppError('Selecione ao menos um volume para imprimir.', 400);
    const a = actor(); const kind = opts.reprint ? 'reprint' : 'print';
    return DB.tx(() => {
      const out = [];
      list.forEach((id) => {
        const v = s.material_volumes.find((x) => x.id === id || sameText(x.code, id)); if (!v) return;
        const n = (+v.prints || 0) + 1; const reprint = n > 1;
        v.prints = n; v.last_printed_at = nowUTC(); v.last_printed_by = a.id; v.last_printed_by_name = a.name; v.last_printed_format = opts.layout || 'a4-8';
        event(s, v, reprint ? 'label_reprinted' : 'label_printed', `${reprint ? 'Reimpressão' : 'Impressão'} do rótulo (${n}ª via, layout ${opts.layout || 'A4 8 etiquetas'}).`, { print_no: n, layout: opts.layout || 'a4-8' });
        audit(kind, 'material_volumes', v.id, { prints: n - 1 }, { prints: n, code: v.code, reprint, layout: opts.layout || 'a4-8' }, `${reprint ? 'Reimpressão' : 'Impressão'} de rótulo do volume ${v.code} (${n}ª via)`);
        out.push(v);
      });
      if (!out.length) throw new AppError('Nenhum volume válido para impressão.', 404);
      return out;
    });
  }

  function stats() {
    const vols = state().material_volumes || []; const c = { total: vols.length, quarantine: 0, approved: 0, rejected: 0, consumed: 0, expired: 0 };
    vols.forEach((v) => { const k = statusOf(v).key; if (c[k] != null) c[k]++; });
    return c;
  }

  return { RECEIPT_PREFIX, VOLUME_PREFIX, STATUS, ensure, createReceipt, approveVolumes, rejectVolume, reopenVolume, consumeVolume, reverseConsumption, registerPrint, volumeById, volumeByToken, receiptById, volumesOfReceipt, batchesOfVolume, consumedQty, availableQty, statusOf, isConsumable, consumableVolumes, fefoCheck, historyOf, receiptSummary, supplierOf, trace, stats };
})();
