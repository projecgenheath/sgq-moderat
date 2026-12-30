/* ============================================================
   ASSISTENTE IA DO SGQ - CONTEXTO E BUSCA LOCAL
   Monta um retrato compacto e atualizado de DB.state filtrado pelo
   RBAC (can()). Nunca inclui senha, PIN, hash ou chave de API.
   Quando o workspace nao cabe no limite, faz ranking local por
   palavras-chave, preserva totais e registra o truncamento.
   ============================================================ */

const ASSISTANT_SUGGESTIONS = [
  'Resuma o POP-001',
  'O que esta pendente hoje?',
  'Quais NCs da RDC 665 estão abertas?',
  'O que o POP-004 cobre da RDC 665?',
  'Como está a conformidade por capítulo?',
  'Quais documentos vencem em 60 dias?',
  'Crie uma rotina de limpeza semanal da bancada'
];

const asstClip = (v, n = 240) => { const s = String(v ?? ''); return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s; };
const rdcBlockFindReq = (st, id) => ((st.rdc_requirements || []).find((x) => x.id === id) || null);
const RDC_STOPWORDS = new Set(['a', 'o', 'e', 'ou', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'ao', 'aos', 'um', 'uma', 'uns', 'umas', 'que', 'qual', 'quais', 'quando', 'onde', 'como', 'sobre', 'para', 'por', 'com', 'sem', 'esta', 'estao', 'sao', 'ser', 'tem', 'ha', 'seu', 'sua', 'seus', 'suas', 'meu', 'minha', 'mais', 'menos', 'muito', 'pouco', 'ja', 'nao', 'sim', 'aqui', 'ali', 'todo', 'toda', 'todos', 'todas', 'cada', 'entre', 'ate', 'apos', 'antes', 'depois', 'durante', 'pelo', 'pela', 'pelos', 'pelas', 'isso', 'isto', 'aquilo', 'ele', 'ela', 'eles', 'elas', 'me', 'te', 'nos', 'vos', 'lhe', 'lhes']);
/* prioridade por status quando a pergunta cita explicitamente o tipo de pendência (NCs, OBS, pendentes, abertas, NA) */
const rdcStatusBoost = (status, tokens) => {
  const has = (arr) => tokens.some((tk) => arr.includes(tk)); let b = 0;
  if (has(['nc', 'ncs', 'conformes', 'inconformes', 'inconformidade', 'inconformidades']) || (has(['nao', 'naos']) && has(['conforme', 'conformes', 'conformidade', 'conformidades']))) { if (status === 'NC') b += 14; }
  if (has(['obs', 'observacao', 'observacoes'])) { if (status === 'OBS') b += 14; }
  if (has(['aplicavel', 'aplicaveis', 'inaplicavel', 'inaplicaveis'])) { if (status === 'NA') b += 14; }
  if (has(['pendente', 'pendentes', 'pendencia', 'pendencias'])) { if (status === 'Pendente' || status === 'Em análise') b += 14; }
  if (has(['aberta', 'abertas', 'aberto', 'abertos'])) { if (['NC', 'OBS', 'Pendente', 'Em análise'].includes(status)) b += 8; }
  return b;
};
const asstList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
const asstPickRoutine = (r) => ({ title: r.title || '', frequency_type: r.frequency_type || '', freq: FREQ_LABEL[r.frequency_type] || r.frequency_type || '', interval_days: r.interval_days ?? null, responsible_role: r.responsible_role || '', target_department: r.target_department || '', related_rq_codes: asstList(r.related_rq_codes), start_at: r.start_at || null, exact_rule: asstClip(r.exact_rule || '', 240) });
const asstPickTrigger = (t) => ({ trigger_event: t.trigger_event || '', label: TRIGGER_LABEL[t.trigger_event] || t.trigger_event || '', mandatory_action: asstClip(t.mandatory_action || '', 240), regulatory_deadline_rule: t.regulatory_deadline_rule || null, responsible_role: t.responsible_role || '', related_rq_codes: asstList(t.related_rq_codes) });
const asstPickPlan = (p) => ({ equipment_scope: p.equipment_scope || '', equipment_tags: asstList(p.equipment_tags), maintenance_type: p.maintenance_type || '', maintenance_label: MT_LABEL[p.maintenance_type] || p.maintenance_type || '', interval_days: p.interval_days ?? null, acceptable_range: p.acceptable_range || null });

const asstBlocksText = (blocks) => (blocks || []).map((b) => b.type === 'table' ? (b.rows || []).map((r) => r.join(' | ')).join(' || ') : (b.type === 'h' ? '# ' : '') + (b.text || '')).join('\n');

function asstCompactBlocks(blocks, maxChars = 3200) {
  const out = []; let used = 0; let omitted = 0;
  for (const b of (blocks || [])) {
    const o = b.type === 'table'
      ? { type: 'table', rows: (b.rows || []).slice(0, 12).map((r) => r.slice(0, 8).map((c) => asstClip(c, 60))) }
      : { type: b.type === 'h' ? 'h' : 'p', text: asstClip(b.text || '', 700) };
    const len = JSON.stringify(o).length + 1;
    if (used + len > maxChars) { omitted++; continue; }
    out.push(o); used += len;
  }
  return { blocks: out, omitted };
}

function asstDocSearchText(d, v) {
  const sj = (v && v.structured_json) || {};
  const parts = [d.code, d.title, d.area, d.responsible, d.doc_type, DOC_TYPES[d.doc_type] || '', v ? v.revision_code : '', (v && v.applicable_areas || []).join(' '), sj.document_metadata && sj.document_metadata.title || ''];
  ['routines', 'event_triggers', 'equipment_plans', 'training_targets', 'kpis', 'cross_references'].forEach((k) => (sj[k] || []).forEach((it) => parts.push(Object.values(it || {}).map((x) => Array.isArray(x) ? x.join(' ') : typeof x === 'object' && x ? JSON.stringify(x) : x).join(' '))));
  if (sj.form_template) parts.push(sj.form_template.name || '', (sj.form_template.fields || []).map((f) => f.label || '').join(' '));
  parts.push(asstBlocksText(v && v.structured_steps_json));
  return parts.filter(Boolean).join(' ');
}

const AssistantContext = {
  LIMIT: 18000,
  SUGGESTIONS: ASSISTANT_SUGGESTIONS,
  tokens(query) { return normKey(query || '').split(' ').map((x) => x.trim()).filter((x) => x.length >= 2 && x.length <= 60).slice(0, 14); },
  score(text, tokens, whole) {
    const t = normKey(text || ''); if (!tokens.length) return 0;
    let sc = 0; if (whole && whole.length >= 3 && t.includes(whole)) sc += 8;
    tokens.forEach((tk) => { if (t.includes(tk)) sc += 2 + (tk.length >= 4 ? 1 : 0); });
    return sc;
  },
  rank(list, textFn, tokens, whole, tieFn) {
    return (list || []).map((item, i) => ({ item, i, score: this.score(textFn(item), tokens, whole) }))
      .sort((a, b) => b.score - a.score || (tieFn ? tieFn(a.item, b.item) : 0) || a.i - b.i);
  },
  formatText(blocks) { return asstBlocksText(blocks); },

  docEntry(d, tokens, full) {
    const s = DB.state; const v = activeVersionOf(d);
    const pending = DB.state.document_versions.find((x) => x.document_id === d.id && x.status === 'draft' && (!v || x.id !== v.id));
    const versions = s.document_versions.filter((x) => x.document_id === d.id).slice().sort((a, b) => String(b.revision_code).localeCompare(String(a.revision_code)))
      .map((x) => ({ revision: x.revision_code, status: x.status, issue_date: x.issue_date || null, expiry_date: x.expiry_date || null, origin: x.origin || null }));
    const sj = (v && v.structured_json) || {}; const meta = sj.document_metadata || {};
    const entry = {
      id: d.id, code: d.code, doc_type: d.doc_type, type: (typeof DOC_TYPES !== 'undefined' && DOC_TYPES[d.doc_type]) || d.doc_type, title: d.title, area: d.area || '', status: documentStatus(d), doc_status: d.status, responsible: d.responsible || '',
      current_revision: v ? v.revision_code : null, issue_date: v ? v.issue_date || null : null, expiry_date: v ? v.expiry_date || null : null,
      applicable_areas: (v && v.applicable_areas) || [], responsible_roles: (v && v.responsible_roles) || [], versions,
      metadata: { title: meta.title || d.title, revision: meta.revision || (v && v.revision_code) || null, issue_date: meta.issue_date || (v && v.issue_date) || null, expiry_date: meta.expiry_date !== undefined ? meta.expiry_date : (v && v.expiry_date) || null, applicable_areas: asstList(meta.applicable_areas), responsible_roles: asstList(meta.responsible_roles) },
      structured: {
        routines: (sj.routines || []).map(asstPickRoutine), event_triggers: (sj.event_triggers || []).map(asstPickTrigger), equipment_plans: (sj.equipment_plans || []).map(asstPickPlan),
        training_targets: (sj.training_targets || []).map((t) => ({ role_or_area: t.role_or_area || '', reason: asstClip(t.reason || '', 180) })),
        kpis: (sj.kpis || []).map((k) => ({ name: k.name || '', target_value: k.target_value ?? null, unit: k.unit || null, measure_rule: asstClip(k.measure_rule || '', 200), frequency: k.frequency || null, source_rq_codes: asstList(k.source_rq_codes) })),
        cross_references: (sj.cross_references || []).map((c) => ({ target_code: c.target_code || '', relation: c.relation || '' })),
        form_template: sj.form_template ? { name: sj.form_template.name || '', print_orientation: sj.form_template.print_orientation || 'portrait', quick_mobile_mode: sj.form_template.quick_mobile_mode || 'none', fields: (sj.form_template.fields || []).map((f) => ({ key: f.key || '', label: f.label || '', type: f.type || 'text', required: !!f.required })) } : null
      }
    };
    if (pending) entry.pending_revision = { id: pending.id, revision_code: pending.revision_code, status: pending.status, origin: pending.origin || null, created_at: pending.created_at || null };
    const blocks = (v && v.structured_steps_json) || [];
    if (full) {
      const cb = asstCompactBlocks(blocks, 3200);
      entry.steps = cb.blocks; if (cb.omitted) entry.steps_omitted_blocks = cb.omitted;
    } else {
      const headings = blocks.filter((b) => b.type === 'h').map((b) => asstClip(b.text || '', 140)).slice(0, 20);
      const text = asstBlocksText(blocks); let excerpt = asstClip(text.replace(/\s+/g, ' '), 520);
      if (tokens.length && text) {
        const low = normKey(text); let pos = -1;
        tokens.forEach((tk) => { const p = low.indexOf(tk); if (p >= 0 && (pos < 0 || p < pos)) pos = p; });
        if (pos >= 0) { const start = Math.max(0, pos - 160); excerpt = (start > 0 ? '… ' : '') + asstClip(text.slice(start, start + 620), 620).replace(/\s+/g, ' ') + (start + 620 < text.length ? ' …' : ''); }
      }
      entry.steps_summary = { steps_count: blocks.length, headings, excerpt };
    }
    return entry;
  },

  build(query, opts = {}) {
    const s = DB.state; const u = (typeof Auth !== 'undefined' && Auth.display && Auth.display()) || null; const tokens = this.tokens(query); const whole = normKey(query || '');
    const today = todayISO();
    const data = { generated_at: nowUTC(), user: u ? { name: u.full_name || '', role: u.role || '', role_name: u.role_name || '', job_title: u.job_title || '', department: u.department || '', read_only: !!(typeof Auth !== 'undefined' && Auth.isTempAuditor && Auth.isTempAuditor()) } : null, company: (typeof COMPANY !== 'undefined' && COMPANY.name) || 'Moderat', sections: {}, totals: {}, notices: [] };
    const sections = [];
    const add = (key, weight, ranked, mapFn, total, extraTotals) => {
      const items = ranked.map((r, idx) => mapFn(r.item, idx, r.score));
      sections.push({ key, weight, total, items });
      if (total != null) data.totals[key] = total;
      if (extraTotals) Object.assign(data.totals, extraTotals);
    };

    /* --- pendencias agregadas (somente modulos permitidos) --- */
    const pend = {}; const highlights = [];
    if (can('documentos', 'V')) { const alerts = documentAlerts(); pend.documents_expiring = alerts.length; alerts.slice(0, 3).forEach((a) => highlights.push(`${a.doc.code} ${a.doc.title}: ${a.level === 'expired' ? 'vencido' : 'vence em ' + a.left + ' dia(s)'}`)); }
    if (can('nc_capa', 'V')) {
      const openN = s.non_conformities.filter((n) => !['closed', 'resolved'].includes(n.status) && !ncIsVoid(n)); const openC = s.capas.filter((c) => !['closed'].includes(c.status) && !capaIsVoid(c));
      pend.non_conformities_open = openN.length; pend.capas_open = openC.length; openN.slice(0, 3).forEach((n) => highlights.push(`${n.code || 'NC'}: ${asstClip(n.description || '', 90)} (${STATUS_LABEL[n.status] || n.status})`));
    }
    if (can('conformidade_rdc', 'V') && typeof RDC665 !== 'undefined' && Array.isArray(s.rdc_requirements) && s.rdc_requirements.length) {
      const rst = RDC665.stats(RDC665.requirements(s)); const planRows0 = RDC665.actionRows(s); const open0 = planRows0.filter((x) => ['Aberta', 'Em andamento'].includes(x.action_status));
      pend.rdc665_nc = rst.NC; pend.rdc665_obs = rst.OBS; pend.rdc665_pending = rst.Pendente + rst['Em análise']; pend.rdc665_plans_open = open0.length;
      if (rst.NC || rst.OBS) highlights.push(`RDC 665: ${rst.NC} NC(s) e ${rst.OBS} OBS na situação atual (baseline histórico out/2023: ${rst.baseline.NC} NC, ${rst.baseline.OBS} OBS) · ${open0.length} plano(s) de ação em aberto`);
      else if (rst.Pendente + rst['Em análise']) highlights.push(`RDC 665: situação atual não avaliada — ${rst.Pendente + rst['Em análise']} item(ns) pendente(s) de reavaliação (baseline histórico out/2023: ${rst.baseline.C} C, ${rst.baseline.NC} NC, ${rst.baseline.OBS} OBS, ${rst.baseline.NA} NA — ${rst.baseline.pct == null ? '—' : fmtPct(rst.baseline.pct)}; não é conformidade atual)`);
    }
    if (can('agenda', 'V')) {
      const overdue = s.routine_executions.filter((e) => e.status === 'overdue' || (e.status === 'pending' && e.due_date < today)); pend.routines_overdue = overdue.length;
      overdue.slice(0, 3).forEach((e) => { const r = by(s.routines, e.routine_id); if (r) highlights.push(`Rotina atrasada: ${r.title} (${fmtDate(e.due_date)})`); });
      pend.event_triggers_active = s.event_triggers.filter((t) => t.is_active).length;
    }
    if (can('treinamentos', 'V')) { const pa = s.training_acknowledgments.filter((a) => a.status === 'pending'); pend.training_acknowledgments_pending = pa.length; if (pa.length) highlights.push(`${pa.length} ciência(s) de treinamento pendente(s)`); }
    if (can('ingestao', 'V')) { pend.unresolved_references = s.unresolved_references.filter((r) => r.status === 'open').length; pend.jobs_ready_review = s.extraction_jobs.filter((j) => j.status === 'ready_review').length; if (pend.jobs_ready_review) highlights.push(`${pend.jobs_ready_review} envio(s) aguardando revisão na Ingestão IA`); if (pend.unresolved_references) highlights.push(`${pend.unresolved_references} referência(s) cruzada(s) pendente(s)`); }
    if (can('fornecedores', 'V')) { const exp = s.suppliers.filter((f) => f.license_expiry && daysBetween(today, f.license_expiry) <= 60); pend.supplier_licenses_expiring_60d = exp.length; if (exp.length) highlights.push(`${exp.length} fornecedor(es) com licença vencendo em até 60 dias`); }
    if (can('reclamacoes', 'V')) { const crit = s.complaints.filter((c) => c.is_notivisa_reportable || c.severity === 'Grave'); pend.complaints_critical = crit.length; if (crit.length) highlights.push(`${crit.length} reclamação(ões) crítica(s)/notificáveis`); }
    data.pending = { counts: pend, highlights: highlights.slice(0, 8) };
    data.totals.workspace = { documents: s.documents.length, routines: s.routines.length, equipment: s.equipment.length, users: s.users.length };

    /* --- documentos e revisoes --- */
    if (can('documentos', 'V')) {
      const ranked = this.rank(s.documents, (d) => asstDocSearchText(d, activeVersionOf(d)), tokens, whole, (a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || String(a.code).localeCompare(String(b.code)));
      add('documents', 0.28, ranked, (d, idx, sc) => this.docEntry(d, tokens, idx < 2 && (tokens.length === 0 || sc > 0)), s.documents.length);
    }

    /* --- rotinas e proximas execucoes --- */
    if (can('agenda', 'V')) {
      const nextOf = (r) => s.routine_executions.filter((e) => e.routine_id === r.id && ['pending', 'overdue'].includes(e.status)).sort((a, b) => a.due_date.localeCompare(b.due_date));
      const rtext = (r) => { const p = popOfRoutine(r); return [r.title, r.responsible_role, r.target_department, FREQ_LABEL[r.frequency_type], (r.related_rq_codes || []).join(' '), r.exact_rule, p ? p.doc.code + ' ' + p.doc.title : ''].join(' '); };
      const ranked = this.rank(s.routines, rtext, tokens, whole, (a, b) => (b.is_active ? 1 : 0) - (a.is_active ? 1 : 0) || nextOf(a).length - nextOf(b).length);
      add('routines', 0.10, ranked, (r) => { const nx = nextOf(r); const p = popOfRoutine(r); const tpl = r.related_form_template_id ? by(s.form_templates, r.related_form_template_id) : null; return {
        id: r.id, title: r.title, frequency_type: r.frequency_type, frequency: FREQ_LABEL[r.frequency_type] || r.frequency_type, interval_days: r.interval_days, responsible_role: r.responsible_role || '', target_department: r.target_department || '', start_at: r.start_at || null, related_rq_codes: r.related_rq_codes || [], form_template: tpl ? tpl.name : null, exact_rule: asstClip(r.exact_rule || '', 260), is_active: r.is_active !== false, manual: !r.source_version_id, source_document: p ? `${p.doc.code} ${p.doc.revision_code}` : null, next_occurrences: nx.slice(0, 3).map((e) => ({ due_date: e.due_date, status: e.status })), occurrences_open: nx.length }; }, null, { routines_active: s.routines.filter((r) => r.is_active !== false).length, routine_executions_open: s.routine_executions.filter((e) => ['pending', 'overdue'].includes(e.status)).length });
      add('event_triggers', 0.02, this.rank(s.event_triggers.filter((t) => t.is_active), (t) => [TRIGGER_LABEL[t.trigger_event], t.trigger_event, t.mandatory_action, t.responsible_role, (t.related_rq_codes || []).join(' ')].join(' '), tokens, whole), (t) => { const v = t.source_version_id ? by(s.document_versions, t.source_version_id) : null; const d = v ? by(s.documents, v.document_id) : null; return Object.assign(asstPickTrigger(t), { id: t.id, manual: !t.source_version_id, source_document: d ? `${d.code} ${v.revision_code}` : null }); }, null, { event_triggers_active: s.event_triggers.filter((t) => t.is_active).length });
    }

    /* --- ingestao, jobs e referencias pendentes --- */
    if (can('ingestao', 'V')) {
      const jobs = s.extraction_jobs.slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      const jtext = (j) => { const up = by(s.document_uploads, j.upload_id) || {}; return [up.original_filename, up.detected_doc_code, j.status, j.ai_provider, j.ai_model, j.error_message || ''].join(' '); };
      add('ingestion_jobs', 0.05, this.rank(jobs, jtext, tokens, whole, (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))), (j) => { const up = by(s.document_uploads, j.upload_id) || {}; return { id: j.id, file: up.original_filename || '', doc_code: up.detected_doc_code || null, status: j.status, status_label: STATUS_LABEL[j.status] || j.status, provider: j.ai_provider || null, model: j.ai_model || null, input_tokens: j.input_tokens || 0, output_tokens: j.output_tokens || 0, created_at: j.created_at || null, error: j.error_message ? asstClip(j.error_message, 160) : null }; }, s.extraction_jobs.length, { unresolved_references_open: s.unresolved_references.filter((r) => r.status === 'open').length });
      const refs = s.unresolved_references.filter((r) => r.status === 'open');
      add('unresolved_references', 0.02, this.rank(refs, (r) => `${r.referenced_code} ${r.relation_type} ${(by(s.documents, r.source_document_id) || {}).code || ''}`, tokens, whole), (r) => { const sd = by(s.documents, r.source_document_id); return { source_document: sd ? sd.code : null, referenced_code: r.referenced_code, relation: REL_LABEL[r.relation_type] || r.relation_type || '', status: r.status }; }, refs.length);
    }

    /* --- equipamentos e planos --- */
    if (can('equipamentos', 'V')) {
      const etext = (e) => [e.tag_code, e.name, e.equipment_type || e.category, e.department, e.manufacturer, e.model, e.status].join(' ');
      const ranked = this.rank(s.equipment, etext, tokens, whole, (a, b) => String(a.tag_code).localeCompare(String(b.tag_code)));
      add('equipment', 0.08, ranked, (e) => ({ id: e.id, tag_code: e.tag_code, name: e.name, category: e.equipment_type || e.category || '', department: e.department || '', status: e.status || '', critical: !!e.is_critical, plans: s.equipment_maintenance_plans.filter((p) => p.equipment_id === e.id && p.is_applicable !== false).map((p) => ({ maintenance_type: p.maintenance_type, label: MT_LABEL[p.maintenance_type] || p.maintenance_type, interval_days: p.interval_days ?? null, next_due_at: p.next_due_at || null, last_done_at: p.last_done_at || null, acceptable_range: p.acceptable_range_json || null })) }), s.equipment.length, { equipment_maintenance_plans: s.equipment_maintenance_plans.length, equipment_alerts: (typeof equipmentCriticalAlerts === 'function' ? equipmentCriticalAlerts().length : 0) });
    }

    /* --- NCs e CAPA --- */
    if (can('nc_capa', 'V')) {
      const ncText = (n) => [n.code, n.description, n.severity, n.status, n.origin_type, n.containment, n.root_cause].join(' ');
      const rankedN = this.rank(s.non_conformities, ncText, tokens, whole, (a, b) => (!ncIsOpen(a) ? 1 : 0) - (!ncIsOpen(b) ? 1 : 0));
      add('non_conformities', 0.09, rankedN, (n) => ({ id: n.id, code: n.code, description: asstClip(n.description || '', 240), severity: n.severity || '', status: n.status || '', origin_type: n.origin_type || '', containment: asstClip(n.containment || '', 160), root_cause: asstClip(n.root_cause || '', 160), created_at: n.created_at || null }), s.non_conformities.length, { non_conformities_open: s.non_conformities.filter((n) => !['closed', 'resolved'].includes(n.status)).length });
      const capaText = (c) => { const nc = by(s.non_conformities, c.nc_id) || {}; return [nc.code, nc.description, c.status, (c.action_plan || []).map((a) => a.description || a.what || '').join(' ')].join(' '); };
      add('capas', 0.05, this.rank(s.capas, capaText, tokens, whole, (a, b) => (!capaIsOpen(a) ? 1 : 0) - (!capaIsOpen(b) ? 1 : 0)), (c) => { const nc = by(s.non_conformities, c.nc_id) || {}; return { id: c.id, nc_code: nc.code || null, nc_description: asstClip(nc.description || '', 160), status: c.status || '', due_date: c.due_date || null, efficacy_check_date: c.efficacy_check_date || null, actions_count: (c.action_plan || []).length }; }, s.capas.length, { capas_open: s.capas.filter((c) => c.status !== 'closed').length });
    }

    /* --- fornecedores --- */
    if (can('fornecedores', 'V')) {
      const ftext = (f) => [f.name, f.supplied_item, f.qualification_status, f.criticality, f.cnpj].join(' ');
      add('suppliers', 0.05, this.rank(s.suppliers, ftext, tokens, whole, (a, b) => String(a.name).localeCompare(String(b.name))), (f) => ({ id: f.id, name: f.name, supplied_item: f.supplied_item || '', qualification_status: f.qualification_status || '', criticality: f.criticality || '', license_name: f.license_name || '', license_expiry: f.license_expiry || null, annual_score: f.annual_score ?? null, is_active: f.is_active !== false }), s.suppliers.length);
    }

    /* --- treinamentos e ciencias --- */
    if (can('treinamentos', 'V')) {
      const ttext = (t) => [t.topic, t.training_type, t.instructor, t.scheduled_date, t.efficacy_result].join(' ');
      add('trainings', 0.05, this.rank(s.trainings, ttext, tokens, whole, (a, b) => String(b.scheduled_date || '').localeCompare(String(a.scheduled_date || ''))), (t) => ({ id: t.id, topic: t.topic, training_type: t.training_type || '', instructor: t.instructor || '', scheduled_date: t.scheduled_date || null, hours: t.hours || null, efficacy_result: t.efficacy_result || null, participants_count: (t.participants || []).length }), s.trainings.length);
      const ackText = (a) => { const usr = userById(a.user_id) || {}; const v = by(s.document_versions, a.document_version_id); const d = v ? by(s.documents, v.document_id) : null; return [usr.full_name, usr.department, d && d.code, d && d.title, a.status].join(' '); };
      add('acknowledgments', 0.05, this.rank(s.training_acknowledgments, ackText, tokens, whole, (a, b) => String(a.due_date || '').localeCompare(String(b.due_date || ''))), (a) => { const usr = userById(a.user_id) || {}; const v = by(s.document_versions, a.document_version_id); const d = v ? by(s.documents, v.document_id) : null; return { user: usr.full_name || '-', department: usr.department || '', document: d ? d.code : null, revision: v ? v.revision_code : null, status: a.status, due_date: a.due_date || null, acknowledged_at: a.acknowledged_at || null }; }, s.training_acknowledgments.length, { training_acknowledgments_pending: s.training_acknowledgments.filter((a) => a.status === 'pending').length });
    }

    /* --- KPIs --- */
    if (can('kpis', 'V')) {
      const ktext = (k) => [k.code, k.name, k.measure_rule, k.frequency, (k.source_rq_codes || []).join(' ')].join(' ');
      add('kpis', 0.05, this.rank(s.kpis, ktext, tokens, whole, (a, b) => String(a.name).localeCompare(String(b.name))), (k) => { let cur = null; try { const c = kpiCurrent(k); cur = c && c.value != null ? c.value : null; } catch (e) {} return { id: k.id, code: k.code || null, name: k.name, target_value: k.target_value ?? null, unit: k.unit || null, frequency: k.frequency || null, measure_rule: asstClip(k.measure_rule || '', 200), current_value: cur, is_active: k.is_active !== false, source_rq_codes: k.source_rq_codes || [] }; }, s.kpis.length);
    }

    /* --- Conformidade RDC 665/2022 (checklist, planos de acao, cobertura por documento) --- */
    if (can('conformidade_rdc', 'V') && typeof RDC665 !== 'undefined' && Array.isArray(s.rdc_requirements) && s.rdc_requirements.length) {
      const rdcRows = RDC665.requirements(s); const rdcSt = RDC665.stats(rdcRows); const openStatus = ['Aberta', 'Em andamento'];
      const rdcTokens = tokens.filter((tk) => !RDC_STOPWORDS.has(tk)); const rankTokens = rdcTokens.length ? rdcTokens : tokens;
      const demandTokens = tokens.some((tk) => ['nc', 'ncs', 'nao', 'conforme', 'conformes', 'conformidades', 'obs', 'observacao', 'observacoes', 'pendente', 'pendentes', 'pendencia', 'pendencias', 'aberta', 'abertas', 'aberto', 'abertos', 'plano', 'planos', 'acao', 'acoes', 'tratamento', 'eficacia'].includes(tk));
      /* pergunta focada em RDC/pendências: reserva mais espaco para o checklist; nos demais assuntos entra em modo compacto */
      const rdcFocus = tokens.some((tk) => ['rdc', '665', 'conformidade', 'nc', 'ncs', 'obs', 'observacao', 'observacoes', 'pendente', 'pendentes', 'pendencia', 'pendencias', 'aberta', 'abertas', 'aberto', 'abertos', 'plano', 'planos', 'acao', 'acoes', 'capitulo', 'capitulos', 'requisito', 'requisitos', 'item', 'itens', 'auditoria', 'auditorias', 'reavaliacao', 'eficacia'].includes(tk));
      const wActions = rdcFocus ? 0.24 : 0.05, wReqs = rdcFocus ? 0.25 : 0.05;
      const planRows = RDC665.actionRows(s);
      const planText = (row) => { const r = row.req; return [row.code, row.origin, row.occurrence, row.status, rdcStatusLabel(row.status), row.action_status, row.action_status === 'Aberta' ? 'aberta abertas' : '', row.title, row.plan, row.responsible, row.due_date, row.efficacy_evidence, row.requirement, r.article, r.chapter, r.section, (r.doc_codes || []).join(' '), (r.rq_codes || []).join(' '), 'RDC 665', rdcSearchAliases(r)].join(' '); };
      const planBoost = (row) => { const sb = rdcStatusBoost(row.status, tokens); const open = openStatus.includes(row.action_status); return sb + (open && demandTokens ? 6 : 0) + (open && sb > 0 ? 8 : 0); };
      const planRanked = this.rank(planRows, planText, rankTokens, whole, (a, b) => (openStatus.includes(b.action_status) ? 2 : 0) - (openStatus.includes(a.action_status) ? 2 : 0) || a.number - b.number).map((x) => ({ item: x.item, i: x.i, score: x.score + planBoost(x.item) }));
      planRanked.sort((a, b) => b.score - a.score || a.item.number - b.item.number);
      add('rdc665_actions', wActions, planRanked, (row) => { const o = { code: row.code, number: row.number, origin: row.origin, occurrence: asstClip(row.occurrence || '', 30), requirement: asstClip(row.requirement, 130), current_status: row.status, action_status: row.action_status, plan: asstClip(row.plan, 180), responsible: asstClip(row.responsible || '', 34), due_date: row.due_date, overdue: !!row.overdue, doc_codes: row.doc_codes, rq_codes: row.rq_codes, link: '#/conformidade-rdc?tab=planos' }; if (row.efficacy_evidence) o.efficacy_evidence = asstClip(row.efficacy_evidence, 100); return o; }, planRows.length);
      const reqText = (r) => { const c = r.current || {}; const b = r.baseline || {}; return [r.number, 'item ' + r.number, r.article, r.requirement, r.chapter, r.section, (r.doc_codes || []).join(' '), (r.rq_codes || []).join(' '), 'RDC 665', c.status, rdcStatusLabel(c.status), c.responsible, c.evidence, c.observation, c.action_plan, r.suggested_action, b.occurrence, b.evidence, rdcSearchAliases(r)].join(' '); };
      const codeBoost = (r) => { let bb = 0; [...(r.doc_codes || []), ...(r.rq_codes || [])].forEach((code) => { const nc = normKey(code); if (nc && whole.includes(nc)) bb += 12; }); return bb; };
      const reqRanked = this.rank(rdcRows, reqText, rankTokens, whole, (a, b) => RDC_STATUS_ORDER.indexOf(a.current.status) - RDC_STATUS_ORDER.indexOf(b.current.status) || a.number - b.number).map((x) => { const s2 = x.score + codeBoost(x.item) + rdcStatusBoost(x.item.current.status, tokens) + (demandTokens && ['NC', 'OBS', 'Pendente', 'Em análise'].includes(x.item.current.status) ? 4 : 0); return { item: x.item, i: x.i, score: s2 }; });
      reqRanked.sort((a, b) => b.score - a.score || a.item.number - b.item.number);
      add('rdc665_requirements', wReqs, reqRanked, (r) => { const c = r.current || {}; const b = r.baseline || {}; const o = { number: r.number, article: r.article, chapter: asstClip(rdcChapterShort(r.chapter), 46), section: asstClip(rdcSectionShort(r.section), 32), requirement: asstClip(r.requirement, 210), current_status: c.status, current_status_label: rdcStatusLabel(c.status), baseline: { status: b.status, occurrence: asstClip(b.occurrence || '', 36), evidence: asstClip(b.evidence || '', 90), date: b.date || null }, responsible: c.responsible || '', due_date: c.due_date || null, action_status: c.action_status || '', action_plan: asstClip(c.action_plan || '', 170), doc_codes: r.doc_codes || [], rq_codes: r.rq_codes || [], link: '#/conformidade-rdc?item=' + r.number }; if (c.evidence) o.evidence = asstClip(c.evidence, 150); if (c.observation) o.observation = asstClip(c.observation, 150); if (c.efficacy_evidence) o.efficacy_evidence = asstClip(c.efficacy_evidence, 130); if (c.last_evaluation) o.last_evaluation = { code: c.last_evaluation.code, date: c.last_evaluation.date, result: c.last_evaluation.result }; return o; }, rdcRows.length);
      const covs = RDC665.coverageByDoc(s);
      const covText = (c) => [c.code, c.title, c.doc_type, 'RDC 665', (c.requirements || []).map((r) => r.number + ' ' + r.article + ' ' + r.requirement).join(' ')].join(' ');
      add('rdc665_doc_coverage', 0.03, this.rank(covs, covText, rankTokens, whole, (a, b) => b.linked - a.linked || String(a.code).localeCompare(String(b.code))), (c) => ({ code: c.code, title: c.title, type: c.doc_type, linked: c.linked, C: c.C, NC: c.NC, OBS: c.OBS, NA: c.NA, pending: c.Pendente + c['Em análise'], pct: c.pct, requirements: (c.requirements || []).map((r) => r.number), link: c.linked ? '#/conformidade-rdc?tab=checklist&doc=' + c.code : null }), covs.length);
      const evs = s.rdc_evaluations || []; const compactItem = (r) => ({ number: r.number, article: r.article, requirement: asstClip(r.requirement, 150), occurrence: r.baseline.occurrence || '', responsible: r.current.responsible || '', due_date: r.current.due_date || null, action_status: r.current.action_status || 'Aberta', action_plan: asstClip(r.current.action_plan || '', 130) });
      const summary = { total: rdcSt.total, C: rdcSt.C, NC: rdcSt.NC, OBS: rdcSt.OBS, NA: rdcSt.NA, pendente: rdcSt.Pendente, em_analise: rdcSt['Em análise'], evaluated: rdcSt.evaluated, applicable: rdcSt.applicable, pct: rdcSt.pct, coverage_pct: rdcSt.coveragePct, changed: rdcSt.changed, baseline: { date: RDC665_META.baseline_date, C: rdcSt.baseline.C, NC: rdcSt.baseline.NC, OBS: rdcSt.baseline.OBS, NA: rdcSt.baseline.NA, pct: rdcSt.baseline.pct }, actions_total: planRows.length, actions_open: planRows.filter((x) => openStatus.includes(x.action_status)).length, evaluations: evs.length, baseline_historical: true, reanalysis_version: (s.meta && s.meta.rdc665 && s.meta.rdc665.reanalysis_version) || null, percent_rule: 'Conformidade ATUAL = C / (C + NC + OBS) entre itens avaliados na situacao atual; pct=null quando nenhum item avaliado (todos Pendentes); NA nao entra no denominador; baseline out/2023 e historico e nao representa a situacao atual',
        open_ncs: rdcRows.filter((r) => r.current.status === 'NC').map(compactItem), open_obs: rdcRows.filter((r) => r.current.status === 'OBS').map(compactItem), pending_items: rdcRows.filter((r) => ['Pendente', 'Em análise'].includes(r.current.status)).slice(0, 30).map(compactItem),
        chapters: RDC665.chapterStats(rdcRows).map((ch) => ({ chapter: ch.short, total: ch.total, C: ch.C, NC: ch.NC, OBS: ch.OBS, NA: ch.NA, pending: ch.Pendente + ch['Em análise'], pct: ch.pct, coverage_pct: ch.coveragePct })),
        doc_coverage: covs.filter((c) => c.doc).map((c) => ({ code: c.code, linked: c.linked, C: c.C, NC: c.NC, OBS: c.OBS, NA: c.NA, pending: c.Pendente + c['Em análise'], pct: c.pct, items: (c.requirements || []).map((r) => r.number) })) };
      data.totals.rdc665 = summary;
      Object.assign(data.totals, { rdc665_total: rdcSt.total, rdc665_C: rdcSt.C, rdc665_NC: rdcSt.NC, rdc665_OBS: rdcSt.OBS, rdc665_NA: rdcSt.NA, rdc665_pendente: rdcSt.Pendente + rdcSt['Em análise'], rdc665_pct: rdcSt.pct, rdc665_baseline_C: rdcSt.baseline.C, rdc665_baseline_NC: rdcSt.baseline.NC, rdc665_baseline_OBS: rdcSt.baseline.OBS, rdc665_baseline_NA: rdcSt.baseline.NA, rdc665_actions_open: summary.actions_open, rdc665_evaluations: evs.length });
    }

    /* --- usuarios (nunca senha/PIN/hash) --- */
    const activeUsers = s.users.filter((x) => x.is_active !== false);
    add('users', 0.04, this.rank(activeUsers, (x) => [x.full_name, x.role, x.role_name, x.job_title, x.department].join(' '), tokens, whole, (a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || String(a.full_name).localeCompare(String(b.full_name))), (x) => ({ id: x.id, name: x.full_name, role: x.role, role_name: x.role_name || (ROLES[x.role] && ROLES[x.role].name) || x.role, job_title: x.job_title || '', department: x.department || '' }), activeUsers.length, { users_active: activeUsers.length });

    /* --- orcamento por secao + segunda passada com sobra --- */
    const budget = Math.max(3000, Math.min(60000, +opts.maxChars || this.LIMIT));
    const chosen = new Map(); const rest = []; let usedChars = 0;
    sections.forEach((sec) => {
      const localLimit = Math.floor(budget * sec.weight); let localUsed = 0; const picked = [];
      sec.items.forEach((entry, idx) => {
        const len = JSON.stringify(entry).length + 2;
        if (localUsed + len <= localLimit && usedChars + len <= budget) { picked.push({ entry, idx }); localUsed += len; usedChars += len; }
        else rest.push({ sec, idx, len });
      });
      chosen.set(sec.key, picked);
    });
    /* sobra de orcamento: completa as secoes truncadas na ordem de prioridade */
    if (rest.length) {
      rest.sort((a, b) => (b.sec.weight - a.sec.weight) || (a.idx - b.idx));
      for (const r of rest) {
        const picked = chosen.get(r.sec.key); if (picked.some((p) => p.idx === r.idx)) continue;
        if (usedChars + r.len > budget) continue;
        picked.push({ entry: r.sec.items[r.idx], idx: r.idx }); usedChars += r.len;
      }
    }
    let anyTruncated = false; const omitted = {};
    sections.forEach((sec) => {
      const picked = chosen.get(sec.key).sort((a, b) => a.idx - b.idx); const items = picked.map((p) => p.entry);
      data.sections[sec.key] = items; const hidden = sec.items.length - items.length;
      if (hidden > 0) { anyTruncated = true; omitted[sec.key] = hidden; data.notices.push(`Secao ${sec.key} truncada: exibidos ${items.length} de ${sec.items.length} itens; o ranking local priorizou os mais relevantes para a pergunta.`); }
    });
    data.truncated = anyTruncated; data.omitted = omitted;
    if (anyTruncated) data.notices.unshift(`Contexto compactado para caber em ${budget} caracteres. Use os totais (data.totals) para responder sobre o workspace inteiro e diga ao usuario quando um detalhe nao estiver listado.`);
    let text = JSON.stringify(data);
    const maskedTypes = [];
    if (opts.maskPII) { const m = maskPII(text); text = m.text; maskedTypes.push(...m.applied); }
    /* impede que um dado do workspace feche a tag delimitadora do contexto */
    /* dentro do bloco delimitador, nenhum dado do workspace pode abrir/fechar tags ou instruir o modelo */
    text = text.replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
    return { text, data, truncated: anyTruncated, omitted, totals: data.totals, notices: data.notices, masked: maskedTypes };
  },

  /* Busca local imediata, filtrada por permissao, com links diretos. */
  search(query, limit = 8) {
    const s = DB.state; const tokens = this.tokens(query); const whole = normKey(query || ''); if (!tokens.length) return [];
    const hits = [];
    const push = (score, hit) => { if (score > 0) hits.push(Object.assign({ _score: score }, hit)); };
    const sc = (text, bonus = 0) => this.score(text, tokens, whole) + bonus;
    if (can('documentos', 'V')) s.documents.forEach((d) => { const v = activeVersionOf(d); const text = asstDocSearchText(d, v); const bonus = normKey(d.code) === whole ? 20 : 0; const score = sc(text, bonus); if (score > 0) push(score, { group: 'Documentos', icon: '📄', title: `${d.code} — ${d.title}`, sub: `${(typeof DOC_TYPES !== 'undefined' && DOC_TYPES[d.doc_type]) || d.doc_type} · ${v ? 'Revisão ' + v.revision_code : 'Sem revisão vigente'} · ${STATUS_LABEL[documentStatus(d)] || documentStatus(d)}`, href: '#/documentos/' + d.id }); });
    if (can('agenda', 'V')) {
      s.routines.forEach((r) => { const p = popOfRoutine(r); const score = sc([r.title, r.responsible_role, r.target_department, r.exact_rule, FREQ_LABEL[r.frequency_type], p ? p.doc.code : ''].join(' ')); if (score > 0) push(score + 1, { group: 'Agenda', icon: '🗓️', title: r.title, sub: `Rotina ${r.is_active !== false ? 'ativa' : 'inativa'} · ${FREQ_LABEL[r.frequency_type] || r.frequency_type}${p ? ' · ' + p.doc.code : ''}`, href: '#/agenda' }); });
      s.event_triggers.filter((t) => t.is_active).forEach((t) => { const score = sc([TRIGGER_LABEL[t.trigger_event], t.mandatory_action, t.responsible_role].join(' ')); if (score > 0) push(score, { group: 'Agenda', icon: '⚡', title: TRIGGER_LABEL[t.trigger_event] || t.trigger_event, sub: 'Obrigação sob demanda · ' + asstClip(t.mandatory_action || '', 90), href: '#/agenda' }); });
    }
    if (can('equipamentos', 'V')) s.equipment.forEach((e) => { const bonus = normKey(e.tag_code) === whole ? 20 : 0; const score = sc([e.tag_code, e.name, e.department, e.equipment_type || e.category].join(' '), bonus); if (score > 0) push(score, { group: 'Equipamentos', icon: '🧵', title: `${e.tag_code} — ${e.name}`, sub: `Equipamento · ${e.department || ''} · ${STATUS_LABEL[e.status] || e.status || ''}`, href: '#/equipamentos/' + e.id }); });
    if (can('nc_capa', 'V')) s.non_conformities.forEach((n) => { const bonus = normKey(n.code) === whole ? 20 : 0; const score = sc([n.code, n.description, n.severity, n.status].join(' '), bonus); if (score > 0) push(score, { group: 'NC/CAPA', icon: '⚠️', title: `${n.code} — ${asstClip(n.description || '', 70)}`, sub: `Não conformidade · ${STATUS_LABEL[n.status] || n.status}`, href: '#/nc-capas/' + n.id }); });
    if (can('fornecedores', 'V')) s.suppliers.forEach((f) => { const score = sc([f.name, f.supplied_item, f.qualification_status].join(' ')); if (score > 0) push(score, { group: 'Fornecedores', icon: '🚚', title: f.name, sub: `Fornecedor · ${f.supplied_item || ''} · ${f.qualification_status || ''}`, href: '#/fornecedores/' + f.id }); });
    if (can('treinamentos', 'V')) { s.trainings.forEach((t) => { const score = sc([t.topic, t.instructor, t.training_type].join(' ')); if (score > 0) push(score, { group: 'Treinamentos', icon: '🎓', title: t.topic, sub: `Treinamento · ${fmtDate(t.scheduled_date)} · ${t.training_type || ''}`, href: '#/treinamentos' }); }); if (tokens.some((tk) => ['ciencia', 'ciencias', 'treinamento', 'treinamentos', 'pendencias', 'pendencia'].includes(tk))) push(1, { group: 'Treinamentos', icon: '🎓', title: 'Treinamentos e ciências pendentes', sub: 'Abrir a página de treinamentos', href: '#/treinamentos' }); }
    if (can('kpis', 'V')) s.kpis.forEach((k) => { const score = sc([k.code, k.name, k.measure_rule].join(' ')); if (score > 0) push(score, { group: 'KPIs', icon: '📊', title: k.name, sub: `Indicador · meta ${k.target_value ?? '-'} ${k.unit || ''}`, href: '#/kpis' }); });
    if (can('ingestao', 'V')) s.extraction_jobs.forEach((j) => { const up = by(s.document_uploads, j.upload_id) || {}; const score = sc([up.original_filename, up.detected_doc_code, j.status].join(' ')); if (score > 0) push(score, { group: 'Ingestão IA', icon: '📥', title: up.original_filename || 'Envio', sub: `Ingestão · ${STATUS_LABEL[j.status] || j.status}`, href: '#/ingestao/' + j.id }); });
    if (can('conformidade_rdc', 'V') && typeof RDC665 !== 'undefined' && Array.isArray(s.rdc_requirements) && s.rdc_requirements.length) {
      const rdcHint = tokens.some((tk) => ['rdc', '665', 'conformidade', 'nc', 'ncs', 'obs', 'observacao', 'observacoes', 'plano', 'planos', 'capitulo', 'capitulos'].includes(tk));
      s.rdc_requirements.forEach((r) => { const c = r.current || {}; const bonus = normKey('item ' + r.number) === whole ? 20 : 0; const score = sc([r.number, 'item ' + r.number, r.article, r.requirement, r.chapter, r.section, (r.doc_codes || []).join(' '), (r.rq_codes || []).join(' '), 'rdc 665', rdcStatusLabel(c.status), rdcSearchAliases(r)].join(' '), bonus + rdcStatusBoost(c.status, tokens)); if (score > 0) push(score, { group: 'RDC 665', icon: '✅', title: `RDC 665 #${r.number} — ${asstClip(r.requirement, 70)}`, sub: `${rdcStatusLabel(c.status)}${r.article ? ' · ' + r.article : ''}${(r.doc_codes || []).length ? ' · ' + r.doc_codes.join(', ') : ''}`, href: '#/conformidade-rdc?item=' + r.number }); });
      (s.rdc_actions || []).forEach((a) => { const r = rdcBlockFindReq(s, a.requirement_id); if (!r) return; const score = sc([a.code || '', a.occurrence, a.title, r.requirement, rdcSearchAliases(r), 'plano de acao rdc 665'].join(' ')) + rdcStatusBoost(r.current.status, tokens); if (score > 0) push(score + 1, { group: 'RDC 665', icon: '📋', title: `Plano ${RDC665.actionCode(r.number)} — item #${r.number}${a.occurrence ? ' (' + a.occurrence + ')' : ''}`, sub: `RDC 665 · ${rdcStatusLabel(r.current.status)} · tratamento: ${r.current.action_status || 'Aberta'}`, href: '#/conformidade-rdc?tab=planos' }); });
      if (rdcHint) { const rst = RDC665.stats(s.rdc_requirements); const rdcScore = 4 + (tokens.includes('conformidade') ? 6 : 0) + (tokens.includes('rdc') || tokens.includes('665') ? 4 : 0); push(rdcScore, { group: 'RDC 665', icon: '✅', title: 'Conformidade RDC 665/2022', sub: `Checklist de ${rst.total} itens · situação atual: ${rst.C} C · ${rst.NC} NC · ${rst.OBS} OBS · ${rst.Pendente + rst['Em análise']} pendente(s)${rst.pct == null ? ' · não avaliada (baseline histórico: ' + (rst.baseline.pct == null ? '—' : fmtPct(rst.baseline.pct)) + ')' : ' · ' + fmtPct(rst.pct)}`, href: '#/conformidade-rdc' }); }
    }
    if (tokens.some((tk) => ['rotina', 'rotinas', 'agenda', 'pendencia', 'pendencias', 'atrasada', 'atrasadas'].includes(tk)) && can('agenda', 'V')) push(1, { group: 'Agenda', icon: '🗓️', title: 'Agenda e rotinas', sub: 'Abrir a agenda completa', href: '#/agenda' });
    if (tokens.some((tk) => ['documento', 'documentos', 'pop', 'pops', 'man', 'rq', 'lista', 'mestra'].includes(tk)) && can('documentos', 'V')) push(1, { group: 'Documentos', icon: '📚', title: 'Documentos e Lista Mestra', sub: 'Abrir todos os documentos', href: '#/documentos' });
    hits.sort((a, b) => b._score - a._score || String(a.title).localeCompare(String(b.title)));
    const seen = new Set(); const out = [];
    for (const h of hits) { const key = h.href + '|' + h.title; if (seen.has(key)) continue; seen.add(key); const { _score, ...rest } = h; out.push(rest); if (out.length >= limit) break; }
    return out;
  }
};
