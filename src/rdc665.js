/* ============================================================
   CONFORMIDADE RDC 665/2022 — DOMÍNIO
   - Baseline oficial de outubro/2023 (146 itens) preservado em
     rdc_requirements[id].baseline (nunca sobrescrito) e tratado
     como HISTÓRICO — não representa a situação atual.
   - Situação atual editável (status, responsável, prazo, evidência,
     observação, plano de ação, tratamento e evidência de eficácia).
     Todo item nasce "Pendente" até ser reavaliado com evidência
     pelo RT/auditor; "Pendente" não exige plano de ação.
   - Planos de ação atuais (rdc_actions) somente para itens com status
     atual NC ou OBS (nunca gerados automaticamente para o baseline).
   - Avaliações internas / reavaliações em rdc_evaluations, com resultados
     por item; ao aplicar, atualizam o status atual e registram histórico.
   - Migração idempotente (meta.rdc665.reanalysis_version) converte estados
     legados em que a situação atual só copiava o baseline para "Pendente",
     registra o evento de reanálise e remove os planos seed do baseline.
   - Vínculos atuais (POP/MAN e RQ) editáveis em doc_codes / rq_codes;
     os vínculos originais ficam em baseline.doc_codes / baseline.rq_codes.
   ============================================================ */

const RDC665_META = {
  source: 'Checklist oficial de auditoria — outubro/2023',
  baseline_date: '2023-10-25',
  seed_version: '2023-10-25.1',
  reanalysis_version: '2026-12-30.1',
  reanalysis_date: '2026-12-30',
  reanalysis_note: 'Reanálise 30/12/2026: situação atual não comprovada pelos registros do SGQ; resultado de out/2023 mantido apenas como baseline histórico',
  module: 'conformidade_rdc'
};
const RDC_STATUS = {
  C: { label: 'Conforme', short: 'C', color: 'green', help: 'Requisito atendido com evidência objetiva.' },
  NC: { label: 'Não conforme', short: 'NC', color: 'red', help: 'Requisito não atendido — exige plano de ação e responsável.' },
  OBS: { label: 'Observação', short: 'OBS', color: 'amber', help: 'Oportunidade de melhoria / observação — exige plano de ação e responsável.' },
  NA: { label: 'Não aplicável', short: 'NA', color: 'gray', help: 'Requisito não aplicável ao escopo da empresa.' },
  Pendente: { label: 'Pendente', short: 'PEND', color: 'blue', help: 'Ainda não avaliado / aguardando evidência — não exige plano de ação; a avaliação é do RT/auditor.' },
  'Em análise': { label: 'Em análise', short: 'ANÁLISE', color: 'purple', help: 'Evidência em análise pela Qualidade.' }
};
const RDC_STATUS_ORDER = ['C', 'NC', 'OBS', 'NA', 'Pendente', 'Em análise'];
const RDC_ACTION_STATUS = ['Aberta', 'Em andamento', 'Concluída', 'Validada'];
const RDC_ACTION_COLOR = { 'Aberta': 'red', 'Em andamento': 'amber', 'Concluída': 'blue', 'Validada': 'green' };
const RDC_EVAL_TYPES = ['Auditoria interna', 'Reavaliação', 'Verificação de eficácia'];
const RDC_REQ_PREFIX = 'rdc665-req-';
const RDC_ACT_PREFIX = 'rdc665-act-';
const RDC_DEMAND_STATUSES = ['NC', 'OBS'];

const rdcClip = (v, n = 160) => { const s = String(v ?? ''); return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s; };
const rdcTitleCase = (s) => String(s || '').split(/\s+/).map((w) => (/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{2,}$/.test(w) ? w.charAt(0) + w.slice(1).toLowerCase() : w)).join(' ');
function rdcChapterShort(ch) { const m = /^CAP[IÍ]TULO\s+([IVXLCDM]+)\s+(.*)$/i.exec(String(ch || '').trim()); return m ? `Cap. ${m[1].toUpperCase()} — ${rdcTitleCase(m[2])}` : String(ch || '—'); }
function rdcSectionShort(sec) { const s = String(sec || '').trim(); return s && s.toUpperCase() === s ? rdcTitleCase(s) : s; }
const rdcStatusLabel = (st) => (RDC_STATUS[st] ? RDC_STATUS[st].label : st || '—');
const rdcStatusColor = (st) => (RDC_STATUS[st] ? RDC_STATUS[st].color : 'gray');
const rdcActionColor = (st) => RDC_ACTION_COLOR[st] || 'gray';
const rdcNormCodes = (arr, re) => [...new Set((Array.isArray(arr) ? arr : String(arr || '').split(/[,;\s]+/)).map((x) => String(x || '').trim().toUpperCase()).filter((x) => x && (!re || re.test(x))))];
const rdcDocCodeRe = /^(POP|MAN|RQ)-\d{3}$/;
const rdcRqCodeRe = /^RQ-\d{3}$/;
/* termos de busca (perguntas em linguagem natural: "NCs abertas", "observações", "pendentes"…) */
function rdcSearchAliases(r) {
  const st = (r && r.current && r.current.status) || ''; const map = {
    NC: 'nc ncs nao conforme nao conformidades aberta abertas pendencia grave',
    OBS: 'obs observacao observacoes aberta abertas melhoria',
    NA: 'na nao aplicavel',
    Pendente: 'pendente pendentes aberta abertas',
    'Em análise': 'em analise pendente aberta',
    C: 'c conforme conforme'
  };
  return (map[st] || '') + ' rdc 665';
}

const RDC665 = {
  META: RDC665_META,
  STATUS: RDC_STATUS,
  STATUS_ORDER: RDC_STATUS_ORDER,
  ACTION_STATUS: RDC_ACTION_STATUS,
  EVAL_TYPES: RDC_EVAL_TYPES,
  DEMAND_STATUSES: RDC_DEMAND_STATUSES,

  reqId(number) { return RDC_REQ_PREFIX + String(number).padStart(3, '0'); },
  actId(number) { return RDC_ACT_PREFIX + String(number).padStart(3, '0'); },
  actionCode(number) { return 'PA-665-' + String(number).padStart(3, '0'); },

  /* ---------- seed idempotente ---------- */
  initialCurrent() {
    /* situação atual nasce Pendente: o resultado de out/2023 é apenas baseline histórico */
    return {
      status: 'Pendente', responsible: '', due_date: null,
      evidence: '', observation: '', action_plan: '',
      action_status: '', efficacy_evidence: '', last_evaluation: null
    };
  },
  fromSeed(it, now) {
    const id = this.reqId(it.number);
    return {
      id, number: it.number, chapter: it.chapter || '', chapter_num: it.chapter_num || '', section: it.section || '', article: it.article || '', requirement: it.requirement || '',
      doc_codes: (it.doc_codes || []).slice(), rq_codes: (it.rq_codes || []).slice(),
      baseline: { status: it.baseline_status, occurrence: it.baseline_occurrence || '', evidence: it.baseline_evidence || '', date: it.baseline_date || RDC665_META.baseline_date, doc_codes: (it.doc_codes || []).slice(), rq_codes: (it.rq_codes || []).slice() },
      suggested_action: it.suggested_action || '', suggested_responsible: it.suggested_responsible || '',
      current: this.initialCurrent(it),
      history: [{ id: 'rdc665-hist-seed-' + String(it.number).padStart(3, '0'), at: now, by: null, by_name: 'Sistema', type: 'baseline', from: null, to: it.baseline_status, note: 'Baseline da auditoria de outubro/2023 importada do checklist oficial' }],
      created_at: now, updated_at: now, updated_by: 'Sistema'
    };
  },
  makeAction(r, opts = {}) {
    const u = (typeof Auth !== 'undefined' && Auth.current) ? Auth.current() : null;
    const now = opts.at || nowUTC();
    return {
      id: this.actId(r.number), requirement_id: r.id, requirement_number: r.number,
      origin: opts.origin || r.current.status, occurrence: opts.occurrence != null ? opts.occurrence : '',
      title: rdcClip(r.current.action_plan || r.suggested_action || r.requirement, 180),
      opened_at: now, opened_by: u ? u.id : null, opened_by_name: u ? u.full_name : 'Sistema',
      source: opts.source || 'requisito', origin_cycle_id: opts.cycle_id || null
    };
  },
  ensureActionFor(r, st) {
    const s = st || DB.state; if (!Array.isArray(s.rdc_actions)) s.rdc_actions = [];
    if (!r || !r.current) return null;
    let act = s.rdc_actions.find((a) => a.requirement_id === r.id);
    if (act) return act;
    /* planos atuais existem somente para demandas atuais (NC/OBS); baseline é histórico */
    if (!RDC_DEMAND_STATUSES.includes(r.current.status)) return null;
    act = this.makeAction(r, { origin: r.current.status, occurrence: '', source: 'requisito' });
    s.rdc_actions.push(act); return act;
  },
  ensure(st) {
    const s = st || DB.state; if (!s) return s;
    if (!Array.isArray(s.rdc_requirements)) s.rdc_requirements = [];
    if (!Array.isArray(s.rdc_actions)) s.rdc_actions = [];
    if (!Array.isArray(s.rdc_evaluations)) s.rdc_evaluations = [];
    s.meta = s.meta || {};
    const now = nowUTC(); const byId = new Map();
    s.rdc_requirements.forEach((r) => { if (r && r.id && !byId.has(r.id)) byId.set(r.id, r); });
    const seededNumbers = new Set();
    RDC665_SEED.forEach((it) => {
      seededNumbers.add(it.number);
      const id = this.reqId(it.number); const fresh = this.fromSeed(it, now);
      let r = byId.get(id);
      if (!r) { s.rdc_requirements.push(fresh); byId.set(id, fresh); return; }
      // backfill não destrutivo (nunca sobrescreve situação atual, histórico ou baseline já existentes)
      const fill = (obj, key, val) => { if (obj[key] === undefined || obj[key] === null) obj[key] = val; };
      fill(r, 'number', it.number); fill(r, 'chapter', it.chapter || ''); fill(r, 'chapter_num', it.chapter_num || ''); fill(r, 'section', it.section || ''); fill(r, 'article', it.article || ''); fill(r, 'requirement', it.requirement || '');
      fill(r, 'suggested_action', it.suggested_action || ''); fill(r, 'suggested_responsible', it.suggested_responsible || '');
      if (!r.baseline || typeof r.baseline !== 'object') r.baseline = fresh.baseline;
      else { fill(r.baseline, 'status', it.baseline_status); fill(r.baseline, 'occurrence', it.baseline_occurrence || ''); fill(r.baseline, 'evidence', it.baseline_evidence || ''); fill(r.baseline, 'date', it.baseline_date || RDC665_META.baseline_date); fill(r.baseline, 'doc_codes', (it.doc_codes || []).slice()); fill(r.baseline, 'rq_codes', (it.rq_codes || []).slice()); }
      if (!Array.isArray(r.doc_codes)) r.doc_codes = r.baseline.doc_codes.slice();
      if (!Array.isArray(r.rq_codes)) r.rq_codes = r.baseline.rq_codes.slice();
      if (!r.current || typeof r.current !== 'object') r.current = this.initialCurrent(it);
      else {
        fill(r.current, 'status', 'Pendente');
        fill(r.current, 'responsible', ''); fill(r.current, 'due_date', null); fill(r.current, 'evidence', ''); fill(r.current, 'observation', '');
        fill(r.current, 'action_plan', ''); fill(r.current, 'action_status', ''); fill(r.current, 'efficacy_evidence', ''); fill(r.current, 'last_evaluation', null);
        if (!RDC_STATUS[r.current.status]) r.current.status = 'Pendente';
      }
      if (!Array.isArray(r.history)) r.history = [];
      if (!r.history.length) r.history.push(Object.assign({}, fresh.history[0], { id: 'rdc665-hist-seed-' + String(it.number).padStart(3, '0') }));
      fill(r, 'created_at', now); fill(r, 'updated_at', now); fill(r, 'updated_by', 'Sistema');
    });
    // remove eventuais duplicatas do mesmo id (mantém a versão mais recente) e itens fora do seed com id inválido
    if (s.rdc_requirements.length !== byId.size) {
      const keep = new Map();
      s.rdc_requirements.forEach((r, i) => { if (!r || !r.id) return; const cur = keep.get(r.id); if (!cur || String(r.updated_at || '').localeCompare(String(cur.r.updated_at || '')) >= 0) keep.set(r.id, { r, i }); });
      s.rdc_requirements = s.rdc_requirements.filter((r, i) => r && r.id && keep.get(r.id).i === i);
    }
    /* Migração idempotente do estado legado: itens cuja "situação atual" apenas copiava o baseline
       (sem avaliação, evidência, edição real ou histórico não-baseline) passam a Pendente, e os planos
       seed do baseline (source='seed' / aberto por 'Sistema') são removidos. Nunca toca itens editados. */
    const prev = s.meta.rdc665 || {};
    const meta = Object.assign({}, prev, { seed_version: RDC665_META.seed_version, baseline_date: RDC665_META.baseline_date, baseline_items: RDC665_SEED.length, initialized_at: prev.initialized_at || now, updated_at: now });
    if (prev.reanalysis_version !== RDC665_META.reanalysis_version) {
      const isLegacySeed = (r) => {
        if (!r || !r.current || !r.baseline) return false;
        const c = r.current; const h = Array.isArray(r.history) ? r.history : [];
        if (c.status !== r.baseline.status) return false;
        if (c.last_evaluation) return false;
        if (String(c.evidence || '').trim() || String(c.observation || '').trim() || String(c.efficacy_evidence || '').trim()) return false;
        if (c.due_date) return false;
        if (!h.length || !h.every((x) => x && x.type === 'baseline')) return false;
        if (h.some((x) => x.type === 'reanalise')) return false;
        return true;
      };
      let reanalyzed = 0;
      s.rdc_requirements.forEach((r) => {
        if (!isLegacySeed(r)) return;
        const from = r.baseline.status;
        r.current.status = 'Pendente'; r.current.responsible = ''; r.current.due_date = null;
        r.current.action_plan = ''; r.current.action_status = ''; r.current.efficacy_evidence = '';
        r.current.evidence = ''; r.current.last_evaluation = null;
        r.history.push({ id: uid(), at: now, by: null, by_name: 'Sistema', type: 'reanalise', from, to: 'Pendente', note: RDC665_META.reanalysis_note });
        r.updated_at = now; r.updated_by = 'Sistema';
        reanalyzed++;
      });
      s.rdc_actions = (s.rdc_actions || []).filter((a) => !(a && a.source === 'seed' && a.opened_by_name === 'Sistema'));
      meta.reanalysis_version = RDC665_META.reanalysis_version;
      meta.reanalysis_at = prev.reanalysis_at || now;
      meta.reanalysis_items = (prev.reanalysis_items || 0) + reanalyzed;
    }
    // planos de ação atuais: somente para itens com status atual NC ou OBS (baseline é histórico e não gera planos)
    const actByReq = new Map(); (s.rdc_actions || []).forEach((a) => { if (a && a.requirement_id && !actByReq.has(a.requirement_id)) actByReq.set(a.requirement_id, a); });
    s.rdc_requirements.forEach((r) => {
      if (!r || !r.current || !RDC_DEMAND_STATUSES.includes(r.current.status)) return;
      if (actByReq.has(r.id)) return;
      const act = this.makeAction(r, { origin: r.current.status, occurrence: '', source: 'requisito' });
      s.rdc_actions.push(act); actByReq.set(r.id, act);
    });
    s.meta.rdc665 = meta;
    return s;
  },
  ensureDb() { const s = DB.state; this.ensure(s); return s; },

  /* ---------- consultas ---------- */
  requirements(st) { const s = st || DB.state; return (s.rdc_requirements || []).slice().sort((a, b) => a.number - b.number); },
  req(number, st) { const s = st || DB.state; return (s.rdc_requirements || []).find((r) => r.number === +number) || null; },
  reqById(id, st) { const s = st || DB.state; return (s.rdc_requirements || []).find((r) => r.id === id) || null; },
  actionFor(requirementId, st) { const s = st || DB.state; return (s.rdc_actions || []).find((a) => a.requirement_id === requirementId) || null; },
  actionRows(st) {
    const s = st || DB.state;
    return (s.rdc_actions || []).map((a) => {
      const r = this.reqById(a.requirement_id, s); if (!r) return null;
      const c = r.current; const overdue = !!(c.due_date && c.due_date < todayISO() && !['Concluída', 'Validada'].includes(c.action_status));
      return { action: a, req: r, id: a.id, requirement_id: r.id, number: r.number, code: this.actionCode(r.number), origin: a.origin || r.current.status, occurrence: a.occurrence || '', title: a.title || c.action_plan || r.requirement, requirement: r.requirement, article: r.article, plan: c.action_plan || '', responsible: c.responsible || '', due_date: c.due_date || null, action_status: c.action_status || 'Aberta', efficacy_evidence: c.efficacy_evidence || '', status: c.status, overdue, doc_codes: r.doc_codes || [], rq_codes: r.rq_codes || [] };
    }).filter(Boolean).sort((a, b) => a.number - b.number);
  },
  stats(list) {
    const rows = Array.isArray(list) ? list : this.requirements();
    const c = { C: 0, NC: 0, OBS: 0, NA: 0, Pendente: 0, 'Em análise': 0 }; const b = { C: 0, NC: 0, OBS: 0, NA: 0 }; let changed = 0; let relinked = 0;
    rows.forEach((r) => {
      const st = r.current ? r.current.status : 'Pendente'; if (c[st] === undefined) c[st] = 0; c[st]++; const bs = (r.baseline && r.baseline.status) || 'C'; if (b[bs] !== undefined) b[bs]++;
      if (r.current && r.current.status !== bs) changed++;
      if (r.baseline && ((r.doc_codes || []).join(',') !== (r.baseline.doc_codes || []).join(',') || (r.rq_codes || []).join(',') !== (r.baseline.rq_codes || []).join(','))) relinked++;
    });
    const total = rows.length; const evaluated = c.C + c.NC + c.OBS; const applicable = total - c.NA;
    const bEval = b.C + b.NC + b.OBS;
    return Object.assign({ total, evaluated, applicable, open: c.NC + c.OBS + c.Pendente, pending: c.Pendente + c['Em análise'], changed, relinked, pct: evaluated ? (100 * c.C / evaluated) : null, coveragePct: applicable ? (100 * evaluated / applicable) : null, baseline: Object.assign({ total, pct: bEval ? (100 * b.C / bEval) : null }, b) }, c);
  },
  chapterStats(list) {
    const rows = Array.isArray(list) ? list : this.requirements(); const map = new Map();
    rows.forEach((r) => { const ch = r.chapter || '—'; if (!map.has(ch)) map.set(ch, []); map.get(ch).push(r); });
    return [...map.entries()].map(([chapter, items]) => Object.assign({ chapter, short: rdcChapterShort(chapter), section: '' }, this.stats(items)));
  },
  sectionOptions(list, chapter) {
    const rows = Array.isArray(list) ? list : this.requirements();
    return [...new Set(rows.filter((r) => !chapter || r.chapter === chapter).map((r) => r.section || '—'))];
  },
  responsibleOptions(list) {
    const rows = Array.isArray(list) ? list : this.requirements(); const set = new Set();
    rows.forEach((r) => { if (r.current && r.current.responsible) set.add(r.current.responsible); if (r.suggested_responsible) set.add(r.suggested_responsible); });
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  },
  filter(list, f = {}) {
    const rows = Array.isArray(list) ? list : this.requirements(); const q = normKey(f.q || '').trim(); const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const doc = String(f.doc || '').trim().toUpperCase();
    return rows.filter((r) => {
      const c = r.current || {};
      if (f.chapter && r.chapter !== f.chapter) return false;
      if (f.section && r.section !== f.section) return false;
      if (f.status && c.status !== f.status) return false;
      if (f.responsible) { if (f.responsible === '__none__') { if (c.responsible) return false; } else if ((c.responsible || '') !== f.responsible) return false; }
      if (f.only === 'nc' && c.status !== 'NC') return false;
      if (f.only === 'obs' && c.status !== 'OBS') return false;
      if (f.only === 'na' && c.status !== 'NA') return false;
      if (f.only === 'demand' && !RDC_DEMAND_STATUSES.includes(c.status)) return false;
      if (f.only === 'pend' && !['Pendente', 'Em análise'].includes(c.status)) return false;
      if (f.only === 'open' && !['NC', 'OBS', 'Pendente', 'Em análise'].includes(c.status)) return false;
      if (doc && !(r.doc_codes || []).includes(doc)) return false;
      if (tokens.length) {
        const hay = normKey([r.number, 'item ' + r.number, r.article, r.requirement, r.baseline && r.baseline.occurrence, r.baseline && r.baseline.evidence, c.evidence, c.observation, c.action_plan, c.responsible, r.suggested_action, c.status, rdcStatusLabel(c.status), rdcSearchAliases(r), (r.doc_codes || []).join(' '), (r.rq_codes || []).join(' '), r.chapter, r.section].join(' '));
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  },

  /* ---------- cobertura por documento ---------- */
  activeDocs(st) { const s = st || DB.state; return (s.documents || []).filter((d) => d.status === 'active' && ['POP', 'MAN'].includes(d.doc_type)).sort((a, b) => String(a.code).localeCompare(String(b.code))); },
  docCoverage(code, st) {
    const s = st || DB.state; const cd = String(code || '').toUpperCase(); const all = this.requirements(s); const rows = all.filter((r) => (r.doc_codes || []).includes(cd));
    /* total = itens do checklist (146); linked = itens vinculados a este documento */
    return Object.assign({ code: cd, linked: rows.length, requirements: rows }, this.stats(rows), { total: all.length });
  },
  coverageByDoc(st) {
    const s = st || DB.state; const codes = new Set(); this.activeDocs(s).forEach((d) => codes.add(d.code)); this.requirements(s).forEach((r) => (r.doc_codes || []).forEach((c) => codes.add(c)));
    return [...codes].sort().map((code) => { const cov = this.docCoverage(code, s); const doc = (s.documents || []).find((d) => d.code === code && d.status === 'active') || null; return Object.assign({ doc, title: doc ? doc.title : '—', doc_type: doc ? doc.doc_type : (String(code).split('-')[0]) }, cov); });
  },
  rqTarget(code, st) {
    const s = st || DB.state; const cd = String(code || '').toUpperCase();
    const doc = (s.documents || []).find((d) => d.code === cd && d.status === 'active') || null;
    if (doc) { const tpl = (s.form_templates || []).find((t) => t.document_id === doc.id && t.is_active) || null; return { code: cd, kind: 'doc', doc, template: tpl, routines: [], href: tpl ? '#/registros/rapido/' + tpl.id : '#/documentos/' + doc.id, label: 'Documento ativo ' + cd }; }
    const routines = (s.routines || []).filter((r) => r.is_active !== false && (r.related_rq_codes || []).includes(cd));
    return { code: cd, kind: 'pending', doc: null, template: null, routines, href: routines.length ? '#/agenda' : '#/formularios', label: 'Registro esperado (pendente)' };
  },

  /* ---------- histórico ---------- */
  _actor() { const u = (typeof Auth !== 'undefined' && Auth.current) ? Auth.current() : null; return u ? { id: u.id, name: u.full_name } : { id: null, name: 'Sistema' }; },
  _pushHistory(r, entry) { if (!Array.isArray(r.history)) r.history = []; r.history.push(Object.assign({ id: uid(), at: nowUTC(), by: null, by_name: 'Sistema', type: 'edicao', from: null, to: null, note: '' }, entry)); },
  _snapshot(r) { const c = r.current; return { status: c.status, responsible: c.responsible, due_date: c.due_date, action_plan: rdcClip(c.action_plan, 200), action_status: c.action_status, doc_codes: (r.doc_codes || []).slice(), rq_codes: (r.rq_codes || []).slice() }; },

  /* ---------- edição do requisito (status, responsável, prazo, evidências, plano) ---------- */
  async saveRequirement(id, patch = {}, opts = {}) {
    const canEdit = can('conformidade_rdc', 'E');
    /* quem tem apenas A (Aprovar/Validar — p.ex. Diretoria) pode validar um plano já concluído, sem editar os demais campos */
    const patchKeys = Object.keys(patch || {}).filter((k) => patch[k] !== undefined);
    const validateOnly = !canEdit && can('conformidade_rdc', 'A') && patchKeys.length > 0 && patchKeys.every((k) => ['action_status', 'efficacy_evidence'].includes(k)) && String((patch || {}).action_status || '') === 'Validada';
    if (!canEdit && !validateOnly) require('conformidade_rdc', 'E', 'Editar requisito RDC 665');
    const s = DB.state; this.ensure(s); const r = this.reqById(id, s); if (!r) throw new AppError('Requisito RDC 665 não encontrado.', 404);
    const cur = r.current; const next = Object.assign({}, cur);
    const str = (v) => String(v ?? '').trim();
    if (patch.status !== undefined) next.status = str(patch.status);
    if (!RDC_STATUS[next.status]) throw new AppError('Status inválido: use C, NC, OBS, NA, Pendente ou Em análise.', 400);
    ['responsible', 'action_plan', 'action_status', 'efficacy_evidence', 'evidence', 'observation'].forEach((k) => { if (patch[k] !== undefined) next[k] = str(patch[k]); });
    if (patch.due_date !== undefined) { const d = str(patch.due_date); if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new AppError('Prazo inválido (use AAAA-MM-DD).', 400); next.due_date = d || null; }
    if (next.action_status && !RDC_ACTION_STATUS.includes(next.action_status)) throw new AppError('Status de tratamento inválido (Aberta, Em andamento, Concluída ou Validada).', 400);
    if (RDC_DEMAND_STATUSES.includes(next.status)) {
      if (!next.responsible) throw new AppError(`Para status "${rdcStatusLabel(next.status)}" é obrigatório informar o responsável.`, 400);
      if (!next.action_plan) throw new AppError(`Para status "${rdcStatusLabel(next.status)}" é obrigatório informar o plano de ação.`, 400);
      if (!next.action_status) next.action_status = 'Aberta';
    }
    if (next.action_status !== cur.action_status) {
      if (['Concluída', 'Validada'].includes(next.action_status) && !next.efficacy_evidence) throw new AppError(`Informe a evidência de eficácia antes de marcar o plano como "${next.action_status}".`, 400);
      if (next.action_status === 'Validada' && cur.action_status !== 'Validada') require('conformidade_rdc', 'A', 'Validar plano de ação (eficácia)');
    }
    const before = this._snapshot(r); const act = this._actor(); const now = nowUTC();
    const note = opts.note ? String(opts.note).trim() : (patch.note ? String(patch.note).trim() : '');
    return await DB.tx(async () => {
      if (next.status !== cur.status) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'status', from: cur.status, to: next.status, note: note || 'Status atual atualizado' });
      if (next.responsible !== cur.responsible || (next.due_date || null) !== (cur.due_date || null)) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'prazo', from: `${cur.responsible || '—'} · ${cur.due_date || 'sem prazo'}`, to: `${next.responsible || '—'} · ${next.due_date || 'sem prazo'}`, note: note || 'Responsável e/ou prazo atualizados' });
      if (next.action_plan !== (cur.action_plan || '')) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'plano', from: rdcClip(cur.action_plan, 160), to: rdcClip(next.action_plan, 160), note: note || 'Plano de ação atualizado' });
      if (next.action_status !== (cur.action_status || '')) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'tratamento', from: cur.action_status || '—', to: next.action_status, note: note || 'Status de tratamento do plano atualizado' });
      if (next.efficacy_evidence !== (cur.efficacy_evidence || '')) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'eficacia', from: null, to: next.action_status || null, note: note || 'Evidência de eficácia registrada/atualizada' });
      if (next.evidence !== (cur.evidence || '')) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'evidencia', from: null, to: null, note: note || 'Evidência atual atualizada' });
      if (next.observation !== (cur.observation || '')) this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'observacao', from: null, to: null, note: note || 'Observação atualizada' });
      r.current = next; r.updated_at = now; r.updated_by = act.name;
      this.ensureActionFor(r, s);
      const changed = JSON.stringify(before) !== JSON.stringify(this._snapshot(r));
      if (changed || note) audit('update', 'rdc_requirements', r.id, before, this._snapshot(r), note || `Item ${r.number}: situação atual atualizada`);
      return r;
    });
  },

  async setLinks(id, links = {}, opts = {}) {
    require('conformidade_rdc', 'E', 'Editar vínculos do requisito RDC 665');
    const s = DB.state; this.ensure(s); const r = this.reqById(id, s); if (!r) throw new AppError('Requisito RDC 665 não encontrado.', 404);
    const nextDocs = links.doc_codes !== undefined ? rdcNormCodes(links.doc_codes, /^(POP|MAN|RQ)-\d{3}$/) : (r.doc_codes || []).slice();
    const nextRqs = links.rq_codes !== undefined ? rdcNormCodes(links.rq_codes, rdcRqCodeRe) : (r.rq_codes || []).slice();
    if (links.doc_codes !== undefined) { const raw = (Array.isArray(links.doc_codes) ? links.doc_codes : String(links.doc_codes || '').split(/[,;\s]+/)).map((x) => String(x || '').trim().toUpperCase()).filter(Boolean); const bad = raw.filter((x) => !rdcDocCodeRe.test(x)); if (bad.length) throw new AppError('Código de documento inválido: ' + bad.join(', ') + ' (use POP-000, MAN-000 ou RQ-000).', 400); }
    if (links.rq_codes !== undefined) { const raw = (Array.isArray(links.rq_codes) ? links.rq_codes : String(links.rq_codes || '').split(/[,;\s]+/)).map((x) => String(x || '').trim().toUpperCase()).filter(Boolean); const bad = raw.filter((x) => !rdcRqCodeRe.test(x)); if (bad.length) throw new AppError('Código de RQ inválido: ' + bad.join(', ') + ' (use RQ-000).', 400); }
    const oldDocs = (r.doc_codes || []).slice(), oldRqs = (r.rq_codes || []).slice();
    const added = [...nextDocs.filter((c) => !oldDocs.includes(c)), ...nextRqs.filter((c) => !oldRqs.includes(c))];
    const removed = [...oldDocs.filter((c) => !nextDocs.includes(c)), ...oldRqs.filter((c) => !nextRqs.includes(c))];
    if (!added.length && !removed.length) return r;
    const act = this._actor(); const now = nowUTC(); const note = opts.note ? String(opts.note).trim() : '';
    const before = { doc_codes: oldDocs, rq_codes: oldRqs };
    return await DB.tx(async () => {
      r.doc_codes = nextDocs; r.rq_codes = nextRqs; r.updated_at = now; r.updated_by = act.name;
      const parts = []; if (added.length) parts.push('adicionado(s) ' + added.join(', ')); if (removed.length) parts.push('removido(s) ' + removed.join(', '));
      this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'vinculo', from: [...oldDocs, ...oldRqs].join(', ') || '—', to: [...nextDocs, ...nextRqs].join(', ') || '—', note: (note ? note + ' — ' : '') + 'Vínculo(s): ' + parts.join('; ') });
      audit('update', 'rdc_requirements', r.id, before, { doc_codes: nextDocs, rq_codes: nextRqs }, `Item ${r.number}: vínculos atualizados (${parts.join('; ')})${note ? ' — ' + note : ''}`);
      return r;
    });
  },
  async setActionStatus(requirementId, actionStatus, opts = {}) { return this.saveRequirement(requirementId, { action_status: actionStatus }, Object.assign({ note: 'Status de tratamento do plano: ' + actionStatus }, opts)); },

  /* ---------- avaliações internas / reauditorias ---------- */
  evalCounts(ev) { const c = { C: 0, NC: 0, OBS: 0, NA: 0, Pendente: 0, 'Em análise': 0 }; ((ev && ev.results) || []).forEach((x) => { if (c[x.result] === undefined) c[x.result] = 0; c[x.result]++; }); return c; },
  async createEvaluation(input = {}, opts = {}) {
    require('conformidade_rdc', 'C', 'Registrar avaliação interna RDC 665');
    const apply = !!opts.apply; if (apply) require('conformidade_rdc', 'E', 'Aplicar resultados da avaliação');
    const s = DB.state; this.ensure(s); const u = Auth.current();
    const date = String(input.date || todayISO()).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('Data da avaliação inválida (use AAAA-MM-DD).', 400);
    const title = String(input.title || '').trim() || ('Avaliação RDC 665 — ' + fmtDate(date));
    const type = RDC_EVAL_TYPES.includes(input.type) ? input.type : RDC_EVAL_TYPES[0];
    const provided = new Map();
    const raw = Array.isArray(input.results) ? input.results : (input.results && typeof input.results === 'object' ? Object.entries(input.results).map(([number, result]) => ({ number, result })) : []);
    raw.forEach((x) => { if (!x) return; const n = +x.number; if (!Number.isFinite(n)) return; const result = x.result !== undefined && x.result !== null && x.result !== '' ? String(x.result) : null; if (result !== null && !RDC_STATUS[result]) throw new AppError(`Resultado inválido para o item ${n}: ${result}.`, 400); provided.set(n, { result, note: String(x.note || '').trim() }); });
    const results = this.requirements(s).map((r) => { const p = provided.get(r.number); const result = p && p.result ? p.result : r.current.status; if (!RDC_STATUS[result]) throw new AppError(`Status atual inválido no item ${r.number}.`, 400); return { number: r.number, result, note: p ? p.note : '' }; });
    return await DB.tx(async () => {
      const ev = { id: uid(), code: 'AV-RDC-' + date.slice(0, 4) + '-' + seq('rdc_eval', 3), date, title, type, auditor: String(input.auditor || (u ? u.full_name : '') || '').trim(), notes: String(input.notes || '').trim(), results, status: 'Registrada', applied_at: null, applied_by: null, applied_by_name: null, created_at: nowUTC(), created_by: u ? u.id : null, created_by_name: u ? u.full_name : 'Sistema' };
      s.rdc_evaluations.push(ev);
      audit('create', 'rdc_evaluations', ev.id, null, { code: ev.code, date: ev.date, title: ev.title, type: ev.type, counts: this.evalCounts(ev) }, 'Avaliação interna RDC 665 registrada');
      if (apply) this._applyEvaluation(ev, { reason: opts.reason || ('Resultados de ' + ev.code + ' aplicados na criação') });
      return ev;
    });
  },
  _applyEvaluation(ev, opts = {}) {
    const s = DB.state; this.ensure(s); const act = this._actor(); const now = nowUTC(); const changes = [];
    /* Pré-validação (antes de qualquer mutação): resultado NC/OBS exige responsável e plano de ação
       informados na situação atual (Pendente/Em análise não exigem; sugestões do seed não são promovidas
       automaticamente a plano atual). */
    const missing = [];
    (ev.results || []).forEach((res) => {
      if (!RDC_DEMAND_STATUSES.includes(res.result)) return; const r = this.req(res.number, s); if (!r) return; const c = r.current;
      const hasResp = !!String(c.responsible || '').trim();
      const hasPlan = !!String(c.action_plan || '').trim();
      if (!hasResp || !hasPlan) missing.push({ number: r.number, resp: !hasResp, plan: !hasPlan });
    });
    if (missing.length) {
      const detail = missing.slice(0, 8).map((x) => '#' + x.number + ' (' + [x.resp ? 'responsável' : '', x.plan ? 'plano de ação' : ''].filter(Boolean).join(' e ') + ')').join(', ') + (missing.length > 8 ? '…' : '');
      throw new AppError(`Não é possível aplicar a avaliação: ${missing.length} item(ns) com resultado NC/OBS estão sem responsável e/ou plano de ação — ${detail}. Abra esses itens no checklist, informe responsável e plano de ação e aplique novamente. Nada foi alterado.`, 400);
    }
    (ev.results || []).forEach((res) => {
      const r = this.req(res.number, s); if (!r) return; const prev = r.current.status;
      r.current.last_evaluation = { code: ev.code, date: ev.date, result: res.result, at: now };
      if (res.result !== prev) {
        r.current.status = res.result; changes.push({ number: r.number, from: prev, to: res.result });
        this._pushHistory(r, { at: now, by: act.id, by_name: act.name, type: 'avaliacao', from: prev, to: res.result, note: `${ev.code} — ${ev.title}${res.note ? ': ' + res.note : ''}` });
        r.updated_at = now; r.updated_by = act.name;
      }
      if (RDC_DEMAND_STATUSES.includes(r.current.status)) {
        if (!r.current.action_status) r.current.action_status = 'Aberta';
        this.ensureActionFor(r, s);
      }
    });
    ev.status = 'Aplicada'; ev.applied_at = now; ev.applied_by = act.id; ev.applied_by_name = act.name;
    audit('update', 'rdc_evaluations', ev.id, { status: 'Registrada' }, { status: 'Aplicada', changed: changes.length, changes: changes.slice(0, 40) }, opts.reason || `Resultados de ${ev.code} aplicados ao status atual (${changes.length} alteração(ões))`);
    return { changed: changes.length, changes };
  },
  async applyEvaluation(evalId, opts = {}) {
    require('conformidade_rdc', 'E', 'Aplicar resultados da avaliação');
    const s = DB.state; this.ensure(s); const ev = (s.rdc_evaluations || []).find((e) => e.id === evalId); if (!ev) throw new AppError('Avaliação não encontrada.', 404);
    if (ev.status === 'Aplicada') throw new AppError(`A avaliação ${ev.code} já foi aplicada ao status atual.`, 409);
    return await DB.tx(async () => { const res = this._applyEvaluation(ev, opts); return Object.assign({ evaluation: ev }, res); });
  },

  /* ---------- exportação ---------- */
  csv(rows) {
    const list = Array.isArray(rows) ? rows : this.requirements();
    const clean = (v) => String(v ?? '').replace(/[\r\n;]+/g, ' ').replace(/\s+/g, ' ').trim();
    const head = ['Nº', 'Capítulo', 'Seção', 'Artigo', 'Requisito', 'Status atual', 'Status baseline (histórico)', 'Ocorrência/NC baseline (histórico)', 'Evidência 2023 (baseline)', 'Responsável atual', 'Prazo', 'Evidência atual', 'Observação', 'Plano de ação', 'Status do tratamento', 'Evidência de eficácia', 'Documentos vinculados', 'RQs vinculados', 'Última avaliação', 'Atualizado em', 'Atualizado por'];
    const lines = list.map((r) => { const c = r.current || {}; const b = r.baseline || {}; const le = c.last_evaluation ? `${c.last_evaluation.code} (${fmtDate(c.last_evaluation.date)}): ${c.last_evaluation.result}` : ''; return [r.number, rdcChapterShort(r.chapter), rdcSectionShort(r.section), r.article, r.requirement, rdcStatusLabel(c.status) + ' (' + c.status + ')', rdcStatusLabel(b.status) + ' (' + b.status + ')', b.occurrence || '', b.evidence || '', c.responsible || '', c.due_date || '', c.evidence || '', c.observation || '', c.action_plan || '', c.action_status || '', c.efficacy_evidence || '', (r.doc_codes || []).join(', '), (r.rq_codes || []).join(', '), le, r.updated_at ? spDateTime(r.updated_at) : '', r.updated_by || ''].map(clean).join(';'); });
    return [head.join(';')].concat(lines).join('\r\n');
  },
  pdfBuffer(opts = {}) {
    const s = DB.state; this.ensure(s); const all = this.requirements(s); const list = Array.isArray(opts.list) ? opts.list : all; const st = this.stats(all); const sub = this.stats(list);
    const d = new PDFDoc({ orientation: 'landscape', title: 'Conformidade RDC 665/2022 — Checklist de Auditoria', footerLeft: 'Moderat Confecções Ltda. · AFE ' + COMPANY.afe + ' · RDC 665/2022', header: pdfHeader('Conformidade RDC 665/2022 — Checklist de Auditoria', `Emissão ${spDateTime(nowUTC())} · ${COMPANY.name} · AFE ${COMPANY.afe}`, null) });
    d.heading('Resumo executivo');
    d.table([{ label: 'Total de requisitos', w: 1 }, { label: 'Conformes', w: 1 }, { label: 'Não conformes', w: 1 }, { label: 'Observações', w: 1 }, { label: 'Não aplicáveis', w: 1 }, { label: 'Pendentes / Em análise', w: 1.1 }, { label: '% Conformidade', w: 1 }], [[String(st.total), String(st.C), String(st.NC), String(st.OBS), String(st.NA), String(st.Pendente + st['Em análise']), st.pct == null ? '—' : fmtPct(st.pct)]], { size: 8 });
    d.text(`Critério: % Conformidade atual = Conformes / (Conformes + Não conformes + Observações) entre os itens já avaliados na situação atual (C/NC/OBS). ${st.evaluated ? '' : 'Situação atual ainda NÃO AVALIADA: nenhum item foi reavaliado com evidência; todos permanecem Pendentes. '}Baseline histórico da auditoria de outubro/2023 (${fmtDate(RDC665_META.baseline_date)}), preservado apenas como referência — NÃO representa conformidade atual: ${st.baseline.C} C · ${st.baseline.NC} NC · ${st.baseline.OBS} OBS · ${st.baseline.NA} NA — ${st.baseline.pct == null ? '—' : fmtPct(st.baseline.pct)}. Situação atual: ${st.C} C · ${st.NC} NC · ${st.OBS} OBS · ${st.NA} NA · ${st.Pendente} Pendente(s) · ${st['Em análise']} em análise.`, { size: 8 });
    if (opts.filterNote) d.text('Filtro aplicado nesta exportação: ' + opts.filterNote + ' — ' + list.length + ' de ' + all.length + ' itens.', { size: 8, bold: true });
    d.heading('Conformidade por capítulo');
    d.table([{ label: 'Capítulo', w: 3 }, { label: 'Itens', w: 0.7, align: 'center' }, { label: 'C', w: 0.6, align: 'center' }, { label: 'NC', w: 0.6, align: 'center' }, { label: 'OBS', w: 0.6, align: 'center' }, { label: 'NA', w: 0.6, align: 'center' }, { label: 'Pend./Análise', w: 0.9, align: 'center' }, { label: '% Conformidade', w: 1, align: 'center' }], this.chapterStats(all).map((c) => [c.short, String(c.total), String(c.C), String(c.NC), String(c.OBS), String(c.NA), String(c.Pendente + c['Em análise']), c.pct == null ? '—' : fmtPct(c.pct)]), { size: 7.5, zebra: true });
    d.heading(`Requisitos RDC 665/2022 (${list.length} itens)`);
    d.table([{ label: 'Nº', w: 0.45, align: 'center' }, { label: 'Artigo', w: 0.75 }, { label: 'Capítulo / Seção', w: 1.6 }, { label: 'Requisito', w: 3.7 }, { label: 'Status atual', w: 1.05 }, { label: 'Baseline', w: 0.9 }, { label: 'Responsável / prazo', w: 1.35 }, { label: 'Evidências atuais', w: 1.7 }, { label: 'Vínculos', w: 1.05 }], list.map((r) => { const c = r.current || {}; const b = r.baseline || {}; return [String(r.number), r.article, rdcChapterShort(r.chapter) + '\n' + rdcSectionShort(r.section), r.requirement, rdcStatusLabel(c.status), (b.status || '') + (b.occurrence ? ' · ' + b.occurrence : ''), (c.responsible || '—') + (c.due_date ? '\nPrazo: ' + fmtDate(c.due_date) : ''), c.evidence || (b.evidence ? 'Evidência 2023 (baseline): ' + rdcClip(b.evidence, 220) : '—'), [(r.doc_codes || []).join(', '), (r.rq_codes || []).join(', ')].filter(Boolean).join('\n') || '—']; }), { size: 6.6, zebra: true });
    const demand = list.filter((r) => r.current && RDC_DEMAND_STATUSES.includes(r.current.status));
    if (demand.length) {
      d.heading(`Planos de ação atuais — NC / OBS (${demand.length} itens)`);
      d.table([{ label: 'Plano', w: 0.9 }, { label: 'Nº', w: 0.4, align: 'center' }, { label: 'Status atual', w: 0.8 }, { label: 'Plano de ação', w: 3.4 }, { label: 'Responsável / prazo', w: 1.2 }, { label: 'Tratamento', w: 0.85 }, { label: 'Evidência de eficácia', w: 2.1 }], demand.map((r) => { const c = r.current || {}; return [this.actionCode(r.number), String(r.number), rdcStatusLabel(c.status), c.action_plan || '—', (c.responsible || '—') + (c.due_date ? '\nPrazo: ' + fmtDate(c.due_date) : ''), c.action_status || 'Aberta', c.efficacy_evidence || '—']; }), { size: 6.8, zebra: true });
    } else {
      d.text('Planos de ação atuais: nenhum item com status atual NC ou OBS. O baseline de outubro/2023 é histórico e não gera planos de ação atuais.', { size: 8 });
    }
    const evs = (s.rdc_evaluations || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (evs.length) {
      d.heading('Avaliações internas / reavaliações registradas');
      d.table([{ label: 'Código', w: 1 }, { label: 'Data', w: 0.8, align: 'center' }, { label: 'Título / tipo', w: 2.8 }, { label: 'Auditor', w: 1.4 }, { label: 'C', w: 0.45, align: 'center' }, { label: 'NC', w: 0.45, align: 'center' }, { label: 'OBS', w: 0.5, align: 'center' }, { label: 'NA', w: 0.45, align: 'center' }, { label: 'Situação', w: 1.2 }], evs.map((e) => { const c = this.evalCounts(e); return [e.code, fmtDate(e.date), e.title + ' · ' + e.type, e.auditor || '—', String(c.C), String(c.NC), String(c.OBS), String(c.NA), e.status === 'Aplicada' ? 'Aplicada em ' + (e.applied_at ? fmtDate(e.applied_at) : '') : 'Registrada (não aplicada)']; }), { size: 7, zebra: true });
    }
    d.text('Legenda de status: C = Conforme · NC = Não conforme · OBS = Observação · NA = Não aplicável · Pendente = ainda não reavaliado na situação atual (não exige plano de ação) · Em análise. Baseline = resultado HISTÓRICO da auditoria de outubro/2023, preservado sem alterações e que NÃO representa a situação atual; a coluna "Status atual" reflete somente avaliações/evidências registradas no SGQ (itens nascem Pendentes; a avaliação é do RT/auditor).', { size: 7, color: [0.35, 0.35, 0.4] });
    d.signatures([{ name: COMPANY.rt.name, role: 'Responsável Técnico', registry: COMPANY.rt.registry, when: 'Emitido em ' + spDateTime(nowUTC()) }]);
    return d.build();
  },
  exportPDF(list, opts = {}) {
    require('conformidade_rdc', 'R', 'Exportar checklist RDC 665 em PDF');
    const buf = this.pdfBuffer(Object.assign({}, opts, { list: Array.isArray(list) ? list : undefined }));
    const name = 'Conformidade_RDC665_' + todayISO() + (opts.suffix ? '_' + sanitizeFileName(opts.suffix) : '') + '.pdf';
    savePDF(buf, name); return name;
  },
  exportCSV(list, opts = {}) {
    require('conformidade_rdc', 'R', 'Exportar checklist RDC 665 em CSV');
    const name = 'conformidade_rdc665_' + todayISO() + (opts.suffix ? '_' + sanitizeFileName(opts.suffix) : '') + '.csv';
    downloadBlob(new Blob(['\ufeff' + this.csv(list)], { type: 'text/csv;charset=utf-8' }), name); audit('export', 'rdc_requirements', null, null, { file: name, items: (Array.isArray(list) ? list : this.requirements()).length }, 'Exportação CSV da conformidade RDC 665'); return name;
  },
  buildDocCoverageReport(opts = {}) { // usado pelo Dossiê de Inspeção (arquivos PDF + CSV)
    const list = this.requirements();
    return { pdf: this.pdfBuffer({ list, filterNote: opts.filterNote || '' }), csv: '\ufeff' + this.csv(list) };
  }
};
