/* ============================================================
   ASSISTENTE IA DO SGQ - CATALOGO DE ACOES CONFIRMAVEIS
   A IA nunca grava direto: cada acao e validada, vira um plano com
   diff antes/depois e so executa em DB.tx() + audit() depois que o
   usuario confirma. Documento vigente nunca e sobrescrito: gera nova
   revisao em rascunho, pendente de assinatura do RT.
   ============================================================ */

const ASST_FORM_FIELD_TYPES = ['text', 'longtext', 'number', 'date', 'time', 'boolean', 'single_select', 'multi_select', 'checklist', 'table', 'photo', 'signature'];
const ASST_ITEM_LABEL = { routines: 'Rotinas', event_triggers: 'Obrigações sob demanda', equipment_plans: 'Planos de equipamento', training_targets: 'Públicos de treinamento', kpis: 'KPIs', cross_references: 'Referências cruzadas' };

const asstDefaultInterval = (freq) => ({ daily_business: 1, daily: 1, weekly: 7, biweekly: 15, monthly: 30, bimonthly: 60, quarterly: 90, semiannual: 180, yearly: 365 }[freq] ?? null);
function asstIsDate(v) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false; const d = toDate(v); return !!d && isoOf(d) === v; }
function asstNormDate(v, label) {
  if (v === null || v === undefined || v === '') return null;
  const x = String(v).trim(); if (!asstIsDate(x)) throw new AppError(`${label}: data inválida "${x}". Use o formato AAAA-MM-DD.`);
  return x;
}
function asstNormCodes(v, ctx) {
  const list = asstList(v).map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  list.forEach((c) => { if (!/^(MAN|POP|RQ)-\d{3}$/.test(c)) throw new AppError(`${ctx}: código inválido "${c}". Use MAN-000, POP-000 ou RQ-000.`); });
  return [...new Set(list)];
}
function asstNormStrList(v) { return [...new Set(asstList(v).map((x) => String(x).trim()).filter(Boolean))]; }

function asstNormFormTemplate(it, ctx) {
  if (it === null) return null;
  if (!it || typeof it !== 'object' || Array.isArray(it)) throw new AppError(`${ctx}: formulário digital inválido.`);
  const name = String(it.name || '').trim(); if (name.length < 2) throw new AppError(`${ctx}: informe o nome do formulário digital.`);
  const orientation = ['portrait', 'landscape'].includes(it.print_orientation) ? it.print_orientation : 'portrait';
  const quick = ['none', 'batch_grid', 'single_tap'].includes(it.quick_mobile_mode) ? it.quick_mobile_mode : 'none';
  let rows = it.rows_per_page; if (rows !== undefined && rows !== null && rows !== '') { rows = Number(rows); if (!Number.isInteger(rows) || rows < 1) throw new AppError(`${ctx}: rows_per_page deve ser inteiro positivo ou nulo.`); } else rows = null;
  if (!Array.isArray(it.fields) || !it.fields.length) throw new AppError(`${ctx}: o formulário digital precisa de pelo menos um campo em fields.`);
  const fields = it.fields.map((f, i) => {
    if (!f || typeof f !== 'object') throw new AppError(`${ctx}: campo ${i + 1} do formulário inválido.`);
    const label = String(f.label || '').trim(); if (!label) throw new AppError(`${ctx}: campo ${i + 1} do formulário sem label.`);
    const type = ASST_FORM_FIELD_TYPES.includes(f.type) ? f.type : 'text';
    const key = String(f.key || normKey(label).replace(/\s+/g, '_') || 'campo_' + (i + 1)).slice(0, 60);
    const out = { key, label, type, required: !!f.required, unit: f.unit != null && f.unit !== '' ? String(f.unit) : null, min: f.min != null && f.min !== '' && Number.isFinite(Number(f.min)) ? Number(f.min) : null, max: f.max != null && f.max !== '' && Number.isFinite(Number(f.max)) ? Number(f.max) : null, options: asstNormStrList(f.options) };
    return out;
  });
  const out = { name: asstClip(name, 200), print_orientation: orientation, rows_per_page: rows, quick_mobile_mode: quick, grid: it.grid && typeof it.grid === 'object' ? it.grid : null, fields, confidence: 1, source_anchor: { block_id: 'assistente', excerpt: 'Alteração proposta pelo Assistente IA' } };
  return out;
}

function asstNormStructuredItem(key, it, idx, ctxPrefix) {
  const ctx = `${ctxPrefix || ASST_ITEM_LABEL[key] || key} item ${idx + 1}`; const anchor = { block_id: 'assistente', excerpt: 'Alteração proposta pelo Assistente IA' };
  if (!it || typeof it !== 'object' || Array.isArray(it)) throw new AppError(`${ctx}: formato inválido.`);
  if (key === 'routines') {
    const r = asstNormRoutineInput(it, ctx);
    return Object.assign(r, { confidence: 1, source_anchor: anchor });
  }
  if (key === 'event_triggers') {
    const ev = String(it.trigger_event || '').trim(); if (!Object.prototype.hasOwnProperty.call(TRIGGER_LABEL, ev)) throw new AppError(`${ctx}: trigger_event inválido "${ev}". Use: ${Object.keys(TRIGGER_LABEL).join(', ')}.`);
    const act = String(it.mandatory_action || '').trim(); if (act.length < 2) throw new AppError(`${ctx}: informe a ação obrigatória (mandatory_action).`);
    return { _id: uid(), trigger_event: ev, mandatory_action: act, regulatory_deadline_rule: it.regulatory_deadline_rule ? String(it.regulatory_deadline_rule).trim() : null, responsible_role: String(it.responsible_role || '').trim(), related_rq_codes: asstNormCodes(it.related_rq_codes, ctx), confidence: 1, source_anchor: anchor };
  }
  if (key === 'equipment_plans') {
    const scope = String(it.equipment_scope || '').trim(); const tags = asstNormStrList(it.equipment_tags).map((x) => x.toUpperCase()); if (!scope && !tags.length) throw new AppError(`${ctx}: informe equipment_scope ou equipment_tags.`);
    const mt = String(it.maintenance_type || '').trim(); if (!Object.prototype.hasOwnProperty.call(MT_LABEL, mt)) throw new AppError(`${ctx}: maintenance_type inválido "${mt}". Use: ${Object.keys(MT_LABEL).join(', ')}.`);
    let interval = it.interval_days; if (interval === undefined || interval === null || interval === '') interval = null; else { interval = Number(interval); if (!Number.isInteger(interval) || interval < 1) throw new AppError(`${ctx}: interval_days deve ser inteiro positivo ou nulo.`); }
    let range = null; if (it.acceptable_range && typeof it.acceptable_range === 'object') { const mn = Number(it.acceptable_range.min), mx = Number(it.acceptable_range.max); if (!Number.isFinite(mn) || !Number.isFinite(mx)) throw new AppError(`${ctx}: acceptable_range precisa de min e max numéricos.`); range = { min: mn, max: mx, unit: String(it.acceptable_range.unit || '°C') }; }
    return { _id: uid(), equipment_scope: scope || tags.join(', '), equipment_tags: tags, maintenance_type: mt, interval_days: interval, acceptable_range: range, confidence: 1, source_anchor: anchor };
  }
  if (key === 'training_targets') {
    const role = String(it.role_or_area || '').trim(); if (!role) throw new AppError(`${ctx}: informe role_or_area.`);
    return { _id: uid(), role_or_area: role, reason: String(it.reason || 'Treinamento conforme documento revisado').trim(), confidence: 1, source_anchor: anchor };
  }
  if (key === 'kpis') {
    const name = String(it.name || '').trim(); if (name.length < 2) throw new AppError(`${ctx}: informe o nome do KPI.`);
    let tv = it.target_value; if (tv === undefined || tv === null || tv === '') tv = null; else { tv = Number(tv); if (!Number.isFinite(tv)) throw new AppError(`${ctx}: target_value deve ser numérico ou nulo.`); }
    const freq = ['weekly', 'monthly', 'yearly'].includes(it.frequency) || it.frequency === null ? it.frequency : null;
    return { _id: uid(), name, target_value: tv, unit: it.unit != null && it.unit !== '' ? String(it.unit).trim() : '%', measure_rule: String(it.measure_rule || name).trim(), frequency: freq, source_rq_codes: asstNormCodes(it.source_rq_codes, ctx), confidence: 1, source_anchor: anchor };
  }
  if (key === 'cross_references') {
    const code = String(it.target_code || '').trim().toUpperCase(); if (!/^(MAN|POP|RQ)-\d{3}$/.test(code)) throw new AppError(`${ctx}: target_code inválido "${code}". Use MAN-000, POP-000 ou RQ-000.`);
    const rel = String(it.relation || '').trim(); if (!Object.prototype.hasOwnProperty.call(REL_LABEL, rel)) throw new AppError(`${ctx}: relation inválida "${rel}". Use: ${Object.keys(REL_LABEL).join(', ')}.`);
    return { _id: uid(), target_code: code, relation: rel, confidence: 1 };
  }
  throw new AppError(`${ctx}: tipo de item não suportado.`);
}

/* Normaliza os campos de uma rotina (usado tanto em itens estruturados do POP quanto em criar/editar rotina). */
function asstNormRoutineInput(it, ctx, opts = {}) {
  const p = opts.partial ? it : null;
  const has = (k) => Object.prototype.hasOwnProperty.call(it, k) && it[k] !== undefined;
  const base = opts.existing || {}; const out = {};
  const title = has('title') || !p ? String(it.title ?? base.title ?? '').trim() : base.title;
  if (has('title') || !p) { if (title.length < 2 || title.length > 200) throw new AppError(`${ctx}: informe o título da rotina (2 a 200 caracteres).`); out.title = title; }
  let freq = base.frequency_type; if (has('frequency_type') || !p) { freq = String(it.frequency_type ?? '').trim(); if (!Object.prototype.hasOwnProperty.call(FREQ_LABEL, freq)) throw new AppError(`${ctx}: periodicidade inválida "${freq}". Use: ${Object.keys(FREQ_LABEL).join(', ')}.`); out.frequency_type = freq; }
  let interval = base.interval_days;
  if (has('interval_days')) { interval = Number(it.interval_days); if (!Number.isInteger(interval) || interval < 1 || interval > 3650) throw new AppError(`${ctx}: interval_days deve ser inteiro entre 1 e 3650.`); out.interval_days = interval; }
  else if (!p) { const def = asstDefaultInterval(out.frequency_type); if (def == null) throw new AppError(`${ctx}: para periodicidade "interval_days" informe interval_days.`); out.interval_days = def; }
  else if (has('frequency_type') && !has('interval_days')) { const def = asstDefaultInterval(out.frequency_type); if (def != null) out.interval_days = def; else if (!base.interval_days) throw new AppError(`${ctx}: para periodicidade "interval_days" informe interval_days.`); }
  if (has('exact_rule') || !p) { const ex = String(it.exact_rule ?? it.rule ?? '').trim(); if (ex.length < 2) throw new AppError(`${ctx}: informe a regra exata (exact_rule) da rotina.`); out.exact_rule = ex; }
  if (has('responsible_role') || !p) out.responsible_role = String(it.responsible_role ?? '').trim();
  if (has('target_department') || !p) out.target_department = String(it.target_department ?? '').trim();
  if (has('related_rq_codes') || !p) out.related_rq_codes = asstNormCodes(it.related_rq_codes ?? [], ctx);
  if (has('start_at')) {
    if (it.start_at === null || it.start_at === '') out.start_at = todayISO();
    else { const d = asstNormDate(it.start_at, `${ctx}: início`); if (d < todayISO()) throw new AppError(`${ctx}: a data de início (${d}) está no passado. Use hoje (${todayISO()}) ou uma data futura; pela RN-004 só são geradas ocorrências a partir de hoje.`); out.start_at = d; }
  } else if (!p) out.start_at = todayISO();
  if (opts.allowForm !== false) {
    const tplProvided = has('related_form_template_id');
    if (tplProvided) {
      const val = it.related_form_template_id;
      if (val === null || val === '') out.related_form_template_id = null;
      else { const t = by(DB.state.form_templates, String(val)); if (!t || !t.is_active) throw new AppError(`${ctx}: formulário digital não encontrado ou inativo.`); out.related_form_template_id = t.id; }
    } else if (!p) out.related_form_template_id = null;
    const codesForTpl = out.related_rq_codes || base.related_rq_codes || [];
    const shouldDerive = !p ? out.related_form_template_id == null : (has('related_rq_codes') && !tplProvided);
    if (shouldDerive && codesForTpl.length) { const tid = codesForTpl.map((c) => activeTemplateFor(c)).filter(Boolean)[0] || null; if (tid) out.related_form_template_id = tid; }
  }
  return out;
}

function asstResolveDoc(params) {
  const key = params.document_id || params.documentId || params.document || params.code || params.doc;
  if (!key) throw new AppError('Informe o documento (código, ex.: POP-001, ou título).');
  const k = String(key).trim(); const up = k.toUpperCase(); const s = DB.state;
  let doc = by(s.documents, k) || s.documents.find((d) => String(d.code).toUpperCase() === up);
  if (!doc) { const exact = s.documents.filter((d) => normKey(d.title) === normKey(k)); if (exact.length === 1) doc = exact[0]; }
  if (!doc) { const inc = s.documents.filter((d) => normKey(d.title).includes(normKey(k)) && normKey(k).length >= 4); if (inc.length === 1) doc = inc[0]; }
  if (!doc) throw new AppError(`Documento não encontrado: "${k}". Use o código (ex.: POP-001) ou o título.`);
  return doc;
}
function asstResolveRoutine(params, opts = {}) {
  const id = params.routine_id || params.routineId || params.id;
  if (id) { const r = by(DB.state.routines, String(id)); if (!r) throw new AppError(`Rotina não encontrada: "${id}".`); return r; }
  const title = params.routine || params.routine_title || params.routineTitle || (opts.allowTitle ? params.title : '');
  if (!title) throw new AppError('Informe a rotina (routine_id ou título exato).');
  const matches = DB.state.routines.filter((r) => normKey(r.title) === normKey(title) || String(r.id) === String(title));
  if (!matches.length) throw new AppError(`Rotina não encontrada: "${title}". Confira o título exato na Agenda.`);
  if (matches.length > 1) throw new AppError(`Mais de uma rotina tem o título "${title}". Informe routine_id.`);
  return matches[0];
}
function asstNextRevisionCode(doc) {
  const nums = DB.state.document_versions.filter((v) => v.document_id === doc.id).map((v) => parseInt(String(v.revision_code || 'R0').replace(/^R/i, ''), 10) || 0);
  const a = activeVersionOf(doc); if (a) nums.push(parseInt(String(a.revision_code || 'R0').replace(/^R/i, ''), 10) || 0);
  return 'R' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, '0');
}
function asstNormSteps(input) {
  let arr;
  if (typeof input === 'string') arr = input.split(/\r?\n/).map((t) => ({ type: /^#+\s/.test(t.trim()) ? 'h' : 'p', text: t.replace(/^#+\s*/, '').trim() }));
  else if (Array.isArray(input)) arr = input.map((b) => typeof b === 'string' ? { type: /^#+\s/.test(b.trim()) ? 'h' : 'p', text: b } : b);
  else throw new AppError('Conteúdo (steps) deve ser texto ou lista de passos.');
  const blocks = [];
  arr.forEach((b, i) => {
    if (b && b.type === 'table' && Array.isArray(b.rows)) { blocks.push({ id: 't' + (i + 1), type: 'table', rows: b.rows, page: 1 }); return; }
    const raw = String((b && (b.text ?? b.content ?? '')) || '').trim(); if (!raw) return;
    const isH = (b && b.type === 'h') || /^#+\s/.test(raw); const text = raw.replace(/^#+\s*/, '').trim(); if (!text) return;
    blocks.push(isH ? { id: 'h' + (i + 1), type: 'h', level: 1, text, page: 1 } : { id: 'p' + (i + 1), type: 'p', text, page: 1 });
  });
  if (!blocks.length) throw new AppError('O novo conteúdo do documento não pode ficar vazio.');
  return blocks;
}
function asstBlocksPlain(blocks) { return (blocks || []).map((b) => b.type === 'table' ? (b.rows || []).map((r) => r.join(' | ')).join('\n') : (b.type === 'h' ? '# ' : '') + (b.text || '')).join('\n'); }
function asstLineDiff(beforeText, afterText, maxLines = 80) {
  const a = String(beforeText ?? '').split('\n'), b = String(afterText ?? '').split('\n');
  let start = 0; while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1, endB = b.length - 1; while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
  const ctxBefore = a.slice(Math.max(0, start - 1), start); const ctxAfter = a.slice(endA + 1, Math.min(a.length, endA + 2));
  const A = a.slice(start, endA + 1), B = b.slice(start, endB + 1); const mid = [];
  if (A.length && B.length && A.length * B.length <= 120000) {
    const n = A.length, m = B.length; const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0; while (i < n && j < m) { if (A[i] === B[j]) { mid.push({ t: ' ', s: A[i] }); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { mid.push({ t: '-', s: A[i] }); i++; } else { mid.push({ t: '+', s: B[j] }); j++; } }
    while (i < n) mid.push({ t: '-', s: A[i++] }); while (j < m) mid.push({ t: '+', s: B[j++] });
  } else { A.forEach((s) => mid.push({ t: '-', s })); B.forEach((s) => mid.push({ t: '+', s })); }
  const lines = [...ctxBefore.map((s) => ({ t: ' ', s })), ...mid, ...ctxAfter.map((s) => ({ t: ' ', s }))];
  const out = []; let eq = 0;
  for (const l of lines) { if (l.t === ' ') { eq++; if (eq <= 2) out.push(l); else if (out[out.length - 1] && out[out.length - 1].t !== '…') out.push({ t: '…', s: '' }); } else { eq = 0; out.push(l); } }
  const total = out.length; const shown = out.slice(0, maxLines);
  return { lines: shown, omitted: Math.max(0, total - shown.length) };
}

function asstComparableItem(key, it) {
  if (key === 'routines') return { title: it.title, frequency_type: it.frequency_type, interval_days: it.interval_days, responsible_role: it.responsible_role || '', target_department: it.target_department || '', related_rq_codes: asstList(it.related_rq_codes), exact_rule: it.exact_rule, start_at: it.start_at || null };
  if (key === 'event_triggers') return { trigger_event: it.trigger_event, mandatory_action: it.mandatory_action, regulatory_deadline_rule: it.regulatory_deadline_rule || null, responsible_role: it.responsible_role || '', related_rq_codes: asstList(it.related_rq_codes) };
  if (key === 'equipment_plans') return { equipment_scope: it.equipment_scope || '', equipment_tags: asstList(it.equipment_tags), maintenance_type: it.maintenance_type, interval_days: it.interval_days ?? null, acceptable_range: it.acceptable_range || null };
  if (key === 'training_targets') return { role_or_area: it.role_or_area, reason: it.reason };
  if (key === 'kpis') return { name: it.name, target_value: it.target_value ?? null, unit: it.unit || null, measure_rule: it.measure_rule || '', frequency: it.frequency || null, source_rq_codes: asstList(it.source_rq_codes) };
  if (key === 'cross_references') return { target_code: it.target_code, relation: it.relation };
  return it;
}
function asstComparableTemplate(t) { return t ? { name: t.name, print_orientation: t.print_orientation, rows_per_page: t.rows_per_page ?? null, quick_mobile_mode: t.quick_mobile_mode, fields: (t.fields || []).map((f) => ({ key: f.key, label: f.label, type: f.type, required: !!f.required, unit: f.unit || null, min: f.min ?? null, max: f.max ?? null, options: asstList(f.options) })) } : null; }
function asstSummarizeItems(key, list) {
  list = list || [];
  if (key === 'routines') return list.map((r) => `${r.title || '-'} (${FREQ_LABEL[r.frequency_type] || r.frequency_type || '-'}${r.interval_days ? ', ' + r.interval_days + ' dia(s)' : ''})`).join('\n');
  if (key === 'event_triggers') return list.map((t) => `${TRIGGER_LABEL[t.trigger_event] || t.trigger_event}: ${asstClip(t.mandatory_action || '', 90)}`).join('\n');
  if (key === 'equipment_plans') return list.map((p) => `${p.equipment_scope || (p.equipment_tags || []).join(', ')}: ${MT_LABEL[p.maintenance_type] || p.maintenance_type}${p.interval_days ? ' a cada ' + p.interval_days + ' dia(s)' : ''}${p.acceptable_range ? ` (${p.acceptable_range.min}–${p.acceptable_range.max} ${p.acceptable_range.unit || ''})` : ''}`).join('\n');
  if (key === 'training_targets') return list.map((t) => `${t.role_or_area}: ${asstClip(t.reason || '', 80)}`).join('\n');
  if (key === 'kpis') return list.map((k) => `${k.name}: meta ${k.target_value ?? '-'} ${k.unit || ''}${k.frequency ? ' (' + k.frequency + ')' : ''}`).join('\n');
  return list.map((c) => `${c.target_code} (${REL_LABEL[c.relation] || c.relation})`).join('\n');
}
function asstTplSummary(t) { return t ? `${t.name || 'Formulário'} · ${t.print_orientation === 'landscape' ? 'A4 paisagem' : 'A4 retrato'} · ${(t.fields || []).length} campo(s)` : 'Nenhum formulário digital'; }

const AssistantActions = {
  defs: {},
  register(type, def) { this.defs[type] = Object.assign({ label: type }, def); return this; },
  has(type) { return !!this.defs[type]; },
  types() { return Object.keys(this.defs); },
  canApproveRevision() { const u = Auth.current(); return !!(u && !Auth.isTempAuditor() && u.role === 'RT' && can('documentos', 'A')); },
  permError(perm) {
    const reqs = Array.isArray(perm) ? perm : [perm]; const role = Auth.display();
    for (const r of reqs) if (!can(r.module, r.letter)) return `Acesso negado (403): seu perfil (${role && role.role_name ? role.role_name : '-'}) não tem permissão de "${r.letter}" em ${moduleName(r.module)}${r.what ? ' para ' + r.what : ''}.`;
    return '';
  },
  reject(type, summary, error) { return { ok: false, type: type || '-', title: 'Proposta não executável', summary: summary || '', error, diff: [], warnings: [], payload: null }; },
  prepare(action) {
    const a = action && typeof action === 'object' ? action : {}; const type = String(a.type || ''); const summary = String(a.summary || '').trim();
    try {
      const def = this.defs[type]; if (!def) return this.reject(type, summary, `Ação não suportada pelo assistente: "${type}". Nada será alterado.`);
      const permErr = this.permError(def.perm); if (permErr) return this.reject(type, summary, permErr);
      if (!a.params || typeof a.params !== 'object' || Array.isArray(a.params)) throw new AppError('Os parâmetros da ação são inválidos.');
      const p = def.plan(a.params, summary);
      if (!p.summary) p.summary = summary || p.title || def.label; if (!p.title) p.title = def.label;
      return p;
    } catch (e) { return this.reject(type, summary, (e && e.message) || 'Não foi possível validar a proposta.'); }
  },
  async apply(plan) {
    if (!plan || !plan.ok) throw new AppError((plan && plan.error) || 'Proposta inválida: nada foi alterado.', 422);
    const def = this.defs[plan.type]; if (!def) throw new AppError('Ação não suportada pelo assistente.', 422);
    return await DB.tx(async () => def.apply(plan.payload, plan));
  },

  async activateRevision(docId, versionId) {
    require('documentos', 'A', 'Aprovar nova revisão');
    const u = Auth.current(); if (!u || Auth.isTempAuditor() || u.role !== 'RT') throw new AppError('A aprovação e ativação da nova revisão deve ser assinada pelo RT autorizado.', 403);
    const doc = docById(docId); if (!doc) throw new AppError('Documento não encontrado.');
    const version = by(DB.state.document_versions, versionId); if (!version || version.document_id !== doc.id) throw new AppError('Revisão não encontrada para este documento.');
    if (version.status !== 'draft') throw new AppError('Esta revisão não está em rascunho aguardando assinatura.', 409);
    const prevAtual = activeVersionOf(doc); if (prevAtual && prevAtual.id !== version.id && String(version.revision_code) <= String(prevAtual.revision_code)) throw new AppError('A revisão pendente é anterior à revisão vigente.', 409);
    const sig = await requestSignature({ meaning: ESIGN_MEANINGS.sign_doc, entity: 'document_versions', id: version.id, content: { code: doc.code, revision: version.revision_code, steps: version.structured_steps_json, structured: version.structured_json }, critical: true, title: `Aprovar ${doc.code} - revisão ${version.revision_code}` });
    let result = null;
    await DB.tx(() => {
      const d = docById(docId); const v = by(DB.state.document_versions, versionId); if (!d || !v) throw new AppError('Documento ou revisão não encontrados.');
      if (v.status !== 'draft') throw new AppError('Esta revisão já foi processada.', 409);
      const prev = activeVersionOf(d); const prevVer = prev && prev.id !== v.id && prev.status === 'active' ? prev : null;
      v.approval_signature_id = sig.id;
      const effects = applyRevisionActivation({ doc: d, version: v, structured: v.structured_json || {}, rawBlocks: v.structured_steps_json || [], prevVer, originTag: 'Assistente IA' });
      const remat = materializeRoutines(DB.state, S().horizon_days); effects.occurrences_created = remat.created;
      delete d.pending_revision_id;
      audit('approve', 'document_versions', v.id, { status: 'draft' }, { status: 'active', revision_code: v.revision_code, approval_signature_id: sig.id, routines: effects.routines, acknowledgments: effects.acknowledgments }, 'Nova revisão aprovada e assinada pelo RT via Assistente IA');
      notify(usersWithRole('GQ', 'LIDER').map((x) => x.id), `${d.code} ${v.revision_code} vigente`, d.title, { link: '#/documentos/' + d.id });
      result = { kind: 'revision_activated', docId: d.id, versionId: v.id, revisionCode: v.revision_code, effects, requiresSignature: false, activated: true, href: '#/documentos/' + d.id, message: `${d.code} ${v.revision_code} aprovado e vigente. Revisão anterior obsoleta; ${effects.routines} rotina(s) nova(s), ${effects.acknowledgments} ciência(s) pendente(s), ${effects.equipment_plans} plano(s) de equipamento e ${effects.kpis} KPI(s) aplicados.` };
    });
    return result;
  }
};

/* ---------- 1. EDITAR DOCUMENTO / POP (nova revisão para vigente; rascunho direto) ---------- */
AssistantActions.register('edit_document', {
  label: 'Editar documento / POP', perm: { module: 'documentos', letter: 'E', what: 'editar documento' },
  plan(params, summary) {
    const doc = asstResolveDoc(params); if (doc.status === 'archived') throw new AppError(`O documento ${doc.code} está arquivado e não pode ser editado.`);
    let raw = params.changes;
    if (raw === undefined && params.changes_json) raw = params.changes_json;
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { throw new AppError('changes precisa ser um objeto JSON válido.'); } }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('Informe as alterações desejadas no documento no campo changes.');
    raw = deepClone(raw);
    if (raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata)) { ['title', 'issue_date', 'expiry_date', 'applicable_areas', 'responsible_roles'].forEach((k) => { if (raw[k] === undefined && raw.metadata[k] !== undefined) raw[k] = raw.metadata[k]; }); }
    const allowed = ['title', 'area', 'responsible', 'issue_date', 'expiry_date', 'applicable_areas', 'responsible_roles', 'steps', 'content', 'routines', 'event_triggers', 'equipment_plans', 'training_targets', 'kpis', 'cross_references', 'form_template'];
    const keys = Object.keys(raw).filter((k) => raw[k] !== undefined);
    const unknown = keys.filter((k) => !allowed.includes(k)); if (unknown.length) throw new AppError('Campo(s) não suportado(s) na edição do documento: ' + unknown.join(', ') + '.');
    if (!keys.length) throw new AppError('Informe ao menos uma alteração em changes.');

    const active = activeVersionOf(doc); const isActiveDoc = doc.status === 'active' && active && active.status === 'active';
    let mode, target = null;
    if (isActiveDoc) {
      const pending = DB.state.document_versions.find((v) => v.document_id === doc.id && v.status === 'draft' && v.id !== active.id && (doc.pending_revision_id === v.id || v.origin === 'assistant'));
      if (pending) { mode = 'edit_pending'; target = pending; } else mode = 'new_revision';
    } else {
      target = active || versionsOf(doc)[0] || null; if (!target) throw new AppError(`O documento ${doc.code} não possui revisão para editar.`);
      if (target.status !== 'draft') throw new AppError(`O documento ${doc.code} não está ativo nem em rascunho editável (situação: ${target.status}).`);
      mode = 'edit_draft';
    }
    const base = target || active;
    const baseStructured = deepClone(base.structured_json || {}); ['routines', 'event_triggers', 'equipment_plans', 'training_targets', 'kpis', 'cross_references'].forEach((k) => { if (!Array.isArray(baseStructured[k])) baseStructured[k] = []; });
    const metaBase = Object.assign({ code: doc.code, doc_type: doc.doc_type, title: doc.title, revision: base.revision_code, issue_date: base.issue_date || todayISO(), expiry_date: base.expiry_date !== undefined ? base.expiry_date : null, applicable_areas: base.applicable_areas || [], responsible_roles: base.responsible_roles || [] }, baseStructured.document_metadata || {});
    const newStructured = baseStructured; const diffs = []; const changed = []; let textDiff = null;
    const revisionCode = mode === 'new_revision' ? asstNextRevisionCode(doc) : base.revision_code;

    let newTitle = doc.title;
    if (raw.title !== undefined) { newTitle = String(raw.title).trim(); if (newTitle.length < 2 || newTitle.length > 200) throw new AppError('O título deve ter entre 2 e 200 caracteres.'); if (newTitle !== doc.title) { diffs.push({ label: 'Título', before: doc.title, after: newTitle }); changed.push('title'); } }

    let newArea = doc.area || (base.applicable_areas || [])[0] || '';
    if (raw.area !== undefined) { newArea = String(raw.area || '').trim(); if (newArea !== (doc.area || '')) { diffs.push({ label: 'Setor', before: doc.area || '—', after: newArea || '—' }); changed.push('area'); } }
    let newAreas = asstNormStrList(raw.applicable_areas !== undefined ? raw.applicable_areas : (raw.area !== undefined ? [newArea, ...(base.applicable_areas || []).filter((a) => a !== doc.area && a !== newArea)] : (base.applicable_areas || [])));
    if (raw.applicable_areas !== undefined) { const b = asstNormStrList(base.applicable_areas); if (JSON.stringify(b) !== JSON.stringify(newAreas)) { diffs.push({ label: 'Setores aplicáveis', before: b.join(', ') || '—', after: newAreas.join(', ') || '—' }); changed.push('applicable_areas'); } }
    let newResponsible = doc.responsible || (base.responsible_roles || [])[0] || '';
    if (raw.responsible !== undefined) { newResponsible = String(raw.responsible || '').trim(); if (newResponsible !== (doc.responsible || '')) { diffs.push({ label: 'Responsável', before: doc.responsible || '—', after: newResponsible || '—' }); changed.push('responsible'); } }
    let newRoles = asstNormStrList(raw.responsible_roles !== undefined ? raw.responsible_roles : (raw.responsible !== undefined ? [newResponsible, ...(base.responsible_roles || []).filter((r) => r !== doc.responsible && r !== newResponsible)] : (base.responsible_roles || [])));
    if (raw.responsible_roles !== undefined) { const b = asstNormStrList(base.responsible_roles); if (JSON.stringify(b) !== JSON.stringify(newRoles)) { diffs.push({ label: 'Responsáveis', before: b.join(', ') || '—', after: newRoles.join(', ') || '—' }); changed.push('responsible_roles'); } }

    let ni, ne;
    if (raw.issue_date !== undefined) ni = asstNormDate(raw.issue_date, 'Emissão'); else ni = mode === 'new_revision' ? todayISO() : (metaBase.issue_date || base.issue_date || todayISO());
    if (!ni) ni = todayISO();
    if (raw.expiry_date !== undefined) ne = asstNormDate(raw.expiry_date, 'Validade'); else ne = metaBase.expiry_date !== undefined ? metaBase.expiry_date : (base.expiry_date ?? null);
    if (ne && ne <= ni) throw new AppError('A validade deve ser posterior à data de emissão.');
    if (raw.issue_date !== undefined && ni !== (metaBase.issue_date || base.issue_date || null)) { diffs.push({ label: 'Emissão', before: fmtDate(metaBase.issue_date || base.issue_date), after: fmtDate(ni) }); changed.push('issue_date'); }
    else if (mode === 'new_revision' && ni !== (base.issue_date || null)) { diffs.push({ label: 'Emissão (nova revisão)', before: fmtDate(base.issue_date), after: fmtDate(ni) }); changed.push('issue_date'); }
    if (raw.expiry_date !== undefined && ne !== (metaBase.expiry_date ?? null)) { diffs.push({ label: 'Validade', before: fmtDate(metaBase.expiry_date), after: ne ? fmtDate(ne) : 'Sem validade' }); changed.push('expiry_date'); }

    let newSteps = deepClone(base.structured_steps_json || []);
    if (raw.steps !== undefined || raw.content !== undefined) {
      const nb = asstNormSteps(raw.steps !== undefined ? raw.steps : raw.content);
      const beforeText = asstBlocksPlain(base.structured_steps_json || []); const afterText = asstBlocksPlain(nb);
      if (beforeText !== afterText) {
        const ld = asstLineDiff(beforeText, afterText); textDiff = ld;
        const adds = ld.lines.filter((l) => l.t === '+').length, dels = ld.lines.filter((l) => l.t === '-').length;
        diffs.push({ label: 'Conteúdo / passos', before: `${(base.structured_steps_json || []).length} bloco(s) no POP vigente`, after: `${nb.length} bloco(s) na nova redação (+${adds} / -${dels} linhas no diff)`, kind: 'steps' });
        changed.push('steps'); newSteps = nb;
      }
    }

    for (const key of ['routines', 'event_triggers', 'equipment_plans', 'training_targets', 'kpis', 'cross_references']) {
      if (raw[key] === undefined) continue; if (!Array.isArray(raw[key])) throw new AppError(`${ASST_ITEM_LABEL[key]} deve ser uma lista.`);
      const beforeList = Array.isArray(baseStructured[key]) ? baseStructured[key] : [];
      const normalized = raw[key].map((it, i) => asstNormStructuredItem(key, it, i, ASST_ITEM_LABEL[key]));
      const same = JSON.stringify(beforeList.map((x) => asstComparableItem(key, x))) === JSON.stringify(normalized.map((x) => asstComparableItem(key, x)));
      if (!same) {
        const bSum = asstSummarizeItems(key, beforeList), aSum = asstSummarizeItems(key, normalized);
        diffs.push({ label: ASST_ITEM_LABEL[key], before: `${beforeList.length} item(ns)` + (bSum ? '\n' + asstClip(bSum, 700) : ''), after: `${normalized.length} item(ns)` + (aSum ? '\n' + asstClip(aSum, 700) : '') });
        newStructured[key] = normalized; changed.push(key);
      }
    }
    if (raw.form_template !== undefined) {
      const ft = asstNormFormTemplate(raw.form_template, 'Formulário digital'); const before = baseStructured.form_template || null;
      if (JSON.stringify(asstComparableTemplate(before)) !== JSON.stringify(asstComparableTemplate(ft))) {
        diffs.push({ label: 'Formulário digital', before: asstTplSummary(before), after: asstTplSummary(ft) }); newStructured.form_template = ft; changed.push('form_template');
      }
    }
    if (!diffs.length) throw new AppError(`Nenhuma alteração efetiva foi identificada em ${doc.code}. Descreva exatamente o que deve mudar.`);

    newStructured.document_metadata = Object.assign({}, metaBase, { code: doc.code, doc_type: doc.doc_type, title: newTitle, revision: revisionCode, issue_date: ni, expiry_date: ne, applicable_areas: newAreas, responsible_roles: newRoles });
    newStructured.routines = newStructured.routines || []; newStructured.event_triggers = newStructured.event_triggers || []; newStructured.equipment_plans = newStructured.equipment_plans || []; newStructured.training_targets = newStructured.training_targets || []; newStructured.kpis = newStructured.kpis || []; newStructured.cross_references = newStructured.cross_references || [];
    if (mode === 'new_revision') diffs.unshift({ label: 'Revisão', before: `${base.revision_code} vigente (preservada, nada é sobrescrito)`, after: `${revisionCode} nova revisão em rascunho, pendente de assinatura do RT` });
    else diffs.unshift({ label: 'Revisão', before: `${base.revision_code} (rascunho)`, after: `${base.revision_code} (editado diretamente, com auditoria)` });

    const warnings = [];
    if (mode === 'new_revision' && raw.routines !== undefined) warnings.push('As rotinas da revisão anterior serão desativadas e as ocorrências futuras recalculadas somente quando o RT assinar e ativar a nova revisão (RN-004).');
    if (mode === 'new_revision' && newStructured.form_template && doc.doc_type !== 'RQ') warnings.push('O formulário digital só é publicado automaticamente em documentos do tipo RQ.');
    const payload = { mode, doc_id: doc.id, version_id: target ? target.id : null, based_on_version_id: base.id, revision_code: revisionCode, title: newTitle, area: newArea, responsible: newResponsible, issue_date: ni, expiry_date: ne, applicable_areas: newAreas, responsible_roles: newRoles, steps: newSteps, structured: newStructured, changed };
    return { ok: true, type: 'edit_document', title: mode === 'new_revision' ? `Editar ${doc.code} — nova revisão ${revisionCode}` : `Editar rascunho ${doc.code} ${base.revision_code}`, summary: summary || `Alterar ${doc.code}: ${changed.join(', ')}`, diff: diffs, textDiff: textDiff && textDiff.lines.length ? textDiff : null, warnings, payload, requiresSignature: mode === 'new_revision' || mode === 'edit_pending' };
  },
  apply(payload) {
    require('documentos', 'E', 'Editar documento'); const u = Auth.current(); if (!u) throw new AppError('Sessão encerrada.', 401);
    const doc = docById(payload.doc_id); if (!doc) throw new AppError('Documento não encontrado.'); if (doc.status === 'archived') throw new AppError(`O documento ${doc.code} está arquivado.`);
    if (payload.mode === 'new_revision') {
      if (doc.status !== 'active') throw new AppError(`O documento ${doc.code} não está mais ativo. Peça uma nova proposta à IA.`, 409);
      const active = activeVersionOf(doc); if (!active || active.id !== payload.based_on_version_id || active.status !== 'active') throw new AppError('A revisão vigente do documento mudou após a proposta. Peça uma nova proposta à IA.', 409);
      const pending = DB.state.document_versions.find((v) => v.document_id === doc.id && v.status === 'draft' && v.id !== active.id);
      if (pending) throw new AppError(`Já existe uma revisão em rascunho (${pending.revision_code}) para ${doc.code}. Edite-a ou aguarde a assinatura do RT.`, 409);
      if (payload.revision_code !== asstNextRevisionCode(doc)) throw new AppError('A numeração de revisão mudou após a proposta. Peça uma nova proposta à IA.', 409);
      const structured = deepClone(payload.structured); structured.document_metadata = Object.assign({}, structured.document_metadata || {}, { revision: payload.revision_code });
      const version = { id: uid(), document_id: doc.id, revision_code: payload.revision_code, status: 'draft', issue_date: payload.issue_date, expiry_date: payload.expiry_date, source_upload_id: null, approval_signature_id: null, structured_steps_json: deepClone(payload.steps), structured_json: structured, file_path: active.file_path || null, original_filename: active.original_filename || null, applicable_areas: payload.applicable_areas || [], responsible_roles: payload.responsible_roles || [], activated_at: null, origin: 'assistant', based_on_version_id: active.id, created_by: u.id, created_at: nowUTC(), pending_signature: true };
      DB.state.document_versions.push(version); doc.pending_revision_id = version.id;
      audit('create', 'document_versions', version.id, null, { document_id: doc.id, code: doc.code, revision_code: version.revision_code, status: 'draft', based_on_version_id: active.id, changes: payload.changed || [], title: payload.title }, 'Nova revisão criada pelo Assistente IA (confirmada pelo usuário); aguardando assinatura do RT');
      audit('update', 'documents', doc.id, { current_version_id: active.id, revision_code: active.revision_code }, { current_version_id: active.id, revision_code: active.revision_code, pending_revision_id: version.id, pending_revision_code: version.revision_code }, 'Revisão pendente de assinatura do RT criada pelo Assistente IA');
      const canActivate = AssistantActions.canApproveRevision();
      return { kind: 'new_revision_draft', docId: doc.id, versionId: version.id, revisionCode: version.revision_code, previousRevision: active.revision_code, requiresSignature: true, canActivate, href: '#/documentos/' + doc.id, message: `Nova revisão ${version.revision_code} de ${doc.code} criada como rascunho. A revisão ${active.revision_code} continua vigente e intacta até o RT assinar e ativar a nova revisão.` };
    }
    const version = by(DB.state.document_versions, payload.version_id); if (!version || version.document_id !== doc.id) throw new AppError('A revisão em rascunho não foi encontrada.');
    if (version.status !== 'draft') throw new AppError(`A revisão ${version.revision_code} não está mais em rascunho (status: ${version.status}).`, 409);
    const active = activeVersionOf(doc); const plainDraftDoc = !(doc.status === 'active' && active && active.id !== version.id);
    const before = { title: doc.title, revision_code: version.revision_code, issue_date: version.issue_date, expiry_date: version.expiry_date, steps_count: (version.structured_steps_json || []).length, changes: payload.changed || [] };
    version.structured_steps_json = deepClone(payload.steps); version.structured_json = deepClone(payload.structured); version.issue_date = payload.issue_date; version.expiry_date = payload.expiry_date; version.applicable_areas = payload.applicable_areas || []; version.responsible_roles = payload.responsible_roles || []; version.updated_at = nowUTC();
    if (plainDraftDoc) { const beforeDoc = { title: doc.title, area: doc.area || '', responsible: doc.responsible || '' }; doc.title = payload.title || doc.title; doc.area = payload.area || ''; doc.responsible = payload.responsible || ''; doc.updated_at = nowUTC(); audit('update', 'documents', doc.id, beforeDoc, { title: doc.title, area: doc.area, responsible: doc.responsible }, 'Rascunho de documento editado pelo Assistente IA (confirmado pelo usuário)'); }
    audit('update', 'document_versions', version.id, before, { title: payload.title, revision_code: version.revision_code, issue_date: version.issue_date, expiry_date: version.expiry_date, steps_count: (version.structured_steps_json || []).length, changes: payload.changed || [] }, plainDraftDoc ? 'Rascunho editado diretamente pelo Assistente IA (confirmado pelo usuário)' : 'Rascunho pendente de assinatura atualizado pelo Assistente IA (confirmado pelo usuário)');
    const pending = !plainDraftDoc;
    return { kind: pending ? 'pending_revision_edited' : 'draft_edited', docId: doc.id, versionId: version.id, revisionCode: version.revision_code, requiresSignature: pending, canActivate: pending && AssistantActions.canApproveRevision(), href: '#/documentos/' + doc.id, message: pending ? `Rascunho da revisão ${version.revision_code} de ${doc.code} atualizado. Continua pendente de assinatura do RT; a revisão vigente não foi tocada.` : `Rascunho de ${doc.code} (${version.revision_code}) atualizado diretamente com auditoria.` };
  }
});

/* ---------- 2. CRIAR ROTINA / EDITAR / DESATIVAR ROTINA MANUAL / OBRIGACAO ---------- */
AssistantActions.register('create_routine', {
  label: 'Criar rotina na Agenda', perm: { module: 'agenda', letter: 'C', what: 'criar rotina' },
  plan(params, summary) {
    const key = Object.keys(params).filter((k) => !['title', 'frequency_type', 'interval_days', 'responsible_role', 'target_department', 'start_at', 'related_rq_codes', 'related_form_template_id', 'exact_rule', 'source_version_id', 'pop_code', 'source_document', 'pop', 'pop_id'].includes(k));
    if (key.length) throw new AppError('Campo(s) não suportado(s) na rotina: ' + key.join(', ') + '.');
    const r = asstNormRoutineInput(params, 'Nova rotina', { partial: false });
    if (params.source_version_id || params.pop_code || params.source_document || params.pop || params.pop_id) {
      let sv = params.source_version_id; const code = String(params.pop_code || params.source_document || params.pop || '').trim().toUpperCase();
      if (!sv && code) { const d = activeDocByCode(code); if (!d) { const ex = DB.state.documents.find((x) => x.code === code); if (ex && ex.status === 'archived') throw new AppError(`O documento ${code} está arquivado e não pode ser origem de uma rotina.`); if (ex) throw new AppError(`O documento ${code} não está vigente; só é possível vincular rotina a POP vigente.`); throw new AppError(`POP de origem não encontrado: ${code}.`); } const v = activeVersionOf(d); if (!v) throw new AppError(`O documento ${code} não tem revisão vigente.`); sv = v.id; }
      if (sv) { const v = by(DB.state.document_versions, String(sv)); if (!v) throw new AppError('Versão de origem (POP) não encontrada.'); const d = by(DB.state.documents, v.document_id); if (!d || d.status !== 'active' || d.current_version_id !== v.id) throw new AppError('O POP de origem precisa estar vigente na versão informada.'); r.source_version_id = v.id; }
    } else r.source_version_id = null;
    const tpl = r.related_form_template_id ? by(DB.state.form_templates, r.related_form_template_id) : null; const src = r.source_version_id ? by(DB.state.document_versions, r.source_version_id) : null; const srcDoc = src ? by(DB.state.documents, src.document_id) : null;
    const warnings = [];
    (r.related_rq_codes || []).forEach((c) => { if (!activeTemplateFor(c)) warnings.push(`${c} não tem formulário digital ativo; a rotina seguirá sem formulário vinculado para esse RQ.`); });
    if (srcDoc && srcDoc.doc_type === 'RQ') warnings.push(`${srcDoc.code} é um RQ; normalmente a origem da rotina é um POP ou MAN.`);
    const diff = [
      { label: 'Título', before: '— (nova rotina)', after: r.title },
      { label: 'Periodicidade', before: '—', after: `${FREQ_LABEL[r.frequency_type]} · a cada ${r.interval_days} dia(s)` },
      { label: 'Responsável / Setor', before: '—', after: `${r.responsible_role || 'não informado'} · ${r.target_department || 'não informado'}` },
      { label: 'Início', before: '—', after: fmtDate(r.start_at) + ' (ocorrências futuras geradas automaticamente)' },
      { label: 'RQs / Formulário', before: '—', after: `${(r.related_rq_codes || []).join(', ') || 'nenhum'} · ${tpl ? tpl.name : 'sem formulário digital'}` },
      { label: 'Origem', before: '—', after: srcDoc ? `${srcDoc.code} ${src.revision_code} (${srcDoc.title})` : 'Rotina manual (sem POP de origem)' },
      { label: 'Regra exata', before: '—', after: r.exact_rule }
    ];
    return { ok: true, type: 'create_routine', title: 'Criar rotina na Agenda', summary: summary || `Criar rotina "${r.title}" (${FREQ_LABEL[r.frequency_type]})`, diff, warnings, payload: { routine: r }, requiresSignature: false };
  },
  apply(payload) {
    require('agenda', 'C', 'Criar rotina'); const n = payload.routine; const today = todayISO();
    if (!n.start_at || n.start_at < today) throw new AppError(`A data de início (${n.start_at || 'vazia'}) está no passado. Use hoje (${today}) ou uma data futura (RN-004).`);
    if (!Object.prototype.hasOwnProperty.call(FREQ_LABEL, n.frequency_type)) throw new AppError('Periodicidade inválida.');
    if (n.related_form_template_id) { const t = by(DB.state.form_templates, n.related_form_template_id); if (!t || !t.is_active) throw new AppError('O formulário digital vinculado não está mais ativo.'); }
    if (n.source_version_id) { const v = by(DB.state.document_versions, n.source_version_id); const d = v ? by(DB.state.documents, v.document_id) : null; if (!d || d.status !== 'active' || d.current_version_id !== v.id) throw new AppError('O POP de origem não está mais vigente.'); }
    const u = Auth.current(); const r = { id: uid(), title: n.title, frequency_type: n.frequency_type, interval_days: n.interval_days, responsible_role: n.responsible_role || '', target_department: n.target_department || '', start_at: n.start_at, related_rq_codes: n.related_rq_codes || [], related_form_template_id: n.related_form_template_id || null, exact_rule: n.exact_rule, source_version_id: n.source_version_id || null, is_active: true, created_at: nowUTC(), created_by: u ? u.id : null, origin: 'assistant' };
    DB.state.routines.push(r);
    const mat = materializeRoutines(DB.state, S().horizon_days);
    const occs = DB.state.routine_executions.filter((e) => e.routine_id === r.id && ['pending', 'overdue'].includes(e.status)).sort((a, b) => a.due_date.localeCompare(b.due_date));
    audit('create', 'routines', r.id, null, { title: r.title, frequency_type: r.frequency_type, interval_days: r.interval_days, start_at: r.start_at, responsible_role: r.responsible_role, target_department: r.target_department, related_rq_codes: r.related_rq_codes, related_form_template_id: r.related_form_template_id, source_version_id: r.source_version_id, origin: 'assistant' }, 'Rotina criada pelo Assistente IA (confirmada pelo usuário)');
    return { kind: 'routine_created', routineId: r.id, title: r.title, occurrences: occs.length, nextDates: occs.slice(0, 3).map((e) => e.due_date), materialized: mat.created, href: '#/agenda', message: `Rotina "${r.title}" criada na Agenda com ${occs.length} ocorrência(s) futura(s)${occs.length ? ' (próximas: ' + occs.slice(0, 3).map((e) => fmtDate(e.due_date)).join(', ') + ')' : ''}.` };
  }
});
AssistantActions.register('update_routine', {
  label: 'Editar rotina manual', perm: { module: 'agenda', letter: 'E', what: 'editar rotina' },
  plan(params, summary) {
    const r = asstResolveRoutine(params); if (r.source_version_id) throw new AppError(`A rotina "${r.title}" está vinculada a um POP. Para alterá-la com rastreabilidade, edite o POP e gere uma nova revisão; só rotinas manuais podem ser editadas por aqui.`);
    const allowed = ['routine_id', 'routineId', 'id', 'routine', 'routine_title', 'routineTitle', 'title', 'frequency_type', 'interval_days', 'responsible_role', 'target_department', 'start_at', 'related_rq_codes', 'related_form_template_id', 'exact_rule', 'source_version_id'];
    const unknown = Object.keys(params).filter((k) => !allowed.includes(k)); if (unknown.length) throw new AppError('Campo(s) não suportado(s) na edição da rotina: ' + unknown.join(', ') + '.');
    if (params.source_version_id !== undefined) throw new AppError('Não é possível vincular rotina manual a um POP por aqui; crie uma nova rotina informando o POP de origem.');
    const raw = { ...params }; ['routine_id', 'routineId', 'id', 'routine', 'routine_title', 'routineTitle'].forEach((k) => delete raw[k]);
    const keys = Object.keys(raw).filter((k) => raw[k] !== undefined); if (!keys.length) throw new AppError('Informe os campos que devem mudar na rotina.');
    const changes = asstNormRoutineInput(raw, 'Editar rotina', { partial: true, existing: r }); const diffs = [];
    const labels = { title: 'Título', frequency_type: 'Periodicidade', interval_days: 'Intervalo (dias)', responsible_role: 'Responsável', target_department: 'Setor', start_at: 'Início', related_rq_codes: 'RQs associados', related_form_template_id: 'Formulário digital', exact_rule: 'Regra exata' };
    Object.keys(changes).forEach((k) => {
      let before = r[k], after = changes[k];
      const cmp = (x) => Array.isArray(x) ? JSON.stringify(x) : (x ?? '');
      if (cmp(before) === cmp(after)) { if (!['related_form_template_id'].includes(k)) { delete changes[k]; return; } }
      if (k === 'frequency_type') { before = FREQ_LABEL[before] || before; after = FREQ_LABEL[after] || after; }
      if (k === 'related_form_template_id') { const bt = before ? by(DB.state.form_templates, before) : null; const at = after ? by(DB.state.form_templates, after) : null; before = bt ? bt.name : 'nenhum'; after = at ? at.name : 'nenhum'; }
      if (k === 'related_rq_codes') { before = (before || []).join(', ') || 'nenhum'; after = (after || []).join(', ') || 'nenhum'; }
      if (k === 'start_at') { before = fmtDate(before); after = fmtDate(after); }
      diffs.push({ label: labels[k] || k, before: before === '' || before == null ? '—' : String(before), after: after === '' || after == null ? '—' : String(after) });
    });
    if (!Object.keys(changes).length) throw new AppError('Nenhuma alteração efetiva foi identificada na rotina.');
    return { ok: true, type: 'update_routine', title: 'Editar rotina manual', summary: summary || `Editar rotina "${r.title}"`, diff: diffs, warnings: ['Ao alterar a rotina, as ocorrências futuras pendentes são recalculadas; o histórico já executado é preservado (RN-004).'], payload: { routine_id: r.id, changes }, requiresSignature: false };
  },
  apply(payload) {
    require('agenda', 'E', 'Editar rotina'); const r = by(DB.state.routines, payload.routine_id); if (!r) throw new AppError('Rotina não encontrada.'); if (r.source_version_id) throw new AppError('Somente rotinas manuais podem ser editadas por aqui.');
    const c = payload.changes; if (c.start_at && c.start_at < todayISO()) throw new AppError(`A data de início (${c.start_at}) está no passado. Use hoje (${todayISO()}) ou uma data futura (RN-004).`);
    const before = { title: r.title, frequency_type: r.frequency_type, interval_days: r.interval_days, responsible_role: r.responsible_role || '', target_department: r.target_department || '', start_at: r.start_at || null, related_rq_codes: r.related_rq_codes || [], related_form_template_id: r.related_form_template_id || null, exact_rule: r.exact_rule || '' };
    Object.assign(r, c); r.updated_at = nowUTC();
    const skipped = DB.state.routine_executions.filter((e) => e.routine_id === r.id && e.status === 'pending' && e.due_date >= todayISO());
    skipped.forEach((e) => { e.status = 'skipped'; e.notes = 'Ocorrência recalculada após edição da rotina pelo Assistente IA'; });
    const mat = materializeRoutines(DB.state, S().horizon_days);
    const occs = DB.state.routine_executions.filter((e) => e.routine_id === r.id && ['pending', 'overdue'].includes(e.status)).sort((a, b) => a.due_date.localeCompare(b.due_date));
    audit('update', 'routines', r.id, before, { title: r.title, frequency_type: r.frequency_type, interval_days: r.interval_days, responsible_role: r.responsible_role || '', target_department: r.target_department || '', start_at: r.start_at || null, related_rq_codes: r.related_rq_codes || [], related_form_template_id: r.related_form_template_id || null, exact_rule: r.exact_rule || '' }, 'Rotina manual editada pelo Assistente IA (confirmada pelo usuário)');
    return { kind: 'routine_updated', routineId: r.id, title: r.title, occurrences: occs.length, nextDates: occs.slice(0, 3).map((e) => e.due_date), materialized: mat.created, href: '#/agenda', message: `Rotina "${r.title}" atualizada. Ocorrências futuras recalculadas (${occs.length} em aberto) e histórico preservado.` };
  }
});
AssistantActions.register('toggle_routine', {
  label: 'Ativar ou desativar rotina manual', perm: { module: 'agenda', letter: 'E', what: 'ativar/desativar rotina' },
  plan(params, summary) {
    const r = asstResolveRoutine(params, { allowTitle: true }); if (r.source_version_id) throw new AppError(`A rotina "${r.title}" está vinculada a um POP. Desative-a gerando uma nova revisão do POP; só rotinas manuais podem ser desativadas por aqui.`);
    if (typeof params.is_active !== 'boolean') throw new AppError('Informe is_active como true (ativar) ou false (desativar).');
    if ((r.is_active !== false) === params.is_active) throw new AppError(`A rotina "${r.title}" já está ${params.is_active ? 'ativa' : 'inativa'}.`);
    return { ok: true, type: 'toggle_routine', title: params.is_active ? 'Reativar rotina manual' : 'Desativar rotina manual', summary: summary || `${params.is_active ? 'Reativar' : 'Desativar'} a rotina "${r.title}"`, diff: [{ label: 'Situação', before: r.is_active !== false ? 'Ativa' : 'Inativa', after: params.is_active ? 'Ativa' : 'Inativa' }], warnings: params.is_active ? [] : ['As ocorrências futuras pendentes desta rotina serão ignoradas com justificativa; o histórico é preservado (RN-004).'], payload: { routine_id: r.id, is_active: params.is_active }, requiresSignature: false };
  },
  apply(payload) {
    require('agenda', 'E', 'Ativar/desativar rotina'); const r = by(DB.state.routines, payload.routine_id); if (!r) throw new AppError('Rotina não encontrada.'); if (r.source_version_id) throw new AppError('Somente rotinas manuais podem ser alteradas por aqui.');
    const before = r.is_active !== false; if (before === payload.is_active) throw new AppError('A rotina já está nessa situação.');
    let skipped = 0, restored = 0; r.is_active = payload.is_active; r.updated_at = nowUTC();
    if (payload.is_active) r.deactivated_at = null;
    else { r.deactivated_at = nowUTC(); DB.state.routine_executions.filter((e) => e.routine_id === r.id && e.status === 'pending' && e.due_date >= todayISO()).forEach((e) => { e.status = 'skipped'; e.notes = 'Rotina desativada pelo Assistente IA'; skipped++; }); }
    if (payload.is_active) {
      /* ocorrencias futuras ignoradas apenas por esta desativacao voltam a ficar pendentes com a reativacao */
      DB.state.routine_executions.filter((e) => e.routine_id === r.id && e.status === 'skipped' && e.due_date >= todayISO() && String(e.notes || '').startsWith('Rotina desativada pelo Assistente IA')).forEach((e) => { e.status = 'pending'; e.notes = ''; restored++; });
      materializeRoutines(DB.state, S().horizon_days);
    }
    audit('status', 'routines', r.id, { is_active: before }, { is_active: payload.is_active }, payload.is_active ? 'Rotina manual reativada pelo Assistente IA' : 'Rotina manual desativada pelo Assistente IA');
    const occs = DB.state.routine_executions.filter((e) => e.routine_id === r.id && ['pending', 'overdue'].includes(e.status)).length;
    return { kind: 'routine_toggled', routineId: r.id, title: r.title, is_active: payload.is_active, skipped, restored, occurrences: occs, href: '#/agenda', message: payload.is_active ? `Rotina "${r.title}" reativada; ${occs} ocorrência(s) em aberto${restored ? ` (${restored} restaurada(s))` : ''}.` : `Rotina "${r.title}" desativada; ${skipped} ocorrência(s) futura(s) ignorada(s), histórico preservado.` };
  }
});
AssistantActions.register('create_event_trigger', {
  label: 'Criar obrigação sob demanda', perm: { module: 'agenda', letter: 'C', what: 'criar obrigação sob demanda' },
  plan(params, summary) {
    const allowed = ['trigger_event', 'mandatory_action', 'regulatory_deadline_rule', 'responsible_role', 'related_rq_codes', 'related_form_template_id'];
    const unknown = Object.keys(params).filter((k) => !allowed.includes(k)); if (unknown.length) throw new AppError('Campo(s) não suportado(s) na obrigação: ' + unknown.join(', ') + '.');
    const ev = String(params.trigger_event || '').trim(); if (!Object.prototype.hasOwnProperty.call(TRIGGER_LABEL, ev)) throw new AppError(`Evento gatilho inválido "${ev}". Use: ${Object.keys(TRIGGER_LABEL).join(', ')}.`);
    const act = String(params.mandatory_action || '').trim(); if (act.length < 2) throw new AppError('Informe a ação obrigatória (mandatory_action).');
    const codes = asstNormCodes(params.related_rq_codes || [], 'Obrigação sob demanda');
    let tplId = null; if (params.related_form_template_id) { const t = by(DB.state.form_templates, String(params.related_form_template_id)); if (!t || !t.is_active) throw new AppError('Formulário digital não encontrado ou inativo.'); tplId = t.id; } else tplId = codes.map((c) => activeTemplateFor(c)).filter(Boolean)[0] || null;
    const tpl = tplId ? by(DB.state.form_templates, tplId) : null; const deadline = params.regulatory_deadline_rule ? String(params.regulatory_deadline_rule).trim() : null; const role = String(params.responsible_role || '').trim();
    const trig = { trigger_event: ev, mandatory_action: act, regulatory_deadline_rule: deadline, responsible_role: role, related_rq_codes: codes, related_form_template_id: tplId };
    const diff = [{ label: 'Evento gatilho', before: '— (nova obrigação)', after: TRIGGER_LABEL[ev] + ' (' + ev + ')' }, { label: 'Ação obrigatória', before: '—', after: act }, { label: 'Prazo regulatório', before: '—', after: deadline || 'não citado' }, { label: 'Responsável', before: '—', after: role || 'não informado' }, { label: 'RQs / Formulário', before: '—', after: `${codes.join(', ') || 'nenhum'} · ${tpl ? tpl.name : 'sem formulário digital'}` }];
    return { ok: true, type: 'create_event_trigger', title: 'Criar obrigação sob demanda', summary: summary || `Criar obrigação para "${TRIGGER_LABEL[ev]}"`, diff, warnings: [], payload: { trigger: trig, template_id: tplId }, requiresSignature: false };
  },
  apply(payload) {
    require('agenda', 'C', 'Criar obrigação sob demanda'); const t = payload.trigger; if (!Object.prototype.hasOwnProperty.call(TRIGGER_LABEL, t.trigger_event)) throw new AppError('Evento gatilho inválido.');
    if (payload.template_id) { const tpl = by(DB.state.form_templates, payload.template_id); if (!tpl || !tpl.is_active) throw new AppError('O formulário digital vinculado não está mais ativo.'); }
    const u = Auth.current(); const et = { id: uid(), trigger_event: t.trigger_event, mandatory_action: t.mandatory_action, regulatory_deadline_rule: t.regulatory_deadline_rule || null, responsible_role: t.responsible_role || '', related_rq_codes: t.related_rq_codes || [], related_form_template_id: payload.template_id || null, source_version_id: null, is_active: true, created_at: nowUTC(), created_by: u ? u.id : null, origin: 'assistant' };
    DB.state.event_triggers.push(et);
    audit('create', 'event_triggers', et.id, null, { trigger_event: et.trigger_event, mandatory_action: et.mandatory_action, responsible_role: et.responsible_role, related_rq_codes: et.related_rq_codes, related_form_template_id: et.related_form_template_id, origin: 'assistant' }, 'Obrigação sob demanda criada pelo Assistente IA (confirmada pelo usuário)');
    return { kind: 'event_trigger_created', triggerId: et.id, label: TRIGGER_LABEL[et.trigger_event], href: '#/agenda', message: `Obrigação sob demanda "${TRIGGER_LABEL[et.trigger_event]}" criada no catálogo da Agenda.` };
  }
});
