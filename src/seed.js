/* ============================================================
   CARGA INICIAL — Seed mínimo (Seção 11): 6 perfis (RBAC), usuário
   administrador (RT) e 10 equipamentos (Seção 6.4.2) + conjunto de
   demonstração opcional que percorre o próprio pipeline de ingestão.
   ============================================================ */
const DEMO_PASSWORD = 'Moderat@2026', DEMO_PIN = '123456';
const EQUIPMENT_SEED = [
  ['OV.001', 'Máquina Overloque 01', 'Máquina de Costura', 'Produção', 'OV = Overloque (setor Produção)', 'Elna 634'],
  ['OV.002', 'Máquina Overloque 02', 'Máquina de Costura', 'Produção', 'OV = Overloque (setor Produção)', 'Elna 634'],
  ['OV.003', 'Máquina Overloque 03', 'Máquina de Costura', 'Pós-Venda', 'OV = Overloque (dedicada a Ajustes Pós-Venda, alto volume diário)', 'Elna 634'],
  ['3.P.001', 'Máquina Três Pontinhos 01', 'Máquina de Costura', 'Produção', '3.P = Máquina Três Pontinhos (costura elástica)', 'Yamato AZ-8500'],
  ['3.P.002', 'Máquina Três Pontinhos 02', 'Máquina de Costura', 'Produção', '3.P = Máquina Três Pontinhos', 'Yamato AZ-8500'],
  ['Z.001', 'Máquina Zigue-zague 01', 'Máquina de Costura', 'Produção', 'Z = Zigue-zague', 'Jaguar JZ-2'],
  ['T.001', 'Máquina Travete 01', 'Máquina de Costura', 'Produção', 'T = Travete (reforço de costura)', 'Juki MO-80'],
  ['GA.001', 'Máquina Galoneira 01', 'Máquina de Costura', 'Produção', 'GA = Galoneira', 'Ponto Vecchio 300'],
  ['MOD.001', 'Pré-Moldador Metálico 01', 'Equipamento Auxiliar Crítico', 'Pré-moldagem', 'MOD = Pré-moldador; faixa operacional obrigatória de 197 a 214 °C', 'PM-400'],
  ['INS.001', 'Instrumento de Medição CQ (Trena / Paquímetro)', 'Instrumento de Medição', 'Qualidade', 'INS = Instrumento de medição sujeito a calibração RBC/INMETRO', 'Mitutoyo 530-104 / Tramontina']
];
const SEWING_PLANS = [['cleaning_daily', 1, 'Limpeza Diária'], ['cleaning_weekly', 7, 'Limpeza Semanal'], ['oil_change_yearly', 365, 'Troca de Óleo Anual'], ['preventive', 180, 'Manutenção Preventiva Semestral']];
function makeUser({ name, email, role, registry = '', job_title = '', department = '', password = DEMO_PASSWORD, pin = DEMO_PIN, extra = {} }) {
  const salt = randomHex(12);
  return { id: uid(), full_name: name, first_name: name.split(' ')[0], email, professional_registry: registry, job_title, department, role, role_name: ROLES[role].name, salt, password_hash: null, pin_hash: null, has_pin: !!pin, is_active: true, created_at: nowUTC(), ...extra };
}
async function hashUserSecrets(u, password = DEMO_PASSWORD, pin = DEMO_PIN) { u.password_hash = await hashSecret(password, u.salt); u.pin_hash = pin ? await hashSecret(pin, u.salt + 'pin') : null; u.has_pin = !!pin; return u; }
function makeEquipment(row) {
  const [tag, name, category, department, note, brand] = row;
  const eq = { id: uid(), tag_code: tag, name, category, brand_model: brand, serial_number: 'SN-' + hashCode(tag).toUpperCase().slice(0, 8), department, status: 'Ativo', critical_params_json: tag === 'MOD.001' ? { temp_min: 197, temp_max: 214, unit: '°C', label: 'Faixa operacional' } : (tag === 'INS.001' ? { calibration_required: true, body: 'RBC/INMETRO' } : {}), qr_token: randomHex(10), photo_path: null, notes: note, is_active: true, created_at: nowUTC() };
  const plans = [];
  if (category === 'Máquina de Costura') SEWING_PLANS.forEach(([type, interval, label]) => plans.push(newPlan(eq, type, interval, label)));
  if (tag === 'MOD.001') { plans.push(newPlan(eq, 'thermal_check', 30, 'Verificação Térmica', { min: 197, max: 214, unit: '°C' })); plans.push(newPlan(eq, 'preventive', 180, 'Manutenção Preventiva Semestral')); plans.push(newPlan(eq, 'cleaning_weekly', 7, 'Limpeza Semanal')); }
  if (tag === 'INS.001') plans.push(newPlan(eq, 'calibration', 365, 'Calibração RBC/INMETRO'));
  return { eq, plans };
}
function newPlan(eq, type, interval, label, range = null) { return { id: uid(), equipment_id: eq.id, maintenance_type: type, label, interval_days: interval, is_applicable: true, acceptable_range_json: range, last_done_at: null, next_due_at: interval ? todayISO() : null, source_version_id: null, created_at: nowUTC() }; }
async function seedInitial() {
  const st = DB.empty(); st.settings = defaultSettings();
  st.roles = ROLE_ORDER.map((k) => ({ key: k, name: ROLES[k].name, who: ROLES[k].who, permissions: Object.fromEntries(Object.entries(PERM).filter(([m]) => m !== 'admin').map(([m, p]) => [m, p[k] || ''])) }));
  const rt = makeUser({ name: COMPANY.rt.name, email: COMPANY.email, role: 'RT', registry: COMPANY.rt.registry, job_title: 'Responsável Técnico · Biomédico', department: 'Qualidade', extra: { is_admin: true, seeded: true } }); await hashUserSecrets(rt); st.users.push(rt);
  EQUIPMENT_SEED.forEach((row) => { const { eq, plans } = makeEquipment(row); st.equipment.push(eq); st.equipment_maintenance_plans.push(...plans); });
  DB.state = st; await DB.persist(); return st;
}
const isSeededEmpty = () => DB.state.users.length <= 1 && DB.state.documents.length === 0;

/* ---------- Documentos de exemplo (conteúdo ilustrativo derivado do PRD) ---------- */
const SAMPLE_DOCS = [
  { file: 'POP-010_Manutencao_R03', code: 'POP-010', rev: 'R03', title: 'Procedimento de Manutenção', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Procedimento de Manutenção (POP-010) — Revisão R03 — Emissão 28/12/2026 — Validade 28/12/2028 — Elaborador: Qualidade — Aprovador: Alisson de Santana Siqueira (CRBM3-23578)' },
    { type: 'h', level: 1, text: '1. Objetivo' }, { type: 'p', text: 'Estabelecer as regras de limpeza, lubrificação, manutenção preventiva, corretiva e verificação térmica das máquinas de costura, do pré-moldador metálico MOD.001 e dos instrumentos de medição INS.001, em conformidade com a RDC Anvisa 665/2022.' },
    { type: 'h', level: 1, text: '2. Campo de Aplicação' }, { type: 'p', text: 'Aplica-se aos setores de Produção (corte, costura e pré-moldagem), Qualidade, Manutenção e Diretoria.' },
    { type: 'h', level: 1, text: '3. Responsabilidades' }, { type: 'p', text: 'Responsáveis: Operadores de Produção (limpeza diária e semanal), Manutenção / Qualidade (troca de óleo e preventiva), RT (verificação e aprovação mensal).' },
    { type: 'h', level: 1, text: '6. Detalhamento' },
    { type: 'p', text: '6.1 As máquinas de costura devem passar por limpeza diária em dias úteis, às 08h00, com pano umedecido em álcool 70%, registrada no Registro de Limpeza das Máquinas (RQ-022).' },
    { type: 'p', text: '6.2 As máquinas de costura devem passar por limpeza semanal completa (remoção de fiapos e resíduos) a cada 7 dias, registrada no Registro de Limpeza das Máquinas (RQ-022).' },
    { type: 'p', text: '6.3 As máquinas de costura devem passar por manutenção preventiva semestral (180 dias) e troca de óleo anual por equipamento, registradas no Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '6.4 O pré-moldador metálico (MOD.001) deve operar estritamente na faixa de 197 a 214 °C, verificada antes do início da produção.' },
    { type: 'p', text: '6.5 O instrumento de medição (INS.001) deve ser calibrado anualmente por laboratório acreditado pela Rede Brasileira de Calibração / INMETRO, com certificado anexado ao Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '7. Em caso de quebra de máquina, o operador deve abrir manutenção corretiva com número de Ordem de Serviço (OS) registrada no Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '8. Procedimento relacionado: POP-008 (Higiene e Saneamento).' },
    { type: 'p', text: '9. Indicador: percentual de manutenções preventivas realizadas no prazo, meta de 90% ao ano, medido sobre o Programa de Manutenção (RQ-025).' }
  ] },
  { file: 'POP-010_Manutencao_R04', code: 'POP-010', rev: 'R04', title: 'Procedimento de Manutenção', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Procedimento de Manutenção (POP-010) — Revisão R04 — Emissão 20/12/2027 — Validade 20/12/2029 — Elaborador: Qualidade — Aprovador: Alisson de Santana Siqueira (CRBM3-23578)' },
    { type: 'h', level: 1, text: '1. Objetivo' }, { type: 'p', text: 'Estabelecer as regras de limpeza, lubrificação, manutenção preventiva, corretiva e verificação térmica das máquinas de costura, do pré-moldador metálico MOD.001 e dos instrumentos de medição INS.001, em conformidade com a RDC Anvisa 665/2022.' },
    { type: 'h', level: 1, text: '2. Campo de Aplicação' }, { type: 'p', text: 'Aplica-se aos setores de Produção (corte, costura e pré-moldagem), Qualidade, Manutenção, Pós-Venda e Diretoria.' },
    { type: 'h', level: 1, text: '3. Responsabilidades' }, { type: 'p', text: 'Responsáveis: Operadores de Produção (limpeza diária e semanal), Manutenção / Qualidade (troca de óleo e preventiva), RT (verificação e aprovação mensal).' },
    { type: 'h', level: 1, text: '6. Detalhamento' },
    { type: 'p', text: '6.1 As máquinas de costura devem passar por limpeza diária em dias úteis, às 08h00, com pano umedecido em álcool 70%, registrada no Registro de Limpeza das Máquinas (RQ-022).' },
    { type: 'p', text: '6.2 As máquinas de costura devem passar por limpeza semanal completa (remoção de fiapos e resíduos) a cada 7 dias, registrada no Registro de Limpeza das Máquinas (RQ-022).' },
    { type: 'p', text: '6.3 As máquinas de costura devem passar por manutenção preventiva semestral (180 dias), registrada no Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '6.4 A troca de óleo das máquinas de costura deve ser realizada anualmente (365 dias) por equipamento, registrada no Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '6.5 O pré-moldador metálico (MOD.001) deve operar estritamente na faixa de 197 a 214 °C e passar por verificação térmica mensal (30 dias), registrada no Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '6.6 O instrumento de medição (INS.001) deve ser calibrado anualmente por laboratório acreditado pela Rede Brasileira de Calibração / INMETRO, com certificado anexado ao Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '7. Em caso de quebra de máquina, o operador deve abrir manutenção corretiva com número de Ordem de Serviço (OS) registrada no Programa de Manutenção (RQ-025).' },
    { type: 'p', text: '8. Procedimento relacionado: POP-008 (Higiene e Saneamento).' },
    { type: 'p', text: '9. Indicador: percentual de manutenções preventivas realizadas no prazo, meta de 95% ao ano, medido sobre o Programa de Manutenção (RQ-025).' }
  ] },
  { file: 'RQ-022_Limpeza_Maquinas_R02', code: 'RQ-022', rev: 'R02', title: 'Registro de Limpeza das Máquinas', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Registro de Limpeza das Máquinas (RQ-022) — Revisão R02 — Emissão 28/12/2026 — Validade 28/12/2028' },
    { type: 'h', level: 1, text: 'Identificação' }, { type: 'p', text: 'Mês/Ano: ____________  Setor: Produção  Responsável: ____________' },
    { type: 'h', level: 1, text: 'Instrução de preenchimento' }, { type: 'p', text: 'Formato de impressão: A4 Paisagem. Grade mensal de 31 dias com 1 linha por máquina (25+ máquinas). Marcar diariamente às 08h00: Limpeza Diária com álcool 70% e, aos sábados, a Limpeza Semanal completa.' },
    { type: 'p', text: 'Legenda: Conforme / NA / Reparo' }, { type: 'p', text: 'Código da Máquina: ____________  Modelo: ____________  Observação: ____________  Assinatura do Responsável: ____________' },
    { type: 'table', rows: [['Código da Máquina', '01', '02', '03', '04', '05', '…', '31'], ['OV.001', '', '', '', '', '', '', ''], ['OV.002', '', '', '', '', '', '', ''], ['3.P.001', '', '', '', '', '', '', ''], ['MOD.001', '', '', '', '', '', '', '']] }
  ] },
  { file: 'POP-021_Ajuste_PosVenda_R02', code: 'POP-021', rev: 'R02', title: 'Procedimento de Ajuste de Malha Pós-Cirúrgica no Pós-Venda', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Procedimento de Ajuste de Malha Pós-Cirúrgica no Pós-Venda (POP-021) — Revisão R02 — Emissão 28/12/2026 — Validade 28/12/2028' },
    { type: 'h', level: 1, text: '1. Objetivo' }, { type: 'p', text: 'Definir como realizar o ajuste de malhas de compressão pós-cirúrgica para pacientes em recuperação de cirurgias plásticas, vasculares ou reparadoras, em sala separada e com higienização rigorosa da máquina de ajuste OV.003.' },
    { type: 'h', level: 1, text: '2. Campo de Aplicação' }, { type: 'p', text: 'Aplica-se ao setor de Pós-Venda e à Produção (apoio de costura).' },
    { type: 'h', level: 1, text: '4. Procedimento' },
    { type: 'p', text: '4.1 A cada peça ajustada no pós-venda, a costureira deve higienizar bancada, calcador e superfície da máquina OV.003 com álcool 70% antes e depois do ajuste, registrando na Limpeza da Máquina de Ajuste (RQ-033).' },
    { type: 'p', text: '4.2 Sempre que houver reclamação de cliente sobre o ajuste, o Pós-Venda deve registrar a reclamação e abrir OS de ajuste conforme POP-021.' },
    { type: 'p', text: '5. O RT deve realizar a conferência mensal (todo mês) da grade contínua da Limpeza da Máquina de Ajuste (RQ-033) e assinar a folha mensal.' },
    { type: 'p', text: '6. Procedimento relacionado: POP-010 (Procedimento de Manutenção).' }
  ] },
  { file: 'RQ-033_Limpeza_Ajuste_R01', code: 'RQ-033', rev: 'R01', title: 'Limpeza da Máquina de Ajuste', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Limpeza da Máquina de Ajuste (RQ-033) — Revisão R01 — Emissão 28/12/2026 — Validade 28/12/2028' },
    { type: 'h', level: 1, text: 'Identificação' }, { type: 'p', text: 'Máquina: OV.003 (Overloque 03, dedicada a Ajustes Pós-Venda) — Procedimento: POP-021' },
    { type: 'p', text: 'Formato de impressão: A4 Retrato, formulário contínuo com 32 linhas por folha. Registro contínuo de alto volume (20+ ajustes por dia).' },
    { type: 'table', rows: [['Data', 'Hora', 'OS/Paciente', 'Limpeza Antes (álcool 70%)', 'Limpeza Depois (álcool 70%)', 'Responsável'], ['', '', '', '', '', '']] }
  ] },
  { file: 'RQ-025_Programa_Manutencao_R01', code: 'RQ-025', rev: 'R01', title: 'Programa de Manutenção', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Programa de Manutenção (RQ-025) — Revisão R01 — Emissão 28/12/2026 — Validade 28/12/2028' },
    { type: 'p', text: 'Procedimento de referência: POP-010. Registro de troca de óleo anual, manutenção preventiva semestral, verificação térmica do MOD.001 e calibração RBC/INMETRO do INS.001.' },
    { type: 'table', rows: [['Data', 'TAG', 'Tipo de Manutenção', 'OS', 'Temperatura (°C)', 'Certificado', 'Executante', 'Assinatura do RT'], ['', 'OV.001', 'Troca de óleo', '', '', '', '', '']] }
  ] },
  { file: 'POP-008_Higiene_Saneamento_R01', code: 'POP-008', rev: 'R01', title: 'Higiene e Saneamento', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Higiene e Saneamento (POP-008) — Revisão R01 — Emissão 28/12/2026 — Validade 28/12/2028' },
    { type: 'h', level: 1, text: '1. Objetivo' }, { type: 'p', text: 'Definir a higienização das instalações da fábrica, conforme RDC Anvisa 665/2022.' },
    { type: 'h', level: 1, text: '3. Procedimento' },
    { type: 'p', text: '3.1 A limpeza das instalações (pisos, bancadas e paredes) deve ser realizada diariamente em dias úteis, antes do início da produção, registrada no Registro de Higiene das Instalações (RQ-021).' },
    { type: 'p', text: '3.2 A higienização do reservatório de água deve ser realizada semestral (180 dias), registrada no Registro de Higienização da Água (RQ-021).' },
    { type: 'p', text: '4. Procedimento relacionado: POP-010 (Procedimento de Manutenção).' }
  ] },
  { file: 'MAN-001_Manual_Qualidade_R02', code: 'MAN-001', rev: 'R02', title: 'Manual da Qualidade', blocks: [
    { type: 'h', level: 0, text: 'MODERAT CONFECÇÕES LTDA. — AFE 8.17664-2 — Manual da Qualidade (MAN-001) — Revisão R02 — Emissão 28/12/2026 — Validade 28/12/2028' },
    { type: 'h', level: 1, text: 'Política da Qualidade' }, { type: 'p', text: 'A Moderat Confecções Ltda., fabricante de malhas e vestimentas de compressão pós-cirúrgicas, compromete-se com a segurança e satisfação de pacientes, cumprindo a RDC Anvisa 665/2022 e melhorando continuamente o SGQ.' },
    { type: 'h', level: 1, text: 'Campo de Aplicação' }, { type: 'p', text: 'Aplica-se a todos os setores: Diretoria, Qualidade, Produção, Pós-Venda, Almoxarifado e Recursos Humanos.' },
    { type: 'h', level: 1, text: 'Revisão Gerencial' }, { type: 'p', text: 'A Diretoria e o RT devem realizar a revisão gerencial anual (todo ano) do SGQ, analisando KPIs, auditorias, NCs e reclamações.' },
    { type: 'p', text: 'Indicador da qualidade: percentual de reclamações respondidas no prazo, meta de 100% ao ano, medido sobre o módulo de Reclamações.' }
  ] }
];
const sampleByCode = (code) => SAMPLE_DOCS.find((d) => d.code === code);
function blocksToText(blocks) { return blocks.map((b) => b.type === 'table' ? b.rows.map((r) => r.join(' | ')).join('\n') : b.text).join('\n'); }

/* ---------- Conjunto de demonstração (opcional, 1 clique) ---------- */
async function loadDemo() {
  require('admin', 'C', 'Carregar conjunto de demonstração');
  if (DB.state.users.length > 1) throw new AppError('O conjunto de demonstração já foi carregado.');
  const s = DB.state; const rt = s.users.find((u) => u.role === 'RT');
  const demo = [
    { name: 'Kessia Mesquita Sousa', email: 'diretoria@moderat.demo', role: 'DIRETORIA', job_title: 'Representante Legal', department: 'Diretoria' },
    { name: 'Marina Costa', email: 'gq@moderat.demo', role: 'GQ', job_title: 'Analista da Qualidade', department: 'Qualidade' },
    { name: 'Roberto Alves', email: 'lider@moderat.demo', role: 'LIDER', job_title: 'Gerente de Produção', department: 'Produção' },
    { name: 'Ana Paula Ribeiro', email: 'ana@moderat.demo', role: 'OPERADOR', job_title: 'Costureira (overloque)', department: 'Produção' },
    { name: 'Carla Mendes', email: 'carla@moderat.demo', role: 'OPERADOR', job_title: 'Ajuste Pós-Venda', department: 'Pós-Venda' },
    { name: 'João Ferreira', email: 'joao@moderat.demo', role: 'OPERADOR', job_title: 'Operador de Pré-moldagem', department: 'Pré-moldagem' }
  ];
  for (const d of demo) { const u = makeUser(d); await hashUserSecrets(u); s.users.push(u); audit('create', 'users', u.id, null, { name: u.full_name, role: u.role }, 'Usuário de demonstração'); }
  // documentos entram pelo pipeline de ingestão (motor local) e são ativados pelo RT
  const sigFor = () => ({ id: uid(), user_id: rt.id, user_full_name: rt.full_name, user_role: rt.role, user_role_name: rt.role_name, user_registry: rt.professional_registry, meaning: ESIGN_MEANINGS.approve_extraction, auth_method: 'password', target_entity: 'extraction_jobs', target_id: 'demo', content_sha256: 'demo', signed_at: nowUTC(), sp_signed_at: spNowISO(), ip_address: 'local', demo: true });
  const ingest = async (def, ageDays) => {
    try {
    const blocks = def.blocks.map((b, i) => ({ ...b, id: (b.type === 'table' ? 't' : 'p') + (i + 1), page: 1 })); const created = addDays(todayISO(), -ageDays);
    const upload = { id: uid(), uploaded_by: rt.id, original_filename: def.file + '.docx', mime_type: 'docx', file_size_bytes: 0, storage_key: null, sha256_hash: await sha256hex(def.file + created), upload_status: 'ready_review', detected_doc_code: def.code, detected_kind: 'docx', created_at: created + 'T12:00:00-03:00', demo: true };
    const job = { id: uid(), upload_id: upload.id, job_version: 1, ai_provider: 'local', ai_model: 'local-rules', ocr_used: false, ocr_quality_score: null, status: 'ready_review', progress_pct: 100, step: 'Rascunho salvo', input_tokens: 0, output_tokens: 0, raw_blocks: blocks, structured_output_json: null, error_message: null, warnings: [], low_pages: [], started_at: created, finished_at: created, created_at: created, demo: true };
    const out = LocalExtractor.extract(blocks); if (def.rev) out.document_metadata.revision = def.rev; job.structured_output_json = out; s.document_uploads.push(upload); s.extraction_jobs.push(job); buildExtractedItems(job, out);
    jobItems(job).forEach((i) => { if (i.item_type === 'metadata') { i.edited_payload = { ...i.proposed_payload, code: def.code, title: def.title, doc_type: def.code.split('-')[0], revision: def.rev }; i.review_status = 'edited'; } else i.review_status = 'approved'; i.checked = true; i.reviewed_by = rt.id; i.reviewed_at = created; });
    // O status do job/upload é marcado como 'approved' dentro de activateJob; marcar antes
    // fazia a própria guarda de dupla ativação (job.status === 'approved') bloquear a carga.
    job.item_stats = { ...(job.item_stats || {}), demo: true };
    await DB.tx(async () => { const sig = sigFor(); s.electronic_signatures.push(sig); const res = await activateJob(job, sig, 'Carga de demonstração'); res.version.created_at = created; res.version.activated_at = created + 'T12:30:00-03:00'; audit('import', 'extraction_jobs', job.id, null, { code: def.code }, 'Documento de demonstração ativado'); });
    return job;
    } catch (e) { console.error('demo ingest', def.code, e); throw new AppError('Carga de demonstração: ' + def.code + ': ' + e.message); } };
  window.__demoIngest = ingest;
  await ingest(sampleByCode('POP-010'), 20); await ingest(sampleByCode('RQ-022'), 20); await ingest(sampleByCode('POP-021'), 20); await ingest(sampleByCode('RQ-033'), 20); await ingest(sampleByCode('MAN-001'), 60);
  const sql = s.form_templates.find((t) => t.is_active && t.quick_mobile_mode === 'batch_grid'); const sgl = s.form_templates.find((t) => t.is_active && t.quick_mobile_mode === 'single_tap');
  const sewing = s.equipment.filter((e) => e.category === 'Máquina de Costura'); const oper = s.users.filter((u) => u.role === 'OPERADOR' && u.department === 'Produção');
  // históricos de limpeza (RQ-022) nos últimos dias + logs por máquina (histórico append-only)
  for (let d = 6; d >= 0; d--) { const day = addDays(todayISO(), -d); if (!isBusinessDay(day)) continue; const by = oper[d % oper.length]; const entries = sewing.map((e) => ({ tag_code: e.tag_code, status: d === 2 && e.tag_code === 'Z.001' ? 'NA' : 'C' }));
    const sub = { id: uid(), form_template_id: sql.id, template_version: 1, submitted_by: by.id, equipment_id: null, batch_id: null, data_json: { mes_ano: todayISO().slice(0, 7), date: day, entries }, status: 'signed', signature_id: uid(), parent_submission_id: null, sp_submitted_at: day + 'T08:05:00-03:00', submitted_at: day + 'T11:05:00Z', rectification_reason: null, quick: true }; s.form_submissions.push(sub);
    entries.filter((x) => x.status === 'C').forEach((x) => logEquipmentMaintenance(s, s.equipment.find((e) => e.tag_code === x.tag_code), 'cleaning_daily', day, by.id, { result_status: 'Conforme', notes: 'Lançamento em lote RQ-022' })); }
  const carla = s.users.find((u) => u.department === 'Pós-Venda'); const ov3 = s.equipment.find((e) => e.tag_code === 'OV.003');
  for (let i = 0; i < 14; i++) { const t = `T${pad2(9 + Math.floor(i / 4))}:${pad2((i * 13) % 60)}:00-03:00`; s.form_submissions.push({ id: uid(), form_template_id: sgl.id, template_version: 1, submitted_by: carla.id, equipment_id: ov3.id, batch_id: null, data_json: { data: todayISO(), hora: t.slice(1, 6), os_paciente: 'OS-' + (4821 + i), limpeza_antes: true, limpeza_depois: true, observacao: '' }, status: 'signed', signature_id: uid(), parent_submission_id: null, sp_submitted_at: todayISO() + t, submitted_at: new Date().toISOString(), rectification_reason: null, quick: true }); }
  logEquipmentMaintenance(s, ov3, 'cleaning_daily', todayISO(), carla.id, { result_status: 'Conforme', notes: '14 higienizações antes/depois registradas hoje (RQ-033)' });
  const ana = oper[0]; ['OV.001', '3.P.001'].forEach((tag, i) => { const e = s.equipment.find((x) => x.tag_code === tag); logEquipmentMaintenance(s, e, 'oil_change_yearly', addDays(todayISO(), -(i ? 300 : 353)), rt.id, { result_status: 'Conforme', os_number: 'OS-' + (1200 + i), notes: 'Troca de óleo anual' }); });
  { // Certificado de execução da preventiva (regra da empresa: sempre emitido após a correção — sem ele o equipamento não é autorizado a funcionar)
    const eqPV = s.equipment.find((x) => x.tag_code === 'OV.002'); const certPDF = new PDFDoc({ orientation: 'portrait', title: 'Certificado de Execução — Manutenção Preventiva', header: pdfHeader('Certificado de Execução de Manutenção Preventiva', 'OV.002 · Máquina Overloque 02 · OS-1230 · ' + COMPANY.name, null) });
    certPDF.heading('Serviço executado'); certPDF.table([{ label: 'Campo', w: 1.4 }, { label: 'Valor', w: 2.4 }], [['Equipamento', 'OV.002 — Máquina Overloque 02'], ['Serviço', 'Manutenção Preventiva Semestral'], ['Ordem de Serviço', 'OS-1230'], ['Data de execução', fmtDate(addDays(todayISO(), -90))], ['Resultado', 'Conforme']]);
    certPDF.heading('Responsável Técnico'); certPDF.signatures([{ name: COMPANY.rt.name, role: 'Responsável Técnico · ' + COMPANY.rt.registry, when: 'Emitido em ' + spDateTime(nowUTC()) }]);
    const certId = uid(); await fileStore.put(certId, new Blob([certPDF.build()], { type: 'application/pdf' }));
    s.attachments.push({ id: uid(), entity: 'equipment', entity_id: eqPV.id, file_id: certId, name: 'Certificado_Preventiva_OV.002.pdf', type: 'application/pdf', size: 0, uploaded_by: rt.id, created_at: nowUTC() });
    logEquipmentMaintenance(s, eqPV, 'preventive', addDays(todayISO(), -90), rt.id, { result_status: 'Conforme', os_number: 'OS-1230', certificate_path: certId, notes: 'Preventiva semestral com certificado de execução anexado' }); }
  const mod1 = s.equipment.find((x) => x.tag_code === 'MOD.001'); logEquipmentMaintenance(s, mod1, 'thermal_check', addDays(todayISO(), -25), rt.id, { result_status: 'Conforme', measured_value: 205, notes: 'Leitura 205 °C dentro da faixa' });
  logEquipmentMaintenance(s, s.equipment.find((x) => x.tag_code === 'INS.001'), 'calibration', addDays(todayISO(), -200), rt.id, { result_status: 'Conforme', certificate_path: 'demo-certificado-rbc.pdf', notes: 'Calibração RBC/INMETRO — certificado RBC 2026/0142' });
  // executar o motor de agenda e marcar uma rotina como atrasada (Cena: Meu Dia do RT)
  materializeRoutines(s, 90); const confR = s.routines.find((r) => r.is_active && /confer/i.test(r.title)); if (confR) s.routine_executions.filter((e) => e.routine_id === confR.id && e.status === 'pending').slice(0, 1).forEach((e) => { e.status = 'overdue'; e.due_date = addDays(todayISO(), -2); });
  // fornecedores, lotes, NC, reclamação, auditoria, FMEA, KPIs
  s.suppliers.push({ id: uid(), name: 'Tecidos Malharia Sul Ltda', cnpj: '12.345.678/0001-90', supplied_item: 'Malha de poliamida com elastano', criticality: 'Alta', license_expiry: addDays(todayISO(), 40), license_name: 'Alvará sanitário', qualification_status: 'Qualificado', annual_score: 84, is_active: true, notes: 'Demonstração', created_at: nowUTC() }, { id: uid(), name: 'Aviamentos Elásticos BR', cnpj: '23.456.789/0001-12', supplied_item: 'Elástico e fitas compressivas', criticality: 'Alta', license_expiry: addDays(todayISO(), 10), license_name: 'AFE do fornecedor', qualification_status: 'Qualificado', annual_score: 91, is_active: true, notes: 'Demonstração', created_at: nowUTC() }, { id: uid(), name: 'Calibração Metrológica RS', cnpj: '34.567.890/0001-34', supplied_item: 'Serviço de calibração RBC', criticality: 'Média', license_expiry: addDays(todayISO(), 220), license_name: 'Acreditação RBC', qualification_status: 'Qualificado', annual_score: 66, is_active: true, notes: 'Demonstração', created_at: nowUTC() });
  [['Tecidos Malharia Sul Ltda', 90, 5], ['Tecidos Malharia Sul Ltda', 78, 4], ['Aviamentos Elásticos BR', 95, 3], ['Calibração Metrológica RS', 60, 2]].forEach(([n, sc, d]) => s.supplier_evaluations.push({ id: uid(), supplier_id: s.suppliers.find((x) => x.name === n).id, score: sc, date: addDays(todayISO(), -d * 30), notes: 'Avaliação de recebimentos', created_at: nowUTC() }));
  const lotInputs = [{ id: uid(), input_name: 'Malha de poliamida com elastano', supplier_id: s.suppliers[0].id, lot_code: 'MP-2026/1180', expiry_date: addDays(todayISO(), 45), qty: 120 }, { id: uid(), input_name: 'Malha de poliamida com elastano', supplier_id: s.suppliers[0].id, lot_code: 'MP-2026/1210', expiry_date: addDays(todayISO(), 160), qty: 80 }, { id: uid(), input_name: 'Elástico compressivo', supplier_id: s.suppliers[1].id, lot_code: 'MP-2026/0442', expiry_date: addDays(todayISO(), -3), qty: 40 }];
  s.input_lots = lotInputs;
  s.production_batches.push({ id: uid(), batch_code: 'L2026/0451', product_name: 'Cinta abdominal compressiva média — modelo CA-02', erp_op_number: 'OP-9981', planned_qty: 150, produced_qty: 148, reworked_qty: 2, started_at: addDays(todayISO(), -12), finished_at: addDays(todayISO(), -10), status: 'inspection', inputs: [{ input_lot_id: lotInputs[0].id, qty: 95 }], machine_tags: ['OV.001', '3.P.001'], mandatory_inspections: [{ id: uid(), name: 'Inspeção de costura final', status: 'pending' }], released_by: null, release_signature_id: null, notes: 'Demonstração', created_at: nowUTC() }, { id: uid(), batch_code: 'L2026/0432', product_name: 'Sutiã cirúrgico — modelo SC-01', erp_op_number: 'OP-9902', planned_qty: 80, produced_qty: 80, reworked_qty: 0, started_at: addDays(todayISO(), -40), finished_at: addDays(todayISO(), -38), status: 'released', inputs: [{ input_lot_id: lotInputs[1].id, qty: 50 }], machine_tags: ['OV.002'], mandatory_inspections: [{ id: uid(), name: 'Inspeção de costura final', status: 'approved' }], released_by: rt.id, release_signature_id: uid(), notes: 'Demonstração', created_at: nowUTC() });
  s.non_conformities.push({ id: uid(), code: 'NC-001/2026', origin_type: 'Rotina', description: 'Máquina Z.001 sem registro de limpeza diária em dois dias úteis.', severity: 'Média', status: 'investigating', containment: 'Orientação imediata à operadora e limpeza registrada.', root_cause: '', root_cause_method: '5 Porquês', action_plan: [], efficacy_due_date: null, efficacy_verified_at: null, efficacy_evidence: '', opened_by: rt.id, opened_at: nowUTC(), equipment_id: s.equipment.find((x) => x.tag_code === 'Z.001').id, photos: [], closed_by: null, closed_at: null, notes: 'Demonstração' });
  { const ncDemo = s.non_conformities.find((x) => x.code === 'NC-001/2026'); if (ncDemo && !s.capas.some((c) => c.nc_id === ncDemo.id)) s.capas.push({ id: uid(), nc_id: ncDemo.id, code: 'CAPA-' + seq('capa'), type: 'corrective', status: 'open', actions: [{ what: 'Revisar e registrar a limpeza diária da Z.001 com assinatura da operadora', who: 'Ana Paula Ribeiro', due: addDays(todayISO(), 10), done: false, done_at: null }], efficacy_due_date: null, efficacy_verified_at: null, efficacy_evidence: '', created_at: nowUTC() }); }
  s.complaints.push({ id: uid(), code: 'REC-001/2026', received_at: addDays(todayISO(), -2), channel: 'Loja / Pós-Venda', customer_info: 'Paciente (dados pessoais omitidos — LGPD)', product_name: 'Cinta abdominal CA-02', batch_id: s.production_batches[1].id, batch_code: 'L2026/0432', description: 'Paciente relatou desconforto e falha de costura na lateral da cinta após 10 dias de uso.', severity: 'Média', is_notivisa_reportable: false, notivisa_deadline: null, notivisa_protocol: '', triage: [], recall_triggered: false, status: 'triage', response: '', responded_at: null, attachments: [], notes: 'Demonstração' });
  s.audits.push({ id: uid(), code: 'AUD-001/2027', title: 'Auditoria interna do SGQ — 1º ciclo', scope: 'Produção, Qualidade e Pós-Venda', audited_area: 'Produção', auditor_id: s.users.find((u) => u.role === 'GQ').id, planned_start: addDays(todayISO(), 12), planned_end: addDays(todayISO(), -40), status: 'planned', checklist: [{ id: uid(), requirement: 'Procedimentos vigentes disponíveis no ponto de uso (RDC 665/2022)', status: 'pending', evidence: '' }, { id: uid(), requirement: 'Registros de limpeza preenchidos e assinados', status: 'pending', evidence: '' }, { id: uid(), requirement: 'Calibrações de instrumentos de medição em dia', status: 'pending', evidence: '' }], report_signed: null, notes: 'Demonstração' });
  s.risk_assessments.push({ id: uid(), code: 'FMEA-001', title: 'FMEA de Processo — Costura de cinta compressiva', process: 'Costura', status: 'active', matrix_json: [{ id: uid(), step: 'Costura elástica', failure_mode: 'Ponto saltado / costura interrompida', effect: 'Perda de compressão e desconforto', s: 7, o: 3, d: 4, controls: 'Inspeção visual 100% e prova de costura', controls_after: 'Teste de tração por lote + inspeção visual 100%', s2: 7, o2: 2, d2: 2 }, { id: uid(), step: 'Pré-moldagem', failure_mode: 'Temperatura fora da faixa (197–214 °C)', effect: 'Deformação da peça', s: 6, o: 2, d: 3, controls: 'Verificação térmica mensal', controls_after: 'Verificação térmica mensal + alarme de faixa no SGQ', s2: 6, o2: 1, d2: 2 }], notes: 'Demonstração' });
  const autoKpis = autoMetrics(s); Object.entries(autoKpis).forEach(([key, def]) => s.kpis.push({ id: uid(), code: 'KPI-AUTO-' + key, name: def.name, source: 'automatic', auto_key: key, target_value: def.target, unit: '%', measure_rule: def.rule, frequency: 'monthly', source_rq_codes: [], source_version_id: null, measurements: Array.from({ length: 6 }, (_, i) => ({ period: monthKey(addMonths(todayISO(), -(6 - i))), value: Math.round((def.target * (0.8 + 0.2 * Math.random())) * 10) / 10 })), is_active: true }));
  if (typeof RQCatalog !== 'undefined') { const rqRt = s.users.find((u) => u.role === 'RT'); try { RQCatalog.ensure(s, { actor: rqRt ? { id: rqRt.id, name: rqRt.full_name, role: rqRt.role } : null }); } catch (e) { console.error('Falha ao carregar catálogo RQ na demonstração:', e); } }
  await DB.save(); return true;
}
function logEquipmentMaintenance(s, eq, type, date, userId, extra = {}) {
  const plans = s.equipment_maintenance_plans.filter((p) => p.equipment_id === eq.id && p.maintenance_type === type); if (!plans.length) return null; const pl = plans[0];
  const log = { id: uid(), equipment_id: eq.id, plan_id: pl.id, maintenance_type: type, executed_at: date + 'T10:00:00-03:00', executed_date: date, executed_by: userId, result_status: extra.result_status || 'Conforme', measured_value: extra.measured_value != null ? extra.measured_value : null, os_number: extra.os_number || '', certificate_path: extra.certificate_path || null, notes: extra.notes || '', signature_id: extra.signature_id || null, created_at: nowUTC() };
  if (pl.last_done_at == null || pl.last_done_at < date) { pl.last_done_at = date; pl.next_due_at = pl.interval_days ? addDays(date, pl.interval_days) : null; }
  s.equipment_maintenance_logs.push(log); return log;
}
