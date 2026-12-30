/* ============================================================
   PÁGINA — Controle de Documentos e Lista Mestra (RF-004 a RF-007,
   RN-002, RN-003): lista mestre, ciclo de vida de revisões, cópias
   controladas, consulta por setor/função, PDF com marca d'água,
   cadastro manual assistido, protocolo com passos e checklist.
   ============================================================ */
Routes.documentos = { module: 'documentos', render: async (p, q, main) => {
  require('documentos', 'V'); const s = DB.state; const u = Auth.current() || Auth.display(); const readOnly = !can('documentos', 'C');
  const alerts = documentAlerts(); const areas = [...new Set(s.documents.map((d) => d.area).filter(Boolean))]; const types = ['MAN', 'POP', 'RQ'];
  const rows = s.documents.filter((d) => d.status !== 'archived' || q.show === 'all').map((d) => { const v = activeVersionOf(d); return { d, v, left: v ? daysToExpire(v) : null, st: documentStatus(d), status: supplierLabel(d) }; });
  function supplierLabel(d) { return d.status === 'archived' ? 'archived' : activeVersionOf(d) ? (daysToExpire(activeVersionOf(d)) != null && daysToExpire(activeVersionOf(d)) < 0 ? 'overdue' : 'active') : 'draft'; }
  const draftDocs = s.documents.filter((d) => !activeVersionOf(d) && d.status !== 'archived');
  main.innerHTML = `${crumbs([{ label: 'Documentos e Lista Mestra' }])}
    ${pageHead('Documentos e Lista Mestra', `${!readOnly ? '<button class="btn primary" id="new-doc">＋ Cadastro manual assistido</button>' : ''}<a class="btn" href="#/ingestao">✨ Enviar POP/RQ (IA)</a>${can('documentos', 'R') ? '<button class="btn" id="csv">⬇ Exportar PDF</button>' : ''}`, 'Catálogo oficial dos documentos vigentes (MAN, POP, RQ) · apenas uma revisão vigente por código (RN-002) · exclusão física proibida (RN-003)')}
    ${alerts.length ? `<div class="alert ${alerts.some((a) => a.level === 'expired') ? 'err' : 'warn'} mb12"><b>Alerta de vencimento (RF-007 — 60, 30 e 15 dias de antecedência):</b> ${alerts.map((a) => `<a href="#/documentos/${a.doc.id}" style="display:block">${a.level === 'expired' ? '⛔' : '⚠️'} ${esc(a.doc.code)} ${esc(a.doc.title)} — ${a.level === 'expired' ? 'vencido há ' + Math.abs(a.left) + ' dia(s)' : 'vence em ' + a.left + ' dia(s)'}</a>`).join('')}</div>` : ''}
    <div id="lst"></div>
    <div class="row gap16 mt12"><span class="muted">Situação: verde = vigente · amarelo = rascunho/em revisão · cinza = obsoleto/arquivado</span>${draftDocs.length ? `<span class="badge amber">${draftDocs.length} em rascunho (aguardando aprovação do RT)</span>` : ''}</div>`;
  const cols = [
    { key: 'code', label: 'Código', render: (r) => `<a href="#/documentos/${r.d.id}"><b>${esc(r.d.code)}</b></a>` },
    { key: 'type', label: 'Tipo', render: (r) => badge(DOC_TYPES[r.d.doc_type] || r.d.doc_type, r.d.doc_type === 'MAN' ? 'purple' : r.d.doc_type === 'POP' ? 'blue' : 'teal') },
    { key: 'title', label: 'Título', render: (r) => esc(r.d.title) },
    { key: 'rev', label: 'Revisão', render: (r) => r.v ? esc(r.v.revision_code) : '—' },
    { key: 'issue', label: 'Emissão', render: (r) => fmtDate(r.v && r.v.issue_date) }, { key: 'exp', label: 'Validade', render: (r) => fmtDate(r.v && r.v.expiry_date) },
    { key: 'left', label: 'Dias p/ vencer', render: (r) => r.left == null ? '—' : `<span class="badge ${r.left < 0 ? 'red' : r.left <= 15 ? 'amber' : 'green'}">${r.left}</span>`, sortVal: (r) => r.left },
    { key: 'resp', label: 'Responsável', render: (r) => esc(r.d.responsible || ((r.v && r.v.responsible_roles || [])[0]) || '—') },
    { key: 'area', label: 'Setor', render: (r) => esc(r.d.area || '—') },
    { key: 'st', label: 'Situação', render: (r) => { const st = r.d.status === 'archived' ? 'archived' : r.left != null && r.left < 0 ? 'overdue' : r.st; return badge(STATUS_LABEL[st] || st, STATUS_COLOR[st] || 'gray'); } }
  ];
  let filterType = '', filterArea = '';
  const tbl = new DataTable('#lst', { columns: cols, rows, key: 'code', searchPlaceholder: 'Buscar código ou título…', tools: `<select id="f-type" style="max-width:150px;min-height:32px;padding:4px 8px"><option value="">Todos os tipos</option>${types.map((t) => `<option>${t}</option>`).join('')}</select><select id="f-area" style="max-width:170px;min-height:32px;padding:4px 8px"><option value="">Todos os setores</option>${areas.map((a) => `<option>${esc(a)}</option>`).join('')}</select><button class="btn sm" id="f-mine">Somente da minha função</button>`, onRow: (r) => (location.hash = '#/documentos/' + r.d.id), empty: 'Nenhum documento. Envie POPs, MAN e RQs pela Ingestão IA.' });
  const apply = () => { tbl.o.rows = rows.filter((r) => (!filterType || r.d.doc_type === filterType) && (!filterArea || r.d.area === filterArea || ((r.v && r.v.applicable_areas) || []).includes(filterArea))); tbl.page = 1; tbl.render(); };
  const ft = main.querySelector('#f-type'), fa = main.querySelector('#f-area'); if (ft) ft.onchange = () => { filterType = ft.value; apply(); }; if (fa) fa.onchange = () => { filterArea = fa.value; apply(); };
  const fm = main.querySelector('#f-mine'); if (fm) fm.onclick = () => { filterArea = u.department && u.department !== '—' ? u.department : ''; if (fa) fa.value = filterArea; apply(); };
  const csv = main.querySelector('#csv'); if (csv) csv.onclick = () => { require('documentos', 'R'); const d = new PDFDoc({ orientation: 'landscape', title: 'Lista Mestra de Documentos', header: pdfHeader('Lista Mestra de Documentos Vigentes', `Emitida em ${spDateTime(nowUTC())} · ${s.documents.filter((x) => documentStatus(x) === 'active').length} documentos vigentes`, null) }); d.table([{ label: 'Código', w: 1 }, { label: 'Tipo', w: 1.2 }, { label: 'Título', w: 3 }, { label: 'Revisão', w: 0.8 }, { label: 'Emissão', w: 1 }, { label: 'Validade', w: 1 }, { label: 'Dias p/ vencer', w: 0.9, align: 'center' }, { label: 'Responsável', w: 1.4 }, { label: 'Setor', w: 1 }, { label: 'Situação', w: 1 }], rows.filter((r) => r.d.status !== 'archived').map((r) => [r.d.code, DOC_TYPES[r.d.doc_type], r.d.title, r.v ? r.v.revision_code : '—', fmtDate(r.v && r.v.issue_date), fmtDate(r.v && r.v.expiry_date), r.left ?? '—', r.d.responsible || ((r.v && r.v.responsible_roles || [])[0]) || '—', r.d.area || '—', STATUS_LABEL[r.d.status === 'archived' ? 'archived' : r.st] || '—']), { size: 7.5 }); d.signatures(sigBlock('lista_mestra', 'vigentes', 'Responsável Técnico')); savePDF(d.build(), 'Lista_Mestra_Documentos.pdf'); };
  const nd = main.querySelector('#new-doc'); if (nd) nd.onclick = () => manualDocument();
} };
function manualDocument(doc) {
  require('documentos', 'C', 'Cadastro manual assistido de documento');
  const isEdit = !!doc; const v = isEdit ? activeVersionOf(doc) : null;
  const m = modal({ title: isEdit ? 'Editar metadados do documento (rascunho)' : 'Cadastro manual assistido de documento', size: 'lg', body: `<p class="hint">Use quando o arquivo não puder ser enviado à ingestão por IA. O documento entra como <b>rascunho</b> e só fica vigente após aprovação assinada do RT.</p><div class="form-grid">${field('Código', inp('code', `value="${escAttr(v ? doc.code : 'POP-')}"`))}${field('Tipo', `<select name="doc_type">${Object.entries(DOC_TYPES).map(([k, n]) => `<option value="${k}" ${v && doc.doc_type === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}${field('Título', inp('title', `value="${escAttr(v ? doc.title : '')}"`))}${field('Revisão', inp('revision', `value="${escAttr(v ? v.revision_code : 'R00')}"`))}${field('Emissão', `<input type="date" name="issue_date" value="${escAttr(v ? v.issue_date : todayISO())}">`)}${field('Validade', `<input type="date" name="expiry_date" value="${escAttr(v ? v.expiry_date : '')}">`)}${field('Setor', inp('area', `value="${escAttr(v ? doc.area : '')}"`))}${field('Responsável', inp('responsible', `value="${escAttr(v ? doc.responsible : '')}"`))}</div><label class="fld mt8">Conteúdo (um parágrafo por linha; linhas iniciadas com "#" viram títulos)<textarea name="content" style="min-height:160px">${esc((v ? (v.structured_steps_json || []).map((b) => (b.type === 'h' ? '# ' : '') + b.text).join('\n') : ''))}</textarea></label>`, foot: `<button class="btn" data-a="cancel">Cancelar</button><button class="btn primary" data-a="save">Salvar rascunho</button>`, onMount: (b, close) => {
    b.parentElement.querySelector('[data-a=cancel]').onclick = close;
    b.parentElement.querySelector('[data-a=save]').onclick = async () => {
      try { const code = b.querySelector('[name=code]').value.trim().toUpperCase(), title = b.querySelector('[name=title]').value.trim(), rev = b.querySelector('[name=revision]').value.trim().toUpperCase(), type = b.querySelector('[name=doc_type]').value;
        if (!/^(MAN|POP|RQ)-\d{3}$/.test(code)) throw new AppError('Código deve ter o formato MAN-001, POP-010 ou RQ-022.'); if (code.split('-')[0] !== type) throw new AppError('Tipo não corresponde ao código.'); if (!title) throw new AppError('Informe o título.'); if (!/^R\d{2}$/.test(rev)) throw new AppError('Revisão deve ter o formato R00.');
        if (!isEdit && activeDocByCode(code)) throw new AppError(`Já existe o documento ${code} no sistema. Para nova revisão, envie o arquivo pela Ingestão IA (modo diff).`);
        const blocks = b.querySelector('[name=content]').value.split(/\r?\n/).map((t, i) => ({ id: 'p' + (i + 1), type: t.startsWith('#') ? 'h' : 'p', level: 1, text: t.replace(/^#+\s*/, ''), page: 1 }));
        await DB.tx(() => { const d = isEdit ? doc : { id: uid(), code, doc_type: type, title, area: b.querySelector('[name=area]').value.trim(), current_version_id: null, status: 'draft', created_at: nowUTC(), responsible: b.querySelector('[name=responsible]').value.trim() }; if (!isEdit) DB.state.documents.push(d); const ver = { id: uid(), document_id: d.id, revision_code: rev, status: 'draft', issue_date: b.querySelector('[name=issue_date]').value || todayISO(), expiry_date: b.querySelector('[name=expiry_date]').value || null, source_upload_id: null, approval_signature_id: null, structured_steps_json: blocks, structured_json: { document_metadata: { code, doc_type: type, title, revision: rev, issue_date: d.issue_date, applicable_areas: [d.area].filter(Boolean) }, routines: [], event_triggers: [], equipment_plans: [], cross_references: [], training_targets: [], kpis: [], form_template: null }, file_path: null, original_filename: null, applicable_areas: [d.area].filter(Boolean), responsible_roles: d.responsible ? [d.responsible] : [], activated_at: null, manual: true }; DB.state.document_versions.push(ver); d.current_version_id = ver.id; d.title = title; d.area = b.querySelector('[name=area]').value.trim(); audit(isEdit ? 'update' : 'create', 'documents', d.id, null, { code, title, rev }, 'Cadastro manual assistido (rascunho)'); });
        close(); toast('Rascunho salvo. Aguardando aprovação do RT.', 'ok'); route(); } catch (e) { toast(e.message, 'err'); } };
  } });
}
async function approveManualVersion(doc) {
  require('documentos', 'A', 'Aprovar documento'); const v = activeVersionOf(doc) || versionsOf(doc)[0]; if (!v) throw new AppError('Sem revisão.');
  const sig = await requestSignature({ meaning: ESIGN_MEANINGS.sign_doc, entity: 'document_versions', id: v.id, content: v.structured_steps_json, critical: true, title: `Aprovar ${doc.code} — revisão ${v.revision_code}` });
  await DB.tx(() => { v.status = 'active'; v.approval_signature_id = sig.id; v.activated_at = nowUTC(); doc.status = 'active'; doc.current_version_id = v.id; audit('approve', 'document_versions', v.id, { status: 'draft' }, { status: 'active' }, 'Documento manual aprovado e vigente'); notify(usersWithRole('GQ', 'LIDER').map((x) => x.id), `${doc.code} ${v.revision_code} vigente`, doc.title, { link: '#/documentos/' + doc.id }); });
  toast(`${doc.code} ${v.revision_code} agora está vigente.`, 'ok');
}
/* v2.6.9: aba "Registros" do documento/RQ — reúne registros reais de todos os módulos
   (formulário do RQ, rotinas concluídas, histórico de manutenção/limpeza inclusive QR,
   NCs/CAPAs, treinamentos, fornecedores, auditorias etc.) via rqLinkedRecords(). */
function rqRecordsTabHTML(recs, doc) {
  if (!recs.length) return `<div class="card tight"><p class="muted">Nenhum registro vinculado a <b>${esc(doc.code)}</b> até o momento.</p><p class="hint mt8">Esta aba reúne registros reais gerados por este documento em todos os módulos: formulário do RQ, execuções de rotinas vinculadas, histórico de manutenção/limpeza dos equipamentos (inclusive via QR Code), NCs/CAPAs, treinamentos, fornecedores, auditorias e demais fontes integradas.</p></div>`;
  const sources = new Set(recs.map((r) => r.sourceLabel));
  const sigN = recs.filter((r) => r.signature === 'Eletrônica').length;
  const voidN = recs.filter((r) => r.voided).length;
  const dates = recs.map((r) => r.date).filter(Boolean).sort();
  return `<div class="card tight mb12"><div class="row"><span class="badge teal">${recs.length} registro(s) vinculado(s)</span><span class="badge blue">${sources.size} origem(ns)</span><span class="badge green">${sigN} com assinatura eletrônica</span>${voidN ? `<span class="badge gray">${voidN} com baixa lógica (histórico)</span>` : ''}${dates.length ? `<span class="muted">Período: ${fmtDate(dates[0])} a ${fmtDate(dates[dates.length - 1])}</span>` : ''}</div><p class="hint mt8">Registros reais de <b>${esc(doc.code)}</b> gerados pelo formulário, por rotinas concluídas, pelo histórico de manutenção/limpeza dos equipamentos (inclusive QR Code) e pelos demais módulos integrados. Registros derivados de uma mesma submissão assinada não são exibidos em duplicidade.</p></div>${voidN ? `<div class="alert info mb12">Os ${voidN} registro(s) com baixa lógica (cancelados) aparecem apenas como histórico — não contam como pendências ativas.</div>` : ''}<div id="rqrec"></div>`;
}
function rqRecordsTabMount(host, recs) {
  if (!recs.length) return;
  const el = host.querySelector('#rqrec'); if (!el || typeof DataTable === 'undefined') return;
  new DataTable(el, {
    columns: [
      { key: 'date', label: 'Data', render: (r) => `<b>${fmtDate(r.date)}</b>`, sortVal: (r) => r.date || '' },
      { key: 'sourceLabel', label: 'Origem', render: (r) => `${badge(r.sourceLabel || 'Registro', r.voided ? 'gray' : r.source === 'routine' ? 'blue' : r.source === 'nc' || r.source === 'capa' ? 'amber' : 'teal')}${r.voided ? '<div class="hint">baixa lógica · histórico</div>' : ''}`, csvVal: (r) => r.sourceLabel || '' },
      { key: 'type', label: 'Registro / tipo', render: (r) => `<b>${esc(r.type || '—')}</b>${r.detail ? `<div class="hint" title="${escAttr(String(r.detail).slice(0, 400))}">${esc(String(r.detail).slice(0, 170))}${String(r.detail).length > 170 ? '…' : ''}</div>` : ''}`, csvVal: (r) => (r.type || '') + (r.detail ? ' — ' + r.detail : '') },
      { key: 'local', label: 'Equipamento / local', render: (r) => esc(r.local || '—'), csvVal: (r) => r.local || '' },
      { key: 'result', label: 'Resultado', render: (r) => badge(r.result || '—', r.tone || 'gray'), csvVal: (r) => r.result || '' },
      { key: 'responsible', label: 'Responsável', render: (r) => esc(r.responsible || '—'), csvVal: (r) => r.responsible || '' },
      { key: 'signature', label: 'Assinatura', searchVal: () => '', render: (r) => (r.sigEntity && r.sigId ? sigHTML(r.sigEntity, r.entityId) : r.signature ? badge(r.signature, /^QR/.test(r.signature) ? 'blue' : 'green') : '<span class="muted">—</span>'), csvVal: (r) => r.signature || '' },
      { key: 'act', label: 'Ações', searchVal: () => '', csvVal: () => '', render: (r) => (r.href ? `<a class="btn xs" href="${escAttr(r.href)}">Abrir</a>` : '') }
    ],
    rows: recs, pageSize: 25, searchPlaceholder: 'Buscar data, origem, tipo, equipamento, responsável…', csv: can('documentos', 'R'), empty: 'Nenhum registro encontrado.'
  });
}
Routes.documento_detalhe = { module: 'documentos', render: async (p, q, main) => {
  require('documentos', 'V'); const s = DB.state; const doc = docById(p[0]); if (!doc) throw new AppError('Documento não encontrado.'); const v = activeVersionOf(doc) || versionsOf(doc)[0]; const vers = versionsOf(doc); const blocks = (v && v.structured_steps_json) || []; const st = documentStatus(doc); const left = v ? daysToExpire(v) : null;
  const linkedRecords = typeof rqLinkedRecords === 'function' ? rqLinkedRecords(doc) : [];
  const tpl = activeTemplateOfDoc(doc); const routines = s.routines.filter((r) => r.source_version_id && (popOfRoutine(r) || {}).doc && popOfRoutine(r).doc.id === doc.id && r.is_active); const triggers = s.event_triggers.filter((t) => t.source_version_id && by(s.document_versions, t.source_version_id) && by(s.document_versions, t.source_version_id).document_id === doc.id && t.is_active);
  const sj = v && v.structured_json ? v.structured_json : {}; const pendingRefs = s.unresolved_references.filter((r) => r.source_document_id === doc.id && r.status === 'open'); const copies = s.controlled_copies || [];
  const canEdit = can('documentos', 'E') && !Auth.isTempAuditor(); const canApprove = can('documentos', 'A');
  const ack = s.training_acknowledgments.filter((a) => v && a.document_version_id === v.id); const ackSigned = ack.filter((a) => a.status === 'signed').length;
  main.innerHTML = `${crumbs([{ label: 'Documentos', href: '#/documentos' }, { label: doc.code + ' — ' + doc.title }])}
    <div class="page-head"><div><h1><span class="badge ${doc.doc_type === 'MAN' ? 'purple' : doc.doc_type === 'POP' ? 'blue' : 'teal'}">${esc(DOC_TYPES[doc.doc_type])}</span> ${esc(doc.code)} — ${esc(doc.title)}</h1><div class="row mt8">${badge(STATUS_LABEL[st] || st, STATUS_COLOR[st] || 'gray')}${v ? badge('Revisão ' + v.revision_code, 'blue') : ''}${left != null ? badge(left < 0 ? 'Vencido há ' + Math.abs(left) + ' d' : left + ' dias para vencer', left < 0 ? 'red' : left <= 15 ? 'amber' : 'green') : badge('Sem validade', 'gray')}${v && v.approval_signature_id ? '<span class="badge green">🔒 Aprovado pelo RT</span>' : '<span class="badge amber">Rascunho — sem aprovação</span>'}${v && v.manual ? '<span class="badge gray">cadastro manual</span>' : ''}${v && v.source_upload_id ? '<span class="badge purple">via Ingestão IA</span>' : ''}${typeof rdcDocCoverageBadge === 'function' ? rdcDocCoverageBadge(doc) : ''}</div></div>
      <div class="row">${typeof rdcDocCoverageButton === 'function' ? rdcDocCoverageButton(doc) : ''}${can('documentos', 'R') ? `<button class="btn" id="pdf">⬇ PDF (cópia não controlada)</button><button class="btn" id="copy">Emitir cópia controlada</button>` : ''}${tpl ? `<a class="btn primary" href="#/registros/rapido/${tpl.id}">📝 Preencher ${esc(doc.code)}</a>` : ''}${canEdit && v && v.status === 'draft' ? `<button class="btn" id="edit">Editar rascunho</button>` : ''}${canApprove && v && v.status === 'draft' ? `<button class="btn primary" id="approve">Aprovar e assinar</button>` : ''}${can('documentos', 'X') && doc.status !== 'archived' ? `<button class="btn danger" id="archive">Arquivar</button>` : ''}<button class="btn" id="act">Atividade / Comentários</button></div></div>
    <dl class="kv card tight mb12"><dt>Emissão</dt><dd>${fmtDate(v && v.issue_date)} · Validade: ${fmtDate(v && v.expiry_date)}</dd><dt>Setor</dt><dd>${esc(doc.area || '—')} ${(v && v.applicable_areas || []).filter((a) => a !== doc.area).map((a) => '· ' + esc(a)).join(' ')}</dd><dt>Responsável / Aprovador</dt><dd>${esc((v && (v.responsible_roles || [])[0]) || doc.responsible || '—')}${v && v.approval_signature_id ? ' · RT: ' + esc(COMPANY.rt.name) + ' (' + COMPANY.rt.registry + ')' : ''}</dd><dt>Arquivo original</dt><dd>${v && v.original_filename ? esc(v.original_filename) + (v.source_upload_id ? ` · <a href="#/ingestao/${s.extraction_jobs.find((j) => j.upload_id === v.source_upload_id)?.id}">ver extração</a>` : '') : '—'}</dd></dl>
    <div id="dtabs"></div><div id="dbody"></div>`;
  const tabsL = [{ id: 'content', label: 'Conteúdo (passos e checklist)' }, { id: 'records', label: 'Registros', count: linkedRecords.length || null }, { id: 'versions', label: 'Revisões', count: vers.length }, { id: 'links', label: 'Vínculos', count: ((sj.cross_references || []).length + pendingRefs.length) || null }, { id: 'routines', label: 'Rotinas geradas', count: routines.length || null }, { id: 'training', label: 'Treinamentos', count: ack.length || null }];
  let checks = {};
  const renderTab = (t) => {
    const b = main.querySelector('#dbody');
    if (t === 'content') {
      b.innerHTML = popContentHTML(blocks, { checks, checklist: doc.doc_type !== 'MAN' });
      const reader = b.querySelector('.pop-reader');
      if (reader) {
        const boxes = [...reader.querySelectorAll('[data-chk]')]; const total = boxes.length;
        const bar = reader.querySelector('[data-pop-progress]'), txt = reader.querySelector('[data-pop-progress-txt]');
        const sync = () => { const done = boxes.filter((c) => c.checked).length; const pct = total ? Math.round((done / total) * 100) : 0; if (bar) bar.style.width = pct + '%'; if (txt) txt.textContent = `${done} de ${total} ${total === 1 ? 'passo marcado' : 'passos marcados'}`; };
        boxes.forEach((c) => { c.checked = !!checks[c.dataset.chk]; c.onchange = () => { checks[c.dataset.chk] = c.checked; sync(); }; });
        const clr = reader.querySelector('[data-pop-clear]'); if (clr) clr.onclick = () => { checks = {}; boxes.forEach((c) => { c.checked = false; }); sync(); };
        sync();
      }
    }
    else if (t === 'records') { b.innerHTML = rqRecordsTabHTML(linkedRecords, doc); rqRecordsTabMount(b, linkedRecords); }
    else if (t === 'versions') b.innerHTML = `<table class="tbl"><thead><tr><th>Revisão</th><th>Situação</th><th>Emissão</th><th>Validade</th><th>Origem</th><th>Assinatura de aprovação</th><th></th></tr></thead><tbody>${vers.map((x) => `<tr><td><b>${esc(x.revision_code)}</b></td><td>${badge(STATUS_LABEL[x.status] || x.status, STATUS_COLOR[x.status] || 'gray')}${x.obsoleted_at ? `<div class="hint">obsoleta em ${fmtDateTime(x.obsoleted_at)}</div>` : ''}</td><td>${fmtDate(x.issue_date)}</td><td>${fmtDate(x.expiry_date)}</td><td>${x.source_upload_id ? 'Ingestão IA' : x.manual ? 'Cadastro manual' : '—'}</td><td>${sigHTML('document_versions', x.id)}</td><td>${can('documentos', 'R') ? `<button class="btn xs" data-verpdf="${x.id}">PDF</button>` : ''}</td></tr>`).join('')}</tbody></table><p class="hint mt8">Revisões obsoletas ficam ocultas para o uso diário, mas permanecem visíveis aqui e na trilha de auditoria (RN-003).</p>${copies.length ? `<h4 class="mt12">Cópias controladas</h4><table class="tbl"><tbody>${copies.map((c) => `<tr><td><b>${esc(c.number)}</b></td><td>${esc(c.place)} · ${esc(c.dest)}</td><td>${badge(c.status === 'collect' ? 'A recolher (revisão obsoleta)' : 'Emitida', c.status === 'collect' ? 'red' : 'green')}</td></tr>`).join('')}</tbody></table>` : ''}`;
    else if (t === 'links') b.innerHTML = `${pendingRefs.length ? `<div class="alert warn">⚠️ Referências pendentes (documento citado ainda não enviado): ${pendingRefs.map((r) => `<b>${esc(r.referenced_code)}</b> (${esc(REL_LABEL[r.relation_type] || r.relation_type)}) ${can('ingestao', 'C') ? `<a class="btn xs" href="#/ingestao">Enviar agora</a>` : ''}`).join('')}</div>` : ''}<table class="tbl"><thead><tr><th>Código</th><th>Relação</th><th>Estado</th><th></th></tr></thead><tbody>${(sj.cross_references || []).map((c) => { const t = activeDocByCode(c.target_code); return `<tr><td><b>${esc(c.target_code)}</b></td><td>${esc(REL_LABEL[c.relation] || c.relation)}</td><td>${t ? badge('Cadastrado — vínculo ativo', 'green') : badge('Aguardando envio', 'amber')}</td><td>${t ? `<a class="btn xs" href="#/documentos/${t.id}">Abrir</a>` : ''}</td></tr>`; }).join('') || '<tr><td class="empty">Nenhum vínculo registrado.</td></tr>'}</tbody></table>${(() => { const incoming = s.documents.filter((x) => x.id !== doc.id && ((activeVersionOf(x) || {}).structured_json || {}).cross_references && ((activeVersionOf(x) || {}).structured_json || {}).cross_references.some((c) => c.target_code === doc.code)); return incoming.length ? `<h4 class="mt12">Citado por</h4><table class="tbl"><tbody>${incoming.map((x) => `<tr><td><a href="#/documentos/${x.id}"><b>${esc(x.code)}</b></a></td><td>${esc(x.title)}</td></tr>`).join('')}</tbody></table>` : ''; })()}`;
    else if (t === 'routines') b.innerHTML = routines.length ? `<table class="tbl"><thead><tr><th>Rotina</th><th>Periodicidade</th><th>Responsável</th><th>RQ</th><th>Próximas ocorrências</th></tr></thead><tbody>${routines.map((r) => { const ex = s.routine_executions.filter((e) => e.routine_id === r.id && ['pending', 'overdue'].includes(e.status)).slice(0, 3); return `<tr><td>${esc(r.title)}</td><td>${esc(FREQ_LABEL[r.frequency_type] || r.frequency_type)}</td><td>${esc(r.responsible_role || '—')}</td><td>${(r.related_rq_codes || []).map(esc).join(', ') || '—'}</td><td>${ex.map((e) => `${fmtDate(e.due_date)} ${e.status === 'overdue' ? badge('atrasada', 'red') : ''}`).join('<br>') || '—'}</td></tr>`; }).join('')}</tbody></table><p class="hint mt8">Cada ocorrência guarda o vínculo com a versão exata do POP de origem (RN-004).</p>` : '<p class="muted">Nenhuma rotina gerada a partir deste documento (MAN/RQ ou POP sem rotinas).</p>';
    else if (t === 'training') { b.innerHTML = (sj.training_targets || []).length ? `<p>Públicos definidos: ${(sj.training_targets || []).map((t) => badge(t.role_or_area, 'blue')).join(' ')}</p>` : ''; b.innerHTML += ack.length ? `<table class="tbl"><thead><tr><th>Colaborador</th><th>Setor</th><th>Vencimento</th><th>Situação</th></tr></thead><tbody>${ack.map((a) => { const usr = userById(a.user_id); return `<tr><td>${esc(usr ? usr.full_name : '—')}</td><td>${esc(usr ? usr.department : '')}</td><td>${fmtDate(a.due_date)}</td><td>${badge(STATUS_LABEL[a.status] || a.status, a.status === 'signed' ? 'green' : a.due_date < todayISO() ? 'red' : 'amber')}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">Sem pendências de ciência para esta revisão.</p>'; }
    b.querySelectorAll('[data-verpdf]').forEach((btn) => (btn.onclick = () => { require('documentos', 'R'); const vv = by(s.document_versions, btn.dataset.verpdf); savePDF(documentPDF(doc, 'consulta', vv), sanitizeFileName(doc.code + '_' + doc.title + '_' + vv.revision_code + '_copia_nao_controlada.pdf')); }));
  };
  const tabs = new Tabs('#dtabs', tabsL, renderTab); if (q && q.tab && tabsL.some((x) => x.id === q.tab)) tabs.select(q.tab); else renderTab('content');
  const pdf = main.querySelector('#pdf'); if (pdf) pdf.onclick = () => { require('documentos', 'R'); savePDF(documentPDF(doc, 'consulta'), sanitizeFileName(doc.code + '_' + doc.title + '_' + (v ? v.revision_code : '') + '_copia_nao_controlada.pdf')); };
  const cp = main.querySelector('#copy'); if (cp) cp.onclick = () => { require('documentos', 'R'); const mm = modal({ title: 'Emitir cópia controlada', body: `<p class="hint">A cópia é rastreada por local e destinatário e marcada para recolhimento quando sair nova revisão.</p><div class="form-grid">${field('Local (setor/arquivo)', inp('place'))}${field('Destinatário', inp('dest'))}</div>`, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Emitir</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = close; b.parentElement.querySelector('[data-a=ok]').onclick = async () => { const place = b.querySelector('[name=place]').value.trim(), dest = b.querySelector('[name=dest]').value.trim(); if (!place || !dest) { toast('Informe local e destinatário.', 'warn'); return; } DB.state.controlled_copies = DB.state.controlled_copies || []; const n = DB.state.controlled_copies.length + 1; await DB.tx(() => { DB.state.controlled_copies.push({ id: uid(), document_id: doc.id, version_id: v.id, number: 'CC-' + String(n).padStart(3, '0'), place, dest, issued_at: nowUTC(), status: 'issued' }); audit('create', 'controlled_copies', doc.id, null, { place, dest }, 'Cópia controlada emitida'); }); close(); savePDF(documentPDF(doc, 'controlada:' + place + ' / ' + dest), sanitizeFileName(doc.code + '_copia_controlada.pdf')); toast('Cópia controlada emitida e registrada.', 'ok'); }; } }); };
  const ed = main.querySelector('#edit'); if (ed) ed.onclick = () => manualDocument(doc);
  const ap = main.querySelector('#approve'); if (ap) ap.onclick = async () => { try { await approveManualVersion(doc); route(); } catch (e) { if (e.code !== 499) toast(e.message, 'err'); } };
  const ar = main.querySelector('#archive'); if (ar) ar.onclick = async () => { const reason = await askReason('Motivo do arquivamento (ex.: documento substituído/extinto):'); if (!reason) return; await archiveDocument(doc.id, reason); toast('Documento arquivado (exclusão lógica).', 'ok'); location.hash = '#/documentos'; };
  main.querySelector('#act').onclick = () => openActivity('documents', doc.id, doc.code + ' — ' + doc.title);
} };
function askReason(label) { return new Promise((res) => { const m = modal({ title: 'Justificativa', body: `<label class="fld">${esc(label)}<textarea id="why"></textarea></label>`, foot: `<button class="btn" data-a="c">Cancelar</button><button class="btn primary" data-a="ok">Confirmar</button>`, onMount: (b, close) => { b.parentElement.querySelector('[data-a=c]').onclick = () => { close(); res(null); }; b.parentElement.querySelector('[data-a=ok]').onclick = () => { const v = b.querySelector('#why').value.trim(); if (v.length < 5) { toast('Informe uma justificativa (mínimo 5 caracteres).', 'warn'); return; } close(); res(v); }; } }); }); }

/* ============================================================
   LEITOR DO CONTEÚDO (POP/MAN/RQ) — HTML limpo e legível
   Usa docFlowNormalize (parsers.js) para remover cabeçalho/rodapé
   repetidos, corrigir títulos que na verdade são parágrafos e
   montar tabelas com título mesclado, cabeçalho e linhas de dados.
   ============================================================ */
function popInlineHTML(text) {
  const s = esc(String(text == null ? '' : text));
  return s.replace(/\bhttps?:\/\/[^\s<]+/gi, (raw) => {
    const m = /^(.*?)([)\].,;:!?]+)?$/.exec(raw); const url = m[1], tail = m[2] || '';
    return `<a class="pop-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${tail}`;
  }).replace(/\r?\n/g, '<br>');
}
function popCellHTML(text) {
  return String(text == null ? '' : text).split(/\s+\/\s+|\r?\n/).map((p) => p.trim()).filter(Boolean).map(popInlineHTML).join('<br>');
}
function popTableHTML(t) {
  const minW = t.cols >= 4 ? ` style="min-width:${Math.min(t.cols * 140, 920)}px"` : '';
  let html = `<div class="pop-table-wrap"><table class="pop-table"${minW}>`;
  if (t.title || t.header) html += `<thead>${t.title ? `<tr class="pop-table-title"><th colspan="${t.cols}">${popInlineHTML(t.title)}</th></tr>` : ''}${t.header ? `<tr>${t.header.map((c) => `<th>${popCellHTML(c)}</th>`).join('')}</tr>` : ''}</thead>`;
  html += `<tbody>${t.rows.map((r) => `<tr>${r.map((c) => c ? `<td>${popCellHTML(c)}</td>` : '<td class="pop-empty">—</td>').join('')}</tr>`).join('')}</tbody></table></div>`;
  return html;
}
function popRefHTML(text) {
  const m = /^((?:POP|MAN|RQ)\s*[-–]\s*\d{3})\s*[-–]?\s*(.*)$/i.exec(text);
  if (!m) return `<li>${popInlineHTML(text)}</li>`;
  const code = m[1].replace(/\s+/g, '').replace('–', '-').toUpperCase(); const rest = m[2] || '';
  let doc = null; try { if (typeof activeDocByCode === 'function') doc = activeDocByCode(code); } catch (e) { doc = null; }
  if (doc && doc.id) return `<li><a href="#/documentos/${doc.id}"><b>${esc(code)}</b>${rest ? ' — ' + esc(rest) : ''}</a></li>`;
  return `<li><b>${esc(code)}</b>${rest ? ' — ' + esc(rest) : ''}</li>`;
}
function popContentHTML(blocks, opts = {}) {
  const flow = typeof docFlowNormalize === 'function' ? docFlowNormalize(blocks) : [];
  const showChk = opts.checklist !== false;
  const total = showChk ? flow.filter((it) => it.kind === 'para' && it.step).length : 0;
  const tools = total ? `<div class="pop-tools"><div class="pop-progress" role="status" aria-live="polite"><span class="pop-progress-txt" data-pop-progress-txt>0 de ${total} passos marcados</span><span class="pop-progress-bar" aria-hidden="true"><i data-pop-progress style="width:0%"></i></span></div>${opts.bare ? '' : '<button type="button" class="btn sm ghost" data-pop-clear>Limpar marcações</button>'}</div>` : '';
  const header = opts.bare ? '' : `<div class="pop-top"><div class="pop-top-main"><span class="pop-top-ico" aria-hidden="true">📖</span><div class="pop-top-title"><b>Protocolo estruturado</b><span class="hint">${total ? 'Marque os passos durante a execução — marcações de orientação; a prova formal é o RQ assinado.' : 'Conteúdo do documento organizado para leitura.'}</span></div></div>${tools}</div>`;
  const openReader = `<div class="pop-reader${opts.bare ? ' bare' : ''}">${header}`;
  if (!flow.length) return `${openReader}<article class="pop-sheet"><p class="muted">Sem conteúdo estruturado.</p></article></div>`;
  const checks = opts.checks || {}; let step = 0, body = '', refsOpen = false;
  const closeRefs = () => { if (refsOpen) { body += '</ul>'; refsOpen = false; } };
  flow.forEach((it) => {
    if (it.kind !== 'ref') closeRefs();
    if (it.kind === 'heading') { body += `<h4 class="pop-h${it.level}">${esc(it.text)}</h4>`; }
    else if (it.kind === 'para') {
      if (showChk && it.step) {
        step++;
        body += `<label class="pop-step"><input type="checkbox" data-chk="${it.idx}" ${checks[it.idx] ? 'checked' : ''}><span class="pop-num" aria-hidden="true">${step}.</span><span class="pop-text">${popInlineHTML(it.text)}</span></label>`;
      } else {
        body += `<p class="pop-para"><span class="pop-text">${popInlineHTML(it.text)}</span></p>`;
      }
    }
    else if (it.kind === 'ref') { if (!refsOpen) { body += '<ul class="pop-refs">'; refsOpen = true; } body += popRefHTML(it.text); }
    else if (it.kind === 'note') { body += `<div class="pop-note">${popInlineHTML(it.text)}</div>`; }
    else if (it.kind === 'table') { body += popTableHTML(it); }
  });
  closeRefs();
  return `${openReader}<article class="pop-sheet">${body}</article></div>`;
}
