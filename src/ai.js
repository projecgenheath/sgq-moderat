/* ============================================================
   CAMADA DE IA — AIProviderAdapter (provedor configurável: OpenAI,
   Anthropic, Gemini, endpoint compatível ou motor local de regras),
   contrato JSON Schema, validação determinística, mascaramento LGPD
   e controle de consumo (Seção 5.3, RNF-003, RNF-006).
   ============================================================ */

/* ---------- Contrato JSON Schema (ingestion.schema.json) ---------- */
const ANCHOR = { type: 'object', properties: { page: { type: 'integer' }, block_id: { type: 'string' }, section: { type: 'string' }, excerpt: { type: 'string' } }, required: ['block_id', 'excerpt'] };
/* Códigos genéricos terminados em 000 são proibidos no contrato: não identificam documento real. */
const DOC_CODE_PATTERN = '^(MAN|POP|RQ)-(?!000)[0-9]{3}$';
const INGESTION_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'SGQ Moderat — extração estruturada de POP/MAN/RQ', type: 'object', additionalProperties: false,
  required: ['document_metadata', 'routines', 'event_triggers', 'form_template', 'equipment_plans', 'cross_references', 'training_targets', 'kpis'],
  properties: {
    document_metadata: { type: 'object', required: ['code', 'doc_type', 'title', 'revision', 'confidence', 'source_anchor'], properties: {
      code: { type: 'string', pattern: DOC_CODE_PATTERN }, doc_type: { type: 'string', enum: ['MAN', 'POP', 'RQ'] }, title: { type: 'string', minLength: 2, maxLength: 200 }, revision: { type: 'string', pattern: '^R[0-9]{2}$' },
      issue_date: { type: ['string', 'null'], format: 'date' }, expiry_date: { type: ['string', 'null'], format: 'date' }, applicable_areas: { type: 'array', items: { type: 'string' } }, responsible_roles: { type: 'array', items: { type: 'string' } },
      revision_history: { type: 'array', items: { type: 'object', properties: { revision: { type: 'string' }, description: { type: 'string' }, date: { type: 'string' } } } },
      confidence: { type: 'number', minimum: 0, maximum: 1 }, source_anchor: ANCHOR } },
    routines: { type: 'array', items: { type: 'object', required: ['title', 'frequency_type', 'interval_days', 'exact_rule', 'confidence', 'source_anchor'], properties: {
      title: { type: 'string' }, frequency_type: { type: 'string', enum: ['daily_business', 'daily', 'weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly', 'interval_days'] }, interval_days: { type: 'integer', minimum: 1 },
      responsible_role: { type: 'string' }, target_department: { type: 'string' }, related_rq_codes: { type: 'array', items: { type: 'string' } }, exact_rule: { type: 'string', minLength: 5 }, start_at: { type: ['string', 'null'] }, confidence: { type: 'number', minimum: 0, maximum: 1 }, source_anchor: ANCHOR } } },
    event_triggers: { type: 'array', items: { type: 'object', required: ['trigger_event', 'mandatory_action', 'confidence', 'source_anchor'], properties: {
      trigger_event: { type: 'string' }, mandatory_action: { type: 'string' }, regulatory_deadline_rule: { type: ['string', 'null'] }, responsible_role: { type: 'string' }, related_rq_codes: { type: 'array', items: { type: 'string' } }, confidence: { type: 'number' }, source_anchor: ANCHOR } } },
    form_template: { type: ['object', 'null'], required: ['name', 'print_orientation', 'quick_mobile_mode', 'fields', 'confidence', 'source_anchor'], properties: {
      name: { type: 'string' }, print_orientation: { type: 'string', enum: ['portrait', 'landscape'] }, rows_per_page: { type: ['integer', 'null'] }, quick_mobile_mode: { type: 'string', enum: ['none', 'batch_grid', 'single_tap'] },
      grid: { type: ['object', 'null'], properties: { legend: { type: 'array', items: { type: 'string' } }, days: { type: 'integer' }, description: { type: 'string' } } },
      fields: { type: 'array', items: { type: 'object', required: ['key', 'label', 'type'], properties: { key: { type: 'string' }, label: { type: 'string' }, type: { type: 'string', enum: ['text', 'longtext', 'number', 'date', 'time', 'boolean', 'single_select', 'multi_select', 'checklist', 'table', 'photo', 'signature'] }, required: { type: 'boolean' }, unit: { type: ['string', 'null'] }, min: { type: ['number', 'null'] }, max: { type: ['number', 'null'] }, options: { type: 'array', items: { type: 'string' } } } } },
      confidence: { type: 'number' }, source_anchor: ANCHOR } },
    equipment_plans: { type: 'array', items: { type: 'object', required: ['equipment_scope', 'maintenance_type', 'confidence', 'source_anchor'], properties: {
      equipment_scope: { type: 'string' }, equipment_tags: { type: 'array', items: { type: 'string' } }, maintenance_type: { type: 'string' }, interval_days: { type: ['integer', 'null'] }, acceptable_range: { type: ['object', 'null'], properties: { min: { type: 'number' }, max: { type: 'number' }, unit: { type: 'string' } } }, confidence: { type: 'number' }, source_anchor: ANCHOR } } },
    cross_references: { type: 'array', items: { type: 'object', required: ['target_code', 'relation', 'confidence'], properties: { target_code: { type: 'string', pattern: DOC_CODE_PATTERN }, relation: { type: 'string', enum: ['requires_record', 'related_procedure', 'references_manual'] }, confidence: { type: 'number' } } } },
    training_targets: { type: 'array', items: { type: 'object', required: ['role_or_area', 'reason', 'confidence'], properties: { role_or_area: { type: 'string' }, reason: { type: 'string' }, confidence: { type: 'number' } } } },
    kpis: { type: 'array', items: { type: 'object', required: ['name', 'confidence', 'source_anchor'], properties: { name: { type: 'string' }, target_value: { type: ['number', 'null'] }, unit: { type: ['string', 'null'] }, measure_rule: { type: 'string' }, frequency: { type: ['string', 'null'] }, source_rq_codes: { type: 'array', items: { type: 'string' } }, confidence: { type: 'number' }, source_anchor: ANCHOR } } }
  }
};
/* Validador determinístico (subset de JSON Schema) — aplicado a toda saída do LLM antes de persistir (Etapa 5, RNF-006). */
function validateSchema(obj, schema, path = '$', errs = []) {
  if (!schema) return errs;
  let types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null;
  if (types) { const t = obj === null ? 'null' : Array.isArray(obj) ? 'array' : typeof obj === 'number' ? (Number.isInteger(obj) ? 'integer' : 'number') : typeof obj; if (!(types.includes(t) || (t === 'integer' && types.includes('number')))) { errs.push(`${path}: tipo ${t} não permitido (esperado ${types.join('|')})`); return errs; } }
  if (Array.isArray(obj)) { if (schema.minItems && obj.length < schema.minItems) errs.push(`${path}: mínimo ${schema.minItems} itens`); (schema.items ? obj.forEach((x, i) => validateSchema(x, schema.items, `${path}[${i}]`, errs)) : 0); }
  else if (obj && typeof obj === 'object') { (schema.required || []).forEach((r) => { if (obj[r] === undefined) errs.push(`${path}.${r}: obrigatório`); }); Object.entries(schema.properties || {}).forEach(([k, s]) => { if (obj[k] !== undefined) validateSchema(obj[k], s, `${path}.${k}`, errs); }); }
  else if (typeof obj === 'string') { if (schema.minLength && obj.length < schema.minLength) errs.push(`${path}: muito curto`); if (schema.maxLength && obj.length > schema.maxLength) errs.push(`${path}: muito longo`); if (schema.pattern && !new RegExp(schema.pattern).test(obj)) errs.push(`${path}: formato inválido "${obj}"`); if (schema.format === 'date' && obj !== null && !/^\d{4}-\d{2}-\d{2}$/.test(obj)) errs.push(`${path}: data deve ser AAAA-MM-DD`); }
  else if (typeof obj === 'number') { if (schema.minimum != null && obj < schema.minimum) errs.push(`${path}: abaixo do mínimo`); if (schema.maximum != null && obj > schema.maximum) errs.push(`${path}: acima do máximo`); }
  return errs;
}
/* Pós-validação semântica coerente com o documento (códigos válidos, faixas numéricas, datas) */
function semanticCheck(out, blocks) {
  const warns = []; const text = blocks.map((b) => b.text || '').join(' ');
  const allCodes = (t) => [...t.matchAll(/(?:^|[^A-Za-z0-9])(MAN|POP|RQ)\s*[-–]?\s*(\d{3})(?![0-9])/g)].map((m) => m[1] + '-' + m[2]);
  if (out.document_metadata && out.document_metadata.code && !allCodes(text).includes(out.document_metadata.code)) warns.push(`Código ${out.document_metadata.code} não aparece no documento`);
  if (out.document_metadata && out.document_metadata.expiry_date && out.document_metadata.issue_date && out.document_metadata.expiry_date <= out.document_metadata.issue_date) warns.push('Data de validade anterior ou igual à emissão');
  (out.routines || []).forEach((r, i) => { if (r.interval_days && r.interval_days > 3650) warns.push(`Rotina ${i + 1}: intervalo acima de 10 anos`); (r.related_rq_codes || []).forEach((c) => { if (!allCodes(text).includes(c)) warns.push(`Rotina ${i + 1}: RQ ${c} não citado no documento`); }); });
  (out.cross_references || []).forEach((c) => { if (!allCodes(text).includes(c.target_code)) warns.push(`Vínculo ${c.target_code} não citado no documento`); });
  (out.kpis || []).forEach((k) => { if (k.target_value != null && k.target_value < 0) warns.push(`KPI ${k.name}: meta negativa`); });
  return warns;
}

/* ---------- Mascaramento LGPD (Etapa de sanitização antes do provedor externo) ---------- */
function maskPII(text) {
  const applied = new Set(); let out = text;
  const rules = [
    ['cpf', /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]'], ['phone', /(\+?55\s?)?\(?\b\d{2}\)?\s?[9]\d{4}-?\d{4}\b/g, '[TELEFONE]'], ['email', /[\w.+-]+@[\w-]+\.[\w.]+/g, '[E-MAIL]'],
    ['patient', /(paciente|nome do (?:cliente|paciente)|cliente|respons[aá]vel)\s*:\s*([A-ZÀ-Ý]\p{Ll}+(?:\s+(?:[A-ZÀ-Ý]\p{Ll}+|da|de|do|dos|das|e)){0,3})/giu, '$1: [NOME_PESSOAL]'], ['rg', /\b\d{1,2}\.?\d{3}\.?\d{3}-?[0-9Xx]\b(?!\s*°C)/g, '[DOC_IDENTIDADE]']
  ];
  rules.forEach(([name, re, rep]) => { if (re.test(out)) applied.add(name); out = out.replace(re, rep); });
  return { text: out, applied: [...applied] };
}
function providerLabel(cfg) { if (cfg.provider === 'local') return 'Motor local de regras (sem envio externo)'; if (cfg.provider === 'cloud') return `IA SGQ (nuvem) · ${cfg.model || 'deepseek-v4.1-flash-1214'}`; return `${cfg.provider} / ${cfg.model}`; }
function providerShortLabel(id) { return id === 'cloud' ? 'IA SGQ (nuvem)' : id === 'local' ? 'local' : (id || '—'); }
function monthKey(d = new Date()) { if (typeof d === 'string') return d.slice(0, 7); const p = spParts(d); return `${p.y}-${pad2(p.m)}`; }
function monthlyUsage() { const k = monthKey(); const list = DB.state.ai_usage.filter((u) => u.month === k); const docs = list.filter((u) => !u.feature || u.feature === 'ingestion').length; const chatCalls = list.filter((u) => u.feature === 'assistant_chat').length; return { tokens: sum(list, (u) => (u.input_tokens || 0) + (u.output_tokens || 0)), docs, chatCalls, input: sum(list, (u) => u.input_tokens || 0), output: sum(list, (u) => u.output_tokens || 0) }; }

/* ---------- Motor local de regras (provedor "local"): extrai apenas o que consta no texto ---------- */
const KNOWN_AREAS = ['Qualidade', 'Diretoria', 'Produção', 'Pós-Venda', 'Pós-venda', 'Corte', 'Costura', 'Pré-moldagem', 'Almoxarifado', 'Compras', 'Recursos Humanos', 'Expedição', 'Limpeza', 'Manutenção'];
const FREQ = [
  ['daily_business', 1, /\bdiári|diariamente|todos? os dias úteis|todo dia útil|dias úteis\b/i], ['daily', 1, /todos os dias|diária e fim de semana|diárias?\b(?!.{0,40}dias úteis)/i], ['weekly', 7, /semanal|todas as semanas|a cada 7 dias|cada semana/i], ['biweekly', 15, /quinzenal|a cada 15 dias|quinze dias/i],
  ['monthly', 30, /mensal|mensalmente|todo mês|todos os meses|a cada 30 dias|trinta dias/i], ['bimonthly', 60, /bimestral|a cada 2 meses|60 dias/i], ['quarterly', 90, /trimestral|a cada 3 meses|90 dias/i], ['semiannual', 180, /semestral|a cada 6 meses|180 dias/i], ['yearly', 365, /\banual|anualmente|a cada 12 meses|365 dias|todo ano|todos os anos/i]
];
const AREA_ALIAS = { 'pós-venda': 'Pós-Venda', 'pos-venda': 'Pós-Venda', 'pós venda': 'Pós-Venda', 'rh': 'Recursos Humanos', 'manutenção': 'Manutenção', 'manutencao': 'Manutenção' };
const normArea = (a) => AREA_ALIAS[a.toLowerCase()] || a;
function textOfBlock(b) { return b.type === 'table' ? (b.rows || []).map((r) => r.join(' | ')).join(' || ') : b.type === 'row' ? (b.cells || []).map((c) => c.value).join(' | ') : b.text || ''; }
const sentences = (text) => text.replace(/\s+/g, ' ').split(/(?<=[.!?;])\s+|\n|\|\|/).map((s) => s.trim()).filter((s) => s.length > 8);
function areasIn(text) { const found = []; KNOWN_AREAS.forEach((a) => { if (new RegExp('\\b' + a.replace('-', '\\-') + '\\b', 'i').test(text)) { const n = normArea(a); if (!found.includes(n)) found.push(n); } }); return found; }
const normKey = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function detectAllFreq(s) { const out = []; const seenF = new Set(); const re2 = /\ba cada (\d{1,4}) dias\b|diariamente|todos? os dias úteis|todo dia útil|dias úteis|todos os dias|diári|semanal|todas as semanas|a cada 7 dias|cada semana|quinzenal|a cada 15 dias|quinze dias|mensal|mensalmente|todo mês|todos os meses|a cada 30 dias|trinta dias|bimestral|a cada 2 meses|60 dias|trimestral|a cada 3 meses|90 dias|semestral|a cada 6 meses|180 dias|anual|anualmente|a cada 12 meses|365 dias|todo ano|todos os anos/gi; let m2; while ((m2 = re2.exec(s))) { const f = detectFreq(m2[0]); if (f && !seenF.has(f.frequency_type + f.interval_days)) { seenF.add(f.frequency_type + f.interval_days); out.push(f); } if (out.length >= 2) break; } if (!out.length) { const f = detectFreq(s); if (f) out.push(f); } return out; }
function detectFreq(s) {
  const m = /a cada (\d{1,4}) dias/i.exec(s); if (m && +m[1] > 0 && !FREQ.some((f) => f[2].test(s))) return { frequency_type: 'interval_days', interval_days: +m[1] };
  for (const [t, d, re] of FREQ) if (re.test(s)) return { frequency_type: t, interval_days: d };
  return null;
}
const MAINT = [
  ['cleaning_daily', 1, /limpeza di[áa]ria|higieniza[çc][ãa]o di[áa]ria/i], ['cleaning_weekly', 7, /limpeza semanal/i], ['oil_change_yearly', 365, /troca de [óo]leo|trocad[ao] [óo]leo/i],
  ['preventive', 180, /preventiv/i], ['calibration', 365, /calibr/i], ['thermal_check', 30, /verifica[çc][ãa]o t[ée]rmica|temperatura de trabalho/i], ['corrective', null, /corretiva|quebra de m[áa]quina/i]
];
const TAG_RE = /\b(MOD|INS|GA|OV|Z|T|3\.P)\.(\d{3})\b/g;
const CODE_RE = /\b(MAN|POP|RQ)-(\d{3})\b/g;
/* Lê o código do bloco [arquivo] (nome do arquivo enviado), usado como pista e fallback seguro. */
function fileHintCodeFromBlocks(blocks) {
  const b = (blocks || []).find((x) => x && String(x.id || '') === 'arquivo'); if (!b) return null;
  const t = String(b.text || textOfBlock(b) || '');
  const m = /c[óo]digo indicado pelo arquivo:\s*((?:MAN|POP|RQ)\s*[-_ ]?\s*\d{3})/i.exec(t) || /Nome do arquivo enviado:\s*((?:MAN|POP|RQ)\s*[-_ ]?\s*\d{3})/i.exec(t);
  if (!m) return null; const mm = /^(MAN|POP|RQ)\s*[-_ ]?\s*(\d{3})$/i.exec(m[1].trim()); if (!mm || mm[2] === '000') return null;
  return mm[1].toUpperCase() + '-' + mm[2];
}
/* Para validação apenas: se a IA devolver código genérico 000 e houver código no nome do arquivo,
   valida a cópia corrigida; o runJob aplica o fallback, registra o alerta e audita a troca. */
function repairCodeForValidation(out, blocks) {
  const hint = fileHintCodeFromBlocks(blocks); const meta = out && out.document_metadata;
  if (!hint || !meta) return out;
  const code = String(meta.code || '').toUpperCase();
  if (code && !/^(MAN|POP|RQ)-000$/.test(code)) return out;
  return { ...out, document_metadata: { ...meta, code: hint, doc_type: hint.split('-')[0] } };
}
const LocalExtractor = {
  extract(blocks) {
    const allBlocks = blocks || [];
    const hintCode = fileHintCodeFromBlocks(allBlocks);
    const arquivoBlock = allBlocks.find((b) => b && String(b.id || '') === 'arquivo');
    // O bloco [arquivo] é só pista de código; não entra no texto interpretado como conteúdo do documento.
    const flat = allBlocks.filter((b) => b && String(b.id || '') !== 'arquivo').map((b) => ({ ...b, text: textOfBlock(b) }));
    const fullText = flat.map((b) => b.text).join('\n');
    const anchorFor = (b) => ({ page: b.page || 1, block_id: b.id, section: (b.section || '').slice(0, 80), excerpt: (b.text || '').slice(0, 220) });
    let lastHead = ''; const sents = []; // [{s, block, section}]
    flat.forEach((b) => { if (b.type === 'h' && b.level <= 2) lastHead = b.text.slice(0, 80); const section = b.type === 'h' ? '' : lastHead; b.section = section; sentences(b.text).forEach((s) => sents.push({ s, block: b, section })); });
    // --- metadados
    const codeCount = {}; [...fullText.matchAll(CODE_RE)].forEach((m) => (codeCount[m[1] + '-' + m[2]] = (codeCount[m[1] + '-' + m[2]] || 0) + 1));
    const sorted = Object.entries(codeCount).sort((a, b2) => b2[1] - a[1]);
    const headCodes = [...fullText.slice(0, 600).matchAll(CODE_RE)].map((m) => m[1] + '-' + m[2]);
    const ownInHead = headCodes.find((c, i) => headCodes.indexOf(c) === i && /\((MAN|POP|RQ)-\d{3}\)/.test(fullText.slice(0, 600)) && fullText.slice(0, 600).includes('(' + c + ')'));
    const code = hintCode || ownInHead || (headCodes[0] && sorted[0] && sorted[0][1] === 1 ? headCodes[0] : null) || (sorted[0] ? sorted[0][0] : null);
    const docType = code ? code.split('-')[0] : (/\bmanual da qualidade\b/i.test(fullText) ? 'MAN' : /\bregistro\b/i.test(fullText) ? 'RQ' : 'POP');
    const revM = /\bR(\d{2})\b/.exec(flat.slice(0, 6).map((b) => b.text).join(' ')) || /\bR(\d{2})\b/.exec(fullText); const revision = revM ? 'R' + revM[1] : 'R00';
    const dmy = /(\d{2})\/(\d{2})\/(\d{4})/; const toISO = (m) => `${m[3]}-${m[2]}-${m[1]}`;
    const issueL = /(emiss[ãa]o|data de emiss[ãa]o|elabora[çc][ãa]o em|aprova[çc][ãa]o em)[^\\d]{0,25}(\d{2}\/\d{2}\/\d{4})/i.exec(fullText);
    const firstDate = dmy.exec(fullText); const issue_date = issueL ? toISO(dmy.exec(issueL[0])) : firstDate ? toISO(firstDate) : null;
    const expL = /validade[^\\d]{0,40}(\d{2}\/\d{2}\/\d{4})/i.exec(fullText); const yearsL = /validade[^\\d]{0,25}(?:de\s+)?(\d+)\s*anos?/i.exec(fullText);
    let expiry_date = expL ? toISO(dmy.exec(expL[0])) : (yearsL && issue_date ? addMonths(issue_date, 12 * +yearsL[1]) : null);
    const applicable_areas0 = [];
    let title = null; const tTitle = /t[íi]tulo\s*[:\-]\s*([^\n]{3,90})/i.exec(fullText);
    const headText = flat.slice(0, 3).map((b) => b.text).join(' ');
    if (code) { const pos = headText.indexOf('(' + code + ')'); if (pos > 0) { const before = headText.slice(Math.max(0, pos - 140), pos).split(/\s*[—–|]\s*/).pop().replace(/\($/, '').trim(); if (before.length >= 4 && !/AFE|MODERAT|LTDA/i.test(before)) title = before; } if (!title) { const pos2 = headText.indexOf(code); if (pos2 > 0) { const before = headText.slice(Math.max(0, pos2 - 140), pos2).split(/\s*[—–|]\s*/).pop().replace(/[\s(\-–:]+$/, '').trim(); if (before.length >= 4 && !/AFE|MODERAT|LTDA/i.test(before)) title = before; } } }
    if (tTitle) title = tTitle[1].trim();
    if (!title) { const h = flat.find((b) => b.type === 'h' && !CODE_RE.test(b.text) && !/^\d+[\d.]*[\s.]*(objetivo|escopo|aplica)/i.test(b.text)); title = h ? h.text.slice(0, 90) : (code ? code : 'Documento sem código'); }
    title = String(title || '').split('|')[0].split(' || ')[0].trim().slice(0, 200);
    const applicable_areas = areasIn(fullText); const respM = /respons[áa]ve[l]s?\s*[:\-]\s*([^\n]{3,120})/i.exec(fullText); const responsible_roles = respM ? [respM[1].trim()] : [];
    const codeInBody = !!(code && codeCount[code]);
    const fileOnly = !!(hintCode && hintCode === code && !codeInBody);
    const metaScore = [0.35, codeInBody ? 0.3 : 0, !!revM && revM[1] !== '00' ? 0.15 : 0, !!title && !/Documento sem c[óo]digo/.test(title) ? 0.15 : 0, issue_date ? 0.05 : 0].reduce((a, b) => a + b, 0);
    const metaBlock = flat.find((b) => code && b.text.includes(code)) || (fileOnly && arquivoBlock ? { ...arquivoBlock, text: textOfBlock(arquivoBlock) } : null) || flat[0] || arquivoBlock || { id: 'arquivo', text: '' };
    let metaConf = Math.min(0.99, metaScore);
    if (fileOnly) metaConf = Math.min(metaConf, 0.55); // código veio só do nome do arquivo: confiança menor e conferência manual
    const document_metadata = { code: code || null, doc_type: docType, title, revision, issue_date, expiry_date, applicable_areas, responsible_roles, revision_history: [], confidence: metaConf, source_anchor: anchorFor(metaBlock) };
    if (!code) document_metadata.confidence = 0.4;
    // --- rotinas
    const routines = []; const seenR = new Set();
    sents.forEach(({ s, block, section }) => {
      if (/responsabilid|campo de aplica|aplicabilidade|defini[çc][õo]es|hist[óo]rico de revis/i.test(section)) return;
      if (/validade/i.test(s) && !/(limpeza|manuten|verific|calibra|registro|confer|treinament)/i.test(s)) return;
      const freqs = detectAllFreq(s); if (!freqs.length) return; if (!/(limpeza|higieniz|manuten|verific|calibra|registro|confer|treinament|revis|auditoria|aferi|troca|inspei|limpar|verificar|registrar|medir|conferir|atualizar)/i.test(s)) return; if (!/\b(deve|devem|sempre|obrigat[óo]ri|realizar|executar|registrar|passar por|fazer|revisar|verificar|submeter|proceder)\b/i.test(s)) return;
      freqs.forEach((f) => {
      const key = f.frequency_type + '|' + normKey(s).slice(0, 60); if (seenR.has(key)) return; seenR.add(key);
      const rqs = [...new Set((block.text.match(/\bRQ-\d{3}\b/g) || []))]; const areas = areasIn(s).length ? areasIn(s) : areasIn(section + ' ' + block.text);
      const titleGuess = s.replace(/^\d+(\.\d+)*\s*[.\-]?\s*/, '').split(/,?\s+registrad|,?\s+conforme\s|\s+\(registrad|\s+seguindo\s+o\b|\s+-\s+registrad/i)[0].replace(/\s+$/, '').slice(0, 80).replace(/\s+\S*$/, '').trim() + '…';
      const score = 0.6 + (rqs.length ? 0.15 : 0) + (/(deve|devem|sempre|obrigat[óo]rio|a cada|anual|mensal|semanal|diária)/i.test(s) ? 0.15 : 0) + (areas.length ? 0.05 : 0);
      routines.push({ title: titleGuess, frequency_type: f.frequency_type, interval_days: f.interval_days, responsible_role: areas[0] || '', target_department: areas[0] || '', related_rq_codes: rqs, exact_rule: s.slice(0, 400), start_at: null, confidence: Math.min(0.97, score), source_anchor: anchorFor(block) }); });
    });
    // --- obrigações sob demanda (eventos)
    const event_triggers = []; const seenT = new Set();
    const TRIG = [['admission', /admiss[ãa]o|contrata[çc][ãa]o|novo (colaborador|funcion[áa]rio)|integra[çc][ãa]o de (novos? )?colaborador/i], ['receiving', /recebimento (de|da|do)|chegada de (mat[ée]ria|lote|insumo|tecido)|aquisi[çc][ãa]o de insumo|inspe[çc][ãa]o de recebimento/i], ['equipment_breakdown', /quebra de m[áa]quina|pane de equipamento|defeito de m[áa]quina|falha de equipamento|manuten[çc][ãa]o corretiva/i], ['complaint', /reclama[çc][ãa]o|queixa de (cliente|paciente)/i], ['post_sale_adjust', /ajuste (de malha|p[óo]s-cir[úu]rgic)|p[óo]s-venda|pe[çc]a ajustada|ajuste p[óo]s-venda/i], ['document_revision', /nova revis[ãa]o|atualiza[çc][ãa]o de (POP|procedimento|documento)|revis[ãa]o do procedimento/i], ['nonconformity', /n[ãa]o conformidade|desvio detectado/i], ['calibration_due', /vencimento de calibra[çc][ãa]o|calibra[çc][ãa]o vencida/i]];
    sents.forEach(({ s, block, section }) => {
      if (!/^(quando|ao\b|sempre que|cada|a cada|antes|ap[óo]s|depois de|em caso de)|obrigat[óo]rio|deve|devem|sempre que/i.test(s)) return;
      const hit = TRIG.find(([k, re]) => re.test(s)); if (!hit) return; const key = hit[0] + normKey(s).slice(0, 40); if (seenT.has(key)) return; seenT.add(key);
      const rqs = [...new Set((block.text.match(/\bRQ-\d{3}\b/g) || []))]; const dl = /em (até|no prazo de)\s*(\d+)\s*(dias?|horas?)/i.exec(s); const areas = areasIn(s).length ? areasIn(s) : areasIn(section + ' ' + block.text);
      event_triggers.push({ trigger_event: hit[0], mandatory_action: s.slice(0, 400), regulatory_deadline_rule: dl ? `${dl[1]} ${dl[2]} ${dl[3]}` : null, responsible_role: areas[0] || '', related_rq_codes: rqs, confidence: 0.6 + (rqs.length ? 0.2 : 0) + (dl ? 0.1 : 0), source_anchor: anchorFor(block) });
    });
    // --- formulário (RQ)
    let form_template = null;
    if (docType === 'RQ' || /legenda\s*[:\-]/i.test(fullText)) {
      const fields = []; const seenF = new Set(); const addField = (label, type, extra = {}) => { const key = normKey(label).replace(/\s+/g, '_').slice(0, 40) || ('f' + fields.length); if (seenF.has(key) || !label) return; seenF.add(key); fields.push({ key, label: label.slice(0, 60), type, required: ['Data', 'Responsável', 'Assinatura', 'Hora'].includes(label), unit: null, min: null, max: null, options: [], ...extra }); };
      const LEGEND = /conforme\s*[\/|]\s*n[/\.]?a\.?\s*[\/|]\s*reparo/i.test(fullText) ? ['Conforme', 'NA', 'Reparo'] : (/legenda\s*[:\-]?\s*([^\n]{3,80})/i.exec(fullText) ? fullText.match(/legenda\s*[:\-]?\s*([^\n]{3,80})/i)[1].split(/[\/|]/).map((x) => x.trim()).filter(Boolean) : null);
      const typeFor = (l) => /^data\b/i.test(l) ? 'date' : /^hora\b/i.test(l) ? 'time' : /(respons[áa]vel|assinatura|operador|executor)/i.test(l) ? 'signature' : /(foto|imagem)/i.test(l) ? 'photo' : /(antes|depois|conforme|ok\?|sim\/n[ãa]o|realizado)/i.test(l) ? 'boolean' : /temperatura|press[ãa]o|umidade|quantidade|qtd|medida|lote/i.test(l) ? 'number' : /(observa|justificativa|descri)/i.test(l) ? 'longtext' : /(m[êe]s|ano|m[áa]quina|produto|fornecedor|modelo|turno)/i.test(l) ? 'single_select' : 'text';
      const labelTokens = new Set();
      flat.forEach((b) => { if (b.type === 'table') b.rows.slice(0, 2).forEach((r) => r.forEach((c) => String(c).split(/\s*\/\s*|\s*-\s*/).forEach((l) => { const t = l.trim(); if (/^[A-ZÀ-Ý][^:]{2,32}$/.test(t) && !CODE_RE.test(t)) labelTokens.add(t); }))); });
      [...fullText.matchAll(/^([A-ZÀ-Ý][A-Za-zÀ-ÿ ]{2,32})\s*:\s*$/gm)].forEach((m) => labelTokens.add(m[1].trim()));
      (fullText.match(/\b(M[êe]s\/Ano|C[óo]digo da M[áa]quina|Limpeza Di[áa]ria|Limpeza Semanal|Limpeza Antes|Limpeza Depois|Data|Hora|Respons[áa]vel|Assinatura|OS(?:\/Paciente)?|Paciente|Observa[çc][ãa]o|Turno|Temperatura|Lote|Produto|Modelo)\b/g) || []).forEach((l) => labelTokens.add(l));
      const base = (x) => normKey(x.replace(/\(.*?\)/g, ''));
      const labels = [...labelTokens].sort((a, b2) => b2.length - a.length).filter((l, i, arr) => !arr.some((o, j) => j < i && (base(o) === base(l) || o.includes(l))));
      labels.slice(0, 25).sort((a, b2) => a.localeCompare(b2)).forEach((l) => addField(l, typeFor(l), /Assinatura|Responsável/.test(l) ? { required: true } : {}));
      const tempRange = /(\d{2,3})\s*(?:a|–|-|até)\s*(\d{2,3})\s*°?\s*C/i.exec(fullText); if (tempRange) { const f = fields.find((x) => /temperatura/i.test(x.label)); if (f) { f.unit = '°C'; f.min = +tempRange[1]; f.max = +tempRange[2]; } }
      const orientation = /A4\s*Paisagem/i.test(fullText) ? 'landscape' : /A4\s*Retrato/i.test(fullText) ? 'portrait' : 'portrait';
      const rowsM = /(\d{1,3})\s*linhas?\s*por folha/i.exec(fullText); const daysM = /\b(28|29|30|31)\s*dias?\b/i.exec(fullText) || /grade mensal/i.test(fullText) && [null, 31];
      const hasGrid = !!(LEGEND && daysM && daysM[1]); const has1Tap = fields.some((f) => /OS|Paciente/i.test(f.label)) && fields.some((f) => /antes/i.test(f.label)) && fields.some((f) => /depois/i.test(f.label));
      const quick_mobile_mode = hasGrid ? 'batch_grid' : has1Tap ? 'single_tap' : 'none';
      const fScore = 0.55 + (fields.length >= 5 ? 0.2 : fields.length >= 3 ? 0.1 : 0) + (/A4\s*(Paisagem|Retrato)/i.test(fullText) ? 0.1 : 0) + (LEGEND ? 0.05 : 0);
      const fBlock = flat.find((b) => /A4|campo|legenda|linhas por folha/i.test(b.text)) || flat[0];
      form_template = { name: title, print_orientation: orientation, rows_per_page: rowsM ? +rowsM[1] : (has1Tap ? 32 : null), quick_mobile_mode, grid: hasGrid ? { legend: LEGEND, days: +daysM[1], description: 'Grade mensal de marcação por equipamento' } : null, fields: fields.length ? fields : [{ key: 'registro', label: 'Registro', type: 'longtext', required: true, unit: null, min: null, max: null, options: [] }], confidence: Math.min(0.95, fScore), source_anchor: anchorFor(fBlock) };
    }
    // --- equipamentos e planos
    const equipment_plans = []; const seenP = new Set(); const tags = [...new Set([...fullText.matchAll(TAG_RE)].map((m) => m[1] + '.' + m[2]))];
    const scopes = [['Máquinas de Costura', /m[áa]quinas? de costura|costureiras?/i], ['Pré-Moldador', /pr[ée]-?moldador/i], ['Instrumentos de Medição', /instrumento de medi|trena|paqu[íi]metro|term[ôo]metro/i], ['Máquina de Ajuste Pós-Venda', /m[áa]quina de ajuste/i]];
    sents.forEach(({ s, block, section }) => {
      if (/responsabilid|campo de aplica|aplicabilidade|defini[çc][õo]es|hist[óo]rico de revis/i.test(section)) return;
      const f = detectFreq(s); if (!f) return; const mts = MAINT.filter(([k, , re]) => re.test(s)); if (!mts.length) return; if (!/\b(deve|devem|sempre|obrigat[óo]ri|realizar|executar|registrar|passar por|fazer|revisar|verificar|submeter|proceder|operar)\b/i.test(s)) return;
      mts.forEach((mt) => {
      const scopeHit = scopes.find(([k, re]) => re.test(s) || re.test(section)); const stags = tags.filter((t) => s.includes(t)); const scope = scopeHit ? scopeHit[0] : (stags.length ? stags.join(', ') : null);
      const key = mt[0] + '|' + (scope || '') + '|' + f.interval_days; if (seenP.has(key)) return; seenP.add(key);
      const range = /(\d{2,3})\s*(?:a|–|-|até)\s*(\d{2,3})\s*°?\s*C/i.exec(s); const interval = mt[1] ? (mt[0] === 'cleaning_weekly' ? 7 : mt[0] === 'oil_change_yearly' ? 365 : mt[0] === 'calibration' ? 365 : f.interval_days) : f.interval_days;
      equipment_plans.push({ equipment_scope: scope || 'Equipamentos citados no documento', equipment_tags: stags, maintenance_type: mt[0], interval_days: mt[0] === 'corrective' ? null : interval, acceptable_range: range ? { min: +range[1], max: +range[2], unit: '°C' } : null, confidence: 0.6 + (stags.length || scopeHit ? 0.25 : 0.1) + (f.frequency_type !== 'daily' ? 0.05 : 0), source_anchor: anchorFor(block) }); });
    });
    const rangeOnly = /(\d{2,3})\s*(?:a|–|-|até)\s*(\d{2,3})\s*°?\s*C/i.exec(fullText);
    if (rangeOnly && !equipment_plans.some((p) => p.acceptable_range)) { const b = flat.find((x) => x.text.includes(rangeOnly[0])); equipment_plans.push({ equipment_scope: (scopes.find(([k, re]) => re.test(b ? b.text : '')) || ['Equipamento térmico'])[0], equipment_tags: tags.filter((t) => b && b.text.includes(t)), maintenance_type: 'thermal_check', interval_days: null, acceptable_range: { min: +rangeOnly[1], max: +rangeOnly[2], unit: '°C' }, confidence: 0.75, source_anchor: anchorFor(b || flat[0]) }); }
    // --- vínculos
    const others = [...new Set([...fullText.matchAll(CODE_RE)].map((m) => m[1] + '-' + m[2]))].filter((c) => c !== code && !/^(MAN|POP|RQ)-000$/.test(c));
    const cross_references = others.map((c) => { const rel = c.startsWith('RQ') ? 'requires_record' : c.startsWith('MAN') ? 'references_manual' : 'related_procedure'; const near = new RegExp(c + '[^.]{0,60}(registro|registrar|anexo|preenchido|conforme|seguir|executar|obrigat)|\\b(registro|registrar|anexo|conforme)\\b[^.]{0,60}' + c, 'i').test(fullText); const b = flat.find((x) => x.text.includes(c)); return { target_code: c, relation: rel, confidence: near ? 0.92 : 0.7, source_anchor: anchorFor(b || flat[0]) }; });
    // --- treinamentos
    let appSectionIdx = -1; flat.forEach((b, i) => { if (appSectionIdx < 0 && b.type === 'h' && /campo de aplica|aplicabilidade|p[úu]blico-alvo|quem deve (ler|seguir)/i.test(b.text)) appSectionIdx = i; });
    let appEnd = flat.length; if (appSectionIdx >= 0) { for (let i = appSectionIdx + 1; i < flat.length; i++) if (flat[i].type === 'h') { appEnd = i; break; } }
    const trainAreas = appSectionIdx >= 0 ? areasIn(flat.slice(appSectionIdx + 1, appEnd).map((b) => b.text).join(' ')) : [];
    const training_targets = [...new Set(trainAreas.length ? trainAreas : applicable_areas)].map((a) => ({ role_or_area: a, reason: trainAreas.length ? 'Setor citado no campo de aplicação/responsabilidades' : 'Setor citado no documento', confidence: trainAreas.length ? 0.85 : 0.6 }));
    // --- KPIs
    const kpis = []; const seenK = new Set();
    sents.forEach(({ s, block }) => { if (!/(indicador|meta|percentual|taxa|índice)\b/i.test(s) || !/\d/.test(s) || !/%|percentual|por cento/i.test(s)) return; const key = normKey(s).slice(0, 50); if (seenK.has(key)) return; seenK.add(key);
      const num = /(\d{1,3})\s*%/.exec(s); const rqs = [...new Set((block.text.match(/\bRQ-\d{3}\b/g) || []))]; const f = detectFreq(s);
      kpis.push({ name: s.replace(/^\d+[\d.]*\s*/, '').replace(/^indicador\s*[:\-]\s*/i, '').split(/,\s*meta|\s+meta\b/)[0].slice(0, 110), target_value: num ? +num[1] : null, unit: '%', measure_rule: s.slice(0, 300), frequency: f ? (f.frequency_type === 'monthly' ? 'monthly' : f.frequency_type === 'yearly' ? 'yearly' : f.interval_days <= 7 ? 'weekly' : 'monthly') : null, source_rq_codes: rqs, confidence: 0.55 + (num ? 0.1 : 0) + (f ? 0.05 : 0), source_anchor: anchorFor(block) }); });
    return { document_metadata, routines, event_triggers, form_template, equipment_plans, cross_references, training_targets, kpis };
  }
};

/* ---------- AIProviderAdapter ---------- */
const INGESTION_SYSTEM_PROMPT = `Você é o motor de ingestão do SGQ da Moderat Confecções (RDC Anvisa 665/2022). Leia o documento (POPs, MAN ou RQ) enviado, com blocos identificados por [id|página] e extraia EXCLUSIVAMENTE o que consta explicitamente no texto, no formato JSON do schema fornecido. Regras: nunca invente prazos legais, normas, regras de aprovação ou valores ausentes; para cada item informe a âncora de origem (block_id e trecho literal) e a confiança (0 a 1); use interval_days coerente com a periodicidade (dias úteis=1, semanal=7, quinzenal=15, mensal=30, bimestral=60, trimestral=90, semestral=180, anual=365); códigos no formato POP-010/RQ-022/MAN-001 (nunca POP-000, RQ-000 ou MAN-000) e revisões R00; o bloco [arquivo] traz o nome do arquivo e o código indicado pelo arquivo (ex.: "Código indicado pelo arquivo: POP-021; use se o texto não trouxer o código, com confiança menor"); use esse código do [arquivo] como document_metadata.code sempre que o cabeçalho/rodapé não trouxer um código próprio legível, cite o bloco [arquivo] na âncora e reduza a confiança; nunca use como código do documento um código citado apenas no corpo (referências a outros POP, MAN ou RQ); cabeçalhos de páginas antigas podem mostrar revisão vencida, então prevaleça a revisão mais recente do Histórico de Alterações e do rodapé; datas em AAAA-MM-DD; se algo não existir no documento use null ou lista vazia. Responda APENAS com o JSON válido.`;
const AIProviderAdapter = {
  cfg() { return S().ai; },
  async run(blocks, onProgress) {
    const cfg = this.cfg(); const started = nowUTC();
    if (!cfg.provider || cfg.provider === 'local') { onProgress && onProgress('Interpretando com o motor local de regras…'); await new Promise((r) => setTimeout(r, 250)); const out = LocalExtractor.extract(blocks); return { out, usage: { input_tokens: Math.round(blocks.map(textOfBlock).join(' ').length / 4), output_tokens: 0 }, masked: [], provider: 'local', model: 'local-rules', attempts: 1 }; }
    const isCloud = cfg.provider === 'cloud';
    if (isCloud) {
      if (typeof Cloud === 'undefined' || !Cloud.connected()) throw new AppError('IA SGQ: faça login com um usuário conectado à nuvem (Configurações › ☁ Nuvem) para usar a IA.');
      if (!cfg.model) throw new AppError('Modelo de IA não configurado. Abra Configurações › IA, OCR e consumo.');
    } else {
      if (!cfg.api_key) throw new AppError('Provedor de IA configurado sem chave de API. Preencha a chave em Configurações › IA ou selecione a IA SGQ (nuvem) / motor local.');
      if (cfg.no_training !== true) throw new AppError('Envio a provedor externo bloqueado (Decisão 6, Seção 5.8): a empresa precisa confirmar o provedor e declarar, em Configurações › IA, OCR e consumo, que o contrato garante não treinamento / Zero Data Retention antes do uso com documentos reais.');
    }
    const limit = +cfg.monthly_token_limit || 0; if (limit > 0 && monthlyUsage().tokens >= limit) throw new AppError(`Limite mensal de tokens (${fmtNum(limit)}) atingido. O administrador pode ajustar o limite em Configurações › IA.`);
    let text = blocks.map((b) => `[${b.id}|p.${b.page || 1}] ${textOfBlock(b)}`).join('\n'); let masked = [];
    if (cfg.mask_pii !== false) { const m = maskPII(text); text = m.text; masked = m.applied; }
    const prompt = `Schema (JSON Schema 2020-12):\n${JSON.stringify(INGESTION_SCHEMA)}\n\nDocumento:\n${text}`;
    const attempts = 3; let lastErr = null;
    const retryWhy = (e) => { const m = String((e && e.message) || ''); return /limite de tamanho|limite de \d+ tokens|incompleta|incompleto|JSON inválido/i.test(m) ? 'resposta incompleta' : /tempo esgotado/i.test(m) ? 'tempo esgotado' : /429|limitou/i.test(m) ? 'limite do provedor' : /rede|conexão/i.test(m) ? 'falha de rede' : 'tentativa anterior recusada'; };
    for (let i = 0; i < attempts; i++) {
      const note = i > 0 && lastErr ? `; repetindo após ${retryWhy(lastErr)}` : '';
      onProgress && onProgress(`Consultando ${providerLabel(cfg)} (tentativa ${i + 1}/${attempts}${note})…`);
      try {
        const r = await this.call(cfg, prompt); const parsed = this.parseJSON(r.content);
        // POP-000 é proibido no schema; quando há código no arquivo, valida a cópia que o runJob corrigirá com aviso.
        const errs = validateSchema(repairCodeForValidation(parsed, blocks), INGESTION_SCHEMA);
        if (errs.length) {
          const e = new AppError('Resposta fora do contrato JSON Schema: ' + errs.slice(0, 3).join('; '), 422);
          const meta = parsed && parsed.document_metadata;
          const badCode = meta && (!meta.code || /^(MAN|POP|RQ)-000$/.test(String(meta.code).toUpperCase()));
          if (badCode && !fileHintCodeFromBlocks(blocks)) { e.popCodeIssue = true; e.message = 'A IA não informou um código de documento válido (ex.: POP-021) e o nome do arquivo não traz o código. Renomeie o arquivo começando pelo código e reenvie. Nada foi ativado.'; }
          throw e;
        }
        const u = r.usage || {}; const usage = { input_tokens: u.input_tokens || Math.round(prompt.length / 4), output_tokens: u.output_tokens || Math.round(r.content.length / 4) };
        return { out: parsed, usage, masked, provider: cfg.provider, model: r.model || cfg.model, attempts: i + 1 };
      } catch (e) {
        lastErr = e; const retryable = !(e instanceof AppError) || e.retry; if (!retryable && !(e instanceof AppError && e.code === 422)) throw e; if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
      }
    }
    throw new AppError(lastErr && lastErr.popCodeIssue ? lastErr.message : lastErr && lastErr.truncated ? 'A IA não concluiu o JSON dentro do limite de resposta após 3 tentativas. Nada foi ativado. Tente reprocessar.' : lastErr && lastErr.code === 422 ? 'A IA respondeu fora do contrato (JSON Schema) após 3 tentativas. Nada foi ativado. Tente reprocessar ou use o motor local.' : (lastErr ? lastErr.message : 'Falha ao consultar o provedor de IA.'), 502);
  },
  async call(cfg, prompt) {
    if (cfg.provider === 'cloud') {
      try {
        const r = await Cloud.aiChat({ system: INGESTION_SYSTEM_PROMPT, prompt, temperature: +cfg.temperature || 0 });
        return { content: r.content, usage: r.usage || {}, model: r.model || cfg.model };
      } catch (e) {
        if (e instanceof AppError) throw e;
        const err = new AppError('Falha de rede ao consultar a IA SGQ. Verifique a conexão e tente novamente.', 0); err.retry = true; throw err;
      }
    }
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 120000); const headers = { 'Content-Type': 'application/json' }; let url = '', body = null;
    try {
      if (cfg.provider === 'anthropic') { url = cfg.base_url || 'https://api.anthropic.com/v1/messages'; headers['x-api-key'] = cfg.api_key; headers['anthropic-version'] = '2023-06-01'; headers['anthropic-dangerous-direct-browser-access'] = 'true'; body = { model: cfg.model, max_tokens: 8000, temperature: 0, system: INGESTION_SYSTEM_PROMPT, messages: [{ role: 'user', content: prompt }] }; }
      else if (cfg.provider === 'gemini') { url = (cfg.base_url || 'https://generativelanguage.googleapis.com/v1beta/models') + '/' + cfg.model + ':generateContent?key=' + encodeURIComponent(cfg.api_key); body = { contents: [{ role: 'user', parts: [{ text: INGESTION_SYSTEM_PROMPT + '\n\n' + prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }; }
      else { url = (cfg.base_url || 'https://api.openai.com/v1') + '/chat/completions'; headers.Authorization = 'Bearer ' + cfg.api_key; body = { model: cfg.model, temperature: 0, messages: [{ role: 'system', content: INGESTION_SYSTEM_PROMPT }, { role: 'user', content: prompt }], response_format: { type: 'json_object' } }; }
      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
      if (!res.ok) { const t = await res.text().catch(() => ''); const e = new AppError(res.status === 401 || res.status === 403 ? 'Chave de API recusada pelo provedor (' + res.status + '). Verifique a chave e o modelo.' : res.status === 429 ? 'Provedor de IA limitou as requisições (429). Tente novamente em instantes.' : `Provedor de IA respondeu com erro HTTP ${res.status}. ${t.slice(0, 160)}`, 502); e.retry = res.status >= 500 || res.status === 429; throw e; }
      const data = await res.json();
      if (cfg.provider === 'anthropic') return { content: data.content.map((c) => c.text || '').join(''), usage: { input_tokens: data.usage.input_tokens, output_tokens: data.usage.output_tokens } };
      if (cfg.provider === 'gemini') return { content: (data.candidates[0].content.parts || []).map((p) => p.text || '').join(''), usage: { input_tokens: data.usageMetadata.promptTokenCount, output_tokens: data.usageMetadata.candidatesTokenCount } };
      return { content: data.choices[0].message.content, usage: { input_tokens: data.usage.prompt_tokens, output_tokens: data.usage.completion_tokens } };
    } catch (e) { if (e.name === 'AbortError') { const err = new AppError('Tempo esgotado ao consultar o provedor de IA (120 s).', 504); err.retry = true; throw err; } if (e instanceof AppError) throw e; throw new AppError('Falha de rede/origem cruzada ao consultar o provedor de IA. Verifique a conexão, a chave e a URL base.', 0); }
    finally { clearTimeout(tm); }
  },
  parseJSON(content) { const raw = String(content || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim(); const a = raw.indexOf('{'); const b = raw.lastIndexOf('}'); const t = raw.slice(a, b + 1); try { return JSON.parse(t); } catch (e) { const cut = a < 0 || b <= a || !/\}\s*$/.test(raw); const err = new AppError(cut ? 'A resposta da IA veio incompleta (JSON truncado).' : 'Resposta malformada (JSON inválido) do provedor de IA.', 422); err.retry = true; err.truncated = cut; throw err; } }
};
