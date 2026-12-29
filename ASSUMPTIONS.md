# ASSUMPTIONS.md — Suposições técnicas adotadas (SGQ Moderat)

Registro transparente exigido pela Seção 0.4 do PRD. Cada item indica **o que** foi
decidido, **por que**, **como alterar** e se envolve alguma regra regulatória.

> Regra de ouro seguida: **nenhum prazo legal, artigo de norma ou regra de aprovação
> foi inventado**. Tudo que é configurável está em `settings` (banco) / Configurações
> (aplicativo) / `.env`, e os valores abaixo são **padrões internos ilustrativos**,
> não exigências da RDC Anvisa 665/2022.

## 1. Formato da entrega

| # | Suposição | Como alterar |
|---|-----------|--------------|
| A1 | O sistema foi entregue como **aplicativo de arquivo único** (`SGQ-Moderat.html`, HTML+CSS+JS inline, sem build) com persistência em IndexedDB — roda offline, em qualquer navegador, e serve para validação, demonstração e uso local. O **pacote de produção** (`migrations/`, `schemas/`, `src/`) traz banco PostgreSQL/Supabase com RLS, seed e contratos. | Para multiusuário real, publicar `src/` no stack recomendado (Next.js + Supabase) usando as migrations e o schema; a lógica de domínio (`core.js`, `domain.js`, `ai.js`, `ingestion.js`) é independente de framework. |
| A2 | **TypeScript não foi usado** (o PRD o "recomenda", não o exige). O código é JS com contratos formais em JSON Schema e Zod (`schemas/`), que é onde a garantia de tipos importa (saída do LLM). | Portar para TS é mecânico; os contratos Zod já existem. |
| A3 | **Senhas e PIN** na demonstração: `Moderat@2026` e `123456` para todos os usuários do conjunto de demonstração. São valores **de teste**. | Em produção as credenciais nascem do provedor de autenticação (Supabase Auth); o seed SQL **não grava senha**. |
| A4 | **Conjunto de demonstração** (botão "Carregar conjunto de demonstração"): 5 documentos (MAN-001, POP-010, POP-021, RQ-022, RQ-033), 7 usuários, 10 equipamentos com planos, FMEA, auditoria, fornecedores. O **conteúdo dos documentos é ilustrativo**, escrito para demonstrar a ingestão — **não substitui os procedimentos reais da Moderat**, que devem ser enviados e aprovados pelo RT. | Não carregar a demonstração em produção; ou apagar via "Restaurar backup" vazio. |
| A5 | Os arquivos em `exemplos/` (POP/RQ/MAN em .docx, .xlsx, .pdf e foto) são **sintéticos**, gerados para testar o pipeline. | Substituir pelos documentos reais da fábrica. |

## 2. Autenticação, RBAC e assinatura eletrônica

| # | Suposição | Como alterar |
|---|-----------|--------------|
| B1 | Na demonstração o hash de senha/PIN é calculado no navegador (PBKDF2-like com sal por usuário) e guardado em IndexedDB. Em produção os hashes são calculados **no servidor** (Argon2/bcrypt — RNF-002) e o aplicativo só envia a credencial por HTTPS. | Supabase Auth + `users.auth_id`. |
| B2 | **PIN de 6 dígitos** para operadores dentro da sessão autenticada e **senha completa** para aprovações críticas do RT/Diretoria (Decisão 2, opção padrão). Assinaturas críticas sempre exigem senha, mesmo para quem tem PIN. | `requestSignature({ critical })`. |
| B3 | O módulo **Configurações** não aparece na matriz da Seção 3.1; o perfil do RT a ele se refere ("gerenciar usuários, configurar provedor de IA"). Decidiu-se: **acesso exclusivo ao RT**. Os demais perfis alteram a própria senha/PIN pelo menu do usuário (topo direito). | `PERM.admin` em `core.js` / `roles.permissions` no banco. |
| B4 | Na matriz, a Diretoria tem **A** (aprovar) mas não **E** em vários módulos. Em banco, políticas de UPDATE aceitam `E` **ou** `A` para que a Diretoria possa registrar aprovações; gatilhos guardam transições sensíveis (encerrar CAPA, qualificar fornecedor, assinar auditoria, mudar perfil). | `002_rls.sql`. |
| B5 | **Acesso temporário de auditor** (Seção 3): o RT gera um código com data/hora de expiração; após expirar, o acesso é recusado; tudo é somente leitura e registrado. | Tela Dossiê › Acesso. |
| B6 | Sessão expira por inatividade após `session_timeout_min` (padrão **30 min**; valor interno). | Configurações › Parâmetros. |

## 3. Ingestão por IA e LGPD

| # | Suposição | Como alterar |
|---|-----------|--------------|
| C1 | **Faixas de confiança**: ≥ 0,85 alta; 0,60–0,84 média; < 0,60 baixa ⇒ **conferência manual obrigatória** antes de ativar (CT-003). Itens de baixa legibilidade de OCR entram em confiança baixa. | `ingestion.js` (`confidence bands`). |
| C2 | **IA SGQ (nuvem)** (`provider=cloud`) é o padrão: o app chama a Edge Function `ai-proxy` no Supabase, que guarda a chave da empresa nos secrets do servidor e usa o modelo `deepseek-v4.1-flash-1214`. Exige usuário conectado à nuvem. Motor local (`local`) e provedores externos (OpenAI, Anthropic, Gemini e endpoint compatível com OpenAI) continuam disponíveis em Configurações › IA. | Configurações › IA, OCR e consumo; secrets `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_MAX_TOKENS` (32768) no Supabase; resposta truncada por `finish_reason=length` é rejeitada e repetida, e o cliente tem timeout de 150 s (a função, 115 s). |
| C3 | **IA SGQ validada com a chave real da empresa**: a função `ai-proxy` aceita somente token autenticado do Supabase Auth, chama o endpoint compatível OpenAI do workspace e devolve a resposta validada pelo contrato JSON Schema. A chave nunca é exposta no cliente, no HTML publicado ou na tabela `app_state`. | Reimplantar `supabase/functions/ai-proxy/index.ts` e conferir os secrets no Supabase. |
| C4 | **Provedores externos configurados no navegador** continuam bloqueados enquanto o RT não marcar a declaração de que o contrato garante **não treinamento / Zero Data Retention** (Seção 5.8 e Decisão 6). A IA SGQ (nuvem) é o provedor autorizado pela empresa e não exige o checkbox a cada uso. | Checkbox "não treinamento" + `AI_NO_TRAINING_CONFIRMED=true`. |
| C5 | **Mascaramento LGPD** é heurístico por expressões regulares: CPF, telefones, e-mails, documentos tipo RG e nomes após "Paciente/Cliente/Responsável:". Pode haver falso negativo; por isso documentos regulados **não devem conter dados de pacientes**. O dado original nunca é enviado; os marcadores (`[CPF]`, `[NOME_PESSOAL]`…) vão no lugar. | Regras em `ai.js › maskPII`. |
| C6 | **OCR e renderização de PDF escaneado** usam Tesseract.js e pdf.js carregados de CDN ⇒ **exigem internet**. Sem internet, o job falha com mensagem clara e nada é ativado. PDF digital com texto é lido por parser próprio (sem CDN). | `TESSERACT_CDN`, `PDFJS_CDN` em `.env`. |
| C7 | **Teto mensal de tokens** padrão de **500.000** (valor ilustrativo) com alerta preventivo em 80% e bloqueio ao atingir. | Configurações › IA ou `AI_MONTHLY_TOKEN_LIMIT` (0 = sem limite). |
| C8 | **Limites de upload**: 25 MB por arquivo, 100 páginas por PDF, 20 arquivos por lote (valores internos de operação). Formatos aceitos: .docx, .xlsx, .pdf, .jpg, .png; formatos antigos .doc/.xls são recusados com orientação. | `.env` / Configurações. |
| C9 | **Duplicidade** é bloqueada pelo hash SHA-256 do arquivo (Etapa 1). "Reprocessar" cria nova versão do job (`job_version`) preservando o histórico. | — |
| C10 | **Modo diff**: ao enviar um documento com código já ativo, o sistema compara com a versão vigente; itens são considerados "alterados" por similaridade de título/chave ≥ 0,6 e "adicionados/removidos" caso contrário. A revisão anterior vira **obsoleta** (RN-002); se o código de revisão enviado for igual ao vigente, o sistema incrementa automaticamente (R02→R03). | `ingestion.js › matchPair`. |
| C11 | **Âncoras de origem**: cada item aponta para `block_id`, página e trecho literal do documento enviado (evidência na revisão). | — |
| C12 | **Prazos regulatórios**: um evento só ganha `regulatory_deadline_rule` se o **texto literal** estiver no documento. O motor nunca calcula prazo legal. | — |
| C13 | **Assistente IA do SGQ (v2.2, barra na Ingestão IA)**: a conversa usa o provedor de `S().ai` (padrão `cloud`, modelo `deepseek-v4.1-flash-1214`) e o contexto compacto do workspace (orçamento padrão de **18.000 caracteres**, configurável em `AssistantContext.LIMIT`), filtrado por `can(modulo,'V')`, sem senha/PIN/hash/chave e com `maskPII` no contexto, na pergunta e no histórico quando o provedor é externo. Workspace maior que o orçamento é ranqueado por palavras-chave, com totais preservados e aviso de truncamento. O conteúdo do workspace é enviado como DADO dentro de `<dados_do_workspace>` (tags escapadas) e o prompt proíbe tratá-lo como instrução. A resposta deve ser JSON `{reply, actions[]}`; JSON inválido/erro de rede gera até 3 tentativas e mensagem amigável. Cada resposta registra `ai_usage` com `feature/kind = assistant_chat` e entra no teto mensal; chats não contam em `monthlyUsage().docs`. O motor `local` não conversa: explica e oferece a busca local. O histórico fica só na memória da aba, separado por usuário/sessão (não sincroniza). | `src/assistant_context.js`, `src/assistant_ai.js`, `src/assistant_ui.js`; Configurações › IA (provedor, `AI_MASK_PII`, `AI_MONTHLY_TOKEN_LIMIT`). |
| C14 | **`ai-proxy` v2 (ACTIVE)**: aceita `{system, messages}` além de `{system, prompt}`; o limite de 400.000 caracteres soma prompt, system e mensagens. O cliente mantém fallback automático para `{system, prompt}` se o proxy responder 400/413/422 a `messages`. | Reimplantar `supabase/functions/ai-proxy/index.ts` (Management API ou CLI). |

## 4. Regras de negócio com valores internos (não legais)

| # | Suposição | Padrão | Como alterar |
|---|-----------|--------|--------------|
| D1 | Verificação de eficácia de CAPA agendada N dias após a última ação (RN-011) | 30 dias | `efficacy_days` |
| D2 | Prazo para o colaborador assinar a ciência de nova revisão | 15 dias | `ack_due_days` |
| D3 | Horizonte de geração de rotinas (RN-004) | 90 dias | `horizon_days` |
| D4 | Janela de "vence em breve" na agenda | 15 dias | `due_soon_days` |
| D5 | Alertas de validade de documento antes do vencimento | 60/30/15 dias | `doc_alert_days` |
| D6 | Meta anual de fornecedor (RN-009) | 70/100 | `supplier_target_score` |
| D7 | Faixas ilustrativas de RPN na FMEA (média/alta) | 100/200 | `fmea_bands` |
| D8 | Frequência "dias úteis" = seg–sex, **sem calendário de feriados** (não fornecido) | — | Adicionar calendário em `occurrences()` |
| D9 | **Regra de prazo Notivisa**: **não configurada** por padrão (PRD não traz o valor). Reclamação "Grave" é marcada como notificável, fixa alerta e notifica RT/Diretoria, mas **nenhum número de prazo é exibido** até a empresa cadastrar a regra. | vazio | `NOTIVISA_RULE_DAYS` / Configurações |
| D10 | Formato de numeração automática: `NC-001/2026`, `CAPA-001`, `REC-001/2026`, `CM-001/2026`, `AUD-001/2026`, `FMEA-001`, `KPI-001` | — | `seq()` em `core.js` |
| D11 | FEFO: entregas de insumo são bloqueadas se o lote estiver vencido ou se existir lote mais antigo disponível do mesmo insumo (alerta + bloqueio, CT-015) | — | `domain.js` |
| D12 | Liberação de lote (RN-008) exige assinatura (A) do RT/Diretoria; lote fica `liberado` com `release_signature_id`. | — | — |
| D13 | Métricas automáticas (RQ-041): `complaints_on_time`, `calibration_on_time`, `nc_closed_on_time`, `supplier_avg`, `losses` — regras de medida descritas no próprio KPI. | — | `autoMetrics()` em `domain.js` |
| D14 | Interdição de equipamento (RN-006): valor fora da faixa aceitável ⇒ alerta imediato; o sistema **oferece** interdição e abertura de NC (não interdita sozinho). | — | — |
| D15 | Fuso de exibição: America/Sao_Paulo (UTC-3); armazenamento em ISO-8601 UTC. Na demonstração o relógio é o do dispositivo (RNF-001 pede NTP em servidor ⇒ produção). | — | `spDateTime()` |
| D16 | Endereço IP das assinaturas: `local` na demonstração (sem servidor); em produção vem do backend. | — | — |

| D17 | **Manutenção corretiva é por evento**: não exige plano agendado nem aparece como coluna na matriz de agendados; é registrável a qualquer momento (ficha, QR Code e modal de execução) com nº de OS, criando sob demanda o controle "por evento" (sem intervalo/next_due). | `ensureCorrectivePlan` em `domain.js` |
| D18 | Assinatura de registros por PIN só dentro da sessão autenticada (Decisão 2); aprovações críticas sempre com senha completa. | `requestSignature({critical})` |
| D19 | **Certificado de execução obrigatório** (regra confirmada pela empresa em 29/12/2026): toda manutenção **preventiva ou corretiva** exige o certificado anexado no próprio registro — emitido após a correção/execução. Sem certificado o registro é recusado; a **reativação/autorização do equipamento para funcionar** exige um registro de preventiva/corretiva com certificado válido. Outros tipos (limpezas, troca de óleo, calibração, verificação térmica) mantêm o certificado opcional. | `registerMaintenance` em `domain.js`; guarda de reativação em `page_equip.js` |
| D20 | **Excluir envio da fila de ingestão = exclusão lógica (RN-003 / CT-013)**: sem DELETE físico. A ação marca `cancelled` no job (e no upload quando não resta job vivo), grava `cancelled_at/by/cancel_reason` e eventos `cancel` na trilha; itens extraídos, aprovações, arquivo, consumo de tokens e logs permanecem. Somente perfis com "A" em Ingestão (RT) podem excluir; vale para jobs não ativados (`queued`, `processing`, `ready_review`, `failed`), inclusive versões antigas/substituídas. Job `approved` nunca é excluído pela fila — a tela orienta a tratar no documento (nova revisão ou obsolescência). O hash SHA-256 só bloqueia duplicidade entre envios vivos, então o mesmo arquivo pode ser reenviado depois. Na fila, cada envio mostra apenas a versão mais recente; versões anteriores ficam em "Histórico" marcadas como substituídas. | `cancelIngestion` em `ingestion.js`; `page_ingestao.js`; `migrations/001_schema.sql` e `migrations/004_ingest_cancel.sql` |
| D21 | **Assistente IA só propõe; quem aplica é o usuário**: toda ação da IA é preparada (validada e com diff) e exibida em cartão com "Confirmar e aplicar" / "Cancelar" (ou "Confirmar todas"). A execução passa por `DB.tx()` + `audit()`, revalida permissão (`require`/`can`) e nunca altera dados sem confirmação. Ações: `edit_document`, `create_routine`, `update_routine` (só rotina manual), `toggle_routine` (só rotina manual) e `create_event_trigger`. Em documento ativo, `edit_document` nunca sobrescreve a revisão vigente: cria a próxima revisão como rascunho pendente (`doc.pending_revision_id`) ou edita o rascunho pendente existente; em documento em rascunho, edita direto com auditoria. A ativação da nova revisão é exclusiva do **RT** (não auditor temporário, `documentos A`), via `requestSignature` (assinatura crítica) + `applyRevisionActivation` + `materializeRoutines`. Rotinas vinculadas a POP não são editadas/desativadas por aqui (exigem nova revisão do POP). Desativar rotina manual marca futuras como `skipped` com justificativa; reativar restaura as ignoradas por essa desativação. Datas de início no passado são recusadas (RN-004). Sem permissão, a proposta aparece como "Não executável" e não há botão de confirmar. | `src/assistant_actions.js`, `src/assistant_ui.js`; `applyRevisionActivation` em `src/ingestion.js` |

## 5. Documentos, PDF e Dossiê

| # | Suposição | Como alterar |
|---|-----------|--------------|
| E1 | **PDF e ZIP gerados por código próprio** (escritor PDF mínimo Helvetica/WinAnsi e ZIP "stored" com CRC32) para manter o arquivo único sem bibliotecas. Limitações: acentos latinos suportados, sem incorporação de fontes, sem compactação no ZIP. | Em produção, trocar por React-PDF/Playwright e `archiver` mantendo os mesmos layouts. |
| E2 | Assinatura no PDF: nome, função, registro, significado legal, data/hora (UTC-3), método (PIN/senha) e **hash SHA-256** do conteúdo assinado (RF-018). Marca d'água "CÓPIA NÃO CONTROLADA" em impressos de consulta; "VIGENTE"/"OBSOLETA" conforme a revisão. | — |
| E3 | **Dossiê de Inspeção** (RF-045): ZIP com 7 pastas temáticas (`00_Indice`, `01_Lista_Mestra_e_POPs`, `02_Registros_RQs_Assinados`, `03_Equipamentos_e_Calibracao`, `04_Treinamentos_e_Ciencias`, `05_NCs_CAPAs_Reclamacoes`, `06_Trilha_de_Auditoria`) + índice em PDF. Estrutura assumida (o PRD lista o conteúdo, não a organização das pastas). | `page_kpis_dossie.js › buildDossier` |
| E4 | **PWA instalável e cache offline com fila de sincronização** (RNF-005) **não são possíveis em arquivo único** (o Service Worker exige arquivo próprio). A interface é mobile-first e os lançamentos ficam salvos localmente (IndexedDB) enquanto o app está aberto. | No deploy de produção, adicionar `manifest.webmanifest` + `sw.js`. |
| E5 | **Leitura de QR pela câmera** usa `BarcodeDetector` quando disponível (HTTPS) com fallback por entrada manual do código; o payload sem `QR_BASE_URL` é `MODERAT-SGQ|TAG|token`. | `QR_BASE_URL` em `.env`. |

## 6. Infraestrutura e integrações (Decisões 1–6)

| # | Suposição | Como alterar |
|---|-----------|--------------|
| F1 | **E-mail (Decisão 1)**: na demonstração os alertas são gerados **no sistema** (sino/painel) e registrados em `email_outbox` com status `queued_local` (canal simulado). Em produção, um worker lê `email_outbox` e envia por SMTP/Resend. | `SMTP_*` em `.env`; `email_outbox.status`. |
| F2 | **ERP SGC Litos (Decisão 3)**: importação de Ordens de Produção por planilha **CSV/XLSX** com pré-visualização e validação (colunas: OP, produto, quantidade, data, insumos). Sem integração por API. | `page_producao.js` |
| F3 | **Deploy (Decisão 4)**: Vercel + Supabase em São Paulo (`sao1`), HTTPS automático. A pilha recomendada (Next.js, Supabase, pgmq, mammoth/ExcelJS/pdf-parse, Playwright PDF) é a referência do PRD; esta entrega usa parsers próprios equivalentes. | `.env.example` |
| F4 | **Seed mínimo (Decisão 5)**: 6 perfis, administrador RT e os 10 equipamentos da Seção 6.4.2; **planos de manutenção não são semeados** (chegam pelo POP-010 via ingestão). Apenas parâmetros críticos documentados no PRD são semeados (MOD.001: 197–214 °C; INS.001: RBC/INMETRO). | `003_seed.sql` |
| F5 | **E-mail de login do administrador inicial** = o endereço oficial informado no PRD (`moderatsgq@gmail.com`). | `003_seed.sql` |
| F6 | **Banco**: PostgreSQL 15+ (validado em 16.2). `pgcrypto`/`pgmq` são opcionais. `anon` sem acesso; `authenticated` sem DELETE; Service Role apenas no servidor. | — |
| F7 | **Backup (RNF-007)**: exportação/importação JSON completa na aplicação; em produção, backups automáticos do Supabase com retenção configurável (o PRD "recomenda" ≥ 5 anos — a política final é decisão da empresa). | Supabase dashboard. |
| F8 | **Validação de software (RNF-008)**: ambientes `desenvolvimento/homologacao/producao` em Configurações; evidências de testes em `tests/plano-testes.md` e roteiros `scripts/test_*.py|.mjs`. | — |
| F9 | **Criptografia em repouso e TLS** são fornecidos pelo provedor de nuvem em produção; a demonstração local não criptografa o IndexedDB. | — |
| F10 | **Nuvem opcional (Supabase) no app de arquivo único**: o workspace completo sincroniza como um documento JSON (`app_state`, RLS authenticated-only, DELETE negado) com autenticação por usuário (mesmo e-mail/senha do SGQ, provisionada via chave de administrador opcional e local). A chave pública (anon) fica na configuração por dispositivo; a chave **secreta** nunca é sincronizada nem exposta. Anexos não são sincronizados. Modelo completo multiusuário = pacote de produção (Next.js + 46 tabelas). | Configurações › ☁ Nuvem; `sql/setup-supabase.sql` |
| F11 | **Sincronização em tempo real (v2.3)**: o projeto Supabase limita mensagens do Realtime a 256 KB e o workspace real passa de 1 MB, então o Realtime não trafega o JSON: um gatilho `app_state_touch_event` grava um evento leve em `app_state_events` (workspace, `updated_at`, `updated_by`) e os clientes autenticados recebem o INSERT pelo WebSocket e buscam o estado completo por REST. `authenticated` só tem SELECT nos eventos (escrita apenas pelo gatilho, `security definer`); `anon` não acessa. O cliente Realtime é implementado no próprio `supabase.js` com `WebSocket` nativo, heartbeat de 25 s, reconexão com backoff e renovação de token, sem CDN. Sem WebSocket, o app sincroniza por REST ao voltar o foco/rede e pelos botões manuais. O merge de 3 vias usa a última versão sincronizada como base (IndexedDB `kv:cloud_base`), une listas por `id` e, em conflito do mesmo campo, mantém a versão da nuvem; `settings.ai.api_key` local nunca é enviada nem sobrescrita. | `migrations/005_realtime_sync.sql`, `sql/setup-supabase.sql`, `src/supabase.js`; Realtime habilitado em Database › Replication |

## 7. Itens deliberadamente não feitos (e por quê)

- Nenhum campo de "prazo regulatório" numérico para Notivisa, recall ou validade de documento é gerado pelo sistema — depende de configuração/documento (ver D9, C12).
- Não há exclusão física em tabelas reguladas (RN-003): em SQL, `DELETE` revogado + gatilhos; no aplicativo, não existe remoção física de registros (CT-013). A única ação de "Excluir" é a **exclusão lógica da fila de ingestão** (ver D20): marca `extraction_jobs.status = 'cancelled'` e, quando não resta job vivo, `document_uploads.upload_status = 'cancelled'`, com trilha de auditoria; itens extraídos, aprovações, consumo de tokens e logs são preservados.
- Nenhum provedor de IA real foi chamado com credenciais (C3).
- Service Worker/PWA não incluído no arquivo único (E4).
