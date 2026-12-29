-- ============================================================================
--  SGQ MODERAT — 003_seed.sql — Migração 3/3: SEED MÍNIMO (Seções 0.5 e 11)
--  Contém APENAS: os 6 perfis de acesso (matriz da Seção 3.1), o usuário
--  administrador inicial (RT Alisson de Santana Siqueira, CRBM3-23578) e os 10
--  equipamentos ilustrativos da Seção 6.4.2. Documentos, rotinas e formulários
--  NÃO são semeados: entram pelo módulo de ingestão com IA.
--  NENHUMA senha é gravada em SQL: o acesso inicial do RT é criado pelo provedor
--  de autenticação (convite/redefinição), que grava só o hash no servidor.
--  Execução:  psql "$CONEXAO" -f 003_seed.sql   (reexecutável / idempotente)
-- ============================================================================
begin;

-- 6 perfis RBAC com a matriz de permissões (V,C,E,A,X,R por módulo — Seção 3.1)
insert into roles (key, name, who, permissions, sort_order) values
  ('RT', 'Administrador / Responsável Técnico', 'Alisson de Santana Siqueira (Biomédico, CRBM3-23578)', '{"ingestao": "VCEAX", "meu_dia": "VR", "documentos": "VCEAXR", "agenda": "VCEAXR", "equipamentos": "VCEAXR", "formularios": "VCEAXR", "producao": "VCEAXR", "fornecedores": "VCEAXR", "treinamentos": "VCEAXR", "nc_capa": "VCEAXR", "reclamacoes": "VCEAXR", "auditorias": "VCEAXR", "kpis": "VCEAR", "dossie": "VR", "admin": "VCEAX"}'::jsonb, 1),
  ('DIRETORIA', 'Diretoria / Representante Legal', 'Kessia Mesquita Sousa', '{"ingestao": "V", "meu_dia": "VR", "documentos": "VAR", "agenda": "VR", "equipamentos": "VR", "formularios": "VR", "producao": "VR", "fornecedores": "VAR", "treinamentos": "VAR", "nc_capa": "VAR", "reclamacoes": "VAR", "auditorias": "VAR", "kpis": "VAR", "dossie": "VR"}'::jsonb, 2),
  ('GQ', 'Garantia da Qualidade', 'Analista ou Assistente de Qualidade', '{"ingestao": "VCE", "meu_dia": "VR", "documentos": "VCER", "agenda": "VCER", "equipamentos": "VCER", "formularios": "VCER", "producao": "VCER", "fornecedores": "VCER", "treinamentos": "VCER", "nc_capa": "VCER", "reclamacoes": "VCER", "auditorias": "VCER", "kpis": "VCER", "dossie": "VR"}'::jsonb, 3),
  ('LIDER', 'Gerente / Líder de Produção', 'Supervisão de corte, costura e pré-moldagem', '{"meu_dia": "V", "documentos": "V", "agenda": "VCE", "equipamentos": "VCE", "formularios": "VCE", "producao": "VCE", "fornecedores": "V", "treinamentos": "VC", "nc_capa": "VC", "reclamacoes": "V", "auditorias": "V", "kpis": "V"}'::jsonb, 4),
  ('OPERADOR', 'Operador / Costureira / Pós-Venda', 'Costureiras, operadores de pré-moldagem e equipe de ajuste pós-venda', '{"meu_dia": "V", "documentos": "V", "agenda": "VC", "equipamentos": "VC", "formularios": "VC", "producao": "V", "treinamentos": "VA", "nc_capa": "VC", "reclamacoes": "VC"}'::jsonb, 5),
  ('AUDITOR', 'Auditor Externo / Inspetor Sanitário', 'Acesso temporário somente leitura (com validade)', '{"ingestao": "V", "documentos": "VR", "agenda": "VR", "equipamentos": "VR", "formularios": "VR", "producao": "VR", "fornecedores": "VR", "treinamentos": "VR", "nc_capa": "VR", "reclamacoes": "VR", "auditorias": "VR", "kpis": "VR", "dossie": "VR"}'::jsonb, 6)
 on conflict (key) do nothing;

-- Administrador inicial: Responsável Técnico (obrigatório no seed). O e-mail de
-- login adota o endereço oficial informado no PRD (ver ASSUMPTIONS.md).
insert into users (full_name, first_name, email, professional_registry, job_title, department, role_key, salt, password_hash, has_pin, onboarding_pending, must_change_password)
values ('Alisson de Santana Siqueira', 'Alisson', 'moderatsgq@gmail.com', 'CRBM3-23578', 'Responsável Técnico', 'Qualidade', 'RT',
        replace(gen_random_uuid()::text, '-', ''), null, false, false, true)
on conflict (lower(email)) do nothing;
insert into user_roles (user_id, role_key)
select u.id, 'RT' from users u where u.professional_registry = 'CRBM3-23578'
on conflict (user_id, role_key) do nothing;

-- Linha única de configuração (valores padrão das Decisões 1–6; nada aqui é prazo legal)
insert into settings (id, env) values (true, 'desenvolvimento') on conflict (id) do nothing;

-- 10 equipamentos da Seção 6.4.2 (siglas da fábrica). Planos de manutenção
-- chegam pela ingestão do POP-010; apenas os parâmetros críticos documentados
-- no PRD são semeados (MOD.001: 197 a 214 °C; INS.001: calibração RBC/INMETRO).
insert into equipment (tag_code, name, category, department, critical_params_json) values
  ('OV.001',   'Máquina Overloque 01',                'Máquina de Costura',           'Produção',    null),
  ('OV.002',   'Máquina Overloque 02',                'Máquina de Costura',           'Produção',    null),
  ('OV.003',   'Máquina Overloque 03',                'Máquina de Costura',           'Pós-Venda',   '{"note":"dedicada a ajustes pós-venda (alto volume diário)"}'),
  ('3.P.001',  'Máquina Três Pontinhos 01',           'Máquina de Costura',           'Produção',    null),
  ('3.P.002',  'Máquina Três Pontinhos 02',           'Máquina de Costura',           'Produção',    null),
  ('Z.001',    'Máquina Zigue-zague 01',              'Máquina de Costura',           'Produção',    null),
  ('T.001',    'Máquina Travete 01',                  'Máquina de Costura',           'Produção',    null),
  ('GA.001',   'Máquina Galoneira 01',                'Máquina de Costura',           'Produção',    null),
  ('MOD.001',  'Pré-Moldador Metálico 01',           'Equipamento Auxiliar Crítico', 'Pré-Moldagem', '{"param":"temperature","min":197,"max":214,"unit":"°C","note":"faixa operacional obrigatória de 197 a 214 °C (Seção 6.4.2)"}'),
  ('INS.001',  'Instrumento de Medição CQ (Trena / Paquímetro)', 'Instrumento de Medição', 'Qualidade', '{"calibration":"RBC/INMETRO","note":"instrumento sujeito a calibração RBC/INMETRO"}')
on conflict (tag_code) do nothing;

commit;

-- Verificação do seed (deve retornar 6 | 1 | 10)
select (select count(*) from roles) as perfis,
       (select count(*) from users where professional_registry = 'CRBM3-23578') as admins_rt,
       (select count(*) from equipment) as equipamentos;
