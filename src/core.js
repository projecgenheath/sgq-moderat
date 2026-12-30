/* ============================================================
   NÚCLEO — utilidades, persistência (IndexedDB), auditoria,
   RBAC, sessão, assinatura eletrônica e notificações.
   ============================================================ */
'use strict';
const SP_TZ = 'America/Sao_Paulo';
const COMPANY = {
  name: 'Moderat Confecções Ltda.', short: 'Moderat Confecções Ltda.', afe: '8.17664-2',
  email: 'moderatsgq@gmail.com',
  rt: { name: 'Alisson de Santana Siqueira', registry: 'CRBM3-23578', job: 'Biomédico' },
  legal: { name: 'Kessia Mesquita Sousa' },
  norms: 'RDC Anvisa 665/2022 · RDC 551/2021 · RDC 67/2009 · LGPD (Lei 13.709/2018)'
};
const DOC_TYPES = { MAN: 'Manual da Qualidade', POP: 'Procedimento Operacional Padrão', RQ: 'Registro da Qualidade' };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escAttr = (s) => esc(s).replace(/`/g, '&#96;');
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const deepClone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
class AppError extends Error { constructor(msg, code = 400, extra) { super(msg); this.code = code; this.extra = extra; } }

/* ---------- datas (America/Sao_Paulo) ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
function spParts(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: SP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const o = {}; p.forEach((x) => (o[x.type] = x.value));
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: SP_TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d);
  t.forEach((x) => (o[x.type] = x.value));
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second };
}
const todayISO = () => { const p = spParts(); return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`; };
const spNowISO = () => { const p = spParts(); return `${p.y}-${pad2(p.m)}-${pad2(p.d)}T${pad2(p.h)}:${pad2(p.mi)}:${pad2(p.s)}-03:00`; };
const nowUTC = () => new Date().toISOString();
const toDate = (iso) => { if (!iso) return null; const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const isoOf = (dt) => `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
const addDays = (iso, n) => { const d = toDate(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const addMonths = (iso, n) => { const d = toDate(iso); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(day, last)); return isoOf(d); };
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
const isBusinessDay = (iso) => { const w = toDate(iso).getDay(); return w !== 0 && w !== 6; };
const fmtDate = (iso) => { if (!iso) return '—'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return (y && m && d) ? `${d}/${m}/${y}` : '—'; };
const fmtDateTime = (v) => {
  if (!v) return '—';
  try { return new Intl.DateTimeFormat('pt-BR', { timeZone: SP_TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset' }).format(new Date(v)); } catch (e) { return String(v); }
};
const spDateTime = (v) => { try { return new Intl.DateTimeFormat('pt-BR', { timeZone: SP_TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(v)); } catch (e) { return String(v); } };
const monthLabel = (ym) => { const [y, m] = ym.split('-'); return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][+m - 1] + '/' + y; };
const fmtNum = (n, dec = 0) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
const fmtPct = (n) => (n == null || isNaN(n) ? '—' : fmtNum(n, 1) + '%');

/* ---------- criptografia ---------- */
async function sha256hex(str) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const sha256buf = async (buf) => { const b = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); };
const randomHex = (n = 16) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');
const randomCode = (n = 10) => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return [...crypto.getRandomValues(new Uint8Array(n))].map((x) => a[x % a.length]).join(''); };
const hashCode = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h).toString(36); };
async function hashSecret(secret, salt) { return sha256hex(salt + ':' + secret); }

/* ---------- IndexedDB ---------- */
const idb = {
  db: null, mem: null,
  /* Pré-visualizações/iframes sandbox podem bloquear IndexedDB e localStorage:
     o sistema cai para armazenamento em memória (sessão funcional, sem persistência)
     e avisa o usuário em vez de congelar na tela de carregamento. */
  open() {
    const attempt = new Promise((res, rej) => { let r; try { r = indexedDB.open('sgq_moderat_v1', 1); } catch (e) { rej(e); return; } r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); if (!d.objectStoreNames.contains('files')) d.createObjectStore('files'); }; r.onsuccess = () => { idb.db = r.result; res(); }; r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('IndexedDB bloqueado por outra aba')); });
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('IndexedDB não respondeu (pré-visualização/iframe?)')), 6000));
    return Promise.race([attempt, timeout]).catch((e) => { idb.fallback(); console.warn('IndexedDB indisponível — modo somente memória:', (e && e.message) || e); });
  },
  fallback() { idb.mem = { kv: new Map(), files: new Map() }; },
  get(store, key) { if (idb.mem) return Promise.resolve(idb.mem[store].get(key) ?? null); return new Promise((res, rej) => { const q = idb.db.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  set(store, key, val) { if (idb.mem) { idb.mem[store].set(key, val); return Promise.resolve(); } return new Promise((res, rej) => { const t = idb.db.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); },
  del(store, key) { if (idb.mem) { idb.mem[store].delete(key); return Promise.resolve(); } return new Promise((res, rej) => { const t = idb.db.transaction(store, 'readwrite'); t.objectStore(store).delete(key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); },
  keys(store) { if (idb.mem) return Promise.resolve([...idb.mem[store].keys()]); return new Promise((res, rej) => { const q = idb.db.transaction(store).objectStore(store).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
};
const storageWarn = (style) => idb.mem ? `<div id="storage-warn" style="${style || ''}">⚠️ <b>Armazenamento local indisponível neste modo de exibição</b> (pré-visualização/visualizador bloqueado). O sistema funciona nesta sessão, mas <b>os dados não serão salvos ao fechar a página</b>. Baixe o arquivo <b>SGQ-Moderat.html</b> e abra direto no Chrome, Edge ou Firefox.</div>` : '';
const fileStore = {
  put: (id, blob) => idb.set('files', id, blob),
  get: (id) => idb.get('files', id),
  del: (id) => idb.del('files', id),
  async dataURL(id) { const b = await idb.get('files', id); if (!b) return null; return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); }); }
};

/* ---------- Estado ---------- */
const DB = {
  state: null,
  empty() {
    return {
      meta: { version: 1, created_at: nowUTC(), seq: {} },
      roles: [], users: [], documents: [], document_versions: [], routines: [], routine_executions: [], event_triggers: [],
      form_templates: [], form_submissions: [], equipment: [], equipment_maintenance_plans: [], equipment_maintenance_logs: [],
      production_batches: [], suppliers: [], supplier_evaluations: [], receiving_inspections: [], trainings: [], training_acknowledgments: [],
      non_conformities: [], capas: [], change_controls: [], complaints: [], audits: [], risk_assessments: [], kpis: [], management_reviews: [], input_lots: [], deliveries: [],
      electronic_signatures: [], audit_logs: [], notifications: [], email_outbox: [], comments: [], attachments: [],
      document_uploads: [], extraction_jobs: [], extracted_items: [], extraction_approvals: [], unresolved_references: [], ai_usage: [],
      temp_access: [], deliveries: [], controlled_copies: [], event_occurrences: [], settings: null,
      rdc_requirements: [], rdc_actions: [], rdc_evaluations: [],
      material_receipts: [], material_volumes: [], material_volume_events: []
    };
  },
  async load() {
    const s = await idb.get('kv', 'state');
    DB.state = s && s.meta ? s : DB.empty();
    migrateSettings(DB.state);
  },
  _warnedAt: 0,
  async persist() { try { await idb.set('kv', 'state', DB.state); } catch (e) { console.error('Falha ao persistir estado:', e); if (Date.now() - this._warnedAt > 60000) { this._warnedAt = Date.now(); toast('Falha ao salvar os dados localmente (' + ((e && e.message) || e) + '). Verifique o espaço do navegador.', 'err', 9000); } } },
  async tx(fn) { // transação atômica: tudo ou nada (reentrante). Preserva a identidade dos objetos em caso de sucesso; em caso de erro, restaura o snapshot.
    if (DB._inTx) return await fn();
    const backup = JSON.stringify(DB.state); DB._inTx = true;
    try { const r = await fn(); await DB.persist(); return r; }
    catch (e) { try { DB.state = JSON.parse(backup); } catch (x) {} throw e; }
    finally { DB._inTx = false; }
  },
  async save() { await DB.persist(); }
};
const saveSoon = debounce(() => DB.persist().catch((e) => console.error(e)), 150);
function seq(key, width = 3) { const s = DB.state; s.meta.seq[key] = (s.meta.seq[key] || 0) + 1; return String(s.meta.seq[key]).padStart(width, '0'); }

/* ---------- Configurações ---------- */
function defaultSettings() {
  return {
    env: 'desenvolvimento', session_timeout_min: 30,
    upload: { max_mb: 25, max_pages: 100, max_batch: 20 },
    ai: { provider: 'cloud', model: 'deepseek-v4.1-flash-1214', api_key: '', base_url: '', mask_pii: true, monthly_token_limit: 500000, temperature: 0, no_training: true },
    ocr: { engine: 'tesseract' },
    notify_channels: { inapp: true, email: true },
    notivisa_rule_days: '', supplier_target_score: 70, efficacy_days: 30, doc_alert_days: [60, 30, 15], due_soon_days: 15, ack_due_days: 15, horizon_days: 90,
    qr_base_url: '', company: { ...COMPANY }, fmea_bands: { medium: 100, high: 200 },
    retention_years: 5
  };
}
/* Ajusta configurações antigas: o padrão do app passou a ser a IA SGQ (nuvem) com o modelo
   deepseek-v4.1-flash-1214. A chave da API fica nos secrets do Supabase, nunca no estado sincronizado. */
function migrateSettings(st) {
  if (!st) return st;
  if (!st.settings) st.settings = defaultSettings();
  const s = st.settings; const prev = s.ai || {};
  if (!s.ai_v2) {
    s.ai_v2 = 2;
    if (!prev.provider || (prev.provider === 'local' && !prev.api_key)) {
      s.ai = Object.assign({}, prev, { provider: 'cloud', model: 'deepseek-v4.1-flash-1214', base_url: '', temperature: prev.temperature || 0, mask_pii: prev.mask_pii !== false, monthly_token_limit: prev.monthly_token_limit ?? 500000, no_training: true });
    }
  }
  s.ai = Object.assign(defaultSettings().ai, s.ai || {});
  if (s.ai.provider === 'cloud') s.ai.api_key = '';
  if (typeof RDC665 !== 'undefined') { try { RDC665.ensure(st); } catch (e) { console.error('Falha ao inicializar Conformidade RDC 665:', e); } }
  if (typeof MaterialFlow !== 'undefined') { try { MaterialFlow.ensure(st); } catch (e) { console.error('Falha ao inicializar recebimento de matéria-prima:', e); } }
  if (typeof normalizeEquipmentPlans === 'function') { try { normalizeEquipmentPlans(st); } catch (e) { console.error('Falha ao normalizar planos de equipamento:', e); } }
  return st;
}
const S = () => DB.state.settings;

/* ---------- Trilha de auditoria (append-only) ---------- */
const AUDIT_APPEND_ONLY = true;
function audit(action, entity, id, before, after, reason, actor) {
  const u = actor || Auth.current();
  DB.state.audit_logs.push({ id: uid(), seq: DB.state.audit_logs.length + 1, actor_user_id: u ? (u.id || null) : null, actor_name: u ? (u.full_name || 'Sistema') : 'Sistema', actor_role: u ? (u.role || null) : null, action, entity_name: entity, entity_id: id, before_json: before === undefined ? null : JSON.stringify(before), after_json: after === undefined ? null : JSON.stringify(after), reason: reason || null, created_at: nowUTC(), sp_time: spNowISO(), ip_address: 'local' });
}
/* Sem nenhuma função de UPDATE/DELETE para audit_logs: a trilha é append-only por construção (RNF-001, RF-047). */

/* ---------- RBAC ---------- */
const ROLES = {
  RT: { key: 'RT', name: 'Administrador / Responsável Técnico', who: 'Alisson de Santana Siqueira (Biomédico, CRBM3-23578)' },
  DIRETORIA: { key: 'DIRETORIA', name: 'Diretoria / Representante Legal', who: 'Kessia Mesquita Sousa' },
  GQ: { key: 'GQ', name: 'Garantia da Qualidade', who: 'Analista ou Assistente de Qualidade' },
  LIDER: { key: 'LIDER', name: 'Gerente / Líder de Produção', who: 'Supervisão de corte, costura e pré-moldagem' },
  OPERADOR: { key: 'OPERADOR', name: 'Operador / Costureira / Pós-Venda', who: 'Costureiras, operadores de pré-moldagem e equipe de ajuste pós-venda' },
  AUDITOR: { key: 'AUDITOR', name: 'Auditor Externo / Inspetor Sanitário', who: 'Acesso temporário somente leitura' }
};
const ROLE_ORDER = ['RT', 'DIRETORIA', 'GQ', 'LIDER', 'OPERADOR', 'AUDITOR'];
/* Matriz de Permissões por Módulo (Seção 3.1). V=Visualizar C=Criar E=Editar A=Aprovar/Assinar X=Arquivar R=Exportar */
const PERM = {
  ingestao: { RT: 'VCEAX', DIRETORIA: 'V', GQ: 'VCE', LIDER: '', OPERADOR: '', AUDITOR: 'V', note: { AUDITOR: 'somente histórico', OPERADOR: 'sem acesso', LIDER: 'sem acesso' } },
  meu_dia: { RT: 'VR', DIRETORIA: 'VR', GQ: 'VR', LIDER: 'V', OPERADOR: 'V', AUDITOR: '' },
  documentos: { RT: 'VCEAXR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'V', OPERADOR: 'V', AUDITOR: 'VR' },
  /* Conformidade RDC 665/2022: V=visualizar E=editar status/responsável/prazo/evidência/observação/plano/vínculos
     C=criar avaliação interna (reauditoria) A=validar plano de ação (eficácia) R=exportar CSV/PDF. Sem arquivar (X).
     Os perfis GQ/AUDITOR não validam eficácia (A é exclusivo de RT/Diretoria); auditor temporário acessa só V/R. */
  conformidade_rdc: { RT: 'VCEAR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'V', OPERADOR: 'V', AUDITOR: 'VR', note: { AUDITOR: 'somente visualizar/exportar', LIDER: 'somente visualizar', OPERADOR: 'somente visualizar', GQ: 'sem aprovar plano (A)' } },
  agenda: { RT: 'VCEAXR', DIRETORIA: 'VR', GQ: 'VCER', LIDER: 'VCE', OPERADOR: 'VC', AUDITOR: 'VR' },
  equipamentos: { RT: 'VCEAXR', DIRETORIA: 'VR', GQ: 'VCER', LIDER: 'VCE', OPERADOR: 'VC', AUDITOR: 'VR' },
  formularios: { RT: 'VCEAXR', DIRETORIA: 'VR', GQ: 'VCER', LIDER: 'VCE', OPERADOR: 'VC', AUDITOR: 'VR' },
  producao: { RT: 'VCEAXR', DIRETORIA: 'VR', GQ: 'VCER', LIDER: 'VCE', OPERADOR: 'V', AUDITOR: 'VR' },
  fornecedores: { RT: 'VCEAXR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'V', OPERADOR: '', AUDITOR: 'VR' },
  treinamentos: { RT: 'VCEAXR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'VC', OPERADOR: 'VA', AUDITOR: 'VR' },
  nc_capa: { RT: 'VCEAXR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'VC', OPERADOR: 'VC', AUDITOR: 'VR' },
  reclamacoes: { RT: 'VCEAXR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'V', OPERADOR: 'VC', AUDITOR: 'VR' },
  auditorias: { RT: 'VCEAXR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'V', OPERADOR: '', AUDITOR: 'VR' },
  kpis: { RT: 'VCEAR', DIRETORIA: 'VAR', GQ: 'VCER', LIDER: 'V', OPERADOR: '', AUDITOR: 'VR' },
  dossie: { RT: 'VR', DIRETORIA: 'VR', GQ: 'VR', LIDER: '', OPERADOR: '', AUDITOR: 'VR' },
  admin: { RT: 'VCEAX', DIRETORIA: '', GQ: '', LIDER: '', OPERADOR: '', AUDITOR: '', note: { DIRETORIA: 'configurações são do RT; senha/PIN pelo menu do usuário' } }
};
const MODULES = [
  ['meu_dia', 'Meu Dia', '🏠'], ['ingestao', 'Ingestão IA', '✨'], ['documentos', 'Documentos e Lista Mestra', '📄'], ['conformidade_rdc', 'Conformidade RDC 665', '✅'], ['agenda', 'Agenda e Rotinas', '📅'],
  ['equipamentos', 'Equipamentos e QR', '🧵'], ['formularios', 'Registros (RQs)', '📝'], ['producao', 'Produção (DHR)', '🧶'], ['fornecedores', 'Fornecedores', '🚚'],
  ['treinamentos', 'Treinamentos', '🎓'], ['nc_capa', 'NCs, CAPA e Mudanças', '⚠️'], ['reclamacoes', 'Reclamações', '📩'], ['auditorias', 'Auditorias e Riscos', '🔍'],
  ['kpis', 'Indicadores KPI', '📈'], ['dossie', 'Dossiê Anvisa', '📦'], ['admin', 'Configurações', '⚙️']
];
const moduleName = (k) => (MODULES.find((m) => m[0] === k) || [k, k, ''])[1];
function permFor(module, role) { return (PERM[module] && PERM[module][role]) || ''; }
function can(module, letter) { if (Auth.isTempAuditor()) { return letter === 'V' || letter === 'R' ? permFor(module, 'AUDITOR').includes(letter) : false; } const u = Auth.current(); if (!u) return false; return permFor(module, u.role).includes(letter); }
function require(module, letter, what) {
  if (can(module, letter)) return;
  audit('access.denied', 'permissoes', module, null, { module, letter, what }, what);
  throw new AppError(`Acesso negado (403): seu perfil (${Auth.current() ? Auth.current().role_name : '—'}) não tem permissão de "${letter}" em ${moduleName(module)}${what ? ' para ' + what : ''}.`, 403);
}

/* ---------- Sessão ---------- */
const Auth = {
  session: null,
  init() { try { this.session = JSON.parse(localStorage.getItem('sgq_session') || 'null'); } catch (e) { this.session = null; } },
  current() { const u = this.session && this.session.temp ? null : this.session && DB.state.users.find((x) => x.id === this.session.user_id); return u || null; },
  tempAccess() { return this.session && this.session.temp ? DB.state.temp_access.find((t) => t.id === this.session.temp_id && t.active) : null; },
  isTempAuditor() { return !!(this.session && this.session.temp); },
  display() {
    if (this.isTempAuditor()) { const t = this.tempAccess(); return t ? { id: t.id, full_name: t.name, role: 'AUDITOR', role_name: ROLES.AUDITOR.name, registry: t.registry || '', job_title: 'Inspetor / Auditor', department: '—', temp: true } : null; }
    return this.current();
  },
  async login(email, secret) {
    const u = DB.state.users.find((x) => x.email.toLowerCase() === String(email || '').trim().toLowerCase());
    if (!u || !u.is_active) throw new AppError('Usuário não encontrado ou inativo.', 401);
    const h = await hashSecret(secret, u.salt);
    if (h !== u.password_hash) { audit('login.failed', 'users', u.id, null, null, 'Senha inválida'); throw new AppError('Senha incorreta.', 401); }
    this.start({ user_id: u.id }); audit('login', 'users', u.id, null, null, 'Acesso via senha');
    if (typeof Cloud !== "undefined" && Cloud.enabled()) Cloud.onAppLogin(u.email, secret).then((ses) => { if (ses) Cloud.bootstrap(); }).catch(() => {});
  },
  async loginTemp(code) {
    const t = DB.state.temp_access.find((x) => x.active && x.code === String(code || '').trim().toUpperCase());
    if (!t) throw new AppError('Código de acesso de auditor inválido.', 401);
    if (t.expires_at <= nowUTC()) { audit('login.failed', 'temp_access', t.id, null, null, 'Acesso temporário expirado'); throw new AppError('Este acesso temporário expirou.', 401); }
    this.start({ temp: true, temp_id: t.id }); audit('login.temp', 'temp_access', t.id, null, null, 'Acesso temporário somente leitura');
  },
  start(s) { this.session = { ...s, started_at: nowUTC(), last_activity: Date.now() }; try { localStorage.setItem('sgq_session', JSON.stringify(this.session)); } catch (e) { /* pré-visualização */ } },
  remaining() { if (!this.session) return null; return Math.max(0, (S().session_timeout_min * 60000) - (Date.now() - (this.session.last_activity || 0))); },
  touch() { if (this.session) { this.session.last_activity = Date.now(); try { localStorage.setItem('sgq_session', JSON.stringify(this.session)); } catch (e) {} } },
  expired() { if (!this.session) return true; const min = S().session_timeout_min || 30; return Date.now() - this.session.last_activity > min * 60000; },
  logout(reason) { if (this.session && this.session.user_id) audit('logout', 'users', this.session.user_id, null, null, reason || ''); this.session = null; try { localStorage.removeItem('sgq_session'); } catch (e) {}; if (typeof Cloud !== "undefined") Cloud.signOut().catch(() => {}); }
};

/* ---------- Assinatura eletrônica ---------- */
const ESIGN_MEANINGS = {
  approve_extraction: 'Aprovo e ativo os itens extraídos por IA deste documento, assumindo responsabilidade técnica pelo conteúdo.',
  sign_doc: 'Aprovo este documento como vigente e assumo a responsabilidade técnica pelo seu conteúdo.',
  sign_rq: 'Confirmo que este registro foi executado conforme o procedimento aplicável e que os dados registrados são verdadeiros.',
  sign_routine: 'Registro o resultado desta rotina (concluída, concluída parcialmente ou não concluída) e assumo a responsabilidade pelas informações prestadas, incluindo o motivo de eventual não conclusão. Declaro que a evidência anexada é opcional e foi indexada apenas quando aplicável.',
  approve: 'Aprovo e valido este registro.',
  ack: 'Declaro que li, entendi e me comprometo a executar este procedimento.',
  release: 'Libero este lote para venda, atestando sua conformidade.',
  close: 'Encerro este registro atestando a conclusão e a eficácia verificada.'
};
async function requestSignature({ meaning = ESIGN_MEANINGS.approve, entity, id, content, critical = false, title = 'Assinatura Eletrônica' }) {
  const u = Auth.display(); if (!u) throw new AppError('Sessão encerrada.', 401);
  const method = critical || (!Auth.isTempAuditor() && !u.pin_hash) ? 'password' : 'pin';
  const contentHash = await sha256hex(typeof content === 'string' ? content : JSON.stringify(content || {}));
  return new Promise((resolve, reject) => {
    const m = modal({ title, size: 'sm', body: `
      <div class="card tight" style="background:var(--primary-ll);border-color:#99f6e4">
        <b>${esc(u.full_name)}</b> — ${esc(u.role_name)}${u.registry ? ' · Registro: ' + esc(u.registry) : ''}${u.job_title ? ' · ' + esc(u.job_title) : ''}<br>
        <small>Significado legal: ${esc(meaning)}</small>
      </div>
      <p class="mt12 center"><small>Data/hora (UTC-3): <b>${esc(spDateTime(nowUTC()))}</b><br>Hash do conteúdo: <span class="mono">${contentHash.slice(0, 24)}…</span></small></p>
      ${method === 'pin' ? `<p class="center">Confirme com seu PIN de 6 dígitos</p><div class="pin-dots" id="pin-dots">${'<span></span>'.repeat(6)}</div><div class="pinpad" id="pinpad">${[1,2,3,4,5,6,7,8,9].map(n=>`<button data-k="${n}">${n}</button>`).join('')}<button data-k="C">Limpar</button><button data-k="0">0</button><button data-k="X">←</button></div>`
        : `<label class="fld">Confirme sua senha para assinar<input type="password" id="sig-pw" autocomplete="current-password"></label>`}
      ${method === 'pin' ? `<p class="center"><button class="btn ghost sm" id="use-pw">Usar senha completa em vez do PIN</button></p>` : ''}`,
      foot: `<button class="btn" data-act="cancel">Cancelar</button><button class="btn primary" data-act="ok">${method === 'pin' ? '' : 'Assinar'}</button>`,
      onMount(body, close) {
        let pin = '';
        const dots = () => body.querySelectorAll('#pin-dots span').forEach((s, i) => s.classList.toggle('on', i < pin.length));
        const ok = body.parentElement.querySelector('[data-act=ok]');
        if (method === 'pin') { ok.disabled = true; body.querySelector('#pinpad').addEventListener('click', (e) => {
          const k = e.target.dataset.k; if (!k) return; if (k === 'C') pin = ''; else if (k === 'X') pin = pin.slice(0, -1); else if (pin.length < 6) pin += k; dots();
          if (pin.length === 6) ok.disabled = false; }); }
        const finish = async () => {
          try {
            let authMethod = method, h;
            const real = Auth.current() || u;
            if (authMethod === 'pin') { if (pin.length !== 6) throw new AppError('Informe o PIN de 6 dígitos.'); h = await hashSecret(pin, real.salt + 'pin'); if (h !== real.pin_hash) { audit('esign.failed', entity, id, null, null, 'PIN incorreto'); throw new AppError('PIN incorreto.'); } authMethod = 'pin'; }
            else { const pw = body.querySelector('#sig-pw').value; h = await hashSecret(pw, real.salt); if (h !== real.password_hash) { audit('esign.failed', entity, id, null, null, 'Senha incorreta'); throw new AppError('Senha incorreta.'); } authMethod = 'password'; }
            const sig = { id: uid(), user_id: real.id, user_full_name: real.full_name, user_role: real.role, user_role_name: real.role_name, user_registry: real.registry || '', meaning, auth_method: authMethod, target_entity: entity, target_id: id, content_sha256: contentHash, signed_at: nowUTC(), sp_signed_at: spNowISO(), ip_address: 'local' };
            DB.state.electronic_signatures.push(sig); audit('esign', 'electronic_signatures', sig.id, null, { entity, id, hash: contentHash, method: authMethod }, meaning);
            close(); resolve(sig);
          } catch (err) { toast(err.message, 'err'); }
        };
        ok.onclick = finish;
        body.parentElement.querySelector('[data-act=cancel]').onclick = () => { close(); reject(new AppError('Assinatura cancelada.', 499)); };
        const pwEl = body.querySelector('#sig-pw'); if (pwEl) pwEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(); });
        const usepw = body.querySelector('#use-pw'); if (usepw) usepw.onclick = () => { close(); requestSignature({ meaning, entity, id, content, critical: true, title }).then(resolve).catch(reject); };
      }
    });
  });
}
function signatureFor(entity, id) { return DB.state.electronic_signatures.filter((s) => s.target_entity === entity && s.target_id === id).slice(-1)[0] || null; }
function sigHTML(entity, id) { const s = signatureFor(entity, id); return s ? `<span class="badge green" title="Assinado por ${escAttr(s.user_full_name)} em ${escAttr(spDateTime(s.signed_at))} via ${s.auth_method === 'pin' ? 'PIN' : 'senha'}">🔒 Assinado · ${esc(s.user_full_name.split(' ')[0])} · ${fmtDate(s.sp_signed_at)}</span>` : '<span class="badge gray">Pendente de assinatura</span>'; }

/* ---------- Tema claro/escuro ---------- */
const THEME = {
  /* v2.6.2: sem preferência salva o padrão é CLARO (não segue o modo escuro do sistema operacional).
     O tema escuro só é ativado quando o usuário escolhe manualmente no botão 🌙/☀️ (sgq_theme='dark'). */
  get() { let saved = null; try { saved = localStorage.getItem('sgq_theme'); } catch (e) {} return saved === 'dark' ? 'dark' : 'light'; },
  apply() { try { document.documentElement.dataset.theme = this.get() === 'dark' ? 'dark' : 'light'; } catch (e) {} },
  toggle() { const next = this.get() === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('sgq_theme', next); } catch (e) {} this.apply(); return next; }
};

/* ---------- Notificações ---------- */
function notify(userIds, title, body, opts = {}) {
  const st = DB.state; const ids = [...new Set((userIds || []).filter(Boolean))]; const ch = S().notify_channels || {};
  const list = [];
  ids.forEach((uidv) => { const n = { id: uid(), user_id: uidv, title, body, link: opts.link || '', severity: opts.severity || 'info', created_at: nowUTC(), read: false, channels: [] }; if (ch.inapp !== false) n.channels.push('inapp'); if (ch.email !== false && !opts.noEmail) { n.channels.push('email'); const u = st.users.find((x) => x.id === uidv); st.email_outbox.push({ id: uid(), to: u ? u.email : '', subject: title, body, status: 'queued_local', created_at: nowUTC() }); } st.notifications.push(n); list.push(n); });
  return list;
}
function usersWithRole(...roles) { return DB.state.users.filter((u) => u.is_active && roles.includes(u.role)); }
function rtUser() { return DB.state.users.find((u) => u.is_active && u.role === 'RT'); }

/* ---------- Queries auxiliares ---------- */
const by = (arr, id) => arr.find((x) => x.id === id);
const userById = (id) => DB.state.users.find((u) => u.id === id) || null;
const userName = (id) => { const u = userById(id); return u ? u.full_name : (id === 'system' ? 'Sistema' : '—'); };
const docById = (id) => by(DB.state.documents, id);
const activeVersionOf = (doc) => (doc && doc.current_version_id ? by(DB.state.document_versions, doc.current_version_id) : null);
const activeDocByCode = (code) => DB.state.documents.find((d) => d.code === code && d.status === 'active');
const plate = (s) => String(s || '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
function sanitizeFileName(n) { return String(n || 'arquivo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120); }
function sum(arr, f) { return arr.reduce((a, x) => a + (f(x) || 0), 0); }
const pct = (a, b) => (b ? (100 * a) / b : null);
