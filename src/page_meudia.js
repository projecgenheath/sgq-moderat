/* ============================================================
   PÁGINA — Painel "Meu Dia" (RF-001 a RF-003, RN-001), leitura de
   QR Code e ações rápidas por equipamento (RF-017, RNF-005).
   ============================================================ */
Routes.meu_dia = { module: 'meu_dia', render: async (p, q, main) => {
  require('meu_dia', 'V'); const s = DB.state; const u = Auth.current() || Auth.display(); const role = Auth.isTempAuditor() ? 'AUDITOR' : u.role;
  /* Reconciliação idempotente antes de contar: NCs automáticas de equipamentos inativados recebem baixa lógica. */
  if (typeof reconcileAutoOverdueNCs === 'function') await reconcileAutoOverdueNCs();
  materializeRoutines(s, S().horizon_days);
  const today = todayISO(); const week = addDays(today, 7); const isOper = role === 'OPERADOR';
  /* Mesma regra da página Ingestão IA (ingestionQueue): só a versão mais recente e viva de cada upload conta.
     Jobs ready_review antigos de uploads já aprovados são histórico (substituídos), não rascunhos pendentes. */
  const queue = ingestionQueue();
  const reviews = queue.map((x) => x.current).filter((j) => j.status === 'ready_review' && uploadIsLive(by(s.document_uploads, j.upload_id)));
  const myExecs = isOper ? s.routine_executions.filter((e) => e.executed_by === u.id && e.status === 'done').length : null;
  const execs = s.routine_executions.filter((e) => ['pending', 'overdue'].includes(e.status) && e.due_date <= week).filter((e) => { const r = routineOf(e); if (isOper) return r && (r.target_department === u.department || !r.target_department); return true; });
  const late = execs.filter((e) => e.status === 'overdue').length; const soon = execs.filter((e) => e.status === 'pending').length;
  /* Equipamentos: só equipamentos ativos e contagem por equipamento distinto (não por plano). */
  const eqSum = equipmentPlanSummary(); const eqWarn = eqSum.warn, eqLate = eqSum.late;
  const expiring = s.documents.filter((d) => d.status === 'active').map((d) => ({ d, left: activeVersionOf(d) ? daysToExpire(activeVersionOf(d)) : null })).filter((x) => x.left != null && x.left <= 60);
  const expired = expiring.filter((x) => x.left <= 0).length;
  const ncs = s.non_conformities.filter(ncIsOpen); const critNc = ncs.filter((n) => ['Crítica', 'Alta'].includes(n.severity));
  const compl = s.complaints.filter((c) => c.status !== 'answered' && c.status !== 'recall_done'); const critCompl = complaintsCritical();
  const acks = s.training_acknowledgments.filter((a) => a.status === 'pending' && (isOper ? a.user_id === u.id : true)); const ackLate = acks.filter((a) => a.due_date < today).length;
  /* ---- itens fixados por criticidade sanitária (RN-001) ---- */
  const pinned = []; critCompl.forEach((c) => pinned.push({ ico: '🔴', text: `Reclamação ${c.code} ${c.is_notivisa_reportable ? '(potencialmente notificável ao Notivisa)' : '(grave)'} sem resposta`, href: '#/reclamacoes/' + c.id, btn: 'Abrir' }));
  equipmentCriticalAlerts().forEach(({ eq, plan }) => pinned.push({ ico: '🌡️', text: `${eq.tag_code} ${eq.name}: ${planLabel(plan)} vencida — equipamento crítico`, href: '#/equipamentos/' + eq.id, btn: 'Abrir' }));
  /* ---- ações prioritárias por perfil (RF-002) ---- */
  const acts = [];
  if (can('ingestao', 'V') && !Auth.isTempAuditor()) reviews.forEach((j) => { const up = by(s.document_uploads, j.upload_id); acts.push({ ico: '✨', sev: 'high', text: `IA: revisar extração de ${up ? up.original_filename : 'documento'}${j.diff_mode ? ' (modo diff — nova revisão)' : ''}`, href: '#/ingestao/' + j.id, btn: 'Revisar' }); });
  if (can('agenda', 'C') && !Auth.isTempAuditor()) execs.filter((e) => !isOper || true).slice(0, 6).forEach((e) => { const r = routineOf(e); if (!r) return; const pop = popOfRoutine(r); acts.push({ ico: e.status === 'overdue' ? '🔴' : '📅', sev: e.status === 'overdue' ? 'high' : 'mid', text: `Rotina: ${r.title}${pop ? ' (' + pop.doc.code + ')' : ''} — vence ${fmtDate(e.due_date)}`, href: '#/agenda?exec=' + e.id, btn: e.status === 'overdue' ? 'Tratar' : 'Executar' }); });
  s.routine_executions.filter((e) => e.status === 'done' && e.form_submission_id && !e.verified).filter((e) => { const r = routineOf(e); return r && /confer|verific|aprova/i.test(r.title); }).slice(0, 4).forEach((e) => acts.push({ ico: '✍️', sev: 'mid', text: `Conferência mensal pendente de assinatura do RT — ${routineOf(e).title}`, href: '#/registros/' + e.form_submission_id, btn: 'Assinar' }));
  s.form_submissions.filter((f) => f.status === 'draft' && f.submitted_by === u.id).slice(0, 5).forEach((f) => { const t = templateVersionOf(f); acts.push({ ico: '📝', sev: 'mid', text: `Rascunho de registro: ${t ? t.name : 'RQ'} aguardando assinatura`, href: '#/registros/' + f.id, btn: 'Finalizar' }); });
  if (can('nc_capa', 'A')) s.capas.filter((c) => capaIsOpen(c) && (c.status === 'verifying' || (c.status === 'executing' && c.efficacy_due_date && today >= c.efficacy_due_date))).slice(0, 5).forEach((c) => acts.push({ ico: '🧪', sev: 'high', text: `CAPA ${c.code}: verificação de eficácia ${c.efficacy_due_date && today >= c.efficacy_due_date ? 'vencida' : 'agendada'} (${fmtDate(c.efficacy_due_date)})`, href: '#/nc-capas/' + c.nc_id, btn: 'Verificar' }));
  if (can('documentos', 'A')) documentAlerts().filter((a) => a.level === 'alert').forEach((a) => acts.push({ ico: '📄', sev: a.left <= 15 ? 'high' : 'mid', text: `${a.doc.code} ${a.doc.title} vence em ${a.left} dias`, href: '#/documentos/' + a.doc.id, btn: 'Abrir' }));
  if (can('reclamacoes', 'C')) compl.filter((c) => !critCompl.includes(c)).slice(0, 5).forEach((c) => acts.push({ ico: '📩', sev: 'mid', text: `Reclamação ${c.code} — ${STATUS_LABEL[c.status] || c.status}`, href: '#/reclamacoes/' + c.id, btn: 'Tratar' }));
  if (can('treinamentos', 'A')) acks.filter((a) => a.user_id === u.id).forEach((a) => { const v = by(s.document_versions, a.document_version_id); const d = v && docOfVersion(v); acts.push({ ico: '🎓', sev: a.due_date < today ? 'high' : 'mid', text: `Ciência pendente: ${d ? d.code + ' ' + d.title : 'documento'} ${v ? v.revision_code : ''}`, href: '#/treinamentos', btn: 'Ler e assinar' }); });
  if (can('documentos', 'A')) s.change_controls.filter((c) => c.status === 'pending_approval' && !(c.approvals || []).some((a) => a.user_id === u.id && a.approved)).slice(0, 5).forEach((c) => acts.push({ ico: '🔀', sev: 'mid', text: `Controle de mudança ${c.code} aguarda sua aprovação`, href: '#/nc-capas?tab=mudancas', btn: 'Avaliar' }));
  if (can('kpis', 'A')) s.management_reviews.filter((m) => m.status === 'draft' && !(m.signatures || []).some((x) => x.user_id === u.id)).forEach((m) => acts.push({ ico: '📋', sev: 'mid', text: `Revisão Gerencial ${monthLabel(m.period)} pronta para assinatura`, href: '#/kpis?tab=gerencial', btn: 'Assinar' }));
  if (can('producao', 'A')) s.production_batches.filter((b) => b.status === 'inspection').forEach((b) => acts.push({ ico: '🧶', sev: 'mid', text: `Lote ${b.batch_code} em inspeção — liberação pelo RT`, href: '#/producao/' + b.id, btn: 'Abrir' }));
  if (can('fornecedores', 'V')) s.suppliers.filter((x) => x.is_active !== false && supplierStatus(x) === 'Reavaliação / Restrição').forEach((f) => acts.push({ ico: '🚚', sev: 'mid', text: `Fornecedor ${f.name}: Reavaliação / Restrição (RN-009)`, href: '#/fornecedores/' + f.id, btn: 'Avaliar' }));
  if (isOper) { const sewing = s.equipment.filter((e) => e.category === 'Máquina de Costura' && e.status === 'Ativo'); const sql = s.form_templates.find((t) => t.is_active && t.quick_mobile_mode === 'batch_grid'); if (sql && can('formularios', 'C')) acts.push({ ico: '🧼', sev: 'mid', text: `Lançamento rápido: limpeza diária de ${sewing.length} máquinas (1 toque por máquina)`, href: '#/registros/rapido/' + sql.id, btn: 'Lançar' }); const sgl = s.form_templates.find((t) => t.is_active && t.quick_mobile_mode === 'single_tap'); if (sgl && can('formularios', 'C')) acts.push({ ico: '👗', sev: 'mid', text: 'Ajuste pós-venda: limpeza da máquina OV.003 em 1 toque', href: '#/registros/rapido/' + sgl.id, btn: 'Registrar' }); }
  if (isSeededEmpty() && can('admin', 'C')) acts.unshift({ ico: '🧪', sev: 'mid', text: 'Sistema recém-instalado: carregar conjunto de demonstração (documentos, rotinas, registros) ou enviar seus próprios POPs/RQs', href: '#/meu-dia?demo=1', btn: 'Carregar demonstração' });
  const sevRank = { high: 0, mid: 1 };
  acts.sort((a, b) => (sevRank[a.sev] ?? 2) - (sevRank[b.sev] ?? 2));
  const card = (cls, lbl, val, sub, href) => `<div class="stat ${cls} card" data-href="${href}"><div class="lbl">${lbl}</div><div class="val">${val}</div><div class="sub">${sub}</div></div>`;
  const recent = s.audit_logs.slice(-8).reverse();
  /* Fluxo por upload (uma linha por envio vivo = última versão), igual à fila da Ingestão IA. */
  const flowCurrent = queue.map((x) => x.current);
  const flow = [['Enviados', flowCurrent.length], ['Extração IA', flowCurrent.filter((j) => ['queued', 'processing', 'failed'].includes(j.status)).length], ['Revisão do RT', reviews.length], ['Ativados', flowCurrent.filter((j) => j.status === 'approved').length], ['Ciência da equipe', s.training_acknowledgments.filter((a) => a.status === 'signed').length + '/' + s.training_acknowledgments.length]];
  main.innerHTML = `${crumbs([{ label: 'Meu Dia' }])}
    ${pinned.length ? `<div class="alert err mb12"><div><b>Itens críticos fixados (RN-001 — risco à segurança do paciente e autuação)</b>${pinned.map((x) => `<div class="row mt8"><span>${x.ico}</span><span class="grow">${esc(x.text)}</span><a class="btn xs danger" href="${x.href}">${x.btn}</a></div>`).join('')}</div></div>` : ''}
    ${q.demo === '1' ? `<div class="alert info mb12">🧪 Carregar o conjunto de demonstração? Isso cria usuários de teste, documentos (POP-010, RQ-022, POP-021, RQ-033, MAN-001) via ingestão, registros e históricos. <button class="btn sm primary" id="btn-demo" style="margin-left:8px">Carregar demonstração</button></div>` : ''}
    <div class="page-head"><div><h1>Meu Dia — ${new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: SP_TZ }).format(new Date())}</h1><div class="marquee">Perfil: ${esc(u.role_name)}${u.registry ? ' · ' + esc(u.registry) : ''} · ${COMPANY.name}</div></div><div class="row">${can('agenda', 'V') ? '<a class="btn" href="#/agenda">📅 Agenda</a>' : ''}${can('formularios', 'V') ? '<a class="btn" href="#/formularios">📝 Registros</a>' : ''}</div></div>
    <div class="grid4">
      ${can('ingestao', 'V') && role !== 'AUDITOR' ? card(reviews.length ? 'warn' : 'ok', 'Rascunhos de IA', reviews.length, reviews.length ? 'para revisar' : 'tudo revisado', '#/ingestao') : ''}
      ${card(late ? 'late' : soon ? 'warn' : 'ok', 'Rotinas hoje / 7 dias', execs.length, late ? `${late} atrasada(s), ${soon} no prazo` : `${soon} no prazo`, '#/agenda')}
      ${can('equipamentos', 'V') ? card(eqLate ? 'late' : eqWarn ? 'warn' : 'ok', 'Equipamentos', eqLate + eqWarn, `${eqLate} atrasado(s) · ${eqWarn} vence(m) em breve`, '#/equipamentos') : ''}
      ${can('documentos', 'V') ? card(expired ? 'late' : expiring.length ? 'warn' : 'ok', 'Documentos a vencer', expiring.length, `${expired} vencido(s) · janela de 60 dias`, '#/documentos') : ''}
      ${can('nc_capa', 'V') ? card(critNc.length ? 'late' : ncs.length ? 'warn' : 'ok', 'NCs / CAPAs abertas', ncs.length, `${critNc.length} crítica(s)`, '#/nc-capas') : ''}
      ${can('reclamacoes', 'V') ? card(critCompl.length ? 'late' : compl.length ? 'warn' : 'ok', 'Reclamações pendentes', compl.length, `${critCompl.length} grave(s) / notificável(is)`, '#/reclamacoes') : ''}
      ${can('treinamentos', 'V') ? card(ackLate ? 'late' : acks.length ? 'warn' : 'ok', 'Treinamentos sem ciência', acks.length, `${ackLate} atrasada(s)`, '#/treinamentos') : ''}
    </div>
    <div class="grid2 mt16">
      <div class="card"><h2>Ações Prioritárias para Você</h2>${acts.length ? `<div class="action-list">${acts.slice(0, 12).map((a) => `<div class="act"><span class="ico">${a.ico}</span><span class="grow">${esc(a.text)}</span><a class="btn sm ${a.sev === 'high' ? 'danger' : 'primary'}" href="${a.href}">${a.btn}</a></div>`).join('')}</div>` : emptyState('✅', 'Nenhuma ação pendente para o seu perfil.')}</div>
      <div class="card"><h2>Fluxo de Ingestão Inteligente <small>(canvas)</small></h2>
        <div class="stepper">${flow.map((f, i) => `${i ? '<span class="arrow"></span>' : ''}<span class="step ${i === 2 && reviews.length ? 'now' : i === 1 && flow[1][1] ? 'now' : f[1] ? 'done' : ''}">${f[0]}<b style="margin-left:6px">${f[1]}</b></span>`).join('')}</div>
        <h2 class="mt16">Fluxo NC → CAPA <small>(canvas)</small></h2>
        <div class="stepper overflow-x-auto">${NC_STAGES.map(([k, l], i) => `${i ? '<span class="arrow"></span>' : ''}<span class="step ${s.non_conformities.some((n) => n.status === k) ? (k === 'closed' ? 'done' : 'now') : ''}">${l}<b style="margin-left:6px">${s.non_conformities.filter((n) => n.status === k).length}</b></span>`).join('')}</div>
        <p class="hint mt8">Etapas destacadas indicam itens aguardando ação (bloqueadas ou pendentes de assinatura).</p>
        ${can('ingestao', 'V') && role !== 'AUDITOR' ? '<a class="btn sm mt8" href="#/ingestao">Ir para Ingestão IA</a>' : ''}</div>
    </div>
    ${can('dossie', 'R') ? `<div class="card mt16"><h2>Atividade recente (trilha de auditoria)</h2>${recent.length ? `<table class="tbl"><thead><tr><th>Quando (UTC-3)</th><th>Quem</th><th>Ação</th><th>Registro</th></tr></thead><tbody>${recent.map((l) => `<tr><td class="nowrap">${esc(l.sp_time.replace('T', ' ').slice(0, 16))}</td><td>${esc(l.actor_name)}</td><td>${esc(humanAction(l.action))}</td><td>${esc(l.entity_name)}${l.entity_id ? ' · ' + esc(l.entity_id.slice(0, 8)) : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum evento ainda.</p>'}</div>` : ''}
    ${myExecs != null ? `<p class="hint mt12">Você concluiu ${myExecs} rotina(s) registradas pelo sistema (visão "próprias" do perfil Operador).</p>` : ''}`;
  main.querySelectorAll('[data-href]').forEach((c) => (c.onclick = () => (location.hash = c.dataset.href)));
  const bd = main.querySelector('#btn-demo'); if (bd) bd.onclick = async () => { bd.disabled = true; try { await loadDemo(); toast('Conjunto de demonstração carregado.', 'ok'); route(); } catch (e) { toast(e.message, 'err'); } };
}};

/* ---------- Leitura de QR Code (câmera via BarcodeDetector; fallback por TAG) ---------- */
Pages.qr = {
  stream: null,
  scan() {
    const stop = () => { if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; } };
    const go = (text) => { const raw = String(text || ''); const m = /([A-F0-9]{20})/i.exec(raw) || /qr\/([A-Za-z0-9_-]+)/.exec(raw); const tok = m ? m[1].toUpperCase() : null; const tag = /\b(MOD|INS|GA|OV|Z|T|3\.P)\.(\d{3})\b/.exec(raw); const eq = tok ? DB.state.equipment.find((e) => String(e.qr_token || '').toUpperCase() === tok) : tag ? DB.state.equipment.find((e) => e.tag_code === tag[0]) : null; const vol = !eq && tok ? (DB.state.material_volumes || []).find((v) => String(v.qr_token || '').toUpperCase() === tok) : null; stop(); modalEl.close(); if (eq) location.hash = '#/qr/' + eq.qr_token; else if (vol) location.hash = '#/qr/' + vol.qr_token; else toast('QR Code não reconhecido: ' + esc(raw), 'err'); };
    const modalEl = modal({ title: 'Ler QR Code — máquina ou volume de matéria-prima', body: `<video class="w100" id="qr-video" autoplay muted playsinline style="background:#000;border-radius:10px;max-height:320px"></video><div id="qr-status" class="hint mt8">Iniciando câmera…</div><div class="row mt12"><input type="text" id="qr-tag" placeholder="Ou digite a TAG (OV.001) ou o código do volume (MP-2026-0001-01)"><button class="btn primary" id="qr-go">Abrir ficha</button></div>`, foot: '<button class="btn" data-a="close">Fechar</button>', onMount: (b, close) => { b.parentElement.querySelector('[data-a=close]').onclick = () => { stop(); close(); }; b.querySelector('#qr-go').onclick = () => { const typed = b.querySelector('#qr-tag').value.trim(); const eq = DB.state.equipment.find((e) => String(e.tag_code || '').toUpperCase() === typed.toUpperCase()); const vol = typeof MaterialFlow !== 'undefined' ? MaterialFlow.volumeById(typed) : null; if (eq) { stop(); close(); location.hash = '#/qr/' + eq.qr_token; } else if (vol) { stop(); close(); location.hash = '#/qr/' + vol.qr_token; } else toast('TAG ou código de volume não encontrado.', 'err'); };
      (async () => { try { if (!navigator.mediaDevices) throw new Error('Câmera indisponível neste navegador (requer HTTPS ou contexto seguro).'); this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); const v = b.querySelector('#qr-video'); v.srcObject = this.stream; const st = b.querySelector('#qr-status');
          if ('BarcodeDetector' in window) { const det = new BarcodeDetector({ formats: ['qr_code'] }); st.textContent = 'Aponte para o QR da máquina ou do rótulo do volume…'; const loop = async () => { if (!this.stream) return; try { const codes = await det.detect(v); if (codes.length) return go(codes[0].rawValue); } catch (e) {} requestAnimationFrame(loop); }; loop(); }
          else { st.textContent = 'Reconhecimento automático não suportado neste navegador. Digite a TAG/código do volume ou use Chrome/Android.'; }
        } catch (e) { b.querySelector('#qr-status').textContent = 'Câmera indisponível: ' + e.message + ' — digite a TAG ou o código do volume.'; } })(); } });
  }
};
/* ---------- Rota QR: ficha rápida + ações grandes (RF-017) ---------- */
Routes.qr = { module: 'equipamentos', render: async (p, q, main) => {
  require('equipamentos', 'V'); const token = p[0];
  // QR de volume de matéria-prima: abre a ficha do volume (permissão Fornecedores › Visualizar)
  const vol = typeof MaterialFlow !== 'undefined' ? (MaterialFlow.ensure(DB.state), MaterialFlow.volumeById(decodeURIComponent(token || ''))) : null;
  if (vol) {
    if (!can('fornecedores', 'V')) throw new AppError('Este QR pertence a um volume de matéria-prima (' + vol.code + '). Seu perfil não tem permissão para visualizar volumes — requer Fornecedores › Visualizar.');
    await Routes.volumes.render([vol.id], q, main); return;
  }
  const eq = DB.state.equipment.find((e) => e.qr_token === token); if (!eq) throw new AppError('QR Code não reconhecido: nenhum equipamento ou volume de matéria-prima encontrado para este código.');
  const plans = DB.state.equipment_maintenance_plans.filter((x) => x.equipment_id === eq.id); const logs = equipmentLogs(eq.id).slice(0, 5);
  const quick = (label, sub, href, primary) => `<a class="btn big ${primary ? 'primary' : ''}" style="flex:1 1 46%" href="${href}"><span>${label}</span></a>`;
  const cleanPlan = plans.find((x) => x.maintenance_type === 'cleaning_daily'); const sgl = DB.state.form_templates.find((t) => t.is_active && t.quick_mobile_mode === 'single_tap'); const sql = DB.state.form_templates.find((t) => t.is_active && t.quick_mobile_mode === 'batch_grid');
  main.innerHTML = `${crumbs([{ label: 'Equipamentos', href: '#/equipamentos' }, { label: eq.tag_code }])}
    <div class="card" style="background:var(--primary);color:var(--on-solid)"><div class="row"><div><h2 style="color:var(--on-solid);margin:0">${esc(eq.tag_code)}</h2><div>${esc(eq.name)}</div><small>${esc(eq.department)} · ${esc(eq.category)} · ${badge(STATUS_LABEL[eq.status] || eq.status, STATUS_COLOR[eq.status])}</small></div><span style="font-size:40px;margin-left:auto">🧵</span></div></div>
    ${eq.critical_params_json?.temp_min ? `<div class="alert warn mt12">🌡️ Faixa operacional obrigatória: ${eq.critical_params_json.temp_min} a ${eq.critical_params_json.temp_max} ${eq.critical_params_json.unit}. Último valor: ${logs.find((l) => l.measured_value != null) ? logs.find((l) => l.measured_value != null).measured_value + ' ' + eq.critical_params_json.unit : '—'}</div>` : ''}
    <h3 class="mt16">Ações rápidas</h3>
    <div class="row gap6">${can('equipamentos', 'C') && cleanPlan ? quick('🧼 Registrar limpeza', 'hoje', '#/registros/rapido/' + (sql ? sql.id : 'none') + '?eq=' + eq.tag_code, true) : ''}${can('equipamentos', 'C') ? quick('🔧 Registrar manutenção', '', '#/equipamentos/' + eq.id + '/registrar') : ''}${can('formularios', 'C') && sgl && eq.tag_code === 'OV.003' ? quick('👗 Ajuste Pós-Venda', '1 toque', '#/registros/rapido/' + sgl.id + '?eq=' + eq.tag_code) : ''}${can('equipamentos', 'C') ? quick('🚑 Abrir chamado corretivo', 'com OS', '#/equipamentos/' + eq.id + '/registrar?tipo=corrective') : ''}<a class="btn" style="flex:1 1 46%" href="#/equipamentos/${eq.id}">📄 Ficha completa</a></div>
    <h3 class="mt16">Situação por tipo de manutenção</h3>
    <div class="list-group">${plans.map((pl) => { const st = planStatus(pl); return `<div class="li"><span class="dot ${st === 'ok' ? 'green' : st === 'warn' ? 'amber' : st === 'late' ? 'red' : 'blue'}"></span><span class="grow"><b>${esc(planLabel(pl))}</b><br><small>Última: ${fmtDate(pl.last_done_at)} · Próxima: ${fmtDate(pl.next_due_at)} · ${pl.interval_days ? pl.interval_days + ' dias' : 'sem prazo'}</small></span>${pl.interval_days ? badge(STATUS_LABEL[st] || 'Pendente', STATUS_COLOR[st] || 'blue') : badge('por evento', 'blue')}</div>`; }).join('') || '<span class="muted">Nenhum plano configurado.</span>'}</div>
    <h3 class="mt16">Últimos registros (histórico imutável)</h3>
    ${logs.length ? `<table class="tbl"><thead><tr><th>Data</th><th>Tipo</th><th>Resultado</th></tr></thead><tbody>${logs.map((l) => `<tr><td>${fmtDate(l.executed_date)}</td><td>${esc(MT_LABEL[l.maintenance_type] || l.maintenance_type)}</td><td>${esc(l.result_status)}${l.measured_value != null ? ' · ' + l.measured_value + ' °C' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Sem registros ainda.</p>'}`;
} };

/* ---------- Página pública de validação por QR Code (sem login) ---------- */
async function fetchPublicQRData(token) {
  const clean = String(token || '').trim();
  if (!clean) return null;
  if (typeof Cloud !== 'undefined' && Cloud.enabled()) {
    try {
      const c = Cloud.cfg();
      const r = await fetch(c.url + '/rest/v1/rpc/get_equipment_by_qr', {
        method: 'POST',
        headers: { apikey: c.anon, Authorization: 'Bearer ' + c.anon, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: clean })
      });
      if (r.ok) {
        const data = await r.json();
        if (data && data.equipment) return { source: 'cloud', ...data };
      }
    } catch (e) { console.warn('QR RPC:', e); }
  }
  const s = DB.state;
  const eq = s && Array.isArray(s.equipment) ? s.equipment.find((e) => e.qr_token === clean) : null;
  if (!eq) return null;
  const plans = (s.equipment_maintenance_plans || []).filter((p) => p.equipment_id === eq.id && p.is_applicable !== false);
  const logs = (s.equipment_maintenance_logs || []).filter((l) => l.equipment_id === eq.id).sort((a, b) => (b.executed_date || '').localeCompare(a.executed_date || '')).slice(0, 5);
  return { source: 'local', equipment: eq, plans, logs };
}
async function submitPublicQRValidation(payload) {
  if (typeof Cloud !== 'undefined' && Cloud.enabled()) {
    const c = Cloud.cfg();
    const r = await fetch(c.url + '/rest/v1/rpc/submit_equipment_qr_log', {
      method: 'POST',
      headers: { apikey: c.anon, Authorization: 'Bearer ' + c.anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_token: payload.token,
        p_maintenance_type: payload.maintenance_type,
        p_operator_name: payload.operator_name,
        p_result_status: payload.result_status,
        p_measured_value: payload.measured_value != null && payload.measured_value !== '' ? Number(payload.measured_value) : null,
        p_os_number: payload.os_number || '',
        p_notes: payload.notes || '',
        p_executed_date: payload.executed_date,
        p_executed_time: payload.executed_time
      })
    });
    if (r.ok) {
      const res = await r.json();
      if (res && res.ok) return { source: 'cloud', ...res };
      throw new AppError((res && res.error) || 'Não foi possível salvar a validação.');
    }
    const errTxt = await r.text().catch(() => '');
    throw new AppError('Erro ao salvar no servidor: ' + errTxt.slice(0, 120));
  }
  const s = DB.state;
  const eq = s && s.equipment.find((e) => e.qr_token === payload.token);
  if (!eq) throw new AppError('Equipamento não encontrado.');
  let plan = s.equipment_maintenance_plans.find((p) => p.equipment_id === eq.id && p.maintenance_type === payload.maintenance_type);
  if (!plan && payload.maintenance_type === 'corrective') {
    plan = { id: uid(), equipment_id: eq.id, maintenance_type: 'corrective', interval_days: null, is_applicable: true, acceptable_range_json: null, last_done_at: null, next_due_at: null, source_version_id: null, created_at: nowUTC() };
    s.equipment_maintenance_plans.push(plan);
  }
  if (!plan) throw new AppError('Tipo de manutenção não encontrado para este equipamento.');
  const defInterval = typeof defaultIntervalForMaintenance === 'function' ? defaultIntervalForMaintenance(plan.maintenance_type) : null;
  if (defInterval && !(Number(plan.interval_days) > 0)) plan.interval_days = defInterval;
  const log = {
    id: uid(), equipment_id: eq.id, plan_id: plan.id, maintenance_type: payload.maintenance_type,
    executed_at: `${payload.executed_date}T${payload.executed_time || '10:00:00'}-03:00`,
    executed_date: payload.executed_date, executed_by: null, operator_name: payload.operator_name, via_qr: true,
    result_status: payload.result_status || 'Conforme',
    measured_value: payload.measured_value != null && payload.measured_value !== '' ? +payload.measured_value : null,
    os_number: payload.os_number || '', certificate_path: null, notes: payload.notes || '',
    signature_id: null, routine_execution_id: null, form_submission_id: null, created_at: nowUTC()
  };
  await DB.tx(() => {
    s.equipment_maintenance_logs.push(log);
    if (!plan.last_done_at || plan.last_done_at < payload.executed_date) {
      plan.last_done_at = payload.executed_date;
      plan.next_due_at = plan.interval_days ? addDays(payload.executed_date, plan.interval_days) : null;
    } else if (plan.last_done_at === payload.executed_date && plan.interval_days && !plan.next_due_at) {
      plan.next_due_at = addDays(plan.last_done_at, plan.interval_days);
    }
    s.audit_logs.push({ id: uid(), action: 'create', entity_name: 'equipment_maintenance_logs', entity_id: log.id, actor_name: payload.operator_name + ' (QR)', sp_time: nowUTC(), summary: `Validação via QR: ${planLabel(plan)} — ${eq.tag_code}` });
  });
  return { source: 'local', ok: true, next_due_at: plan.next_due_at };
}
async function renderPublicQR(token) {
  /* v2.6.4: libera a rolagem do documento nesta página (celular) e mantém o tema salvo */
  if (typeof enterPublicQRMode === 'function') enterPublicQRMode();
  else { document.documentElement.classList.add('sgq-public-root'); document.body.classList.add('sgq-public'); }
  document.body.innerHTML = `<div style="min-height:100vh;background:var(--bg);padding:16px;display:flex;justify-content:center;align-items:flex-start"><div class="card" style="width:100%;max-width:560px"><h2>Validar Equipamento</h2><p class="hint">Carregando dados do QR Code…</p></div></div>`;
  const data = await fetchPublicQRData(token);
  if (!data || !data.equipment) {
    const isVol = typeof MaterialFlow !== 'undefined' && !!MaterialFlow.volumeByToken(token);
    document.body.innerHTML = `<div style="min-height:100vh;background:var(--bg);padding:16px;display:flex;justify-content:center;align-items:flex-start"><div class="card" style="width:100%;max-width:560px"><h2>${isVol ? 'Volume de matéria-prima' : 'QR Code não encontrado'}</h2><p class="mt8">${isVol ? 'Este QR identifica um volume de matéria-prima. A ficha do volume (dados, aprovação, histórico e rastreabilidade) é acessível após entrar no sistema com um perfil autorizado (RT, Diretoria, GQ, Líder ou Auditor).' : 'Não localizamos nenhum equipamento ou volume de matéria-prima para este código.'}</p><p class="hint mt8">Verifique se a etiqueta está atualizada ou entre no sistema completo.</p><div class="row mt16"><button class="btn primary" id="qr-login">Entrar no sistema</button></div></div></div>`;
    document.getElementById('qr-login').onclick = () => { location.hash = ''; renderLogin(); };
    return;
  }
  const eq = data.equipment;
  const plans = (data.plans || []).filter((p) => p.is_applicable !== false);
  const logs = data.logs || [];
  const hasCorr = plans.some((p) => p.maintenance_type === 'corrective');
  const planOpts = [
    ...plans.map((p) => ({ value: p.maintenance_type, label: `${planLabel(p)}${p.interval_days ? ` (${p.interval_days} dias)` : ' (por evento)'}`, range: p.acceptable_range_json })),
    ...(hasCorr ? [] : [{ value: 'corrective', label: 'Manutenção Corretiva (por evento)', range: null }])
  ];
  const nowSP = spParts();
  const timeNow = `${pad2(nowSP.h)}:${pad2(nowSP.mi)}`;
  const cp = eq.critical_params_json || {};
  document.body.innerHTML = `<div style="min-height:100vh;background:var(--bg);padding:16px;display:flex;justify-content:center;align-items:flex-start">
    <div style="width:100%;max-width:600px">
      <div class="card" style="background:var(--primary);color:var(--on-solid);margin-bottom:12px">
        <div class="row" style="align-items:center">
          <div>
            <small style="opacity:.85">SGQ Moderat · Validação via QR Code</small>
            <h2 style="color:var(--on-solid);margin:2px 0">${esc(eq.tag_code)} — ${esc(eq.name)}</h2>
            <small>${esc(eq.department || '—')} · ${esc(eq.category || '—')} · ${badge(STATUS_LABEL[eq.status] || eq.status, STATUS_COLOR[eq.status] || 'gray')}</small>
          </div>
        </div>
      </div>
      ${eq.status === 'Interditado' ? '<div class="alert err mb12">⛔ Equipamento <b>INTERDITADO</b> — não utilize até liberação pelo Responsável Técnico.</div>' : ''}
      ${cp.temp_min != null ? `<div class="alert warn mb12">🌡️ Faixa operacional crítica: <b>${cp.temp_min} a ${cp.temp_max} ${esc(cp.unit || '°C')}</b>.</div>` : ''}
      <div class="card mb12" id="qr-form-card">
        <h3 style="margin-top:0">Registrar validação / manutenção</h3>
        <div class="form-grid" style="grid-template-columns:1fr">
          <label class="fld">O que você está validando?<select id="qr-type">${planOpts.map((o) => `<option value="${escAttr(o.value)}">${esc(o.label)}</option>`).join('')}</select></label>
          <label class="fld">Seu nome completo *<input type="text" id="qr-name" placeholder="Digite seu nome" autocomplete="name" required></label>
          <div class="row" style="gap:8px">
            <label class="fld" style="flex:1">Data<input type="date" id="qr-date" value="${todayISO()}"></label>
            <label class="fld" style="flex:1">Hora<input type="time" id="qr-time" value="${timeNow}"></label>
          </div>
          <label class="fld">Resultado<select id="qr-result"><option value="Conforme">Conforme</option><option value="Conforme com ressalva">Conforme com ressalva</option><option value="Reparo">Reparo / Não conforme</option></select></label>
          <label class="fld" id="qr-val-wrap">Valor medido (se aplicável)<input type="number" step="any" id="qr-val" placeholder="ex.: 205"></label>
          <label class="fld">Nº da OS (opcional / corretivas)<input type="text" id="qr-os" placeholder="ex.: OS-4821"></label>
          <label class="fld">Observações<input type="text" id="qr-notes" placeholder="Opcional"></label>
        </div>
        <div class="hint mt8" id="qr-range-hint"></div>
        <div id="qr-msg" class="mt8"></div>
        <button class="btn primary big w100 mt12" id="qr-submit">✓ Validar e registrar</button>
      </div>
      <div class="card mb12">
        <h3 style="margin-top:0">Situação atual do equipamento</h3>
        <div class="list-group">${plans.map((pl) => { const st = planStatus(pl); return `<div class="li"><span class="dot ${st === 'ok' ? 'green' : st === 'warn' ? 'amber' : st === 'late' ? 'red' : 'blue'}"></span><span class="grow"><b>${esc(planLabel(pl))}</b><br><small>Última: ${fmtDate(pl.last_done_at)} · Próxima: ${fmtDate(pl.next_due_at)}</small></span>${pl.interval_days ? badge(STATUS_LABEL[st] || 'Pendente', STATUS_COLOR[st] || 'blue') : badge('por evento', 'blue')}</div>`; }).join('') || '<span class="muted">Nenhum plano agendado.</span>'}</div>
      </div>
      <div class="card mb12">
        <h3 style="margin-top:0">Últimos registros</h3>
        ${logs.length ? `<table class="tbl"><thead><tr><th>Data</th><th>Tipo</th><th>Responsável</th><th>Resultado</th></tr></thead><tbody>${logs.map((l) => `<tr><td>${fmtDate(l.executed_date)}</td><td>${esc(MT_LABEL[l.maintenance_type] || l.maintenance_type)}</td><td>${esc(l.operator_name || '—')}</td><td>${esc(l.result_status)}${l.measured_value != null ? ' · ' + l.measured_value : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Sem registros ainda.</p>'}
      </div>
      <div class="row" style="justify-content:center;padding:8px 0 24px">
        <button class="btn sm" id="qr-go-login">Entrar no sistema completo</button>
      </div>
    </div>
  </div>`;
  const typeEl = document.getElementById('qr-type');
  const rangeHint = document.getElementById('qr-range-hint');
  const updateHint = () => {
    const opt = planOpts.find((o) => o.value === typeEl.value);
    rangeHint.innerHTML = opt && opt.range ? `Faixa aceitável: <b>${opt.range.min} a ${opt.range.max} ${esc(opt.range.unit || '°C')}</b>.` : '';
  };
  typeEl.onchange = updateHint; updateHint();
  document.getElementById('qr-go-login').onclick = () => { location.hash = ''; renderLogin(); };
  const btn = document.getElementById('qr-submit');
  const msg = document.getElementById('qr-msg');
  btn.onclick = async () => {
    const operator_name = document.getElementById('qr-name').value.trim();
    if (!operator_name) { msg.innerHTML = '<div class="alert err">Digite seu nome completo para validar.</div>'; document.getElementById('qr-name').focus(); return; }
    btn.disabled = true; btn.textContent = 'Salvando…'; msg.innerHTML = '';
    try {
      const res = await submitPublicQRValidation({
        token,
        maintenance_type: typeEl.value,
        operator_name,
        result_status: document.getElementById('qr-result').value,
        measured_value: document.getElementById('qr-val').value,
        os_number: document.getElementById('qr-os').value.trim(),
        notes: document.getElementById('qr-notes').value.trim(),
        executed_date: document.getElementById('qr-date').value || todayISO(),
        executed_time: (document.getElementById('qr-time').value || timeNow) + ':00'
      });
      const selLabel = (planOpts.find((o) => o.value === typeEl.value) || {}).label || typeEl.value;
      msg.innerHTML = `<div class="alert ok">✓ <b>Validação registrada com sucesso!</b><br>${esc(selLabel)} — ${esc(operator_name)}${res.os_number ? '<br>OS gerada: <b>' + esc(res.os_number) + '</b>' : ''}${res.next_due_at ? '<br>Próxima prevista: <b>' + fmtDate(res.next_due_at) + '</b>' : ''}</div>`;
      btn.textContent = '✓ Registrado! Registrar outro?'; btn.disabled = false;
      setTimeout(() => renderPublicQR(token), 1800);
    } catch (e) {
      msg.innerHTML = `<div class="alert err">${esc(e.message || 'Erro ao salvar.')}</div>`;
      btn.disabled = false; btn.textContent = '✓ Validar e registrar';
    }
  };
}
