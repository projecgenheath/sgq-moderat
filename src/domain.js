/* ============================================================
   REGRAS DE NEGÓCIO DOS MÓDULOS — motor de recorrência da agenda
   (RF-008, RN-004), equipamentos multi-manutenção (RN-005, RN-006),
   documentos (RN-002, RN-003), KPIs automáticos, NC/CAPA (RN-011),
   tecnovigilância (RN-012), FMEA (RN-013) e formulários (RN-007).
   ============================================================ */

/* ---------- Agenda de rotinas (RF-008) ---------- */
function occurrences(routine, fromDate, limitDate) {
  const out = []; const anchor = toDate(routine.start_at || fromDate); const from = toDate(fromDate); const to = toDate(limitDate);
  const add = (d) => { const iso = isoOf(d); if (iso >= fromDate && iso <= limitDate && iso >= isoOf(anchor)) out.push(iso); };
  const f = routine.frequency_type; const step = routine.interval_days || 1;
  if (f === 'daily_business' || f === 'daily') { let d = new Date(Math.max(anchor, new Date(from.getFullYear(), from.getMonth(), from.getDate() - 1))); let n = 0; while (d <= to && n++ < 400) { if (f === 'daily' || isBusinessDay(isoOf(d))) add(d); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); } }
  else if (f === 'interval_days' || f === 'weekly' || f === 'biweekly') { let d = new Date(anchor); let n = 0; while (d <= to && n++ < 400) { if (d >= from) add(d); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + step); } }
  else { const months = f === 'monthly' ? 1 : f === 'bimonthly' ? 2 : f === 'quarterly' ? 3 : f === 'semiannual' ? 6 : 12; let k = 0; let iso = isoOf(anchor); while (iso <= limitDate && k++ < 400) { if (iso >= fromDate) { if (!out.includes(iso)) out.push(iso); } iso = addMonths(anchor, k * months); } }
  return out.sort();
}
function materializeRoutines(s, horizonDays) {
  const today = todayISO(); const limit = addDays(today, horizonDays || S().horizon_days || 90); let created = 0;
  s.routines.filter((r) => r.is_active).forEach((r) => { const dates = occurrences(r, today, limit); dates.forEach((d) => { if (!s.routine_executions.some((e) => e.routine_id === r.id && e.due_date === d)) { s.routine_executions.push({ id: uid(), routine_id: r.id, due_date: d, completed_at: null, executed_by: null, status: 'pending', result: null, form_submission_id: null, evidence_attachment_id: null, evidence_required: false, notes: '', source_version_id: r.source_version_id, reminded: false, created_at: nowUTC() }); created++; } }); });
  let alerted = 0;
  s.routine_executions.filter((e) => e.status === 'pending' && e.due_date < today).forEach((e) => { e.status = 'overdue'; alerted++; const r = by(s.routines, e.routine_id); notify(usersWithRole('RT', 'GQ', 'LIDER').map((u) => u.id), 'Rotina atrasada', `${r ? r.title : 'Rotina'} (vencia ${fmtDate(e.due_date)}) está atrasada.`, { link: '#/agenda', severity: 'warn' }); });
  s.routine_executions.filter((e) => e.status === 'pending' && !e.reminded && daysBetween(today, e.due_date) <= 3 && daysBetween(today, e.due_date) >= 0).forEach((e) => { e.reminded = true; const r = by(s.routines, e.routine_id); notify(usersWithRole('RT', 'GQ', 'LIDER').map((u) => u.id), 'Rotina vence em breve', `${r ? r.title : 'Rotina'} vence em ${fmtDate(e.due_date)}.`, { link: '#/agenda', severity: 'info' }); });
  return { created, alerted };
}
const routineOf = (exec) => by(DB.state.routines, exec.routine_id);
const popOfRoutine = (r) => { const v = r && r.source_version_id ? by(DB.state.document_versions, r.source_version_id) : null; return v ? { version: v, doc: by(DB.state.documents, v.document_id) } : null; };
/* ---------- Execução de rotinas: resultado, evidência OPCIONAL e assinatura (v2.6.1) ---------- */
const ROUTINE_RESULT = {
  done: { label: 'Concluída', color: 'green', icon: '✅' },
  partial: { label: 'Concluída parcialmente', color: 'amber', icon: '🟡' },
  not_done: { label: 'Não concluída', color: 'red', icon: '⛔' },
  skipped: { label: 'Ignorada / não aplicável', color: 'gray', icon: '⏭️' }
};
function routineResultOf(exec) {
  if (!exec) return null;
  if (exec.result && ROUTINE_RESULT[exec.result]) return exec.result;
  if (exec.status === 'done') return 'done';
  if (exec.status === 'skipped') return 'skipped';
  if (exec.status === 'not_done') return 'not_done';
  return null;
}
function routineResultBadge(exec) {
  if (!exec) return '';
  if (exec.status === 'pending' || exec.status === 'overdue') return badge(STATUS_LABEL[exec.status], STATUS_COLOR[exec.status]);
  const res = routineResultOf(exec); const meta = ROUTINE_RESULT[res];
  if (!meta) return badge(STATUS_LABEL[exec.status] || exec.status, STATUS_COLOR[exec.status] || 'gray');
  return badge(meta.label, meta.color, `title="${escAttr(String(exec.notes || exec.result_reason || '').slice(0, 160))}"`);
}
/* Evidência NÃO é obrigatória: o responsável decide se indexa registro/evidência (Sim/Não).
   Texto do resultado: done = Concluída; partial = Concluída parcialmente; not_done = Não concluída
   (motivo obrigatório); skipped = Ignorada / não aplicável (justificativa obrigatória, sem assinatura). */
async function skipExecution(exec, why) {
  if (!exec || !exec.id) throw new AppError('Ocorrência de rotina não informada.');
  require('agenda', 'C', 'Ignorar ocorrência de rotina');
  const u = Auth.current(); if (!u) throw new AppError('Sessão encerrada.', 401);
  const reason = String(why == null ? '' : why).trim();
  if (reason.length < 5) throw new AppError('Informe a justificativa para ignorar/não aplicar a rotina (mínimo 5 caracteres).', 422);
  return DB.tx(() => {
    const st = DB.state; const e = by(st.routine_executions, exec.id) || exec; const r = by(st.routines, e.routine_id);
    if (!r) throw new AppError('Rotina não encontrada.');
    if (!['pending', 'overdue'].includes(e.status)) throw new AppError('Esta ocorrência já foi registrada (' + ((ROUTINE_RESULT[routineResultOf(e)] || {}).label || e.status) + ') e não pode ser alterada.', 409);
    const before = { status: e.status, result: e.result || null }; const now = nowUTC();
    e.status = 'skipped'; e.result = 'skipped'; e.result_reason = reason; e.notes = reason; e.executed_by = u.id; e.recorded_at = now; e.reported_at = now; e.reported_date = todayISO(); e.completed_at = null; e.completed_date = null; e.signature_id = null; e.evidence_attachment_id = null; e.evidence_indexed = false; e.evidence_required = false;
    audit('status', 'routine_executions', e.id, before, { status: 'skipped', result: 'skipped', reason }, `Ocorrência ignorada/não aplicável (${r.title}): ${reason.slice(0, 300)}`);
    return e;
  });
}
async function completeExecution(exec, payload = {}) {
  if (!exec || !exec.id) throw new AppError('Ocorrência de rotina não informada.');
  const result = payload.result || 'done';
  if (!ROUTINE_RESULT[result]) throw new AppError('Resultado da execução inválido (use Concluída, Concluída parcialmente, Não concluída ou Ignorada/não aplicável).', 400);
  if (result === 'skipped') return skipExecution(exec, payload.reason || payload.notes || '');
  require('agenda', 'C', 'Registrar resultado de rotina');
  const u = Auth.current(); if (!u) throw new AppError('Sessão encerrada.', 401);
  const notes = String(payload.notes == null ? '' : payload.notes).trim();
  const reason = result === 'not_done' ? String(payload.reason == null || payload.reason === '' ? notes : payload.reason).trim() : result === 'partial' ? (String(payload.reason == null ? '' : payload.reason).trim() || notes) : '';
  if (result === 'not_done' && reason.length < 3) throw new AppError('Informe o motivo da não conclusão (obrigatório, mínimo 3 caracteres).', 422);
  const indexRaw = payload.index_evidence;
  const indexRequested = indexRaw === true || indexRaw === 'sim' || indexRaw === 'Sim';
  const evIn = payload.evidence && payload.evidence.file_id ? payload.evidence : null;
  if (indexRequested && !evIn) throw new AppError('Você escolheu indexar registro/evidência: anexe o arquivo (PDF ou foto) ou responda "Não".', 422);
  const ev = evIn && indexRaw !== false && indexRaw !== 'nao' && indexRaw !== 'não' ? { file_id: String(evIn.file_id), name: String(evIn.name || 'evidência'), size: +evIn.size || 0, type: String(evIn.type || 'file') } : null;
  const sig = payload.signature_id ? by(DB.state.electronic_signatures, payload.signature_id) : null;
  if (!sig || sig.target_entity !== 'routine_executions' || sig.target_id !== exec.id) throw new AppError('Assinatura eletrônica obrigatória para registrar o resultado da rotina.', 422);
  if (sig.user_id && sig.user_id !== u.id) throw new AppError('A assinatura deve ser do usuário autenticado que está registrando a execução.', 422);
  return DB.tx(() => {
    const st = DB.state; const e = by(st.routine_executions, exec.id) || exec; const r = by(st.routines, e.routine_id);
    if (!r) throw new AppError('Rotina não encontrada.');
    if (!['pending', 'overdue'].includes(e.status)) throw new AppError('Esta ocorrência já foi registrada (' + ((ROUTINE_RESULT[routineResultOf(e)] || {}).label || e.status) + ') e não pode ser alterada.', 409);
    const before = { status: e.status, result: e.result || null }; const now = nowUTC(); const label = ROUTINE_RESULT[result].label;
    e.result = result; e.status = result === 'not_done' ? 'not_done' : 'done'; e.completed_at = now; e.completed_date = todayISO(); e.recorded_at = now; e.reported_at = now; e.reported_date = todayISO(); e.executed_by = u.id; e.signature_id = sig.id;
    e.notes = result === 'not_done' ? reason : notes; e.result_reason = result === 'not_done' ? reason : (result === 'partial' ? reason : ''); e.pending_reason = result === 'partial' ? reason : '';
    e.evidence_required = false; e.evidence_indexed = !!ev; e.evidence_attachment_id = ev ? ev.file_id : null; e.evidence_name = ev ? ev.name : null;
    const subId = payload.form_submission_id || e.form_submission_id || null;
    if (subId) { e.form_submission_id = e.form_submission_id || subId; const sub = by(st.form_submissions, subId); if (sub && sub.routine_execution_id == null) sub.routine_execution_id = e.id; }
    if (ev) {
      const already = st.attachments.some((a) => a.entity === 'routine_executions' && a.entity_id === e.id && a.file_id === ev.file_id);
      if (!already) st.attachments.push({ id: uid(), entity: 'routine_executions', entity_id: e.id, file_id: ev.file_id, name: ev.name, type: ev.type, size: ev.size, uploaded_by: u.id, created_at: now, signature_id: sig.id, kind: 'routine_evidence', routine_id: r.id, routine_title: r.title, rq_codes: (r.related_rq_codes || []).slice(), form_submission_id: subId || null, result });
      e.evidence_attachment_id = ev.file_id;
    }
    audit('submit', 'routine_executions', e.id, before, { status: e.status, result, evidence: ev ? ev.name : null, evidence_indexed: !!ev, signature_id: sig.id, notes: (e.notes || '').slice(0, 300) }, `Rotina "${r.title}" — ${label}${ev ? ' com evidência indexada' : ' sem anexo (evidência dispensada pelo responsável)'}${result === 'not_done' ? ' · Motivo: ' + reason.slice(0, 200) : ''}`);
    audit('esign', 'routine_executions', e.id, null, { hash: sig.content_sha256, result, signature_id: sig.id }, `Assinatura do responsável — ${label}`);
    if (result === 'not_done') notify(usersWithRole('RT', 'GQ').map((x) => x.id), 'Rotina não concluída', `${r.title} (vencimento ${fmtDate(e.due_date)}): ${reason.slice(0, 180)}`, { link: '#/agenda', severity: 'warn' });
    return e;
  });
}

/* ---------- Documentos (RF-004 a RF-007, RN-002, RN-003) ---------- */
const versionsOf = (doc) => DB.state.document_versions.filter((v) => v.document_id === doc.id).sort((a, b) => b.revision_code.localeCompare(a.revision_code));
const daysToExpire = (v) => (v.expiry_date ? daysBetween(todayISO(), v.expiry_date) : null);
function documentStatus(doc) { if (doc.status === 'archived') return 'archived'; const v = activeVersionOf(doc); if (!v) return 'draft'; const d = daysToExpire(v); if (d != null && d < 0) return 'overdue'; return 'active'; }
function documentAlerts() { const out = []; const days = S().doc_alert_days || [60, 30, 15]; DB.state.documents.filter((d) => d.status === 'active').forEach((d) => { const v = activeVersionOf(d); if (!v || !v.expiry_date) return; const left = daysToExpire(v); if (left != null && left <= 0) out.push({ doc: d, v, left, level: 'expired' }); else if (left != null && days.includes(left)) out.push({ doc: d, v, left, level: 'alert' }); }); return out; }
const docOfVersion = (v) => by(DB.state.documents, v.document_id);
function activeTemplateOfDoc(doc) { return DB.state.form_templates.find((t) => t.document_id === doc.id && t.is_active) || null; }
function archiveDocument(docId, reason) {
  require('documentos', 'X', 'Arquivar documento'); const doc = docById(docId); if (!doc) throw new AppError('Documento não encontrado.');
  DB.tx(() => { const before = doc.status; doc.status = 'archived'; DB.state.routines.filter((r) => r.is_active && popOfRoutine(r) && popOfRoutine(r).doc.id === doc.id).forEach((r) => (r.is_active = false)); DB.state.form_templates.filter((t) => t.document_id === doc.id && t.is_active).forEach((t) => (t.is_active = false)); audit('archive', 'documents', doc.id, { status: before }, { status: 'archived' }, reason); });
}
/* Nenhuma função no sistema executa DELETE físico de documentos, versões, registros ou logs (RN-003). */
function documentPDF(doc, watermark, version) {
  const v = version || activeVersionOf(doc) || versionsOf(doc)[0]; const d = new PDFDoc({ orientation: 'portrait', title: `${doc.code} ${doc.title}`, watermark: watermark ? (watermark.startsWith('controlada') ? 'CÓPIA CONTROLADA' : 'CÓPIA NÃO CONTROLADA PARA CONSULTA') : '', header: pdfHeader(`${DOC_TYPES[doc.doc_type]}: ${doc.code} — ${doc.title}`, `Área: ${doc.area || '—'} · Emissão ${fmtDate(v.issue_date)} · Validade ${fmtDate(v.expiry_date)} · Elaborado por: ${(v.responsible_roles || [])[0] || '—'}${watermark && watermark.startsWith('controlada') ? ' · Cópia controlada — ' + watermark.slice(10) : ''}`, v.revision_code) });
  d.heading('Cabeçalho do documento'); d.table([{ label: 'Código', w: 1 }, { label: 'Título', w: 3 }, { label: 'Revisão', w: 1 }, { label: 'Emissão', w: 1 }, { label: 'Validade', w: 1 }], [[doc.code, doc.title, v.revision_code, fmtDate(v.issue_date), fmtDate(v.expiry_date)]]);
  const rawBlocks = v.structured_steps_json || [], flow = typeof docFlowNormalize === 'function' ? docFlowNormalize(rawBlocks) : null;
  d.heading(flow ? 'Conteúdo do documento' : 'Conteúdo estruturado (trechos do documento original)');
  if (flow) {
    const cellPdf = (c) => String(c == null ? '' : c).split(/\s+\/\s+|\r?\n/).map((x) => x.trim()).filter(Boolean).join('\n');
    flow.slice(0, 400).forEach((it) => {
      if (it.kind === 'heading') d.heading(it.text, it.level === 1 ? 10.5 : 9.5);
      else if (it.kind === 'table') {
        if (it.title) d.heading(it.title, 9.5);
        if (it.header) d.table(pdfAutoColumns(it.header, it.rows), it.rows.slice(0, 60).map((r) => r.map(cellPdf)), { size: 7.5, zebra: true });
        else it.rows.forEach((r) => d.text(r.filter(Boolean).join('  |  '), { size: 8.5, gap: 2 }));
      }
      else if (it.kind === 'note') d.text(it.text, { size: 8.5, gap: 4 });
      else if (it.kind === 'ref') d.text('• ' + it.text, { size: 9, gap: 1 });
      else d.text(it.text, { size: 9, gap: 3 });
    });
  } else rawBlocks.slice(0, 400).forEach((b) => { if (b.type === 'h') d.heading(b.text, b.level <= 1 ? 10.5 : 9.5); else if (b.type === 'table') d.table(pdfAutoColumns(b.rows[0] || [], b.rows.slice(1, 40)), b.rows.slice(1, 40), { size: 7.5, zebra: true }); else if (b.type === 'row') d.text(b.text, { size: 9 }); else d.text(b.text, { size: 9, gap: 2 }); });
  const recs = typeof rqLinkedRecords === 'function' ? rqLinkedRecords(doc) : [];
  d.heading('Registros vinculados');
  if (!recs.length) d.text('Nenhum registro vinculado a este documento até a emissão.', { size: 8.5 });
  else {
    const sigN = recs.filter((r) => r.signature === 'Eletrônica').length, voidN = recs.filter((r) => r.voided).length;
    d.text(`${recs.length} registro(s) vinculado(s) — ${sigN} com assinatura eletrônica${voidN ? ` — ${voidN} com baixa lógica (cancelados, exibidos como histórico)` : ''}. Inclui registros do formulário, rotinas concluídas, manutenção/QR e demais módulos integrados, sem duplicar registros derivados da mesma submissão.`, { size: 8, gap: 3 });
    d.table([{ label: 'Data', w: 0.8 }, { label: 'Origem', w: 1.25 }, { label: 'Registro / tipo', w: 2.1 }, { label: 'Equipamento / local', w: 1.5 }, { label: 'Resultado', w: 1.15 }, { label: 'Responsável', w: 1.25 }, { label: 'Assinatura', w: 0.9 }], recs.map((r) => [r.date ? fmtDate(r.date) : '—', r.sourceLabel || '—', String(r.type || '—') + (r.detail ? ' — ' + String(r.detail).slice(0, 160) : ''), r.local || '—', r.result || '—', r.responsible || '—', r.signature || '—']), { size: 7, zebra: true });
  }
  d.heading('Aprovação'); const vs = v.approval_signature_id ? by(DB.state.electronic_signatures, v.approval_signature_id) : null; d.signatures(vs ? [{ name: vs.user_full_name, role: vs.user_role_name || vs.user_role, registry: vs.user_registry, meaning: vs.meaning, when: spDateTime(vs.signed_at) + ' (UTC-3) · via ' + (vs.auth_method === 'pin' ? 'PIN' : 'senha'), hash: vs.content_sha256 }] : [{ name: '________________________________', role: 'Responsável Técnico', when: 'Pendente de assinatura eletrônica' }]); return d.build();
}

/* ---------- Equipamentos (RF-013 a RF-017, RN-005, RN-006) ---------- */
const MAINT_ORDER = ['cleaning_daily', 'cleaning_weekly', 'oil_change_yearly', 'preventive', 'calibration', 'thermal_check', 'corrective', 'other'];
/* Periodicidade padrão dos tipos conhecidos (POP-010 / RDC 665). Corretiva e tipos
   personalizados são "por evento" (sem intervalo) por definição. */
const MAINT_DEFAULT_INTERVAL = { cleaning_daily: 1, cleaning_weekly: 7, oil_change_yearly: 365, preventive: 180, calibration: 365, thermal_check: 30 };
function defaultIntervalForMaintenance(type) { const n = Number(MAINT_DEFAULT_INTERVAL[type]); return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null; }
/* Repara planos conhecidos que ficaram sem intervalo (ex.: cadastro manual antigo em que o
   campo "Intervalo (dias)" foi salvo em branco). Idempotente: não altera planos já válidos. */
function normalizeEquipmentPlans(st) {
  if (!st || !Array.isArray(st.equipment_maintenance_plans)) return false;
  let changed = false; const today = todayISO();
  st.equipment_maintenance_plans.forEach((p) => {
    if (!p || !p.maintenance_type) return;
    if (p.maintenance_type === 'corrective') {
      if (p.interval_days != null || p.next_due_at != null) { p.interval_days = null; p.next_due_at = null; changed = true; }
      return;
    }
    const def = defaultIntervalForMaintenance(p.maintenance_type);
    if (!def) return;
    const cur = Number(p.interval_days);
    if (!Number.isFinite(cur) || cur <= 0) {
      p.interval_days = def; changed = true;
      p.next_due_at = p.last_done_at ? addDays(String(p.last_done_at).slice(0, 10), def) : (p.next_due_at || today);
    } else if (cur !== Math.trunc(cur)) {
      p.interval_days = Math.max(1, Math.trunc(cur)); changed = true;
    }
  });
  return changed;
}
const planLabel = (p) => p.label || MT_LABEL[p.maintenance_type] || p.maintenance_type;
function allMaintenanceTypes() { const set = new Map(); DB.state.equipment_maintenance_plans.filter((p) => p.is_applicable !== false).forEach((p) => { if (p.maintenance_type === 'corrective') return; /* corretiva é por evento: não tem coluna na matriz de agendados, mas pode ser registrada a qualquer momento (ficha, QR e matriz de células) */ if (!set.has(p.maintenance_type)) set.set(p.maintenance_type, planLabel(p)); }); return [...set.entries()].sort((a, b) => (MAINT_ORDER.indexOf(a[0]) === -1 ? 99 : MAINT_ORDER.indexOf(a[0])) - (MAINT_ORDER.indexOf(b[0]) === -1 ? 99 : MAINT_ORDER.indexOf(b[0]))); }
function planStatus(plan) { if (!plan || plan.is_applicable === false) return 'na'; if (!plan.next_due_at) return 'pend'; const d = daysBetween(todayISO(), plan.next_due_at); if (d < 0) return 'late'; if (!plan.last_done_at) return 'pend'; if (d <= (S().due_soon_days || 15)) return 'warn'; return 'ok'; }
const equipmentLogs = (eqId) => DB.state.equipment_maintenance_logs.filter((l) => l.equipment_id === eqId).sort((a, b) => (b.executed_date || '').localeCompare(a.executed_date || ''));
function equipmentCell(eq, type) { const plan = DB.state.equipment_maintenance_plans.find((p) => p.equipment_id === eq.id && p.maintenance_type === type); const st = planStatus(plan); const last = plan && plan.last_done_at ? fmtDate(plan.last_done_at) : '—'; const next = plan && plan.next_due_at ? fmtDate(plan.next_due_at) : '—'; return { st, last, next, plan }; }
/* Equipamento operacional: inativado no cadastro (status "Inativo") ou removido logicamente
   (is_active === false) não entra em contadores, alertas críticos nem KPIs. A ficha e o QR do
   equipamento inativo continuam usando planStatus() normalmente (histórico preservado). */
const equipmentIsActive = (eq) => !!eq && eq.is_active !== false && eq.status !== 'Inativo';
/* Resumo por EQUIPAMENTO ATIVO (não por plano): um equipamento com vários planos vence em breve
   conta uma única vez; se tiver plano atrasado, entra só em "late". */
function equipmentPlanSummary() {
  const late = new Set(), warn = new Set(); const s = DB.state;
  const active = new Map((s.equipment || []).filter(equipmentIsActive).map((e) => [e.id, e]));
  (s.equipment_maintenance_plans || []).forEach((p) => {
    const eq = active.get(p.equipment_id); if (!eq) return;
    const st = planStatus(p);
    if (st === 'late') late.add(eq.id); else if (st === 'warn') warn.add(eq.id);
  });
  late.forEach((id) => warn.delete(id));
  return { late: late.size, warn: warn.size, lateIds: [...late], warnIds: [...warn] };
}
function equipmentCriticalAlerts() { const out = []; DB.state.equipment.filter(equipmentIsActive).forEach((eq) => { DB.state.equipment_maintenance_plans.filter((p) => p.equipment_id === eq.id).forEach((p) => { const st = planStatus(p); if (st === 'late' && (p.maintenance_type === 'calibration' || p.maintenance_type === 'thermal_check' || eq.critical_params_json?.temp_max)) out.push({ eq, plan: p, st }); }); }); return out; }
/* Altera o status do equipamento com trilha de auditoria e notificação (RN-006 e reativação). */
async function setEquipmentStatus(eq, st, why) {
  await DB.tx(() => { const before = eq.status; eq.status = st; audit('status', 'equipment', eq.id, { status: before }, { status: st }, why); notify(usersWithRole('RT', 'LIDER').map((u) => u.id), 'Status de equipamento alterado', `${eq.tag_code} — ${eq.name}: ${st}. ${why}`, { severity: st === 'Interditado' ? 'critical' : 'info', link: '#/equipamentos/' + eq.id }); });
  /* Inativação: as NCs automáticas de ordem vencida deste equipamento perdem o objeto e recebem baixa lógica. */
  if (st === 'Inativo' && typeof reconcileAutoOverdueNCs === 'function') await reconcileAutoOverdueNCs({ equipmentId: eq.id });
}
/* Plano "Manutenção Corretiva" por evento: criado sob demanda no primeiro registro
   (quebra/ajuste não agendado) — sem intervalo, portanto sem próxima data. */
async function ensureCorrectivePlan(eq) {
  let pl = DB.state.equipment_maintenance_plans.find((p) => p.equipment_id === eq.id && p.maintenance_type === 'corrective');
  if (!pl) await DB.tx(() => { pl = { id: uid(), equipment_id: eq.id, maintenance_type: 'corrective', interval_days: null, is_applicable: true, acceptable_range_json: null, last_done_at: null, next_due_at: null, source_version_id: null, created_at: nowUTC() }; DB.state.equipment_maintenance_plans.push(pl); audit('create', 'equipment_maintenance_plans', pl.id, null, { type: 'corrective', interval_days: null }, 'Plano de Manutenção Corretiva criado sob demanda (por evento) — ' + eq.tag_code); });
  return pl;
}
function nextOSNumber() {
  const year = (todayISO() || new Date().toISOString()).slice(0, 4);
  const re = new RegExp(`^OS-${year}-(\\d+)$`, 'i');
  let max = 0;
  ((DB.state && DB.state.equipment_maintenance_logs) || []).forEach((l) => {
    const m = re.exec(String(l.os_number || '').trim());
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `OS-${year}-${String(max + 1).padStart(4, '0')}`;
}
async function registerMaintenance({ equipment, maintenance_type, executed_date, executed_time, result_status, measured_value, os_number, notes, certificate, signature, routine_execution_id, form_submission_id }) {
  const s = DB.state; const eq = typeof equipment === 'string' ? s.equipment.find((e) => e.id === equipment) : equipment; if (!eq) throw new AppError('Equipamento não encontrado.');
  const plan = s.equipment_maintenance_plans.find((p) => p.equipment_id === eq.id && p.maintenance_type === maintenance_type); if (!plan) throw new AppError(`Plano "${MT_LABEL[maintenance_type] || maintenance_type}" não configurado para ${eq.tag_code}.`);
  const defInterval = defaultIntervalForMaintenance(plan.maintenance_type);
  if (defInterval && !(Number(plan.interval_days) > 0)) plan.interval_days = defInterval;
  if (maintenance_type === 'preventive' || maintenance_type === 'corrective') {
    if (!certificate) throw new AppError('Anexe o certificado de execução: obrigatório para manutenção preventiva/corretiva (autorização de funcionamento do equipamento).');
  }
  const finalOS = String(os_number || '').trim() || ((maintenance_type === 'preventive' || maintenance_type === 'corrective') ? nextOSNumber() : '');
  let alert = null;
  await DB.tx(() => {
    const log = { id: uid(), equipment_id: eq.id, plan_id: plan.id, maintenance_type, executed_at: `${executed_date}T${executed_time || '10:00:00'}-03:00`, executed_date, executed_by: Auth.current().id, result_status: result_status || 'Conforme', measured_value: measured_value != null && measured_value !== '' ? +measured_value : null, os_number: finalOS, certificate_path: certificate || null, notes: notes || '', signature_id: signature ? signature.id : null, routine_execution_id: routine_execution_id || null, form_submission_id: form_submission_id || null, created_at: nowUTC() };
    s.equipment_maintenance_logs.push(log);
    const before = { last_done_at: plan.last_done_at, next_due_at: plan.next_due_at }; // RN-005: apenas este plano é recalculado; nada é sobrescrito
    if (!plan.last_done_at || plan.last_done_at < executed_date) { plan.last_done_at = executed_date; plan.next_due_at = plan.interval_days ? addDays(executed_date, plan.interval_days) : null; }
    else if (plan.last_done_at === executed_date && plan.interval_days && !plan.next_due_at) { plan.next_due_at = addDays(plan.last_done_at, plan.interval_days); }
    audit('create', 'equipment_maintenance_logs', log.id, null, { type: maintenance_type, date: executed_date, value: log.measured_value, os: log.os_number }, `Registro de ${planLabel(plan)} — ${eq.tag_code}`);
    audit('update', 'equipment_maintenance_plans', plan.id, before, { last_done_at: plan.last_done_at, next_due_at: plan.next_due_at }, `Próxima data recalculada para ${eq.tag_code}`);
    const range = plan.acceptable_range_json; if (range && log.measured_value != null && (log.measured_value < range.min || log.measured_value > range.max)) alert = { kind: 'range', log, range, value: log.measured_value };
    if (maintenance_type === 'calibration' && result_status !== 'Conforme') alert = { kind: 'calibration', log };
    if (alert && alert.kind === 'range') { log.result_status = 'Fora da faixa'; plan.out_of_range_since = plan.out_of_range_since || executed_date; }
    if (alert) audit('alert', 'equipment', eq.id, null, alert, RN006_TEXT);
  });
  return { alert };
}
const RN006_TEXT = 'Parâmetro fora da faixa aceitável: alerta vermelho, sugerir interdição e abrir Não Conformidade (RN-006)';
function equipmentFichePDF(eq) {
  const d = new PDFDoc({ orientation: 'portrait', title: `Ficha do equipamento ${eq.tag_code}`, header: pdfHeader(`Ficha do Equipamento: ${eq.tag_code} — ${eq.name}`, `${eq.category} · ${eq.department} · Status: ${STATUS_LABEL[eq.status] || eq.status} · Marca/Modelo: ${eq.brand_model || '—'} · Série: ${eq.serial_number || '—'}`, null) });
  d.heading('Parâmetros críticos'); const cp = eq.critical_params_json || {}; d.text(cp.temp_min ? `Faixa operacional: ${cp.temp_min} a ${cp.temp_max} ${cp.unit}` : cp.calibration_required ? `Calibração obrigatória: ${cp.body || 'RBC/INMETRO'}` : 'Nenhum parâmetro crítico configurado.');
  d.heading('Planos de manutenção/verificação'); d.table([{ label: 'Tipo', w: 2 }, { label: 'Periodicidade', w: 1 }, { label: 'Última execução', w: 1 }, { label: 'Próxima prevista', w: 1 }, { label: 'Situação', w: 1 }], DB.state.equipment_maintenance_plans.filter((p) => p.equipment_id === eq.id).map((p) => [planLabel(p), p.interval_days ? p.interval_days + ' dias' : '—', fmtDate(p.last_done_at), fmtDate(p.next_due_at), STATUS_LABEL[planStatus(p)]]));
  d.heading('Histórico completo e imutável (append-only)'); d.table([{ label: 'Data', w: 1 }, { label: 'Tipo', w: 2 }, { label: 'Resultado', w: 1 }, { label: 'Valor', w: 1 }, { label: 'OS', w: 1 }, { label: 'Executante', w: 1.5 }], equipmentLogs(eq.id).map((l) => [fmtDate(l.executed_date), planLabel(by(DB.state.equipment_maintenance_plans, l.plan_id) || {}), l.result_status, l.measured_value != null ? fmtNum(l.measured_value, 1) + ' °C' : '—', l.os_number || '—', userName(l.executed_by)]));
  d.heading('Aprovação do RT'); d.signatures([{ name: COMPANY.rt.name, role: 'Responsável Técnico · ' + COMPANY.rt.registry, when: 'Ficha emitida em ' + spDateTime(nowUTC()) }]); return d.build();
}

/* ---------- Formulários dinâmicos (RF-018 a RF-021, RN-007) ---------- */
const templateVersionOf = (sub) => by(DB.state.form_templates, sub.form_template_id);
const docOfTemplate = (t) => by(DB.state.documents, t.document_id);
function validateForm(t, data) {
  const errs = {}; (t.schema_json.fields || []).forEach((f) => { const v = data[f.key]; const empty = v === undefined || v === null || v === ''; if (f.required && empty && f.type !== 'signature') errs[f.key] = 'Campo obrigatório'; if (!empty && f.type === 'number') { const n = +v; if (isNaN(n)) errs[f.key] = 'Informe um número'; else if (f.min != null && n < f.min) errs[f.key] = `Abaixo do mínimo (${f.min})`; else if (f.max != null && n > f.max) errs[f.key] = `Acima do máximo (${f.max})`; } });
  if (t.schema_json.grid && data.entries) { data.entries.forEach((e, i) => { if (!['C', 'NA', 'R'].includes(e.status)) errs['entries' + i] = 'Marque uma opção'; }); }
  return errs;
}
async function signSubmission(sub, critical) {
  const t = templateVersionOf(sub); const doc = docOfTemplate(t);
  const sig = await requestSignature({ meaning: ESIGN_MEANINGS.sign_rq, entity: 'form_submissions', id: sub.id, content: { template: t.id, data: sub.data_json }, critical, title: `Assinar ${doc ? doc.code : 'RQ'} — ${t.name}` });
  await DB.tx(() => { sub.status = 'signed'; sub.signature_id = sig.id; sub.sp_submitted_at = spNowISO(); sub.submitted_at = nowUTC(); sub.submitted_by = Auth.current().id; audit('esign', 'form_submissions', sub.id, { status: 'draft' }, { status: 'signed', hash: sig.content_sha256 }, 'Registro de qualidade assinado eletronicamente'); });
  return sig;
}
async function rectifySubmission(parentId, { data, reason }) {
  require('formularios', 'C', 'Retificar registro'); const parent = by(DB.state.form_submissions, parentId); if (!parent) throw new AppError('Registro não encontrado.');
  if (parent.status !== 'signed' && parent.status !== 'rectified') throw new AppError('Apenas registros assinados podem ser retificados.');
  if (!reason || reason.trim().length < 5) throw new AppError('Justificativa da retificação é obrigatória (mínimo 5 caracteres).');
  const t = templateVersionOf(parent);
  const sub = { id: uid(), form_template_id: parent.form_template_id, template_version: parent.template_version, submitted_by: Auth.current().id, equipment_id: parent.equipment_id, batch_id: parent.batch_id, data_json: deepClone(data || parent.data_json), status: 'draft', signature_id: null, parent_submission_id: parent.id, rectification_reason: reason.trim(), sp_submitted_at: null, submitted_at: null, routine_execution_id: null, created_at: nowUTC() };
  await DB.tx(() => { DB.state.form_submissions.push(sub); audit('rectify', 'form_submissions', sub.id, null, { parent: parent.id, reason }, 'Retificação vinculada ao registro original (original preservado)'); });
  return sub;
}
function submissionsLocked(sub) { return sub.status === 'signed' || sub.status === 'rectified'; }
function formPDF(sub) {
  const t = templateVersionOf(sub) || { schema_json: { fields: [] }, print_orientation: 'portrait', rows_per_page: null }; const doc = docOfTemplate(t); const d = doc || { code: 'RQ', title: t.name, doc_type: 'RQ' }; const ver = (doc && activeVersionOf(doc)) || versionsOf(doc || { id: null })[0];
  const orient = t.print_orientation || 'portrait'; const pdf = new PDFDoc({ orientation: orient, title: `${d.code} — ${t.name}`, header: pdfHeader(`${d.code} — ${t.name}`, `Registro preenchido em ${fmtDateTime(sub.sp_submitted_at || sub.created_at)} por ${userName(sub.submitted_by)} · ${orient === 'landscape' ? 'A4 Paisagem' : 'A4 Retrato'}`, ver ? ver.revision_code : '') });
  const data = sub.data_json || {};
  if (t.schema_json.grid && data.entries) { const days = t.schema_json.grid.days || 31; pdf.text(`${d.title} — ${fmtDate(data.date || data.mes_ano)} · Responsável: ${userName(sub.submitted_by)}`, { bold: true }); pdf.text('Legenda: C = Conforme · NA = Não aplicável · R = Reparo', { size: 7.5 }); const cols = [{ label: 'Código da Máquina', w: 2.2 }].concat(Array.from({ length: days }, (_, i) => ({ label: pad2(i + 1), w: 0.5, align: 'center' }))); const dayN = data.date ? +data.date.slice(8, 10) : null; pdf.table(cols, (data.entries || []).map((e) => [e.tag_code].concat(Array.from({ length: days }, (_, i) => (i + 1 === dayN ? (e.status === 'C' ? 'C' : e.status === 'NA' ? 'NA' : 'R') : '')))), { size: 6.5, minH: 11, zebra: true }); }
  else if (data.lines) { pdf.table([{ label: 'Data', w: 1 }, { label: 'Hora', w: 0.8 }, { label: 'OS/Paciente', w: 1.2 }, { label: 'Limpeza Antes (álcool 70%)', w: 1.5, align: 'center' }, { label: 'Limpeza Depois (álcool 70%)', w: 1.5, align: 'center' }, { label: 'Responsável', w: 1.5 }], (data.lines || []).slice(0, t.schema_json.rows_per_page || 32).map((l) => [fmtDate(l.data), l.hora, l.os_paciente, l.antes ? 'X' : '', l.depois ? 'X' : '', userName(l.responsavel_id || sub.submitted_by)]), { size: 8 }); }
  else { pdf.table([{ label: 'Campo', w: 1.2 }, { label: 'Valor registrado', w: 2.5 }], (t.schema_json.fields || []).filter((f) => f.type !== 'table').map((f) => { let v = data[f.key]; if (f.type === 'boolean') v = v === true || v === 'true' || v === 'Sim' ? 'Sim' : v ? String(v) : 'Não'; if (f.type === 'signature') v = userName(sub.submitted_by); return [f.label, v == null || v === '' ? '—' : String(v)]; }).concat([['Equipamento', (by(DB.state.equipment, sub.equipment_id) || {}).tag_code || '—'], ['Lote', (by(DB.state.production_batches, sub.batch_id) || {}).batch_code || '—'], ['Situação', sub.status === 'rectified' ? 'Retificação (original preservado)' : STATUS_LABEL[sub.status] || sub.status]]), { size: 8.5 }); }
  if (sub.parent_submission_id) { const p = by(DB.state.form_submissions, sub.parent_submission_id); pdf.text(`Retificação do registro ${p ? p.id.slice(0, 8) : ''} — Motivo: ${sub.rectification_reason}`, { size: 8 }); }
  pdf.heading('Assinaturas eletrônicas'); const sigs = []; const s1 = signatureFor('form_submissions', sub.id); if (s1) sigs.push({ name: s1.user_full_name, role: s1.user_role_name || s1.user_role, registry: s1.user_registry, meaning: s1.meaning, when: spDateTime(s1.signed_at) + ' (UTC-3) · ' + (s1.auth_method === 'pin' ? 'PIN de 6 dígitos' : 'senha'), hash: s1.content_sha256 });
  pdf.signatures(sigs.length ? sigs : [{ name: '________________________________', role: 'Responsável pela execução' }]); return pdf.build();
}

/* ---------- Agregador central de registros vinculados por RQ/documento (v2.6.9) ----------
   A RDC 665 exige que cada RQ reúna as evidências reais da atividade, mesmo quando o registro
   nasce em outro módulo (limpeza via QR Code, execução de rotina, manutenção, NC/CAPA,
   fornecedores, treinamentos, auditorias etc.). rqLinkedRecords() normaliza todas essas fontes
   em uma única lista ordenada (mais recente primeiro) e evita duplicidade: um log de manutenção
   ou uma execução de rotina gerados por uma submissão assinada não aparecem duas vezes. */
const RQ_MAINT_FALLBACK = { cleaning_daily: 'Limpeza Diária', cleaning_weekly: 'Limpeza Semanal', oil_change_yearly: 'Troca de Óleo Anual', preventive: 'Manutenção Preventiva Semestral', calibration: 'Calibração', thermal_check: 'Verificação Térmica', corrective: 'Manutenção Corretiva', other: 'Outra manutenção' };
const RQ_REC_FALLBACK = { received: 'Recebida', triage: 'Triagem tecnovigilância', answering: 'Em resposta', answered: 'Respondida', recall: 'Recolhimento em andamento', recall_done: 'Recolhimento concluído' };
const RQ_VOLUME_FALLBACK = { quarantine: 'Aguardando aprovação', approved: 'Aprovado', rejected: 'Reprovado', consumed: 'Consumido' };
const RQ_AUDIT_FALLBACK = { planned: 'Planejada', in_progress: 'Em execução', reported: 'Relatada', closed: 'Encerrada' };
const RQ_CHANGE_FALLBACK = { pending_approval: 'Aguardando aprovação', approved: 'Aprovada', rejected: 'Rejeitada', closed: 'Encerrada', open: 'Aberta' };
function rqRecordDate(v) { const s = String(v || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''; }
function rqRecordAt(v) { const s = String(v || ''); if (!s) return ''; return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T23:59:59' : s; }
function rqIsRecordedExecution(e) {
  if (!e) return false;
  const res = (typeof routineResultOf === 'function' && routineResultOf(e)) || e.result || (e.status === 'done' ? 'done' : '');
  return ['done', 'partial', 'not_done'].includes(res);
}
function rqPersonName(id, fallback) {
  if (id) { const n = (typeof userName === 'function') ? userName(id) : ''; if (n && n !== '-') return n; }
  return fallback || '—';
}
function rqLinkedRecords(docOrCode) {
  const s = (typeof DB !== 'undefined' && DB.state) ? DB.state : {};
  if (!Array.isArray(s.documents)) return [];
  const needle = typeof docOrCode === 'string' ? docOrCode : (docOrCode && docOrCode.code);
  const doc = typeof docOrCode === 'string'
    ? (s.documents.find((d) => d.code === docOrCode && d.doc_type === 'RQ') || s.documents.find((d) => d.code === docOrCode) || null)
    : (docOrCode && docOrCode.id ? (by(s.documents, docOrCode.id) || docOrCode) : (s.documents.find((d) => d.code === needle && d.doc_type === 'RQ') || s.documents.find((d) => d.code === needle) || null));
  if (!doc) return [];
  const code = doc.code || ''; const isRQ = doc.doc_type === 'RQ';
  const docs = s.documents || []; const eqs = s.equipment || []; const sigs = s.electronic_signatures || [];
  const out = [];
  const add = (r) => { if (!r) return; out.push(Object.assign({ id: r.id || '', entityId: r.entityId || '', source: 'record', sourceLabel: 'Registro', date: '', at: '', type: '', local: '', result: '', tone: 'gray', responsible: '—', signature: '', sigEntity: null, sigId: null, href: null, detail: '', voided: false, dedupe: r.id || '' }, r)); };

  /* 1) Submissões do formulário do RQ (assinadas, retificadas ou rascunhos) */
  const tpls = (s.form_templates || []).filter((t) => t.document_id === doc.id);
  const tplIds = new Set(tpls.map((t) => t.id));
  const versionIds = new Set((s.document_versions || []).filter((v) => v.document_id === doc.id).map((v) => v.id));
  const subs = (s.form_submissions || []).filter((x) => tplIds.has(x.form_template_id));
  const subIds = new Set(subs.map((x) => x.id));
  subs.forEach((sub) => {
    const t = by(tpls, sub.form_template_id) || {}; const data = sub.data_json || {};
    const at = sub.sp_submitted_at || sub.submitted_at || sub.created_at || '';
    const result = sub.status === 'draft' ? 'Rascunho' : (STATUS_LABEL[sub.status] || sub.status || 'Registrado');
    const tone = sub.status === 'draft' ? 'amber' : sub.status === 'rectified' ? 'amber' : 'green';
    let detail = '';
    if (Array.isArray(data.entries) && data.entries.length) {
      const c = data.entries.filter((e) => e.status === 'C').length, na = data.entries.filter((e) => e.status === 'NA').length, rr = data.entries.filter((e) => e.status === 'R').length;
      detail = `${data.entries.length} máquina(s): ${c} C · ${na} NA · ${rr} Reparo`;
    } else if (Array.isArray(data.lines) && data.lines.length) detail = `${data.lines.length} linha(s) de ajuste`;
    const eq = by(eqs, sub.equipment_id); const bt = by(s.production_batches || [], sub.batch_id);
    const local = eq ? `${eq.tag_code}${eq.name ? ' — ' + eq.name : ''}` : bt ? (bt.batch_code || '') : (data.codigo_maquina || data.tag_equipamento || data.equipamento || data.maquina || data.area_setor || '');
    const typeParts = [t.name || code]; if (data.tipo_limpeza && String(data.tipo_limpeza) !== String(t.name || '')) typeParts.push(String(data.tipo_limpeza));
    add({ id: 'sub:' + sub.id, dedupe: 'sub:' + sub.id, entityId: sub.id, source: 'submission', sourceLabel: sub.quick ? 'RQ · lançamento rápido' : 'Formulário do RQ', date: rqRecordDate(at), at: rqRecordAt(at), type: typeParts.join(' · '), local: String(local || ''), result, tone, responsible: rqPersonName(sub.submitted_by), signature: sub.signature_id ? 'Eletrônica' : '', sigEntity: 'form_submissions', sigId: sub.signature_id || null, href: '#/registros/' + sub.id, detail, voided: false });
  });

  /* 2) Execuções registradas (concluídas, parciais ou não concluídas) de rotinas vinculadas ao RQ */
  const routines = s.routines || [];
  const routinesLinked = routines.filter((r) => isRQ
    ? ((Array.isArray(r.related_rq_codes) && r.related_rq_codes.includes(code)) || (r.related_form_template_id && tplIds.has(r.related_form_template_id)))
    : (r.source_version_id && versionIds.has(r.source_version_id)));
  const routineIds = new Set(routinesLinked.map((r) => r.id));
  const execs = (s.routine_executions || []).filter((e) => routineIds.has(e.routine_id) && rqIsRecordedExecution(e));
  const allExecIds = new Set(execs.map((e) => e.id));
  execs.forEach((e) => {
    if (e.form_submission_id && subIds.has(e.form_submission_id)) return; /* já representado pela submissão assinada */
    const r = by(routines, e.routine_id) || {};
    const res = (typeof routineResultOf === 'function' && routineResultOf(e)) || 'done';
    const meta = ROUTINE_RESULT[res] || {};
    const at = e.completed_at || e.recorded_at || e.reported_at || e.created_at || '';
    const detail = [res === 'not_done' ? (e.result_reason || e.notes || '') : (e.notes || e.result_reason || ''), e.evidence_indexed ? ('Evidência indexada' + (e.evidence_name ? ': ' + e.evidence_name : '')) : ''].filter(Boolean).join(' · ');
    add({ id: 'routine:' + e.id, dedupe: 'routine:' + e.id, entityId: e.id, source: 'routine', sourceLabel: 'Rotina', date: rqRecordDate(e.completed_date || e.reported_date || e.due_date || at), at: rqRecordAt(at), type: r.title || 'Rotina', local: r.target_department || r.responsible_role || '', result: meta.label || STATUS_LABEL[e.status] || e.status || 'Registrada', tone: meta.color || STATUS_COLOR[res] || 'gray', responsible: rqPersonName(e.executed_by), signature: e.signature_id ? 'Eletrônica' : '', sigEntity: 'routine_executions', sigId: e.signature_id || null, href: '#/agenda?exec=' + e.id, detail, voided: false });
  });

  /* 3) Histórico de manutenção/limpeza dos equipamentos (ficha, QR público, lançamento em lote, 1 toque) */
  const cleanTypes = ['cleaning_daily', 'cleaning_weekly'];
  const singleTapByEq = new Map();
  (s.form_templates || []).forEach((t) => {
    if (!t.is_active || t.quick_mobile_mode !== 'single_tap') return;
    const td = by(docs, t.document_id); if (!td) return;
    (t.linked_equipment_ids || []).forEach((id) => singleTapByEq.set(id, td.code));
  });
  const logs = (s.equipment_maintenance_logs || []).filter((l) => {
    if (l.form_submission_id && subIds.has(l.form_submission_id)) return false;
    if (l.routine_execution_id && allExecIds.has(l.routine_execution_id)) return false;
    const isClean = cleanTypes.includes(l.maintenance_type);
    if (!isRQ) return false;
    if (code === 'RQ-022') return isClean && !singleTapByEq.has(l.equipment_id);
    if (code === 'RQ-025') return !isClean;
    if (code === 'RQ-033') return isClean && singleTapByEq.get(l.equipment_id) === 'RQ-033';
    if (code === 'RQ-043') return l.maintenance_type === 'calibration';
    return false;
  });
  logs.forEach((l) => {
    const eq = by(eqs, l.equipment_id) || {};
    const plan = by(s.equipment_maintenance_plans || [], l.plan_id) || {};
    const sg = l.signature_id ? by(sigs, l.signature_id) : null;
    const typeLabel = (plan && plan.label) || RQ_MAINT_FALLBACK[l.maintenance_type] || l.maintenance_type || 'Manutenção';
    const rs = String(l.result_status || 'Conforme');
    const tone = /fora|reprov|n[aã]o conforme/i.test(rs) ? 'red' : /reparo/i.test(rs) ? 'amber' : /conforme/i.test(rs) ? 'green' : 'gray';
    const at = l.executed_at || l.created_at || '';
    const detail = [l.os_number ? 'OS ' + l.os_number : '', l.notes || '', l.measured_value != null && l.measured_value !== '' ? 'Valor medido: ' + l.measured_value : '', l.via_qr ? 'Registrado via QR público' : ''].filter(Boolean).join(' · ');
    add({ id: 'maint:' + l.id, dedupe: 'maint:' + l.id, entityId: l.id, source: 'maintenance', sourceLabel: l.via_qr ? 'Manutenção · QR público' : 'Histórico do equipamento', date: rqRecordDate(l.executed_date || at), at: rqRecordAt(at), type: typeLabel, local: eq.tag_code ? `${eq.tag_code}${eq.name ? ' — ' + eq.name : ''}` : '—', result: rs, tone, responsible: l.operator_name || rqPersonName(l.executed_by, sg && sg.user_full_name), signature: l.signature_id ? 'Eletrônica' : (l.via_qr ? 'QR · operador' : ''), sigEntity: 'equipment_maintenance_logs', sigId: l.signature_id || null, href: eq.id ? '#/equipamentos/' + eq.id : null, detail, voided: false });
  });

  /* 4) Demais módulos do SGQ que geram evidências para RQs específicos */
  /* 4.1 NCs e CAPAs — RQ-038 (registro de NC) e RQ-042 (lista de NCs). Baixadas ficam como histórico. */
  if (isRQ && (code === 'RQ-038' || code === 'RQ-042')) {
    (s.non_conformities || []).forEach((n) => {
      const eq = by(eqs, n.equipment_id); const bt = by(s.production_batches || [], n.batch_id);
      const at = n.opened_at || n.created_at || '';
      const isVoid = typeof ncIsVoid === 'function' ? ncIsVoid(n) : ['voided', 'cancelled'].includes(n.status);
      const isClosed = typeof NC_CLOSED_STATUSES !== 'undefined' ? NC_CLOSED_STATUSES.includes(n.status) : ['closed', 'resolved'].includes(n.status);
      const result = isVoid ? 'Baixada (cancelada)' : (STATUS_LABEL[n.status] || n.status || 'Aberta');
      const tone = isVoid ? 'gray' : isClosed ? 'green' : (n.status === 'open' ? 'red' : (STATUS_COLOR[n.status] || 'amber'));
      add({ id: 'nc:' + n.id, dedupe: 'nc:' + n.id, entityId: n.id, source: 'nc', sourceLabel: 'Não conformidade', date: rqRecordDate(at), at: rqRecordAt(at), type: (n.code || 'NC') + (n.origin_type ? ' · ' + n.origin_type : ''), local: eq ? `${eq.tag_code} — ${eq.name}` : (bt ? bt.batch_code : ''), result, tone, responsible: rqPersonName(n.opened_by, n.voided_by_name), signature: signatureFor('non_conformities', n.id) ? 'Eletrônica' : '', sigEntity: 'non_conformities', sigId: (signatureFor('non_conformities', n.id) || {}).id || null, href: '#/nc-capas/' + n.id, detail: [n.description || '', isVoid ? ('Baixa lógica: ' + (n.void_reason || 'registro cancelado')) : ''].filter(Boolean).join(' · '), voided: isVoid });
    });
    if (code === 'RQ-038') (s.capas || []).forEach((c) => {
      const nc = by(s.non_conformities || [], c.nc_id) || {};
      const at = c.created_at || c.voided_at || '';
      const isVoid = typeof capaIsVoid === 'function' ? capaIsVoid(c) : ['voided', 'cancelled'].includes(c.status);
      const isClosed = typeof NC_CLOSED_STATUSES !== 'undefined' ? NC_CLOSED_STATUSES.includes(c.status) : ['closed', 'resolved'].includes(c.status);
      const typeL = { corrective: 'Corretiva', preventive: 'Preventiva' }[c.type] || c.type || 'Ação';
      add({ id: 'capa:' + c.id, dedupe: 'capa:' + c.id, entityId: c.id, source: 'capa', sourceLabel: 'CAPA', date: rqRecordDate(at), at: rqRecordAt(at), type: (c.code || 'CAPA') + ' · ' + typeL + (nc.code ? ' — NC ' + nc.code : ''), local: '', result: isVoid ? 'Baixada (cancelada)' : (STATUS_LABEL[c.status] || c.status || 'Aberta'), tone: isVoid ? 'gray' : isClosed ? 'green' : (STATUS_COLOR[c.status] || 'amber'), responsible: rqPersonName(c.created_by, c.voided_by_name), signature: '', sigEntity: null, sigId: null, href: '#/nc-capas/' + (c.nc_id || ''), detail: [c.efficacy_verified_at ? 'Eficácia verificada em ' + fmtDate(String(c.efficacy_verified_at).slice(0, 10)) : '', c.void_reason || ''].filter(Boolean).join(' · '), voided: isVoid });
    });
  }
  /* 4.2 Reclamações e recolhimento — RQ-034/RQ-035 (reclamações) e RQ-036/RQ-037 (recall) */
  if (isRQ && (code === 'RQ-034' || code === 'RQ-035')) {
    (s.complaints || []).forEach((c) => {
      const at = c.received_at || c.created_at || '';
      const lbl = RQ_REC_FALLBACK[c.status] || STATUS_LABEL[c.status] || c.status || 'Recebida';
      const tone = ['answered', 'recall_done'].includes(c.status) ? 'green' : c.status === 'recall' ? 'red' : (STATUS_COLOR[c.status] || 'amber');
      add({ id: 'complaint:' + c.id, dedupe: 'complaint:' + c.id, entityId: c.id, source: 'complaint', sourceLabel: 'Reclamação', date: rqRecordDate(at), at: rqRecordAt(at), type: (c.code || 'REC') + (c.product_name ? ' — ' + c.product_name : ''), local: c.batch_code || '', result: lbl, tone, responsible: '—', signature: signatureFor('complaints', c.id) ? 'Eletrônica' : '', sigEntity: 'complaints', sigId: (signatureFor('complaints', c.id) || {}).id || null, href: '#/reclamacoes/' + c.id, detail: [c.severity ? 'Gravidade: ' + c.severity : '', c.description || ''].filter(Boolean).join(' · '), voided: false });
    });
  }
  if (isRQ && (code === 'RQ-036' || code === 'RQ-037')) {
    (s.complaints || []).filter((c) => c.recall_triggered).forEach((c) => {
      const at = c.recall_triggered_at || c.responded_at || c.received_at || '';
      add({ id: 'recall:' + c.id, dedupe: 'recall:' + c.id, entityId: c.id, source: 'recall', sourceLabel: 'Recolhimento (recall)', date: rqRecordDate(at), at: rqRecordAt(at), type: `${c.code || 'REC'} — ${c.product_name || 'Produto'} · lote ${c.batch_code || '—'}`, local: '', result: RQ_REC_FALLBACK[c.status] || STATUS_LABEL[c.status] || c.status || 'Recolhimento', tone: 'red', responsible: '—', signature: '', sigEntity: null, sigId: null, href: '#/reclamacoes/' + c.id, detail: c.description || '', voided: false });
    });
  }
  /* 4.3 Treinamentos (RQ-005) e ciências assinadas de revisão do documento (qualquer documento) */
  if (isRQ && code === 'RQ-005') {
    (s.trainings || []).forEach((t) => {
      const parts = t.participants || []; const signed = parts.filter((p) => p.signed).length;
      const at = t.scheduled_date || t.date || t.created_at || '';
      const eff = String(t.efficacy_result || '');
      add({ id: 'training:' + t.id, dedupe: 'training:' + t.id, entityId: t.id, source: 'training', sourceLabel: 'Treinamento', date: rqRecordDate(at), at: rqRecordAt(at), type: t.topic || 'Treinamento', local: '', result: eff || (parts.length ? `${signed}/${parts.length} assinaram` : 'Registrado'), tone: /eficaz|sim|aprovad|adequad/i.test(eff) ? 'green' : (eff ? 'amber' : 'blue'), responsible: t.instructor || rqPersonName(t.created_by), signature: signed ? 'Eletrônica (' + signed + ')' : '', sigEntity: null, sigId: null, href: '#/treinamentos', detail: [t.training_type, t.hours ? t.hours + ' h' : '', parts.length ? `${signed} de ${parts.length} participante(s) assinaram` : ''].filter(Boolean).join(' · '), voided: false });
    });
  }
  (s.training_acknowledgments || []).filter((a) => versionIds.has(a.document_version_id) && a.status === 'signed').forEach((a) => {
    const at = a.acknowledged_at || a.created_at || '';
    add({ id: 'ack:' + a.id, dedupe: 'ack:' + a.id, entityId: a.id, source: 'ack', sourceLabel: 'Ciência de revisão', date: rqRecordDate(at), at: rqRecordAt(at), type: 'Ciência da revisão vigente' + (code ? ' — ' + code : ''), local: '', result: 'Assinada', tone: 'green', responsible: rqPersonName(a.user_id), signature: a.signature_id ? 'Eletrônica' : '', sigEntity: 'training_acknowledgments', sigId: a.signature_id || null, href: '#/treinamentos', detail: 'Ciência assinada eletronicamente', voided: false });
  });
  /* 4.4 Fornecedores, avaliações e inspeções de recebimento */
  if (isRQ && code === 'RQ-009') (s.suppliers || []).forEach((sup) => {
    const at = sup.updated_at || sup.created_at || '';
    const q = String(sup.qualification_status || '');
    add({ id: 'supplier:' + sup.id, dedupe: 'supplier:' + sup.id, entityId: sup.id, source: 'supplier', sourceLabel: 'Fornecedor', date: rqRecordDate(sup.last_evaluation_date || at), at: rqRecordAt(at), type: 'Fornecedor — ' + (sup.name || '—'), local: sup.supplied_item || '', result: q || (sup.is_active === false ? 'Inativo' : 'Qualificado'), tone: /bloquead|inativ/i.test(q) || sup.is_active === false ? 'red' : /qualificad/i.test(q) ? 'green' : 'amber', responsible: '—', signature: '', sigEntity: null, sigId: null, href: sup.id ? '#/fornecedores/' + sup.id : '#/fornecedores', detail: [sup.cnpj, sup.criticality ? 'Criticidade ' + sup.criticality : '', sup.annual_score ? 'Nota ' + sup.annual_score : ''].filter(Boolean).join(' · '), voided: false });
  });
  if (isRQ && (code === 'RQ-010' || code === 'RQ-045')) (s.supplier_evaluations || []).forEach((ev) => {
    const sup = by(s.suppliers || [], ev.supplier_id) || {};
    const target = S().supplier_target_score; const sc = ev.score != null ? +ev.score : null;
    const at = ev.date || ev.created_at || '';
    add({ id: 'sup-eval:' + ev.id, dedupe: 'sup-eval:' + ev.id, entityId: ev.id, source: 'supplier_eval', sourceLabel: 'Avaliação de fornecedor', date: rqRecordDate(at), at: rqRecordAt(at), type: 'Avaliação — ' + (sup.name || 'Fornecedor'), local: sup.supplied_item || '', result: sc != null ? (fmtNum(sc, 1) + ' / 100' + (target != null ? (sc >= target ? ' · Aprovado' : ' · Abaixo da meta') : '')) : 'Avaliado', tone: sc != null && target != null ? (sc >= target ? 'green' : 'red') : 'blue', responsible: '—', signature: '', sigEntity: null, sigId: null, href: ev.supplier_id ? '#/fornecedores/' + ev.supplier_id : '#/fornecedores', detail: ev.notes || '', voided: false });
  });
  if (isRQ && (code === 'RQ-026' || code === 'RQ-045')) (s.receiving_inspections || []).forEach((r) => {
    const sup = by(s.suppliers || [], r.supplier_id) || {}; const lot = by(s.input_lots || [], r.input_lot_id) || {};
    const at = r.date || r.created_at || ''; const ok = /aprovad/i.test(String(r.result || ''));
    add({ id: 'recv-insp:' + r.id, dedupe: 'recv-insp:' + r.id, entityId: r.id, source: 'receiving', sourceLabel: 'Inspeção de recebimento', date: rqRecordDate(at), at: rqRecordAt(at), type: 'Inspeção — ' + (lot.input_name || lot.lot_code || sup.name || 'Recebimento'), local: [sup.name, lot.lot_code].filter(Boolean).join(' · '), result: r.result || 'Registrada', tone: ok ? 'green' : 'red', responsible: '—', signature: '', sigEntity: null, sigId: null, href: r.nc_id ? '#/nc-capas/' + r.nc_id : '#/fornecedores', detail: r.notes || '', voided: false });
  });
  /* 4.5 Recebimentos e volumes individuais (RQ-045 e RQ-026) */
  if (isRQ && code === 'RQ-045') (s.material_receipts || []).forEach((r) => {
    const at = r.received_at || r.created_at || '';
    const volTxt = `${r.volumes_count || 0} volume(s)` + (r.qty_per_volume ? ` · ${fmtNum(r.qty_per_volume, 2)} ${r.unit || 'un'}/volume` : '');
    add({ id: 'receipt:' + r.id, dedupe: 'receipt:' + r.id, entityId: r.id, source: 'receipt', sourceLabel: 'Recebimento de matéria-prima', date: rqRecordDate(at), at: rqRecordAt(at), type: 'Recebimento ' + (r.code || '') + ' — ' + (r.material_name || 'Insumo'), local: [r.supplier_name, r.supplier_lot ? 'Lote ' + r.supplier_lot : '', r.nf_number ? 'NF ' + r.nf_number : ''].filter(Boolean).join(' · '), result: volTxt, tone: 'blue', responsible: r.received_by_name || rqPersonName(r.received_by), signature: '', sigEntity: null, sigId: null, href: '#/fornecedores?tab=recebimentos', detail: r.notes || '', voided: false });
  });
  if (isRQ && code === 'RQ-026') (s.material_volumes || []).forEach((v) => {
    const mfSt = (typeof MaterialFlow !== 'undefined' && MaterialFlow && typeof MaterialFlow.statusOf === 'function') ? MaterialFlow.statusOf(v) : null;
    const stKey = (mfSt && mfSt.key) || v.status || 'quarantine';
    const lbl = (mfSt && mfSt.label) || RQ_VOLUME_FALLBACK[stKey] || stKey;
    const tone = stKey === 'approved' ? 'green' : stKey === 'rejected' ? 'red' : stKey === 'consumed' ? 'blue' : 'amber';
    const at = v.approved_at || v.rejected_at || v.received_at || v.created_at || '';
    add({ id: 'volume:' + v.id, dedupe: 'volume:' + v.id, entityId: v.id, source: 'volume', sourceLabel: 'Volume recebido', date: rqRecordDate(at), at: rqRecordAt(at), type: 'Volume ' + (v.code || '') + ' — ' + (v.material_name || 'Insumo'), local: [v.supplier_name, v.supplier_lot ? 'Lote ' + v.supplier_lot : ''].filter(Boolean).join(' · '), result: lbl, tone, responsible: v.approved_by_name || v.rejected_by_name || '—', signature: '', sigEntity: null, sigId: null, href: v.id ? '#/volumes/' + v.id : null, detail: [v.receipt_code ? 'Recibo ' + v.receipt_code : '', v.expiry_date ? 'Validade ' + fmtDate(v.expiry_date) : '', v.rejection_note || ''].filter(Boolean).join(' · '), voided: false });
  });
  /* 4.6 Produção — RQ-020 (ordem de produção) e RQ-044 (monitoramento de produção) */
  if (isRQ && (code === 'RQ-020' || code === 'RQ-044')) (s.production_batches || []).forEach((b) => {
    const at = b.finished_at || b.started_at || b.created_at || '';
    const result = STATUS_LABEL[b.status] || b.status || 'Registrado';
    const tone = STATUS_COLOR[b.status] || 'blue';
    const produced = +b.produced_qty || 0, reworked = +b.reworked_qty || 0, planned = +b.planned_qty || 0;
    add({ id: 'batch:' + b.id, dedupe: 'batch:' + b.id, entityId: b.id, source: 'batch', sourceLabel: 'Lote de produção', date: rqRecordDate(at), at: rqRecordAt(at), type: (b.batch_code || 'Lote') + (b.erp_op_number ? ' · ' + b.erp_op_number : '') + (b.product_name ? ' — ' + b.product_name : ''), local: b.product_name || '', result, tone, responsible: rqPersonName(b.released_by || b.created_by), signature: '', sigEntity: null, sigId: null, href: '#/producao/' + b.id, detail: `Produzidas ${fmtNum(produced, 0)}${planned ? ' de ' + fmtNum(planned, 0) + ' previstas' : ''} · Perdas/reprocessos ${fmtNum(reworked, 0)}`, voided: false });
  });
  /* 4.7 Controle de mudanças — RQ-031 e RQ-032 */
  if (isRQ && (code === 'RQ-031' || code === 'RQ-032')) (s.change_controls || []).forEach((c) => {
    const at = c.created_at || c.request_date || '';
    const lbl = RQ_CHANGE_FALLBACK[c.status] || STATUS_LABEL[c.status] || c.status || 'Registrada';
    const tone = ['closed', 'approved'].includes(c.status) ? 'green' : c.status === 'rejected' ? 'red' : 'amber';
    add({ id: 'change:' + c.id, dedupe: 'change:' + c.id, entityId: c.id, source: 'change', sourceLabel: 'Controle de mudança', date: rqRecordDate(c.request_date || at), at: rqRecordAt(at), type: (c.code || 'CM') + ' — ' + (c.title || ''), local: c.area || '', result: lbl + (c.change_type ? ' · ' + c.change_type : ''), tone, responsible: rqPersonName(c.created_by, c.requester), signature: signatureFor('change_controls', c.id) ? 'Eletrônica' : '', sigEntity: 'change_controls', sigId: (signatureFor('change_controls', c.id) || {}).id || null, href: '#/nc-capas?tab=mudancas', detail: [c.description || '', (c.approvals || []).length ? `${c.approvals.length} aprovação(ões) registrada(s)` : ''].filter(Boolean).join(' · '), voided: false });
  });
  /* 4.8 Auditorias da qualidade — RQ-039 (plano), RQ-040 (checklist), RQ-041 (relatório) */
  if (isRQ && ['RQ-039', 'RQ-040', 'RQ-041'].includes(code)) (s.audits || []).forEach((a) => {
    const at = a.planned_start || a.created_at || '';
    const checks = Array.isArray(a.checklist) ? a.checklist : [];
    const ncN = checks.filter((x) => x && /n[aã]o\s*conform|^nc$|^r$/i.test(String(x.result || x.status || '').trim())).length;
    add({ id: 'audit:' + a.id, dedupe: 'audit:' + a.id, entityId: a.id, source: 'audit', sourceLabel: 'Auditoria', date: rqRecordDate(at), at: rqRecordAt(at), type: (a.code || 'AUD') + ' — ' + (a.title || ''), local: a.audited_area || '', result: RQ_AUDIT_FALLBACK[a.status] || STATUS_LABEL[a.status] || a.status || 'Registrada', tone: STATUS_COLOR[a.status] || 'blue', responsible: rqPersonName(a.auditor_id), signature: signatureFor('audits', a.id) ? 'Eletrônica' : '', sigEntity: 'audits', sigId: (signatureFor('audits', a.id) || {}).id || null, href: '#/auditorias/' + a.id, detail: [a.scope || '', checks.length ? `${checks.length} item(ns) verificados` : '', ncN ? `${ncN} apontamento(s)` : ''].filter(Boolean).join(' · '), voided: false });
  });
  /* 4.9 Gerenciamento de riscos / FMEA — RQ-006, RQ-007 e RQ-008 */
  if (isRQ && ['RQ-006', 'RQ-007', 'RQ-008'].includes(code)) (s.risk_assessments || []).forEach((r) => {
    const at = r.updated_at || r.created_at || '';
    const rows = Array.isArray(r.matrix_json) ? r.matrix_json : [];
    add({ id: 'risk:' + r.id, dedupe: 'risk:' + r.id, entityId: r.id, source: 'risk', sourceLabel: 'Análise de riscos (FMEA)', date: rqRecordDate(at), at: rqRecordAt(at), type: (r.code || 'FMEA') + ' — ' + (r.title || ''), local: r.process || '', result: r.status === 'active' ? 'Vigente' : (STATUS_LABEL[r.status] || r.status || 'Registrada'), tone: r.status === 'active' ? 'green' : 'gray', responsible: '—', signature: '', sigEntity: null, sigId: null, href: '#/auditorias/fmea/' + r.id, detail: rows.length ? `${rows.length} linha(s) na matriz de risco` : '', voided: false });
  });
  /* 4.10 Cópias controladas — RQ-012 (controle de distribuição) */
  if (isRQ && code === 'RQ-012') (s.controlled_copies || []).forEach((c) => {
    const d = by(docs, c.document_id) || {}; const vv = by(s.document_versions || [], c.version_id) || {};
    add({ id: 'copy:' + c.id, dedupe: 'copy:' + c.id, entityId: c.id, source: 'copy', sourceLabel: 'Cópia controlada', date: rqRecordDate(c.issued_at), at: rqRecordAt(c.issued_at), type: `${c.number || 'CC'} — ${d.code || ''} ${d.title || ''}${vv.revision_code ? ' (' + vv.revision_code + ')' : ''}`.trim(), local: [c.place, c.dest].filter(Boolean).join(' → '), result: c.status === 'collect' ? 'A recolher (revisão obsoleta)' : 'Emitida', tone: c.status === 'collect' ? 'red' : 'green', responsible: '—', signature: '', sigEntity: null, sigId: null, href: d.id ? '#/documentos/' + d.id : null, detail: '', voided: false });
  });
  /* 4.11 Revisões gerenciais — RQ-002 */
  if (isRQ && code === 'RQ-002') (s.management_reviews || []).forEach((r) => {
    const at = r.date || r.review_date || r.created_at || '';
    const items = Array.isArray(r.items) ? r.items : (Array.isArray(r.entries) ? r.entries : []);
    add({ id: 'mgmt:' + r.id, dedupe: 'mgmt:' + r.id, entityId: r.id, source: 'management_review', sourceLabel: 'Revisão gerencial', date: rqRecordDate(at), at: rqRecordAt(at), type: r.title || r.period || ('Revisão gerencial ' + (r.code || '')).trim(), local: '', result: STATUS_LABEL[r.status] || r.status || 'Registrada', tone: 'blue', responsible: rqPersonName(r.responsible_user_id || r.created_by, r.responsible), signature: '', sigEntity: null, sigId: null, href: null, detail: [r.summary || r.notes || r.conclusion || '', items.length ? `${items.length} item(ns) avaliados` : ''].filter(Boolean).join(' · '), voided: false });
  });

  /* Ordenação: mais recente primeiro; deduplicação por chave estável */
  const seen = new Set(); const uniq = [];
  out.forEach((r) => { const k = r.dedupe || r.id; if (!k || seen.has(k)) return; seen.add(k); uniq.push(r); });
  const ts = (v) => { const n = Date.parse(v || ''); return isNaN(n) ? 0 : n; };
  uniq.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || ts(b.at) - ts(a.at) || String(a.type || '').localeCompare(String(b.type || '')) || String(a.id || '').localeCompare(String(b.id || '')));
  return uniq;
}

/* ---------- KPIs (RF-041, RF-042) ---------- */
function autoMetrics(s) {
  const complaints = s.complaints; const answered = complaints.filter((c) => c.responded_at); const onTime = answered.filter((c) => !c.notivisa_deadline || c.responded_at.slice(0, 10) <= c.notivisa_deadline);
  const inst = s.equipment.filter((e) => equipmentIsActive(e) && /medi[çc][ãa]o|instrumento/i.test(e.category || '')); const instOk = inst.filter((e) => s.equipment_maintenance_plans.some((p) => p.equipment_id === e.id && p.maintenance_type === 'calibration' && planStatus(p) === 'ok'));
  const closed = s.non_conformities.filter((n) => n.status === 'closed'); const closedOk = closed.filter((n) => n.efficacy_verified_at);
  const sup = s.suppliers.filter((x) => x.is_active !== false); const supAvg = sup.length ? sum(sup, (x) => x.annual_score || 0) / sup.length : null;
  const batches = s.production_batches.filter((b) => b.produced_qty); const rework = sum(batches, (b) => b.reworked_qty || 0); const total = sum(batches, (b) => b.produced_qty || 0);
  return {
    complaints_on_time: { name: 'Reclamações respondidas no prazo', target: 100, rule: 'Respondidas até o prazo / respondidas × 100', compute: () => (answered.length ? pct(onTime.length, answered.length) : null) },
    calibration_on_time: { name: 'Instrumentos com calibração em dia', target: 100, rule: 'Instrumentos com calibração em dia / total × 100', compute: () => (inst.length ? pct(instOk.length, inst.length) : null) },
    nc_closed_on_time: { name: 'NCs fechadas com eficácia verificada', target: 90, rule: 'NCs fechadas com eficácia verificada / fechadas × 100', compute: () => (closed.length ? pct(closedOk.length, closed.length) : null) },
    supplier_avg: { name: 'Média de desempenho de fornecedores', target: 80, rule: 'Média simples das notas anuais dos fornecedores ativos', compute: () => supAvg != null ? Math.round(supAvg * 10) / 10 : null },
    losses: { name: 'Perdas/reprocessos de produção', target: 5, rule: 'Peças reprocessadas / produzidas × 100 (menor é melhor)', compute: () => (total ? Math.round((100 * rework / total) * 10) / 10 : null), lowerIsBetter: true }
  };
}
/* Mini-gráfico de tendência (SVG puro, sem bibliotecas) */
function sparkline(vals, opts = {}) {
  const w = opts.w || 110, h = opts.h || 26, v = (vals || []).filter((x) => typeof x === 'number' && isFinite(x));
  if (v.length < 2) return '';
  const min = Math.min(...v), max = Math.max(...v), span = (max - min) || 1, color = opts.color || 'var(--primary)';
  const pts = v.map((y, i) => [1 + (i / (v.length - 1)) * (w - 2), (h - 2) - ((y - min) / span) * (h - 4)]);
  const last = pts[pts.length - 1];
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Tendência: ${esc(String(v[v.length - 1]))}"><polyline points="${pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.4" fill="${color}"/></svg>`;
}
function kpiCurrent(kpi) { const def = kpi.auto_key && autoMetrics(DB.state)[kpi.auto_key]; if (def) { const v = def.compute(); if (v != null) return { value: v, period: monthKey() }; } const m = (kpi.measurements || []).slice(-1)[0]; return m ? { value: m.value, period: m.period } : { value: null, period: null }; }
function kpiDeviation(kpi) { const ms = (kpi.measurements || []).slice(-3).filter((m) => m.value != null); if (ms.length < 2) return 0; let n = 0; ms.forEach((m) => { if (isDeviation(kpi, m.value)) n++; }); return n; }
const isDeviation = (kpi, v) => { const lower = (kpi.auto_key && autoMetrics(DB.state)[kpi.auto_key]?.lowerIsBetter) || kpi.name.match(/perda|reprocesso|atraso|incidente/i); return lower ? v > (kpi.target_value || 0) : v < (kpi.target_value || 0); };
async function recalcAutoKpis() { const s = DB.state; const defs = autoMetrics(s); let n = 0; await DB.tx(() => { s.kpis.filter((k) => k.auto_key && k.is_active).forEach((k) => { const v = defs[k.auto_key]?.compute(); if (v != null) { const cur = (k.measurements || []).find((m) => m.period === monthKey()); if (cur) cur.value = v; else { (k.measurements = k.measurements || []).push({ period: monthKey(), value: v }); } n++; } }); }); return n; }

/* ---------- NC / CAPA / Mudanças (RF-032 a RF-034, RN-011) ---------- */
const NC_STAGES = [['open', 'Abertura'], ['contained', 'Contenção imediata'], ['investigating', 'Investigação de causa raiz'], ['action', 'Plano de ação'], ['executing', 'Execução'], ['verifying', 'Verificação de eficácia'], ['closed', 'Encerramento']];
/* Baixa lógica (RN-003 — nunca exclusão física): NC/CAPA "voided" sai de abertas, críticas,
   KPIs e filas, mas permanece consultável na lista (histórico) e na trilha de auditoria. */
const NC_VOID_STATUS = 'voided';
const NC_CLOSED_STATUSES = ['closed', 'resolved'];
const ncIsVoid = (n) => !!n && [NC_VOID_STATUS, 'cancelled'].includes(n.status);
const ncIsOpen = (n) => !!n && !NC_CLOSED_STATUSES.includes(n.status) && !ncIsVoid(n);
const capaIsVoid = (c) => !!c && [NC_VOID_STATUS, 'cancelled'].includes(c.status);
const capaIsOpen = (c) => !!c && !NC_CLOSED_STATUSES.includes(c.status) && !capaIsVoid(c) && (() => { const nc = by(DB.state.non_conformities, c.nc_id); return !nc || !ncIsVoid(nc); })();
const isAutoOverdueNC = (n) => String((n && n.notes) || '').startsWith('auto_overdue:');
/* Reconciliação idempotente: toda NC automática de ordem vencida ainda aberta cujo equipamento
   foi inativado (ou não existe mais) recebe baixa lógica, junto com a CAPA aberta vinculada.
   Cada baixa gera evento próprio na trilha append-only (ação "void"), com motivo e vínculo. */
async function reconcileAutoOverdueNCs(opts = {}) {
  const s = DB.state; if (!s) return 0;
  const equipmentId = opts.equipmentId || null;
  const targets = [];
  (s.non_conformities || []).forEach((n) => {
    if (!ncIsOpen(n) || !isAutoOverdueNC(n)) return;
    if (equipmentId && n.equipment_id !== equipmentId) return;
    const eq = by(s.equipment, n.equipment_id);
    if (eq && equipmentIsActive(eq)) return;
    targets.push({ n, eq });
  });
  if (!targets.length) return 0;
  const actorName = opts.actorName || 'Sistema (reconciliação automática)';
  await DB.tx(() => {
    const now = nowUTC();
    targets.forEach(({ n, eq }) => {
      if (!ncIsOpen(n) || !isAutoOverdueNC(n)) return; // proteção contra duplicidade em corrida
      const linked = (s.capas || []).filter((c) => c.nc_id === n.id && capaIsOpen(c));
      const eqTxt = eq ? `${eq.tag_code} (${eq.name}) — equipamento inativado no cadastro (status ${eq.status})` : 'equipamento ausente do cadastro';
      const ncReason = `Baixa lógica da NC automática ${n.code} (${n.notes}): ${eqTxt}; a ordem de execução vencida perdeu o objeto. Cancelada por reconciliação do sistema — registro preservado para auditoria (RN-003).`;
      const prev = n.status;
      Object.assign(n, { status: NC_VOID_STATUS, voided_at: now, voided_by: (Auth.current() || {}).id || null, voided_by_name: actorName, void_reason: opts.reason || ncReason, void_kind: 'auto_overdue_equipment_inactive', void_previous_status: prev });
      audit('void', 'non_conformities', n.id, { status: prev, severity: n.severity }, { status: NC_VOID_STATUS, void_kind: n.void_kind, equipment_id: n.equipment_id, equipment_tag: eq ? eq.tag_code : null, equipment_status: eq ? eq.status : null, capas_baixadas: linked.map((c) => c.code) }, n.void_reason, { full_name: actorName, role: 'SISTEMA', id: null });
      linked.forEach((c) => {
        const cp = c.status;
        const cpReason = `Baixa lógica da CAPA ${c.code} vinculada à NC ${n.code}: ${eqTxt}; a ordem de execução vencida perdeu o objeto. Cancelada por reconciliação do sistema — registro preservado para auditoria (RN-003).`;
        Object.assign(c, { status: NC_VOID_STATUS, voided_at: now, voided_by: (Auth.current() || {}).id || null, voided_by_name: actorName, void_reason: cpReason, void_kind: 'auto_overdue_equipment_inactive', void_previous_status: cp });
        audit('void', 'capas', c.id, { status: cp }, { status: NC_VOID_STATUS, void_kind: c.void_kind, nc_id: n.id, nc_code: n.code, equipment_tag: eq ? eq.tag_code : null }, cpReason, { full_name: actorName, role: 'SISTEMA', id: null });
      });
    });
  });
  return targets.length;
}
function nextNCCode() { return `NC-${seq('nc')}/${todayISO().slice(0, 4)}`; }
const capaOf = (nc) => DB.state.capas.find((c) => c.nc_id === nc.id);
async function createNC({ origin_type, description, severity, equipment_id, batch_id, complaint_id, opened_by, photos, source }) {
  const s = DB.state; const nc = { id: uid(), code: nextNCCode(), origin_type, description, severity: severity || 'Média', status: 'open', containment: '', root_cause: '', root_cause_method: '5 Porquês', action_plan: [], efficacy_due_date: null, efficacy_verified_at: null, efficacy_evidence: '', opened_by: opened_by || Auth.current().id, opened_at: nowUTC(), equipment_id: equipment_id || null, batch_id: batch_id || null, complaint_id: complaint_id || null, photos: photos || [], closed_by: null, closed_at: null, notes: source || '' };
  await DB.tx(() => { s.non_conformities.push(nc); const capa = { id: uid(), nc_id: nc.id, code: 'CAPA-' + seq('capa'), type: 'corrective', status: 'open', actions: [], efficacy_due_date: null, efficacy_verified_at: null, efficacy_evidence: '', created_at: nowUTC() }; s.capas.push(capa); audit('create', 'non_conformities', nc.id, null, { code: nc.code, severity, origin: origin_type, source }, 'Não Conformidade aberta'); notify(usersWithRole('RT', 'GQ').map((u) => u.id), severity === 'Crítica' || severity === 'Alta' ? 'NC crítica aberta' : 'Nova Não Conformidade', `${nc.code}: ${description.slice(0, 90)}`, { severity: severity === 'Crítica' ? 'critical' : 'info', link: '#/nc-capas/' + nc.id }); });
  return nc;
}
const capasOpen = () => DB.state.capas.filter(capaIsOpen);
async function checkOverdueOrdersForNC() {
  const s = DB.state; if (!s || !Auth.current()) return 0;
  await reconcileAutoOverdueNCs();
  const today = todayISO(); let created = 0;
  const plans = (s.equipment_maintenance_plans || []).filter((p) => p.is_applicable !== false && p.interval_days > 0 && p.next_due_at && p.next_due_at < today);
  for (const pl of plans) {
    const eq = by(s.equipment, pl.equipment_id);
    if (!eq || !equipmentIsActive(eq)) continue;
    const key = `auto_overdue:${pl.id}:${pl.next_due_at}`;
    /* Uma NC automática baixada (equipamento inativado) não impede nova abertura se o equipamento for reativado ainda com a ordem vencida. */
    const exists = (s.non_conformities || []).some((n) => n.notes === key && !ncIsVoid(n));
    if (exists) continue;
    const sev = (pl.maintenance_type === 'calibration' || pl.maintenance_type === 'thermal_check') ? 'Crítica' : 'Alta';
    await createNC({
      origin_type: 'Equipamento',
      description: `Ordem de execução vencida: ${eq.tag_code} (${eq.name}) — ${planLabel(pl)} venceu em ${fmtDate(pl.next_due_at)}.`,
      severity: sev,
      equipment_id: eq.id,
      source: key
    });
    created++;
  }
  return created;
}
async function closeCapa(capa, evidence, signature, justification, correctionPlan) {
  const j = String(justification || '').trim();
  const cp = String(correctionPlan || '').trim();
  if (!j) throw new AppError('Encerramento bloqueado: escreva a Justificativa da NC antes de fechar.');
  if (!cp) throw new AppError('Encerramento bloqueado: escreva o Plano de correção que foi feito antes de fechar.');
  const ev = String(evidence || '').trim() || `Justificativa: ${j} | Plano de correção: ${cp}`;
  if (!capa.efficacy_due_date || todayISO() < capa.efficacy_due_date) { /* verificação pode ser antecipada com justificativa, mas a data prevista é registrada */ }
  await DB.tx(() => { capa.status = 'closed'; capa.efficacy_verified_at = nowUTC(); capa.efficacy_evidence = ev; capa.closed_signature_id = signature.id; const nc = by(DB.state.non_conformities, capa.nc_id); if (nc) { nc.status = 'closed'; nc.closed_by = Auth.current().id; nc.closed_at = nowUTC(); nc.efficacy_verified_at = nowUTC(); nc.efficacy_evidence = ev; nc.justification = j; nc.correction_plan = cp; audit('close', 'non_conformities', nc.id, { status: 'verifying' }, { status: 'closed', justification: j, correction_plan: cp }, 'NC encerrada com justificativa e plano de correção'); } audit('esign', 'capas', capa.id, null, { hash: signature.content_sha256, evidence: ev, justification: j, correction_plan: cp }, 'CAPA encerrada com justificativa e plano de correção'); });
}

/* ---------- Reclamações / Tecnovigilância (RF-035 a RF-037, RN-012) ---------- */
const nextComplaintCode = () => `REC-${seq('rec')}/${todayISO().slice(0, 4)}`;
function notivisaDeadline(receivedAt) { const days = S().notivisa_rule_days; if (!days) return null; return addDays(receivedAt.slice(0, 10), +days); }
function complaintsCritical() { return DB.state.complaints.filter((c) => c.is_notivisa_reportable || c.severity === 'Grave'); }

/* ---------- Auditorias e FMEA (RF-038 a RF-040, RN-013) ---------- */
const auditorWarning = (auditorId, auditedArea) => { const u = userById(auditorId); if (!u || !auditedArea) return null; return u.department === auditedArea || (u.role === 'LIDER' && auditedArea === 'Produção') ? `Atenção (RN-013): o auditor ${u.full_name} pertence à área auditada (${auditedArea}). Boas práticas exigem imparcialidade — considere outro auditor ou registre a justificativa.` : null; };
const rpn = (s, o, d) => (+s || 0) * (+o || 0) * (+d || 0);
const fmeaBand = (v) => { const b = S().fmea_bands || { medium: 100, high: 200 }; return v >= b.high ? ['Alta', 'red'] : v >= b.medium ? ['Média', 'amber'] : ['Baixa', 'green']; };

/* ---------- Revisão Gerencial (RF-043) ---------- */
function compileManagementReview(period) {
  const s = DB.state; const [y, m] = period.split('-'); const inMonth = (iso) => iso && iso.slice(0, 7) === period;
  return { period, kpis: s.kpis.filter((k) => k.is_active).map((k) => ({ code: k.code, name: k.name, target: k.target_value, current: kpiCurrent(k).value })), audits: s.audits.filter((a) => a.status !== 'reported' || inMonth(((signatureFor('audits', a.id) || {}).signed_at || '').slice(0, 10))), ncs: s.non_conformities.filter((n) => !ncIsVoid(n) && (inMonth(n.opened_at.slice(0, 7)) || ncIsOpen(n))).map((n) => ({ code: n.code, severity: n.severity, status: n.status })), capas: s.capas.filter(capaIsOpen), complaints: s.complaints.filter((c) => inMonth(c.received_at.slice(0, 7)) || c.status !== 'answered'), changes: s.change_controls.filter((c) => c.status !== 'closed'), suppliers: s.suppliers.filter((x) => x.is_active !== false).map((x) => ({ name: x.name, score: x.annual_score, status: x.qualification_status, license_expiry: x.license_expiry })), trainings: { pending: s.training_acknowledgments.filter((a) => a.status === 'pending').length, done: s.training_acknowledgments.filter((a) => a.status === 'signed').length } };
}
async function createTempAccess({ name, registry, expires_at }) {
  require('documentos', 'V', 'Criar acesso temporário de auditor'); require('dossie', 'V', 'Criar acesso temporário de auditor');
  const t = { id: uid(), code: 'AUD-' + randomCode(8), name, registry: registry || '', expires_at, active: true, created_by: Auth.current().id, created_at: nowUTC() };
  await DB.tx(() => { DB.state.temp_access.push(t); audit('create', 'temp_access', t.id, null, { name, expires_at }, 'Acesso temporário somente leitura criado para auditor'); }); return t;
}

/* ---------- Produção (RF-022 a RF-025, RN-008) ---------- */
function fefoSuggestions(inputName) { return DB.state.input_lots.filter((l) => !inputName || l.input_name === inputName).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date)); }
function fefoCheck(lot) { const others = fefoSuggestions(lot.input_name).filter((x) => x.id !== lot.id); const earliest = others[0]; const expired = lot.expiry_date < todayISO(); const skipped = earliest && earliest.expiry_date < lot.expiry_date && earliest.expiry_date >= todayISO() && earliest.qty > 0; return { expired, skipped, earliest }; }
function canReleaseBatch(b) { if (b.status === 'released') return { ok: false, msg: 'Lote já liberado.' }; if (b.mandatory_inspections.some((i) => i.status !== 'approved')) return { ok: false, msg: 'Liberação bloqueada (RN-008): há inspeção obrigatória pendente.' }; const crit = DB.state.non_conformities.filter((n) => n.batch_id === b.id && n.status !== 'closed' && ['Crítica', 'Alta'].includes(n.severity)); if (crit.length) return { ok: false, msg: `Liberação bloqueada (RN-008): ${crit.length} NC(s) crítica(s) aberta(s) vinculada(s) ao lote sem decisão do RT.`, ncs: crit }; return { ok: true }; }
function dhrPDF(b) {
  const d = new PDFDoc({ orientation: 'portrait', title: `DHR ${b.batch_code}`, header: pdfHeader(`Dossiê do Lote (DHR) — ${b.batch_code}`, `${b.product_name} · OP ${b.erp_op_number || '—'} · ${fmtDate(b.started_at)} a ${fmtDate(b.finished_at)} · Status: ${STATUS_LABEL[b.status] || b.status}`, null) });
  d.heading('Identificação'); d.table([{ label: 'Campo', w: 1.2 }, { label: 'Valor', w: 2.5 }], [['Lote', b.batch_code], ['Produto', b.product_name], ['Ordem de produção (ERP)', b.erp_op_number], ['Quantidade planejada / produzida', `${b.planned_qty} / ${b.produced_qty}`], ['Reprocessadas', b.reworked_qty || 0], ['Máquinas', (b.machine_tags || []).join(', ') || '—'], ['Insumos', (b.inputs || []).map((i) => { const l = by(DB.state.input_lots, i.input_lot_id); const v = i.volume_id && typeof MaterialFlow !== 'undefined' ? by(DB.state.material_volumes || [], i.volume_id) : null; const name = i.material_name || (v && v.material_name) || (l && l.input_name) || 'Insumo'; const lot = i.supplier_lot || (v && v.supplier_lot) || (l && l.lot_code) || '—'; const volc = i.volume_code || (v && v.code); return `${name}${volc ? ' volume ' + volc : ''} lote ${lot}${i.supplier_name ? ' (' + i.supplier_name + ')' : ''} — ${i.qty} ${(v && v.unit) || 'un'}${i.expiry_date || (v && v.expiry_date) || (l && l.expiry_date) ? ' · val. ' + fmtDate(i.expiry_date || (v && v.expiry_date) || (l && l.expiry_date)) : ''}`; }).join('; ') || '—'], ['Inspeções', b.mandatory_inspections.map((i) => `${i.name}: ${i.status === 'approved' ? 'Aprovada' : i.status === 'rejected' ? 'Reprovada' : 'Pendente'}`).join('; ')], ['Liberação', b.released_by ? `${userName(b.released_by)} em ${fmtDate(b.released_at)}` : 'Pendente']]);
  if ((b.inputs || []).length) {
    d.heading('Matérias-primas consumidas — rastreabilidade por volume/QR');
    d.table([{ label: 'Volume (QR)', w: 1.5 }, { label: 'Matéria-prima', w: 1.8 }, { label: 'Lote do fornecedor', w: 1.2 }, { label: 'Fornecedor', w: 1.7 }, { label: 'Validade', w: 0.9 }, { label: 'Qtde', w: 0.6 }], b.inputs.map((i) => { const l = by(DB.state.input_lots, i.input_lot_id); const v = i.volume_id && typeof MaterialFlow !== 'undefined' ? by(DB.state.material_volumes || [], i.volume_id) : null; const volc = i.volume_code || (v && v.code) || '—'; return [`${volc}${i.qr_token || (v && v.qr_token) ? ' · QR ' + String(i.qr_token || v.qr_token).slice(0, 10) + '…' : ''}`, i.material_name || (v && v.material_name) || (l && l.input_name) || '—', i.supplier_lot || (v && v.supplier_lot) || (l && l.lot_code) || '—', i.supplier_name || (v && v.supplier_name) || '—', fmtDate(i.expiry_date || (v && v.expiry_date) || (l && l.expiry_date)), `${i.qty} ${(v && v.unit) || 'un'}`]; }));
  }
  const subs = DB.state.form_submissions.filter((s) => s.batch_id === b.id); if (subs.length) { d.heading('Registros de qualidade vinculados'); d.table([{ label: 'RQ', w: 2 }, { label: 'Data', w: 1 }, { label: 'Situação', w: 1 }], subs.map((s) => { const t = templateVersionOf(s); return [t ? t.name : 'RQ', fmtDate((s.sp_submitted_at || '').slice(0, 10)), STATUS_LABEL[s.status]]; })); }
  const ncs = DB.state.non_conformities.filter((n) => n.batch_id === b.id); if (ncs.length) { d.heading('Não conformidades / reprocessos'); d.table([{ label: 'Código', w: 1 }, { label: 'Descrição', w: 3 }, { label: 'Situação', w: 1 }], ncs.map((n) => [n.code, n.description, STATUS_LABEL[n.status]])); }
  d.heading('Liberação final'); d.signatures(sigBlock('production_batches', b.id, 'Responsável Técnico')); return d.build();
}

/* ---------- Fornecedores (RF-026 a RF-028, RN-009) ---------- */
function supplierStatus(sup) { const evals = DB.state.supplier_evaluations.filter((e) => e.supplier_id === sup.id); const avg = evals.length ? Math.round(sum(evals, (e) => e.score) / evals.length) : (sup.annual_score || 0); sup.annual_score = avg; const target = S().supplier_target_score || 70; const licExpired = sup.license_expiry && sup.license_expiry < todayISO(); if (sup.qualification_status === 'Bloqueado') return 'Bloqueado'; if (licExpired || avg < target) return 'Reavaliação / Restrição'; return sup.qualification_status || 'Qualificado'; }
