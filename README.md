# SGQ Moderat — Sistema Web de Gestão da Qualidade (RDC Anvisa 665/2022)

Sistema completo da **Moderat Confecções Ltda.** (AFE 8.17664-2) implementado a partir
do PRD v2.0 "Especificação de Requisitos de Software (PRD Técnico Autossuficiente)".
Perfil visual no estilo SciNote (menu lateral, top bar, breadcrumbs, cartões), mobile-first,
com **Motor de Ingestão Inteligente de Documentos por IA**: o RT envia POP/RQ/MAN em
.docx/.xlsx/.pdf/foto, o sistema extrai e propõe documentos, rotinas, formulários,
planos de manutenção, treinamentos e KPIs, e **nada vale antes da revisão e assinatura do RT**.

## Conteúdo do pacote

```
SGQ-Moderat.html            Aplicativo de arquivo único (HTML+CSS+JS) — abra no navegador
migrations/001_schema.sql   46 tabelas (Seção 8), índices, chaves, CHECKs
migrations/002_rls.sql       Row Level Security, 129 políticas, trilha automática, append-only
migrations/003_seed.sql     Seed mínimo: 6 perfis, RT, 10 equipamentos (Seção 6.4.2)
migrations/004_ingest_cancel.sql  Atualização p/ bancos já existentes: exclusão lógica da fila (status cancelled, hash liberado p/ reenvio)
migrations/005_realtime_sync.sql  Atualização p/ bancos já existentes: sincronização em tempo real (app_state_events + gatilho + Realtime)
schemas/ingestion.schema.json  Contrato JSON Schema 2020-12 da saída do LLM
schemas/ingestion.zod.ts    Mesmo contrato em Zod (TypeScript)
src/                        Código-fonte modular (core, ui, pdf, parsers, ai, ingestion, seed, domain, páginas)
src/assistant_*.js          Assistente IA do SGQ: contexto compacto, catálogo de ações confirmáveis, cérebro (prompt/JSON/consumo) e interface
src/rdc665_data.js          Seed oficial do checklist RDC 665/2022 (146 itens da auditoria de out/2023, com baseline e sugestões de plano)
src/rdc665.js               Domínio da Conformidade RDC 665 (RDC665): seed idempotente, planos, vínculos, cobertura, avaliações, CSV/PDF
src/page_conformidade_rdc.js  Tela "Conformidade RDC 665" + indicador/botão de cobertura RDC no detalhe do documento
src/rq_catalog.js           Catálogo RQ (45 registros RQ-001..RQ-045, 447 campos) + RQCatalog.ensure() idempotente e não destrutivo (documento RQ ativo, versão R00, formulário vinculado, vínculos nulos e referências abertas)
src/material_flow.js        Recebimento de matéria-prima por caixas/volumes (MaterialFlow): recibos, volumes com código/QR único, aprovação/reprovação, consumo FEFO bloqueado, estorno, rótulos e rastreabilidade bidirecional
src/page_materiais.js       UI de volumes/QR: ficha do volume (#/volumes/:id), aprovação individual/em lote, rótulos PDF A4 (2×4 e 2×2), abas de Fornecedores (volumes, recebimentos, matérias-primas) e consulta de recall
scripts/                    build do arquivo único + testes automatizados
scripts/test_material_flow.mjs  Testes do fluxo de matérias-primas/volumes (16 blocos: códigos/QR, migração, aprovação, bloqueio de consumo, FEFO, estorno, rastreabilidade, rótulos)
scripts/test_responsive.mjs Testes estáticos de responsividade global, drawer, alvos ≥44px, build e regressões (loadDemo, NC sem CAPA)
scripts/test_rdc665.mjs     Testes da Conformidade RDC 665 (seed/baseline, planos, vínculos, permissões, avaliações, IA, exports)
scripts/test_assistant.mjs  Testes do Assistente IA (IA simulada, sem API real)
scripts/test_cloud.mjs      Testes unitários da nuvem (REST simulado)
scripts/test_realtime.mjs   Testes do tempo real e do merge de 3 vias (WebSocket simulado)
tests/plano-testes.md       CT-001 a CT-018 mapeados para implementação e evidências
exemplos/                   Documentos sintéticos (.docx, .xlsx, .csv, .pdf, .png) para testar a ingestão
                             (ruim.docx é propositalmente inválido — caso CT-007)
.env.example                Variáveis de ambiente documentadas
ASSUMPTIONS.md              Todas as suposições técnicas adotadas
```

## 1) Usar o aplicativo agora (sem instalar nada)

1. Abra `SGQ-Moderat.html` em Chrome/Edge/Firefox (desktop ou celular). Funciona offline.
2. Na tela de acesso use a conta do **Responsável Técnico** — senha de demonstração: `Moderat@2026`.
   (PIN de demonstração para operadores: `123456`. Valores de teste — ver ASSUMPTIONS A3.)
3. Em "Meu Dia" clique em **"Carregar conjunto de demonstração"** para ver o sistema populado
   (5 documentos, 7 usuários, 10 equipamentos com planos, auditoria, FMEA, fornecedores).
   O conteúdo é **ilustrativo**: os procedimentos reais da fábrica entram pelo upload com IA.
4. Menu: Ingestão IA · Documentos e Lista Mestra · Agenda · Equipamentos e QR · Registros (RQs) ·
   Conformidade RDC 665 · Produção · Fornecedores · Treinamentos · NCs/CAPA/Mudanças · Reclamações · Auditorias/FMEA ·
   KPIs e Revisão Gerencial · Dossiê Anvisa · Configurações.
5. **Conformidade RDC 665/2022:** o checklist oficial de auditoria (146 itens, out/2023) já vem
   carregado no estado (baseline preservado, situação atual editável, planos das 7 NCs + 1 OBS,
   vínculos com POP/MAN/RQ e cobertura por documento) — ver seção 3.15.

Principais fluxos para experimentar (amostras em `exemplos/`):
- **Ingestão:** arraste `POP-010_Manutencao_R04.docx` → modo Diff com R03 → revisar lado a lado → assinar como RT.
- **Nova revisão de RQ em planilha:** `RQ-022_Limpeza_Maquinas_R02.xlsx` → formulário com grade.
- **PDF digital e foto:** `POP-021_Ajuste_PosVenda_R02.pdf` e `foto_POP-021.png` (OCR; precisa de internet).
- **ERP:** Produção › importar `OPs_ERP_SGC_Litos_exemplo.xlsx`; Equipamentos › importar `equipamentos_importacao.csv`.
- **Chão de fábrica:** entre como operador (`ana@moderat.demo`, mesma senha) no modo celular, leia o QR
  (`#/qr/<token>`, ou etiqueta gerada em Equipamentos) e lance limpeza em lote com PIN.
- **Dossiê:** Dossiê Anvisa › gerar ZIP + índice em 1 clique.

Os dados ficam no navegador (IndexedDB). "Configurações › Backup" exporta/importa tudo em JSON.

## 2) Stack recomendada para produção (Decisão 4) e instalação

Aplicação: Next.js + Supabase (Postgres + Auth + Storage) em Vercel `sao1`; fila `pgmq` para jobs
de OCR/IA e envio de e-mail. O código em `src/` é JavaScript modular e independente de framework
(os módulos `core`, `domain`, `ai`, `ingestion`, `parsers` portam para o backend sem alteração de regra).

```bash
# 2.1 Banco: execute na ordem (Supabase SQL Editor ou psql)
psql "$DATABASE_URL" -f migrations/001_schema.sql
psql "$DATABASE_URL" -f migrations/002_rls.sql
psql "$DATABASE_URL" -f migrations/003_seed.sql      # reexecutável
psql "$DATABASE_URL" -f migrations/004_ingest_cancel.sql  # reexecutável; só necessário em bancos já existentes
psql "$DATABASE_URL" -f migrations/005_realtime_sync.sql  # reexecutável; tempo real (app_state_events + Realtime)

# 2.2 Variáveis de ambiente
cp .env.example .env    # preencha DATABASE_URL, SUPABASE_*, AI_*, SMTP_*

# 2.3 Acesso inicial do RT: convite pelo provedor de autenticação
#     (o seed NÃO grava senha) e vínculo em users.auth_id; troca obrigatória no 1º acesso.

# 2.4 Testes
node scripts/test_local.mjs        # extrator local
node scripts/test_ingest_cancel.mjs  # exclusão lógica da fila de ingestão (RN-003/CT-013)
node scripts/test_assistant.mjs    # Assistente IA: contexto, ações confirmadas, revisão RT, permissões e erros
node scripts/test_rdc665.mjs       # Conformidade RDC 665: seed/baseline (146 itens), planos, vínculos, permissões, avaliações, IA, CSV/PDF
node scripts/test_material_flow.mjs  # v2.6.0: volumes/QR, migração de input_lots, aprovação/reprovação, bloqueio de consumo, FEFO, estorno, rastreabilidade
node scripts/test_responsive.mjs   # v2.6.0: responsividade global (CSS/UI/build), drawer, alvos ≥44px e regressões de loadDemo/NC sem CAPA
node scripts/test_rotinas.mjs      # v2.6.1: execução de rotinas — resultado, evidência opcional (Sim/Não), motivo obrigatório, assinatura, histórico e RQ associado
node scripts/test_theme.mjs        # v2.6.2: tema claro padrão/escuro persistente, contraste ≥4,5:1, exceções papel branco, guarda de viewport (site para computador) e build
node scripts/test_agenda_filtros.mjs  # v2.6.3: Agenda abre só com tarefas abertas; filtro Situação para histórico; executar remove da lista padrão; persistência
node scripts/test_public_qr_scroll.mjs  # v2.6.4: página pública de validação via QR Code rolável no celular (body público, classes e saída no boot/login/shell)
node scripts/test_equipment_intervals.mjs  # v2.6.5: periodicidade padrão dos planos de equipamento, reparo de planos sem intervalo (MAQ3P4), próxima data/status e fallback no SQL público do QR
node scripts/test_rq_catalog.mjs   # v2.6.7: catálogo das 45 RQs (códigos/chaves/tipos/opções), ensure idempotente, preservação de RQ existente, vínculos/referências, correção conservadora do typo da RQ-038, baseline RDC 665 e bundle
node scripts/test_meudia_consistencia.mjs  # v2.6.8: Meu Dia sem fantasmas (fila de ingestão), equipamentos ativos distintos, alertas críticos/KPI sem inativos e baixa lógica idempotente de NC/CAPA auto_overdue com auditoria
node scripts/test_rq_records.mjs   # v2.6.9: aba Registros das RQs/documentos — agregador central (formulário, rotinas, manutenção/limpeza via QR, NC/CAPA, treinamentos, fornecedores, produção, auditorias etc.), dedupe, baixadas como histórico e PDF
node scripts/test_doc_code.mjs     # Código documental (POP/MAN/RQ) e normalização
node scripts/test_cloud.mjs        # Nuvem: configuração, PATCH, provisionamento, primeiro envio, restauração
node scripts/test_realtime.mjs     # Tempo real: WebSocket, reconexão, merge de 3 vias, corrida de PATCH, eco
python3 scripts/test_smoke.py     # E2E — 72 verificações
python3 scripts/test_flows.py      # E2E — 43 verificações
python3 scripts/test_sql.py       # PostgreSQL real — 27 verificações
npm i zod && node scripts/test_zod.cjs
```

Requisitos: PostgreSQL 15+ (validado em 16.2); Python 3 + `playwright`, `pypdf` para os testes;
Node 22+; `pip install pgserver` apenas para `test_sql.py`.

## 3) Configurar IA, OCR e LGPD (Decisão 6)

**Padrão: IA SGQ (nuvem)** — o app usa o modelo `deepseek-v4.1-flash-1214` por meio da função
`ai-proxy` no Supabase (`supabase/functions/ai-proxy/index.ts`). A chave da API fica somente nos
secrets do projeto (`AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_MAX_TOKENS`) e nunca é enviada
ao navegador, ao HTML publicado ou à tabela `app_state`. A função só aceita usuários autenticados
no Supabase Auth (é preciso estar conectado à nuvem) e devolve a resposta validada pelo contrato.

| Item | Onde | Padrão |
|------|------|--------|
| Provedor | Configurações › "IA, OCR e consumo" | `cloud` — IA SGQ (nuvem), chave da empresa no servidor |
| Modelo | `AI_MODEL` (secret) / Configurações | `deepseek-v4.1-flash-1214` |
| Chave de API | secret `AI_API_KEY` no Supabase | configurada pela empresa; nunca vai ao cliente |
| URL do provedor | secret `AI_BASE_URL` no Supabase | endpoint compatível OpenAI do workspace da empresa |
| Limite de resposta | secret `AI_MAX_TOKENS` no Supabase | 32768 tokens (máximo aceito pelo proxy) |
| Mascaramento LGPD | `AI_MASK_PII` | ligado — CPF, telefone, e-mail, RG e nomes são substituídos por marcadores antes do envio |
| Não treinamento | checkbox "contrato garante não treinamento / ZDR" | obrigatório somente para provedores externos configurados no navegador |
| Teto mensal | `AI_MONTHLY_TOKEN_LIMIT` | 500.000 tokens, alerta aos 80% |
| OCR | `TESSERACT_CDN`, `PDFJS_CDN`, `OCR_MAX_PAGES` | CDN jsDelivr (internet), 100 páginas |

Outros provedores continuam disponíveis em Configurações › IA (`local`, `openai`, `anthropic`,
`gemini`, `openai-compatible`); nesses casos a chave fica somente no navegador e não é sincronizada.
A saída é sempre validada pelo contrato (`schemas/ingestion.schema.json`); falha ⇒ 3 tentativas com
espera exponencial e mensagem clara; **nada é ativado**. Resposta cortada pelo limite de tokens
(`finish_reason = length`, mesmo com JSON parcial) é rejeitada pelo `ai-proxy` e repetida, nunca
aproveitada pela metade. A função registra nos logs apenas métricas seguras (duração, tokens,
`finish_reason`, tamanho do prompt), nunca o conteúdo do documento. O cliente desiste em 150 s
(a função desiste em 115 s), então a fila nunca fica em "Processando" para sempre por causa de uma
conexão pendurada; a tela mostra há quanto tempo o envio está processando.

O `ai-proxy` (ACTIVE no projeto `rkqjhfskacpolymkoqme`; versão atual v6) aceita também
`{ system, messages: [{ role: 'system'|'user'|'assistant', content }], temperature }`, usado pelo
Assistente IA para manter o histórico curto da conversa. O contrato antigo `{ system, prompt }`
continua 100% compatível: se o proxy responder 400/413/422 a `messages`, o cliente reenvia o
histórico achatado em `prompt` automaticamente. O limite de 400.000 caracteres soma `prompt`,
`system` e todas as mensagens.

Reimplantar a função de IA (opcional, via CLI do Supabase):
`supabase functions deploy ai-proxy --project-ref rkqjhfskacpolymkoqme` e configurar os secrets
`supabase secrets set AI_API_KEY=... AI_MODEL=deepseek-v4.1-flash-1214 AI_BASE_URL=...`.

## 3.05) Manutenção corretiva sob demanda
**Corretiva não exige plano agendado**: em qualquer equipamento, o modal de execução oferece
"Manutenção Corretiva (por evento — com OS)"; a ficha tem o botão **🚑 Registrar corretiva** e a
ficha rápida do QR Code tem **"Abrir chamado corretivo"**. Ao confirmar, o sistema cria o controle
"por evento" (sem próxima data) e grava o registro assinado com nº de OS. A matriz consolidada
continua mostrando só os tipos agendados (limpeza, óleo, preventiva, calibração, térmica).

## 3.06) Certificado de execução — autorização de funcionamento
**Regra da empresa**: toda manutenção **preventiva ou corretiva** exige o **certificado de execução**
anexado ao registro (emitido após a execução/correção). O sistema recusa o registro sem certificado,
exige certificado para **reativar** um equipamento interditado e, logo após o registro com
certificado, **oferece autorizar o equipamento a funcionar** (status volta a "Ativo", com trilha de
auditoria e notificação). O certificado fica anexado ao histórico e pode ser aberto/baixado da ficha
do equipamento. Demais tipos (limpezas, troca de óleo, calibração, verificação térmica) mantêm o
anexo opcional. Detalhes em `ASSUMPTIONS.md › D19` e `tests/plano-testes.md`.

## 3.1) Refinamentos de experiência
- **Tema claro/escuro** alternável (topo e tela de login), persistente. O padrão é **claro** (mesmo com o sistema em modo escuro); o escuro só é aplicado quando escolhido manualmente (`sgq_theme = 'dark'`). Ver §3.18 (v2.6.2).
- **Mini-gráficos de tendência (SVG)** nos cartões de KPI e gráfico mensal com cores do tema.
- **Aviso de expiração de sessão** 2 minutos antes, com botão "Continuar sessão".
- Tabelas com contagem de registros, paginação (25/página), busca, ordenação e colunas configuráveis.
- Acessibilidade: foco visível, rótulos ARIA, alvos de toque maiores, suporte a `prefers-reduced-motion`.

## 3.13) 🗑 Excluir envio da fila de ingestão (exclusão lógica, RN-003 / CT-013)
- Na **Ingestão IA**, cada envio aparece **uma única vez** (a versão mais recente). Se houve reprocessamento, as versões anteriores ficam no botão **🕘 Histórico**, marcadas como substituídas, e continuam acessíveis para consulta.
- O botão **🗑 Excluir** remove o envio da fila **sem apagar nada fisicamente**: o job (e o upload, quando não resta versão viva) recebe o status `cancelled`, com data, autor e motivo opcional, e dois eventos `cancel` ficam na trilha de auditoria. Itens extraídos, aprovações, arquivo, consumo de tokens e logs permanecem no histórico (Configurações › Auditoria). O mesmo arquivo **pode ser enviado novamente** depois (a duplicidade por hash SHA-256 ignora envios cancelados).
- Vale para envios ainda **não ativados**: `queued`, `processing` (a exclusão interrompe o job; tokens já gastos continuam contabilizados), `ready_review`, `failed` e versões antigas/substituídas. Ao excluir a versão mais recente de um envio sem ativação, todas as versões ainda na fila daquele envio são canceladas juntas.
- Envios **já ativados** (`approved`) **não** são excluídos pela fila: o botão aparece com 🔒 e explica que a retirada de uso deve ser tratada no documento (nova revisão ou revisão obsoleta).
- Somente perfis com permissão **A** em Ingestão (RT) veem o botão; os demais continuam vendo a fila apenas para consulta/revisão.
- A tela de revisão também oferece **🗑 Excluir envio**; após excluir, volta à fila. Um job cancelado, se aberto por link direto, mostra o aviso e bloqueia revisão/ativação/reprocessamento.
- Migração: `migrations/001_schema.sql` (instalação nova) e `migrations/004_ingest_cancel.sql` (banco existente) adicionam `'cancelled'` aos CHECKs, colunas `cancelled_at/by/cancel_reason` e trocam o UNIQUE do hash por índice único parcial `where upload_status <> 'cancelled'`. **Teste:** `node scripts/test_ingest_cancel.mjs`.

## 3.14) ✨ Assistente IA do SGQ (busca local + conversa + alterações confirmadas) — v2.2

**Onde fica:** na **Ingestão IA**, logo abaixo do cabeçalho e acima da área de upload, há uma barra
com o campo *"Pesquise ou converse com a IA do SGQ... Ex.: resuma o POP-001, crie uma rotina de
limpeza semanal"*, botão **Perguntar** (Enter também envia) e sugestões clicáveis. A barra avisa que
aceita pedidos de alteração: a IA **apenas propõe**; nada é gravado antes do botão
**Confirmar e aplicar**.

**Busca local (sempre disponível, sem IA):** ao digitar, abre um painel com resultados do workspace
filtrados pelas permissões do usuário, com links diretos (`#/documentos/:id`, `#/agenda`,
`#/equipamentos/:id`, `#/nc-capas/:id`, `#/ingestao/:id` etc.). Funciona offline e com o motor local.

**Conversa:** painel com bolhas (usuário/IA), indicador de carregando, mensagens de erro amigáveis,
**Limpar conversa**, aviso de contexto compactado e consumo de tokens da resposta. O histórico fica
em memória por usuário/sessão (chave `user:<id>` ou `temp:<id>`), não é sincronizado e é descartado
ao recarregar a página; um usuário nunca vê a conversa de outro.

**O que a IA recebe (contexto compacto):** documentos/versões vigentes (código, título, tipo, área,
revisão, status, validade, metadados, `structured_json` resumido e trecho de `structured_steps_json`),
rotinas e próximas execuções, obrigações por evento, equipamentos e planos, NCs/CAPAs, fornecedores,
treinamentos/ciências, KPIs, usuários (apenas nome, cargo, setor e perfil), jobs/ingestões recentes e
pendências. Cada seção só entra se o perfil puder `V` no módulo (`can(modulo,'V')`). O orçamento
padrão é **18.000 caracteres**; quando o workspace é maior, um ranking local por palavras-chave
prioriza os itens mais relevantes, os totais são preservados e um aviso de truncamento é exibido e
enviado ao modelo. **Nunca** inclui senha, PIN, hash, salt, chave de API ou token. Com provedor
externo (incluindo a IA SGQ na nuvem, quando `AI_MASK_PII` está ligado), `maskPII` é aplicado ao
contexto, à pergunta e ao histórico. O conteúdo do workspace vai dentro de `<dados_do_workspace>`
como **dado não confiável**: tags são escapadas e o prompt de sistema proíbe obedecer instruções
embutidas em documentos (anti prompt injection).

**Cérebro e contrato:** usa o provedor de `S().ai` (padrão `cloud`, modelo
`deepseek-v4.1-flash-1214`). Com o motor `local`, a barra explica que a conversa precisa da IA SGQ na
nuvem e oferece a busca local. A resposta precisa ser um JSON válido
`{ "reply": string, "actions": [{ "type", "params", "summary" }] }` (cercas markdown são toleradas);
JSON inválido, contrato quebrado ou erro de rede geram até 3 tentativas e uma mensagem amigável,
sem consumir tokens em caso de falha. O sucesso grava `ai_usage` com
`feature/kind = assistant_chat` (tokens de entrada/saída, provedor, modelo, tipos mascarados, usuário)
e entra no teto mensal; chats **não** contam como documentos processados (`monthlyUsage().docs` só
conta `ingestion`). Sem sessão na nuvem, o assistente orienta o login em Configurações › Nuvem.

**Ações propostas (catálogo extensível em `src/assistant_actions.js`):**

| Ação | O que faz | Permissão | Assinatura do RT |
|------|-----------|-----------|------------------|
| `edit_document` | Edita título/setor/responsável/datas, conteúdo/passos (`structured_steps_json`), rotinas, obrigações, planos de equipamento, metas de treinamento, KPIs, referências cruzadas e formulário digital. Em documento **ativo**, **nunca** sobrescreve a revisão vigente: cria a próxima revisão (ex.: R02→R03) como rascunho pendente do RT (se já houver rascunho pendente, edita esse rascunho). Em documento em rascunho, edita direto com auditoria. | Documentos `E` | Sim, na ativação (documentos `A`, perfil RT) |
| `create_routine` | Cria rotina na Agenda com `title`, `frequency_type` (lista de `FREQ_LABEL`), `interval_days`, `responsible_role`, `target_department`, `start_at`, `related_rq_codes`, `related_form_template_id` (derivado do RQ ativo quando houver) e `exact_rule`; gera as ocorrências futuras (`materializeRoutines`, RN-004). Data no passado é recusada. | Agenda `C` | Não |
| `update_routine` | Edita rotina **manual** (sem POP de origem): recalcula ocorrências futuras e preserva o histórico. Rotina vinculada a POP é recusada e deve ser alterada pela nova revisão do POP. | Agenda `E` | Não |
| `toggle_routine` | Ativa/desativa rotina **manual**; desativar marca as ocorrências futuras como `skipped` com justificativa e preserva o histórico; reativar restaura as ocorrências futuras ignoradas por essa desativação e rematerializa o horizonte. | Agenda `E` | Não |
| `create_event_trigger` | Cria obrigação sob demanda (`trigger_event`, `mandatory_action`, `regulatory_deadline_rule`, `responsible_role`, `related_rq_codes`, `related_form_template_id`). | Agenda `C` | Não |

**Confirmação e execução:** a resposta da IA é preparada (validada, sem executar nada) e vira um
**cartão de confirmação** em linguagem simples, com diff **Antes → Depois** campo a campo, diff
textual do conteúdo (linhas `+`/`-`), avisos e botões **Confirmar e aplicar** e **Cancelar**. Se a
proposta não puder ser executada (permissão, dado inválido, data no passado), o cartão aparece como
**Não executável** e não oferece botão de confirmar. Várias ações: **Confirmar todas** ou uma a uma.
Ao confirmar, a ação roda dentro de `DB.tx()` com `audit()`; cancelar não altera nada. Rejeição por
permissão (`require()` + `can()`) é registrada na trilha e nada muda. Não existe exclusão física.

**Nova revisão pendente do RT:** quando o RT abre a proposta e confirma a edição de um POP ativo,
o cartão mostra **Aprovar e assinar** (somente perfil RT, não auditor temporário, com `documentos A`).
Esse botão chama `requestSignature` (assinatura crítica com senha) e só então ativa a revisão,
aplicando os mesmos efeitos de uma nova revisão da Ingestão: revisão anterior fica **obsoleta**,
rotinas/obrigações antigas do POP são desativadas, ocorrências futuras são recalculadas (RN-004),
ocorrências passadas ficam no histórico, novas rotinas/planos/KPIs são criados, ciências de
treinamento ficam pendentes e a referência cruzada é resolvida quando aplicável. Para GQ e demais
perfis o rascunho fica pendente e o cartão orienta a pedir a assinatura do RT. Cancelar a assinatura
mantém a revisão como rascunho, sem erro.

**Exemplos de comandos:**
- `Resuma o POP-001 e diga quais rotinas estão vinculadas a ele.`
- `O que está pendente hoje?` · `Quais documentos vencem em 60 dias?`
- `No POP-001, acrescente no conteúdo "Registrar a limpeza no RQ-010" e crie a rotina semanal de limpeza da bancada para a Produção.`
- `Crie uma rotina semanal de limpeza da bancada para o setor Produção, responsável Operador, começando hoje.`
- `Na rotina manual "Conferir extintores", mude o intervalo para 15 dias.`
- `Desative a rotina manual "Conferir extintores".`
- `Crie uma obrigação sob demanda para o evento de recebimento: inspecionar o lote e registrar no RQ-010.`

**Testes:** `node scripts/test_assistant.mjs` (20 casos, IA simulada, sem API real): contexto por
permissão, PII/segredos/anti-injection, resposta com links e fontes, consumo `assistant_chat`,
edição de POP ativo → nova revisão com auditoria e anterior preservada, edição do rascunho pendente,
edição de rascunho, ativação assinada pelo RT com efeitos RN-004, criação/edição/desativação de
rotina, obrigação sob demanda, permissão negada sem ação executável, JSON inválido e erro de rede
com retry, resposta truncada da ingestão rejeitada e repetida com aviso do motivo, fallback
`messages` → `prompt`, motor local, teto mensal, histórico isolado por usuário, mascaramento do
histórico, workspace grande/truncado e cartões de confirmação.

**Limitações conhecidas do assistente:** a conversa vive só na memória da aba (recarregar limpa);
o contexto é um recorte compacto (18.000 caracteres por padrão), então detalhes de documentos muito
longos podem exigir abrir o documento pelo link; as ações são as cinco do catálogo acima (não cria
NC/CAPA, não assina por outro usuário, não exclui nada); a IA não executa nada sem confirmação.

## 3.15) ✅ Conformidade RDC 665/2022 — checklist, planos de ação, avaliações internas e cobertura por documento (v2.5.0)

**Onde fica:** menu **✅ Conformidade RDC 665** (`#/conformidade-rdc`). A tela tem quatro abas —
*Checklist RDC 665*, *Planos de ação (NC/OBS)*, *Avaliações internas* e *Cobertura por documento* —
e aceita links diretos: `#/conformidade-rdc?item=22` (abre o item), `?tab=planos`,
`?tab=avaliacoes`, `?tab=docs`, `?tab=checklist&doc=POP-004` (filtra pelos requisitos vinculados ao
documento).

**Base oficial (seed idempotente) — baseline é histórico.** O checklist de auditoria de **outubro/2023**
(146 itens, `src/rdc665_data.js`) é carregado no estado em `rdc_requirements` (id `rdc665-req-001`…`rdc665-req-146`),
com **baseline imutável e apenas histórico** em `r.baseline` (status, ocorrência/NC, evidência 2023, data 25/10/2023,
documentos e RQs originais): **126 C · 7 NC · 1 OBS · 12 NA** (NCs 22/004-23, 24/005-23, 25/005-23,
26/005-23, 39/006-23, 76/007-23, 86/008-23; OBS 14; NA 35, 55, 57, 75, 80, 82, 137–142; itens
137–142 sem vínculo documental; **94,0%** = 126/134, NA fora do denominador). A **situação atual** fica em `r.current` (status C/NC/OBS/NA/Pendente/
Em análise, responsável, prazo, evidência atual, observação, plano de ação, status do tratamento,
evidência de eficácia e última avaliação) e os vínculos editáveis em `r.doc_codes`/`r.rq_codes`.
**Todo item nasce `Pendente`** (não copia o baseline): responsável, plano de ação, evidência, observação,
`action_status`, `efficacy_evidence` vazios, `due_date` nulo e `last_evaluation` nulo. A situação atual só
considera itens avaliados com evidência pelo RT/auditor — nenhum item é declarado conforme automaticamente.
`RDC665.ensure()` roda na migração (`migrateSettings`) e em cada render: remove duplicatas do mesmo
id (mantém a versão mais recente), faz backfill sem sobrescrever edição local e grava
`meta.rdc665` (`seed_version`, `baseline_date`, `baseline_items: 146`, `reanalysis_version`, `reanalysis_at`,
`reanalysis_items`). **Migração idempotente da reanálise (v2.7.0):** estados legados em que `current.status`
era só uma cópia do baseline (sem `last_evaluation`, sem evidência/observação/eficácia/prazo e com histórico
contendo apenas eventos `baseline`) passam a `Pendente`, têm os campos atuais limpos, recebem um evento de
histórico `reanalise` ("Reanálise 30/12/2026: situação atual não comprovada pelos registros do SGQ; resultado
de out/2023 mantido apenas como baseline histórico") e têm removidos os planos `rdc_actions` com
`source: 'seed'` e `opened_by_name: 'Sistema'`. A marca `meta.rdc665.reanalysis_version` garante idempotência
(segunda execução não duplica histórico nem recria planos) e itens com edição real, avaliação, evidência,
observação ou histórico não-baseline **nunca** são tocados. Nada do baseline é apagado quando o status atual
muda — o detalhe do item mostra sempre o baseline (como histórico) e a *timeline* append-only registra cada
alteração com autor, data, de → para e observação. As coleções (`rdc_requirements`, `rdc_actions`,
`rdc_evaluations`) entram no `DB.empty()`, no backup JSON, no IndexedDB offline e no `app_state` da nuvem
(merge/Realtime por `id`/`updated_at`).

**Dashboard e filtros (situação atual x baseline histórico).** Cards clicáveis: **% Conformidade atual**
(mostra **"Não avaliada"** quando `evaluated = 0`, com subtítulo "0 de 146 reavaliados · baseline out/2023
(histórico): 94,0% — não é conformidade atual"), conformes, não conformes, observações, não aplicáveis,
pendentes/em análise, planos em aberto e avaliações internas. **% de conformidade atual = C / (C + NC + OBS)
entre os itens já avaliados na situação atual** (NA não entra; `pct = null` sem itens avaliados). O baseline
de outubro/2023 (**94,0%**) aparece sempre rotulado como **histórico**, nunca como conformidade atual. Há
barras por capítulo (clique filtra; `—` quando o capítulo não tem itens avaliados; subtítulo traz C/NC/OBS/NA,
pendentes e o % do baseline histórico) e filtros combináveis por capítulo, seção, status,
responsável, texto livre (nº, artigo, requisito, NC, evidência, documento, sinônimos como "NCs
abertas") e atalhos *Somente NCs*, *Somente OBS*, *Somente N/A*, *Somente NCs/OBS/Pendentes/Em
análise*, *Somente NC/OBS atuais (com plano)*, *Somente Pendentes/Em análise*; a tabela é paginada
(25/50/100/todos) com destaque visual por status e contador "N de 146 requisitos · filtro: …".

**Detalhe/edição do item.** Modal com requisito, artigo, capítulo/seção, baseline oficial (status,
ocorrência, evidência 2023, vínculos originais e plano sugerido no seed), **vínculos atuais** em
chips clicáveis (POP/MAN → abre o documento; RQ → abre o registro/formulário ou, se ainda não há
documento ativo nem formulário, explica que é *registro esperado (pendente)*, lista as rotinas da
Agenda que o geram e indica onde tratar), campos da situação atual (status, responsável com
sugestões, prazo, status do tratamento, evidência atual, observação, plano de ação, evidência de
eficácia), histórico e botão *Atividade / Comentários / Anexos* (trilha ALCOA+). Adicionar/remover
vínculo grava histórico (`vinculo`) e auditoria. Validações: **NC/OBS exigem responsável e
plano de ação** (Pendente e Em análise **não exigem** plano); `Concluída`/`Validada` exigem **evidência de
eficácia**; `Validada` exige perfil com permissão **A**. Toda gravação é transacional (`DB.tx`) e auditada
(`rdc_requirements`). Os rótulos dos campos dizem "obrigatório para NC / OBS"; o badge do topo diferencia
"situação atual diferente do baseline" de "situação atual igual ao baseline histórico" e, quando for o caso,
"não reavaliado na situação atual".

**Planos de ação (somente NC/OBS atuais).** O baseline de out/2023 (7 NCs + 1 OBS) é **histórico e não gera
planos**. Um plano rastreável `PA-665-nnn` (`rdc_actions`, `source: 'requisito'`, `origin` = status atual,
`occurrence` vazia, aberto pelo ator real) é criado somente quando um item tem status **atual** `NC` ou `OBS`
(ao salvar ou aplicar uma avaliação), com responsável e plano de ação informados na situação atual — sem
fallback automático para as sugestões do seed. A aba *Planos de ação* mostra estado vazio honesto quando não
há planos atuais ("As 7 NCs e a 1 OBS do baseline de outubro/2023 são histórico e não foram transformadas
automaticamente em planos atuais"); com planos, mostra cards com origem (NC/OBS atual), plano, responsável,
prazo (alerta de vencido), situação do requisito vs. baseline histórico, evidência de eficácia, vínculos e o
select de tratamento **Aberta → Em andamento → Concluída → Validada** (concluir/validar sem eficácia é
recusado; validar exige **A**; perfil só com **A**, como a Diretoria, apenas valida planos `Concluída`).
Um plano já aberto para um item continua no histórico mesmo que o status atual volte a conforme.

**Avaliações internas (histórico de ciclos).** *Nova avaliação interna* registra data, tipo
(Auditoria interna / Reavaliação / Verificação de eficácia), título, auditor, notas e o resultado
dos **146 itens** (pré-preenchido com o status atual; filtre por nº/artigo/texto/status ou "mostrar
somente alterados"). O ciclo nasce `Registrada` (código `AV-RDC-AAAA-NNN`) e pode ser **aplicado**
na criação ou depois (botão *Aplicar ao status atual*, com confirmação): o status atual e a última
avaliação de cada item são atualizados, o histórico recebe um evento `avaliacao`, o ciclo vira
`Aplicada` e o baseline de out/2023 **nunca** é alterado; ciclos anteriores ficam preservados.
Pré-validação atômica: se algum resultado **NC/OBS** não tiver responsável/plano informados na situação atual
(não usa sugestões do seed), nada é aplicado e a mensagem indica os itens; resultado `Pendente` **não exige**
plano; reaplicar o mesmo ciclo é bloqueado (409). O modal *Nova avaliação* já vem com o status atual
(`Pendente` até reavaliar) e explica que só NC/OBS exigem responsável e plano.

**Cobertura por documento (vínculo documental ≠ conformidade).** No detalhe de cada POP/MAN (Documentos e
Lista Mestra) aparece o indicador de cobertura documental **"RDC 665: N requisito(s) vinculado(s)"** e o
estado de avaliação separado (**"RDC 665: pendente de reavaliação"** enquanto não houve reavaliação; depois,
"RDC 665 avaliação atual: C · NC · OBS" dos itens vinculados já avaliados na situação atual), além do botão
**✅ Ver requisitos RDC relacionados (N)**, que abre o checklist filtrado por aquele documento. O badge nunca
usa verde nem percentual de conformidade. A aba *Cobertura por documento* lista os POP/MAN
ativos e eventuais códigos citados sem documento ativo, com nº de requisitos vinculados, C/NC/OBS/NA/
pendentes **atuais**, coluna "Avaliação atual" (barra só quando há itens avaliados; senão
"pendente de reavaliação") e alerta para documentos ativos ainda sem vínculo
(no estado real de 30/12/2026: 22 documentos ativos, 21 com vínculo; POP-021 sem vínculo). O grafo de
referências (docs/RQs citados nos POPs) é usado para pré-preencher os chips; vínculos atuais podem
ser adicionados/removidos no item.

**Diagnóstico de registros do SGQ (aba Checklist).** Painel recolhível no topo do checklist com as contagens
reais do estado: `form_submissions` preenchidas, POP/MAN ativos, avaliações internas (`rdc_evaluations`),
auditorias, treinamentos (e ciências assinadas), NCs e CAPAs válidas (não anuladas) vs. anuladas,
fornecedores/avaliações, riscos, revisões gerenciais, lotes de produção, inspeções de recebimento, rotinas
concluídas e **rotinas concluídas sem formulário/evidência** (`status: 'done'` sem `form_submission_id` e sem
`evidence_attachment_id`). Fecha com o aviso fixo: **"Nenhum item foi declarado conforme automaticamente; a
avaliação é do RT/auditor."** O painel não declara conformidade — apenas mostra o que existe de fato para
sustentar uma futura reavaliação.

**Assistente IA.** O contexto compacto ganhou as seções `rdc665_actions`, `rdc665_requirements` e
`rdc665_doc_coverage` (condicionadas a `can('conformidade_rdc','V')`) e o resumo `totals.rdc665`
(totais da situação atual, baseline histórico, `baseline_historical: true`, `reanalysis_version`,
`percent_rule`, % por capítulo, NCs/OBS abertas na situação atual, pendências e cobertura documental
por documento com os itens de cada um). Com perguntas focadas em RDC/pendências/capítulos as seções
RDC recebem mais espaço no orçamento de 18.000 caracteres e os itens NC/OBS/abertos sobem no ranking;
buscas como "POP-004 RDC 665", "NC RDC 665" e "item 22" devolvem links diretos
(`#/conformidade-rdc?item=22`, `?tab=planos`, `?tab=checklist&doc=POP-004`); a linha de busca da RDC
mostra a situação atual (ex.: "não avaliada (baseline histórico: 94,0%)"), sem apresentar o baseline
como conformidade atual. Sugestões na barra do Assistente: *"Quais NCs da
RDC 665 estão abertas?"*, *"O que o POP-004 cobre da RDC 665?"* e *"Como está a conformidade por
capítulo?"*. O prompt de sistema orienta o uso das seções, a regra de % atual (`pct = null` sem itens
avaliados), que `rdc665_actions` só tem planos de NC/OBS atuais, que cobertura documental não é
conformidade, que `Pendente` não exige plano e que o baseline de out/2023 é histórico e nunca deve ser
apresentado como conformidade atual; não há ações de escrita da IA para o checklist (edição é na tela).

**Dossiê e exportações.** *KPIs e Revisão Gerencial › Dossiê* ganhou a parte **Conformidade RDC
665/2022** (`07_Conformidade_RDC_665/Checklist_RDC665_2022.pdf` e `checklist_rdc665_2022.csv`). Na
tela do checklist, **⬇ Exportar CSV** (UTF-8 com BOM, separador `;`, 146 linhas + cabeçalho: status
atual e **baseline histórico** — colunas "Status baseline (histórico)", "Ocorrência/NC baseline (histórico)",
"Evidência 2023 (baseline)" —, evidências, responsável, prazo, plano, tratamento, eficácia, vínculos,
última avaliação) e **⬇ Exportar PDF** (resumo com aviso de situação atual não avaliada e baseline apenas
histórico, capítulos, tabela, planos atuais e legenda) exportam o filtro atual quando há um; use
**Imprimir** do navegador (Ctrl+P) para impressão limpa.

**Permissões (matriz `conformidade_rdc` em `src/core.js`):**

| Perfil | Permissões | Na prática |
|--------|------------|------------|
| RT | `VCEAR` | vê, edita o checklist, cria/aplica avaliações, valida planos (`Validada`) e exporta |
| DIRETORIA | `VAR` | vê, valida planos `Concluída` (sem editar outros campos) e exporta |
| GQ | `VCER` | vê, edita, cria/aplica avaliações e exporta; não valida (`Validada`) |
| LÍDER / OPERADOR | `V` | somente visualiza (sem exportar/editar/avaliar) |
| AUDITOR | `VR` | visualiza e exporta/CSV/PDF (somente leitura) |

O **auditor temporário** (`Auth.isTempAuditor()`) só recebe `V`/`R` — na prática, visualiza e
exporta, sem editar/criar/validar. **Correção incluída em `can()` (`src/core.js`):** antes, a
checagem de auditor temporário era inalcançável (`Auth.current()` é nulo nessa sessão) e o auditor
temporário não conseguia nem visualizar módulos; agora `can()` devolve `V`/`R` conforme a matriz
`AUDITOR` de cada módulo.

**Testes:** `node scripts/test_rdc665.mjs` — **20/20** (detalhes em `tests/plano-testes.md`), incluindo
seed/`Pendente`, migração legada idempotente, planos só para NC/OBS atuais, validações, filtros, vínculos,
cobertura documental, permissões, avaliações internas, UI honesta sem DOM (dashboard "Não avaliada", badge do
documento, painel de diagnóstico, aba Planos vazia), CSV/PDF e Assistente IA. Além dele, toda a suíte Node
(20 arquivos) foi reexecutada sem regressão na v2.7.0 e o estado real `moderat` foi migrado com backup prévio,
PATCH otimista e conferência pela API administrativa (ver 3.26).

**Limitações conhecidas:** os RQs sem documento ativo/formulário publicado no estado atual (0
`form_templates`) aparecem como *registro esperado (pendente)* — não são criados automaticamente; o
contexto do Assistente é compacto (18.000 caracteres por padrão), então listas longas podem ser
resumidas pelo ranking e pelos totais `totals.rdc665`; o checklist não tem exclusão (apenas
atualização); a tela não edita o texto do requisito (é o texto oficial do seed). A suíte Python
(Playwright/PostgreSQL) não foi executada nesta rodada porque o ambiente não tem Python — ver
`tests/plano-testes.md › Limitações dos testes`.

## 3.16) 📦 Recebimento de matéria-prima por caixas/volumes, QR, rastreabilidade e responsividade global (v2.6.0)

Complemento da **v2.6.0** (o módulo Conformidade RDC 665 da v2.5.0 foi preservado integralmente).

### 3.16.1 Fluxo de recebimento e volumes (`MaterialFlow` + tela Fornecedores › Volumes e aprovação)
- **Receber matéria-prima** (Fornecedores › *＋ Receber matéria-prima*, ou Produção › Insumos › *＋ Receber matéria-prima*): fornecedor, matéria-prima, lote do fornecedor, NF, fabricação/validade, quantidade, data de recebimento, **nº de caixas/volumes** e quantidade por volume. A pré-visualização mostra os volumes que serão gerados antes de confirmar.
- Cada volume vira um **registro individual** com código sequencial único (`MP-AAAA-NNNN-01`, `-02`, …) e **QR próprio** (token `MV…`, único contra volumes e equipamentos). Lotes/fornecedores diferentes sempre geram códigos/QRs diferentes; a sequência é anual (`meta.seq.mp_AAAA`) e os lotes legados migrados consomem a numeração.
- **Status:** `Recebido / Em quarentena` → `Aguardando aprovação` → **`Aprovado / Liberado para produção`** ou **`Reprovado / Bloqueado`**. `Consumido` (parcial/total) e `Vencido` são situações derivadas; o histórico de cada volume é append-only (`material_volume_events`).
- **Aprovação individual ou em lote** (Fornecedores › Volumes e aprovação, com checkboxes, contador “N de M marcado(s)” e observação): registra responsável, data/hora e observação; volumes vencidos são recusados com motivo (`vencido em … — não pode ser liberado`) e nada é aprovado se nenhum for elegível. A tela informa exatamente quais volumes foram aprovados e quais foram ignorados.
- **Reprovação** exige observação (≥ 3 caracteres), bloqueia o volume, abre **NC** (`origin_type: 'Recebimento'`, severidade Alta) e registra inspeção de recebimento vinculada. Volume reprovado pode ser **reaberto** para quarentena (permanece bloqueado para consumo até nova aprovação).
- **Bloqueio de consumo:** somente volumes `Aprovado / Liberado`, dentro da validade e com saldo podem ser vinculados em Produção/DHR. Quarentena, reprovados, vencidos, consumidos ou sem saldo aparecem em `<details>` “volume(s) bloqueado(s)” com o motivo, sem botão de vínculo. A regra também vale para chamadas diretas ao domínio (erros 409/422/400 e auditoria `consumption.blocked`).
- **Consumo FEFO e estorno:** a lista de consumo é ordenada por validade (vence primeiro, sai primeiro), com alerta quando se escolhe validade mais distante havendo outra mais próxima. O consumo grava no lote de produção o vínculo `{volume_id, volume_code, qr_token, supplier_lot, supplier_id, supplier_name, material_name, expiry_date, qty, consumed_at, consumed_by}`; o botão *Estornar* devolve o saldo e registra `consumption_reversed`.
- **QR e rótulos:** o QR abre a ficha do volume (`#/qr/<token>`, `#/volumes/<id>`, leitor pela câmera ou entrada manual). A ficha mostra código, QR, fornecedor, lote, validade, saldo, status, histórico e ações **Aprovar / Reprovar / Reabrir**, **Imprimir rótulo**, **Reimprimir** e **Onde foi usado**. Rótulos individuais em PDF A4 com 8 etiquetas (2×4) ou 4 etiquetas (2×2); cada impressão/reimpressão é registrada (`prints`, `last_printed_at/by`, eventos e auditoria).
- **Leitor antigo preservado:** `#/qr/EQ…` continua abrindo a tela do equipamento; o QR público (sem login) de um volume mostra apenas o aviso para entrar com perfil autorizado.
- **Rastreabilidade bidirecional (recall):** consulta por lote/OP/produto final, código do volume, token/URL do QR ou lote do fornecedor. Mostra matérias-primas/volumes usados no produto final e, a partir de um volume/lote de matéria-prima, todos os lotes de produto final em que foi usado — em Fornecedores › *🔎 Rastreabilidade*, na aba Produção › *Rastreabilidade / recall* e no Dossiê/PDF do DHR (que lista volume, QR, lote do fornecedor, fornecedor e validade por insumo).
- **Compatibilidade:** `input_lots` legados são migrados uma única vez para recibo/volume `approved` (`migrated: true`, `legacy_input_lot_id`), mantendo as funções antigas (`fefoSuggestions`, `fefoCheck`, `inputLotForm`). As coleções novas (`material_receipts`, `material_volumes`, `material_volume_events`) vivem no JSON `app_state`/IndexedDB com o mesmo merge por `id` da nuvem/Realtime — sem alteração estrutural de schema.
- **Permissões:** aprovar/reprovar/reabrir exigem `fornecedores A` (RT/Diretoria); registrar recebimento exige `fornecedores C` (RT/GQ); imprimir rótulo exige `R` (inclui auditor temporário); Líder vê e consome volumes em Produção; Operador não acessa Fornecedores.

### 3.16.2 Responsividade global (360/390/414/768 px e desktop)
- **Shell:** em ≤900 px a sidebar vira **drawer** (260 px) aberto pelo hambúrguer, com fundo escurecido clicável (`#sidebar-backdrop`), fechando por backdrop, botão ✕, clique em link ou `Esc`. Em notebooks pequenos/tablets (≤1240 px) os botões demorados da topbar dão lugar ao menu lateral; em ≤960 px o nome do workspace e a tag de ambiente saem da topbar; em ≤640 px a busca vira botão de ícone 44×44 que abre a paleta em tela cheia (também acessível por Enter/Espaço e `Ctrl+K`).
- **Sem rolagem lateral da página:** `#app` usa `minmax(0,1fr)` (inclusive com a sidebar recolhida), `.kv` usa `minmax(120px,170px) minmax(0,1fr)` com `overflow-wrap:anywhere`; tabelas `.tbl` são envolvidas automaticamente em `.tbl-wrap` com rolagem horizontal interna (inclusive as criadas dinamicamente, via `MutationObserver`); abas rolam horizontalmente; calendário mensal rola em `.cal-wrap`; popovers e menus de coluna ficam dentro da viewport.
- **Coluna fixa:** o sticky da primeira coluna vale apenas para `.tbl.sticky-first` (matriz de equipamentos); FMEA e demais tabelas rolam normalmente. Em larguras intermediárias a matriz não prende a coluna para não cobrir o conteúdo.
- **Alvos de toque ≥44 px** em botões, `.btn.xs`, abas, paginador, chips, campos e ícones (≤900 px, com `!important` para vencer a especificidade das regras base); rodapé de modal com botões ≥46 px; campos com fonte 16 px (sem zoom automático no iOS); barra inferior com itens de 56 px.
- **Matérias-primas/QR:** estatísticas 4→2→1 colunas, filtros em grade que colapsa (2 colunas → 1), lista de seleção em lote com altura máxima e rolagem, ficha do volume em 2 colunas → 1 coluna (≤760 px), caixa de QR 240/220 px, ações em largura total. Modais têm largura/altura máximas (92vh no celular), cabeçalho e rodapé fixos e corpo rolável.
- **RDC 665:** filtros e rótulos de vínculos quebram em largura total ≤640 px e a barra de filtros passa a 2 colunas só abaixo de 1380 px (onde antes estourava em ~1024 px).
- **Auditoria real em Chrome (harness de iframe, 30 rotas × 17 larguras = 510 medições, 320 a 1440 px):** zero overflow horizontal, zero sobreposição/estouro na topbar, zero controles abaixo de 44 px em ≤900 px, zero erros de renderização; drawer, backdrop, paleta de busca e modais (recebimento, rastreabilidade, vínculo de insumo, inspeção, fornecedor) verificados em 360/390/768/1280 px. As evidências e limitações estão em `tests/plano-testes.md`.

### 3.16.3 Correções de regressão encontradas na auditoria
- **Carga de demonstração (`loadDemo`):** falhava sempre em `POP-010` com “Este envio já foi ativado.” porque `ingest` marcava `job.status='approved'` antes de `activateJob()`. A atribuição prematura foi removida; a demo volta a carregar 7 usuários, 5 documentos, 5 uploads/40 itens, 19 registros, 2 lotes, 3 fornecedores, 3 volumes legados, 146 requisitos RDC, 8 ações, 7 KPIs, 10 equipamentos, 45 logs de manutenção e a NC-001/2026 com CAPA.
- **NC sem CAPA (`Routes.nc_detalhe`):** abrir uma NC sem plano vinculado quebrava com `Cannot read properties of undefined (reading 'actions')`. Agora a tela abre em modo somente-leitura e cria a CAPA (`CAPA-…`) sob demanda ao adicionar a primeira ação ou concluir uma ação; a demo passou a criar a CAPA da NC-001/2026.

## 3.17) 🔁 Execução de rotinas — resultado, evidência opcional e assinatura (v2.6.1)

Ajuste do fluxo de **Agenda › Executar rotina** (pedido do Alisson; a v2.6.0 de volumes/QR e responsividade foi preservada integralmente). O anexo deixou de ser obrigatório: o responsável registra **qual foi o resultado** e decide se **precisa indexar registro/evidência (Sim/Não)**.

### 3.17.1 O que o pop-up “Executar rotina” pergunta
- **Resultado (obrigatório escolher):** `✅ Concluída` (realizada integralmente), `🟡 Concluída parcialmente` (parte ficou pendente — observação opcional), `⛔ Não concluída` (**motivo obrigatório**, mínimo 3 caracteres) ou `⏭️ Não aplicável / ignorada` (justificativa obrigatória, mínimo 5 caracteres). Os cartões de resultado são selecionáveis (`.res-opt`) e viram uma coluna em telas ≤640 px.
- **Registro / evidência — opcional:** a pergunta “Precisa indexar registro/evidência?” vem com **“Não” marcado por padrão** (“Registrar o resultado sem anexar arquivo”). Só ao marcar **“Sim”** aparece o campo de arquivo (PDF, JPG ou PNG até 25 MB). Não é mais possível concluir sem escolher o resultado, e **não é mais exigido anexo** para concluir — em especial para RT/biomédico.
- **Assinatura eletrônica:** `Concluir` (rótulo dinâmico: *Assinar e concluir*, *Assinar conclusão parcial*, *Assinar não conclusão*) solicita a assinatura do usuário autenticado (PIN de 6 dígitos ou senha) com o significado `sign_routine` (“Registro o resultado desta rotina… incluindo o motivo de eventual não conclusão”). A ocorrência ignorada/não aplicável registra a justificativa com responsável/data/hora **sem** assinatura, mantendo o botão **Ignorar com justificativa** coerente com o novo fluxo.
- **RQ / formulário digital associado:** o botão *📝 Preencher RQ — …* continua disponível (opcional) e o texto explica que preencher não é obrigatório. Ao assinar o RQ vinculado (`?exec=`), a ocorrência pendente/atrasada é marcada como **Concluída** (`result: 'done'`) sem exigir anexo extra; se a ocorrência já foi registrada (ex.: **Não concluída**), o RQ assinado depois **não sobrescreve** o resultado. Removidos os textos “Anexar evidência assinada” e “Anexe a evidência antes de concluir”.

### 3.17.2 Domínio, histórico e indicadores
- **`src/domain.js`:** `ROUTINE_RESULT` (rótulos/cores), `routineResultOf(exec)` (deriva de `result` ou de `status`, com compatibilidade para ocorrências legadas), `routineResultBadge(exec)` (pendente/atrasada usam `STATUS_LABEL`; terminais usam o resultado), `skipExecution(exec, why)` e `completeExecution(exec, payload)`.
- **Validações bloqueantes (nada é alterado em erro):** resultado inválido → 400; `Não concluída` sem motivo (ou <3) → 422; “Sim” para indexar sem arquivo → 422 (“Você escolheu indexar um registro/evidência: anexe o arquivo (PDF ou foto) ou responda ‘Não’.”); assinatura ausente, de outra ocorrência ou de outro usuário → 422; ocorrência já registrada (append-only) → 409; perfil sem `agenda C` (Diretoria, Auditor e auditor temporário) → 403. Quem registra: RT, GQ, Líder e Operador com assinatura própria.
- **O que é gravado:** `result` (`done`/`partial`/`not_done`/`skipped`), `status` (`not_done` para não concluída; `done` para concluída/parcial; `skipped` para ignorada), `completed_at`/`completed_date`/`recorded_at`, `executed_by`, `signature_id`, `notes`, `result_reason`, `pending_reason`, `evidence_required: false`, `evidence_indexed`, `evidence_attachment_id`/`evidence_name`. Quando há evidência, cria um anexo `entity: 'routine_executions'`, `kind: 'routine_evidence'`, vinculado à rotina e aos `related_rq_codes` (e ao `form_submission_id` quando houver). Auditoria `submit` (antes/depois com resultado, evidência e observação) e `esign` (hash da assinatura); `Não concluída` notifica RT/GQ (“Rotina não concluída”). Tudo em `DB.tx` (atômico, com rollback).
- **UI (`src/page_agenda.js`):** a Agenda aceita o status `not_done` no filtro e na lista; a coluna *Situação* mostra o badge do resultado + responsável/data/hora; *Registro / evidência* mostra **RQ assinado**, **evidência indexada**, o motivo (não concluída) ou “sem anexo (opcional)”; em ocorrências terminais a ação vira **Ver histórico**, que abre o modal somente-leitura com resultado, responsável, data/hora, motivo/observações, evidência (com download), link do RQ assinado e dados da assinatura (ALCOA+, append-only). A visão anual separa concluídas, concluídas parcialmente, não concluídas e ignoradas/não aplicáveis.
- **Sem quebra de dados:** ocorrências antigas sem o campo `result` continuam válidas (`done` → Concluída, `skipped` → Ignorada/não aplicável); novas ocorrências já nascem com `result: null` e `evidence_required: false`. Nenhuma coleção ou schema da nuvem foi alterado.
- **Testes:** `node scripts/test_rotinas.mjs` (domínio + estático: concluir sem evidência, concluir com evidência, indexar “Sim” sem arquivo bloqueia, parcial, não concluída sem/com motivo, assinatura inválida, permissões, ignorada, legado, RQ associado, recorrência/persistência, UI/CSS/docs). O smoke jsdom sobre o build exercita o modal real (seleção do resultado, “Não” padrão, mensagens de erro, fluxo de assinatura e “Ver histórico”). A versão exibida passa a ser **v2.6.1**.

## 3.18) 🌗 Tema escuro legível, tema claro padrão e proteção contra “site para computador” (v2.6.2)

Correção do relato do Alisson (“meu celular está no modo dark, não consigo ver nada”) e proteção para quando o
navegador do celular abre a página como **site para computador**. A v2.6.1 (execução de rotinas) e as anteriores
foram preservadas integralmente.

### 3.18.1 Causa e correção do tema escuro
- **Causa:** o `THEME` aplicava `data-theme="dark"` sempre que o sistema estava em modo escuro (inclusive no
  primeiro acesso, sem escolha salva), mas várias superfícies (inputs, selects, textareas, botões, tabelas,
  cabeçalhos, cartões, topbar, popovers, modais, drawer, calendário, login, abas, badges, alertas, telas de
  volumes/QR e Conformidade RDC) tinham fundo claro fixo em CSS ou estilo inline — resultado: texto claro sobre
  fundo branco.
- **Tema claro como padrão:** `THEME.get()` (`src/core.js`) só devolve `dark` quando `sgq_theme === 'dark'`; o
  `src/viewport_guard.js` (injetado no `<head>`, antes do CSS) aplica `data-theme` antes da primeira pintura. A
  escolha manual continua persistida em `localStorage` (`sgq_theme`). O botão de tema segue acessível no login
  (`#li-theme`) e, no app, também no celular (`#btn-theme` visível na topbar em ≤900 px e no layout forçado).
- **Tokens:** novos tokens em `:root` e `[data-theme=dark]` — `--on-solid` (`#fff` / `#06211e`, texto sobre botões
  sólidos), `--hover` (`#fafcfb` / `#182925`), `--locked-bg` (véu de registro assinado), `--warn-bg/--warn-ink/
  --warn-line` (cartões de atenção). Todos os fundos claros fixos do CSS base passaram a usar `var(--card)`,
  `var(--gray-l)`, `var(--hover)`, `var(--bg)` ou `var(--warn-*)`; overrides específicos do escuro cobrem alertas,
  bordas de badges, `.step.done/.blocked`, `.btn.danger:hover` e bolhas do assistente. `--ink-3`/`--ink-4` foram
  ajustados para ≥4,5:1 (WCAG AA) no claro e no escuro, e o `small` do herói de login usa `#cfe3e0`.
- **Exceções que continuam “papel branco” com texto escuro no escuro:** folha de RQ (`.form-sheet`), etiqueta de QR
  (`.qr-label`) e caixa do QR (`.mf-qr-box`), além da impressão (`@media print` força tokens claros e oculta o aviso
  de site para computador). A sidebar e o herói verde-escuro do login mantêm suas cores fixas.
- **Ajustes pontuais:** cartão de aviso e abas fixas da revisão de ingestão, sparkline dos KPIs e cartões primários
  do Meu Dia passaram a usar tokens do tema.

### 3.18.2 Navegador abrindo como “site para computador”
- **Detecção:** `src/viewport_guard.js` identifica `screen.width <= 900` (ou `≤1000` com ponteiro grosso) e
  `window.innerWidth > 900`. Ao detectar, adiciona `html.sgq-device-mobile`, reforça o `<meta name="viewport">`
  com `width=device-width, initial-scale=1` e recarrega **uma única vez** (trava em `sessionStorage`,
  `sgq_viewport_reload`, contra laço). Se o navegador insistir no layout de desktop, mostra no topo o aviso grande
  e escalado (`#sgq-desktop-warn`, `role="alert"`): “Seu navegador está abrindo o SGQ como site para computador.
  Desative Site para computador / Desktop site no menu do navegador e recarregue.” com os botões **Recarregar**
  (relê uma vez) e **Fechar** (oculta o aviso só nesta carga da página; não volta em navegações nem após
  `renderShell`).
- **Layout móvel forçado (`html.sgq-device-mobile`):** coluna única, sidebar como drawer acionado por `#open-side`
  (também no layout forçado, via `SGQViewport.forcedMobile()` em `src/ui.js`), `#mobile-bar` visível, grades em uma
  coluna, modal em folha inferior, popover fixo, busca como ícone, calendário com rolagem e tabelas roláveis. O
  aviso fica acima do app (`margin-top` em `#app`/`#login`; drawer e backdrop começam abaixo dele) e é reinserido
  por `MutationObserver` se o `body` for redesenhado.
- **Media queries:** todas as consultas móveis por largura passaram a valer também por largura de dispositivo —
  `(max-width:Npx), (max-device-width:Npx)` — para telas que reportam viewport de desktop mesmo com aparelho
  pequeno. O aviso e as regras de layout forçado são ocultados na impressão.

### 3.18.3 Testes e versão
- **`node scripts/test_theme.mjs`** (21 testes): tema claro padrão e alternância persistida, tokens e pares de
  contraste ≥4,5:1 no escuro (incluindo sidebar e herói de login), regras específicas do escuro, superfícies
  tokenizadas, ausência de fundos claros fixos, exceções papel branco, alertas/bloqueio, estilos inline, media
  queries móveis + CSS forçado + impressão, `viewport_guard.js` e ordem/tokens do build.
- **Chrome real (headless, Playwright):** celular 390×844 com `colorScheme: 'dark'` (login claro por padrão,
  escuro manual persistido, 17 telas + drawer + popover + busca + modal + “Executar rotina” + folha RQ/QR com
  auditoria de contraste e de superfícies brancas, sem rolagem horizontal); tema claro em 390; modo “site para
  computador” simulado em 980 e 1280 px (`screen.width = 390`: detecção, reload único, aviso escalado,
  Recarregar/Fechar, layout forçado, drawer, tema) e desktop normal 1366 px sem aviso. 124 verificações, todas OK.
- **Suíte Node completa:** 12 arquivos verdes (`test_theme` 21/21, `test_responsive` 24/24, `test_rotinas` 17/17,
  `test_material_flow` 16/16, `test_rdc665` 17/17, `test_assistant` 20/20, `test_cloud` 10/10,
  `test_cloud_conflict` 13/13, `test_doc_code` OK, `test_ingest_cancel` 14/14, `test_local` OK,
  `test_realtime` 14/14). A versão exibida passa a ser **v2.6.2**.

## 3.19) 🗂️ Agenda limpa por padrão: lista só de tarefas abertas e filtro de histórico (v2.6.3)

Ajuste do relato do Alisson (“as tarefas já foram concluídas e permanecem na tela, fazendo com que eu tenha
sempre que rolar a página”). A v2.6.2 (tema e viewport) e as anteriores foram preservadas.

- **Lista padrão:** a aba **Lista** abre mostrando somente ocorrências **abertas** (`pending` + `overdue`),
  ordenadas por vencimento (mais antigas/atrasadas primeiro). Concluídas (total ou parcial), não concluídas
  (`not_done`) e ignoradas/não aplicáveis (`skipped`) não aparecem mais ao abrir a Agenda — os 271 registros
  antigos ignorados deixam de exigir rolagem.
- **Filtro “Situação”:** seletor na barra de filtros com padrão **“Abertas (pendentes e atrasadas)”** e as
  opções de histórico **“Concluídas (total/parcial)”**, **“Não concluídas”**, **“Ignoradas / não aplicáveis”**
  e **“Todas”**. Ao escolher uma opção de histórico, a lista exibe o aviso “Histórico: exibindo …” com o botão
  **“← Voltar às abertas”**. Setor, POP de origem e período (±30/90/365 dias ou todo o período) continuam
  funcionando e são mantidos ao alternar a situação; URLs antigas com `status=pending/overdue` caem no padrão
  “Abertas”. O contador da aba **Lista** e os selos de atrasadas/hoje/na semana refletem somente as abertas
  (de rotinas ativas).
- **Após executar:** concluir (total ou parcial), não concluir ou ignorar uma rotina remove a ocorrência da
  lista aberta e atualiza contadores/abas na hora; o toast oferece o atalho **“Ver histórico”**, que abre a
  aba Lista já no filtro de histórico correspondente ao resultado (e amplia o período para “todo o período”
  quando a ocorrência executada veio de `#/agenda?exec=…` fora da janela de ±30 dias). O botão **“Ver histórico”**
  das ocorrências registradas continua abrindo o modal somente-leitura (ALCOA+).
- **Sem quebra:** o calendário mensal continua mostrando somente ocorrências abertas (respeitando setor, POP e
  período, independentemente da situação escolhida para a lista), a visão anual consolidada e a aba
  “Obrigações sob demanda” permanecem inalteradas; ocorrências de rotinas inativas continuam ocultas, exceto
  as concluídas.
- **Arquivos:** `src/page_agenda.js` (`AGENDA_SITUATIONS`, `agendaSituationOf`, `agendaFilterExecs`,
  `agendaHistoryHash`, `agendaRefreshAfterExecution`, filtro `#f-status`, banner de histórico e calendário);
  `src/ui.js`/`src/app.js` (versão v2.6.3); `scripts/test_agenda_filtros.mjs` (novo).
- **Testes:** `node scripts/test_agenda_filtros.mjs` (domínio + estático: padrão só abertas e ordenação por
  vencimento; alternância para Concluídas/Não concluídas/Ignoradas/Todas; executar concluída/parcial/não
  concluída/ignorada remove da lista padrão e aparece no histórico; persistência após salvar/recarregar;
  filtros existentes e rotina inativa; hash do atalho “Ver histórico”; UI/contadores/calendário/visão
  anual/eventos; build e documentação). A versão exibida passa a ser **v2.6.3**.

## 3.20) 📱 Página pública de validação via QR Code rolável no celular (v2.6.4)

Correção do relato do Alisson (“Não consigo rolar a página pra concluir a leitura”), com a tela
**SGQ Moderat · Validação via QR Code** (`#/qr/<token>`) exibindo o formulário **Registrar validação /
manutenção**, mas sem rolar até o botão **✓ Validar e registrar** e os cartões de situação/últimos registros.
A v2.6.3 (Agenda limpa) e as anteriores foram preservadas.

- **Causa:** o CSS global mantém `body{overflow:hidden}` porque no app a rolagem fica em `#main`; a página
  pública (`renderPublicQR`) substitui o `body` inteiro e não tem `#main`, então o conteúdo era cortado na
  altura da tela e não rolava — no celular o botão de salvar ficava inacessível.
- **Correção:** a página pública entra em modo rolável (`enterPublicQRMode()`): adiciona `sgq-public-root` no
  `<html>` e `sgq-public` no `<body>`; o CSS `html.sgq-public-root,html.sgq-public-root body{height:auto!important;min-height:100%}`
  e `html.sgq-public-root body{overflow-y:visible!important;overflow-x:clip!important}` vence a regra global,
  permitindo rolar o documento (scroll normal do navegador/celular) sem rolagem lateral. O aviso de “Site para
  computador” (`html.sgq-desktop-warn-on body.sgq-public`) ganha `padding-top` da altura do aviso para não cobrir
  o cabeçalho da validação.
- **Sem efeitos colaterais no app:** `exitPublicQRMode()` remove as classes em `boot()`, `renderLogin()` e
  `renderShell()`, portanto voltar ao login/sistema restaura o layout com `body{overflow:hidden}` e rolagem em
  `#main`. A página pública mantém o tema salvo do aparelho (claro por padrão, escuro manual legível).
- **Tela de login em celulares baixos:** pelo mesmo motivo estrutural (`body{overflow:hidden}`), o login ganhou
  rolagem interna (`#login{height:100vh;overflow-y:auto;-webkit-overflow-scrolling:touch;place-items:start center}`
  e `#login>*{margin-block:auto}`), pois o cartão empilhado (herói + formulário + perfis) pode passar de
  640–740 px de altura; o `place-items:start` + `margin-block:auto` mantém o cartão centralizado quando cabe
  (desktop) e garante que o topo não seja cortado quando transborda. O body continua com `overflow:hidden` e o
  app segue rolando em `#main`.
- **Arquivos:** `src/style.css` (bloco v2.6.4), `src/ui.js` (`enterPublicQRMode`/`exitPublicQRMode` e versão
  v2.6.4), `src/page_meudia.js` (`renderPublicQR`), `src/app.js` (`boot`/`renderLogin` e versão v2.6.4);
  `scripts/test_public_qr_scroll.mjs` (novo, 10 testes).
- **Testes:** `node scripts/test_public_qr_scroll.mjs` cobre a regra global do app preservada, a regra pública
  com especificidade/`!important` e ordem correta, o `padding` do aviso de site para computador, a rolagem do
  login, as funções de classe (com DOM simulado), a saída do modo em `boot`/`renderLogin`/`renderShell`, a
  entrada em `renderPublicQR` antes de montar o conteúdo, o bundle idêntico e a documentação. A versão exibida
  passa a ser **v2.6.4**.

## 3.21) 🛠️ Periodicidade dos planos de equipamento e reparo do MAQ3P4 (v2.6.5)

Correção do relato do Alisson na ficha **MAQ3P4 — Máquina 3 Pontos**: dois registros de **Limpeza Diária**
apareciam no histórico via QR Code, mas os planos **Limpeza Diária**, **Limpeza Semanal** e **Troca de Óleo Anual**
mostravam periodicidade **“por evento”**, **Próxima prevista —** e status **“por evento”**, como se o registro não
tivesse sido computado. A v2.6.4 (rolagem pública do QR) e as anteriores foram preservadas.

- **Causa confirmada no estado real da nuvem:** o equipamento `MAQ3P4` foi cadastrado manualmente em 30/12/2026 e
  os três planos ficaram com `interval_days = null` (o formulário manual permite adicionar o tipo e salvar com o
  campo “Intervalo (dias)” em branco). O QR gravou os dois registros no histórico e atualizou `last_done_at`, mas o
  cálculo de `next_due_at`/status só ocorre quando há intervalo; os demais equipamentos criados por CSV/seed estavam
  corretos.
- **Correção no app:** `MAINT_DEFAULT_INTERVAL`/`defaultIntervalForMaintenance()` definem a periodicidade padrão
  dos tipos conhecidos (limpeza diária = 1, semanal = 7, troca de óleo anual = 365, preventiva = 180, calibração = 365,
  verificação térmica = 30 dias; corretiva e tipos personalizados continuam “por evento”). `normalizeEquipmentPlans()`
  roda em `migrateSettings()` e repara planos conhecidos sem intervalo, recalculando `next_due_at` a partir de
  `last_done_at` (ou hoje, se nunca executado), de forma idempotente. O formulário de equipamento pré-preenche o
  intervalo e o rótulo padrão, troca o intervalo ao mudar o tipo e salva com fallback seguro; `registerMaintenance()`
  e `submitPublicQRValidation()` também se protegem contra plano legado sem intervalo e preenchem a próxima data
  mesmo em registro repetido no mesmo dia.
- **Correção no servidor/QR público:** `sql/qr-public-validation.sql` (`submit_equipment_qr_log`) aplica os mesmos
  padrões quando um plano conhecido chega sem intervalo e recalcula `next_due_at`; o estado do workspace `moderat` foi
  reparado com backup prévio (apenas os três planos do `MAQ3P4` estavam sem intervalo entre os tipos conhecidos).
- **Arquivos:** `src/domain.js` (padrões, normalização, registro robusto), `src/core.js` (migração),
  `src/page_equip.js` (formulário), `src/page_meudia.js` (validação local), `sql/qr-public-validation.sql`,
  `scripts/test_equipment_intervals.mjs` (novo, 10 testes), `src/ui.js`/`src/app.js` (versão v2.6.5).
- **Testes:** `node scripts/test_equipment_intervals.mjs` cobre padrões, reparo do MAQ3P4, idempotência, corretiva e
  personalizado, registro legado, registro repetido no mesmo dia, equipamento novo/seed, formulário, SQL público,
  build e documentação. A versão exibida passa a ser **v2.6.5**.

## 3.22) 📋 Catálogo RQ completo: 45 registros da qualidade ativos com formulário (v2.6.6)

Carga idempotente e não destrutiva dos **45 RQs** do catálogo (`RQ-001` a `RQ-045`, 447 campos) no SGQ Moderat.
Os campos são um **modelo digital proposto a partir dos POPs/MAN-001** (não havia formulários RQ oficiais no estado);
se alguma RQ exigir ajuste específico de equipamento ou área, a revisão pode ser feita pelo fluxo normal de documentos.
O baseline RDC 665 (126 C / 7 NC / 1 OBS / 12 NA; 94,0%) e os documentos, versões, rotinas, treinamentos, equipamentos,
submissões e auditoria existentes foram preservados integralmente.

- **Módulo:** `src/rq_catalog.js` embute o catálogo (meta v1.0) e expõe `RQCatalog.ensure(st)`. Para cada código:
  - se já existe documento RQ ativo (ex.: `RQ-022`/`RQ-033` do `loadDemo`), **não altera** documento, versão, formulário
    nem submissões; cria apenas o formulário ativo se faltar;
  - se não existe, cria documento `doc_type: "RQ"` ativo, versão vigente `R00` (emissão 28/12/2026, validade 28/12/2028)
    com `structured_json` (metadados, passos e formulário) e `form_template` ativo vinculado (`schema_json.fields` do catálogo);
  - preenche apenas `related_form_template_id` nulo em rotinas e obrigações ativas com `related_rq_codes` do catálogo e
    resolve referências abertas de RQ (`unresolved_references`), sem tocar em vínculo não nulo nem em registro já resolvido;
  - usa IDs determinísticos (documento/versão/formulário/auditoria) para que a mesma carga em dispositivos diferentes
    convirja sem duplicar registros; a auditoria é append-only.
- **Modos rápidos e equipamentos:** `RQ-022` (limpeza diária) usa `batch_grid` em paisagem, grade de 31 dias e
  `grid_category: "Máquina de Costura"` (a tela filtra os equipamentos ativos dessa categoria); `RQ-033` (ajuste pós-venda)
  usa `single_tap` e resolve o equipamento pela tag `OV.003` na base real (mesmo que esteja `Inativo`), com fallback para
  equipamento ativo de Pós-Venda/Ajuste quando a tag não existe. Não há vínculo fixo por ID.
- **Integração:** `RQCatalog.ensure()` roda no `boot()` para estados já carregados (persistindo quando cria algo) e no final
  de `loadDemo()` antes de `DB.save()`; não roda em `migrateSettings()` para não interferir no merge da nuvem nem nos testes
  de migração. As RQs aparecem na Lista Mestra (tipo RQ), em Registros (RQs) ordenadas por código e nos chips do checklist
  RDC 665: as 28 RQs do checklist (e as 45 do catálogo) abrem diretamente o formulário em modo rápido/registro.
- **Estado real:** a carga foi aplicada no workspace `moderat` com backup prévio (68 documentos = 23 existentes + 45 RQs;
  45 versões R00 e 45 formulários ativos; 81 referências RQ resolvidas; vínculos nulos de rotinas/obrigações preenchidos).
- **Arquivos:** `src/rq_catalog.js` (novo), `src/app.js`, `src/seed.js`, `src/page_formularios.js`,
  `src/page_conformidade_rdc.js`, `scripts/build.mjs`, `scripts/test_rq_catalog.mjs` (novo, 8 testes),
  `src/ui.js`/`src/app.js` (versão v2.6.6).
- **Testes:** `node scripts/test_rq_catalog.mjs` cobre catálogo (45 códigos, 447 campos, chaves/tipos/opções),
  criação/preservação/idempotência, vínculos e referências, fallback de equipamento, baseline RDC 665 e bundle/documentação.

## 3.23) ✏️ Correção do rótulo da RQ-038 e correção conservadora de typo conhecido (v2.6.7)

O catálogo compartilhado (`Shared/RDC-665/rq_catalog_seed.json`) corrigiu o rótulo do campo `requisito_violado` da
**RQ-038 (Registro de não conformidades)**: `Requisito / procedimentoviolado` → `Requisito / procedimento violado`.
A correção foi incorporada ao catálogo embutido (`src/rq_catalog.js`) e ao bundle.

- **Correção conservadora em templates existentes:** `RQCatalog.ensure()` mantém uma lista `label_fixes` com o código
  (RQ-038), a chave do campo (`requisito_violado`), o texto antigo e o texto novo. Só corrige quando o template ativo
  da RQ-038 tem o campo com o **label exatamente igual** ao texto antigo; altera apenas esse `label` no
  `schema_json.fields` do template e na cópia `structured_json.form_template.fields` da versão vigente, sem tocar em
  outros campos, documentos, versões, submissões ou logs existentes.
- **Auditoria:** cada correção efetiva gera uma entrada append-only (`id` determinístico
  `rqseed-audit-fix-RQ-038-<template-id>`, ação `update`, entidade `form_templates`, antes/depois com chave e rótulo),
  uma única vez; na segunda execução o `ensure` não altera nada (`fixed_labels = 0`, `changed = false`).
- **Resumo do ensure:** novo contador `fixed_labels`; `changed` passa a considerar também as correções de rótulo.
- **Estado real:** o template ativo da RQ-038 (`00000000-0000-4000-8000-300000000038`) estava exatamente com o texto
  antigo e foi corrigido; nenhum outro campo, documento, submissão ou log existente foi alterado (1 log append-only novo).
- **Testes:** `node scripts/test_rq_catalog.mjs` agora tem 9 blocos, incluindo o caso de match exato, o caso de rótulo
  parecido que NÃO deve ser corrigido, a criação de RQ-038 já com o texto novo, a preservação de campos/submissões e a
  idempotência da correção.
- **Versão:** `src/ui.js`/`src/app.js` passam a **v2.6.7**; `index.html` e `SGQ-Moderat.html` idênticos.

## 3.24) 🩺 Meu Dia sem números fantasmas: fila de ingestão, equipamentos ativos e baixa lógica de NC/CAPA (v2.6.8)

Correção de consistência do painel **Meu Dia** com as telas de origem (o trabalho de PDF/IA da v2.6.7+ foi preservado):

- **Ingestão IA:** o painel passa a usar a mesma regra de `ingestionQueue()` (última versão **viva** por upload).
  Jobs `ready_review` antigos de uploads já aprovados são histórico substituído, não rascunhos pendentes.
  No estado real: **Rascunhos de IA = 0**, nenhuma ação de "revisar IA", fluxo por upload
  **Enviados 22 · Extração IA 0 · Revisão do RT 0 · Ativados 22** e **Ciência da equipe 0/7**.
- **Equipamentos:** `equipmentIsActive()` (status ≠ `Inativo` e `is_active !== false`) filtra contadores,
  `equipmentCriticalAlerts()` e o KPI de calibração (`calibration_on_time`). Novo `equipmentPlanSummary()`
  conta **equipamentos ativos distintos** (não planos): no estado real, **15** (0 atrasados · 15 vencem em breve)
  em vez de contar planos de equipamentos inativados. `planStatus()` não mudou: a ficha e o QR de um
  equipamento inativo continuam mostrando o status do plano (histórico preservado).
- **NC/CAPA automáticas (`auto_overdue`):** baixa **lógica** (status `voided`, sem exclusão física — RN-003) das
  NCs/CAPAs vinculadas a equipamentos inativados, com `voided_at`, `voided_by`, `void_reason`, `void_kind`,
  `void_previous_status` e um evento append-only na trilha de auditoria (ação `void`, ator `Sistema`,
  motivo com TAG do equipamento e RN-003). `reconcileAutoOverdueNCs()` é idempotente e roda ao abrir o
  Meu Dia/NC e em `setEquipmentStatus(..., 'Inativo')`. As baixadas saem de abertas, críticas, KPIs,
  revisão gerencial e da lista padrão de NCs; ficam consultáveis em **NCs › Mostrar baixadas** e na ficha
  (banner de baixa, somente leitura). `checkOverdueOrdersForNC()` ignora NCs baixadas no `exists`, então
  reativar o equipamento com ordem ainda vencida abre nova NC automática; nova inativação baixa a nova.
- **Não alterados:** Documentos a vencer 0 (65 ativos com validade 2028-12-28; POP-001 R02 e POP-020 R02 sem
  `expiry_date`), Reclamações 0, Treinamentos 7 (0 atrasadas, vencimento 2027-01-14) e Rotinas 54/54.
- **Estado real:** aplicada a baixa lógica das 35 NCs e 35 CAPAs automáticas de equipamentos inativados no
  workspace `moderat`, com backup prévio, PATCH condicional por `updated_at` e conferência pela API.
- **Testes:** `node scripts/test_meudia_consistencia.mjs` (novo) cobre o cenário real, reconciliação
  idempotente, auditoria, alertas críticos, KPI, ficha/QR e reativação/inativação; suíte Node inteira verde.
- **Versão:** `src/ui.js`/`src/app.js` passam a **v2.6.8**; `index.html` e `SGQ-Moderat.html` idênticos.

## 3.25) 📋 Registros vinculados nas RQs e documentos: a RQ-022 passa a mostrar a limpeza real das máquinas (v2.6.9)

Correção do problema relatado: **os registros de limpeza das máquinas não apareciam na RQ-022 — Registro de limpeza das máquinas**
(nem na tela nem no PDF). A causa era estrutural: a tela da RQ só consultava `form_submissions` do próprio formulário, enquanto a
limpeza das máquinas é gravada no histórico do equipamento (`equipment_maintenance_logs` — ficha, QR Code público, lançamento manual)
e as rotinas concluídas ficam em `routine_executions`. O mesmo problema afetava as demais RQs.

- **Agregador central `rqLinkedRecords(docOrCode)` em `src/domain.js`:** reúne numa única lista ordenada (mais recente primeiro) os
  registros reais de todos os módulos para um documento/RQ, com vínculo reverso e sem duplicidade:
  - submissões do formulário do RQ (assinadas, retificadas ou rascunhos);
  - execuções de rotinas vinculadas (`related_rq_codes` ou `related_form_template_id`; para POP/MAN, `source_version_id` das versões
    do documento), somente registradas (`done`, `partial`, `not_done`; pendentes/atrasadas/ignoradas não contam);
  - histórico de manutenção/limpeza dos equipamentos — **RQ-022** recebe `cleaning_daily`/`cleaning_weekly` das máquinas (exceto
    equipamentos de template `single_tap` de outra RQ), **RQ-033** recebe a limpeza dos equipamentos ligados ao seu `single_tap`
    (OV.003), **RQ-025** recebe os demais tipos (corretiva, preventiva, óleo, calibração, térmica) e **RQ-043** também a calibração;
  - **RQ-038** NCs + CAPAs; **RQ-042** NCs; **RQ-034/035** reclamações; **RQ-036/037** recolhimentos (recall); **RQ-005** treinamentos;
    **RQ-009** fornecedores; **RQ-010/045** avaliações de fornecedor; **RQ-045** recebimentos de matéria-prima; **RQ-026** inspeções de
    recebimento + volumes individuais; **RQ-020/044** lotes de produção; **RQ-031/032** controles de mudança; **RQ-039/040/041**
    auditorias; **RQ-006/007/008** análises de risco (FMEA); **RQ-012** cópias controladas; **RQ-002** revisões gerenciais; e, para
    qualquer documento, as ciências assinadas da versão (`training_acknowledgments`).
  - **Deduplicação:** log de manutenção com `form_submission_id` de submissão do documento, execução de rotina ligada à submissão
    (`form_submission_id`/`routine_execution_id`) e chaves repetidas não aparecem duas vezes. O vínculo é pelo código/ID do
    documento — nunca pelo título (a rotina antiga de limpeza ligada à RQ-025 não entra na RQ-022).
  - **NCs/CAPAs baixadas** (`voided`, baixa lógica conservadora da v2.6.8) entram como histórico: resultado “Baixada (cancelada)”,
    tom neutro, marca `voided` e aviso de que não contam como pendência ativa.
  - Registro normalizado: data, origem, tipo, equipamento/local, resultado + tom, responsável, assinatura (eletrônica com hash ou
    “QR · operador”), link para a ficha de origem, detalhe, `voided` e chave de deduplicação.
- **Tela do documento/RQ (`src/page_documentos.js`):** nova aba **“Registros”** com o contador (`count: linkedRecords.length`) ao lado
  de Conteúdo/Revisões/Vínculos/Rotinas/Treinamentos; resumo (total, origens, assinaturas eletrônicas, período), aviso de baixadas e
  tabela pesquisável/exportável em CSV (Data, Origem, Registro/tipo, Equipamento/local, Resultado, Responsável, Assinatura, Ações).
  A aba pode ser aberta direto por `#/documentos/<id>?tab=records`.
- **Lista de formulários (RQs) e modo rápido (`src/page_formularios.js`):** cada cartão mostra “N assinado(s)” + “N registro(s)
  vinculado(s)” (total real do agregador, com destaque para os que vêm de outros módulos); o **modo rápido em lote** (RQ-022) mostra
  o histórico vinculado (total + 5 mais recentes, incluindo QR) e o **1 toque** (RQ-033) conta os registros reais de hoje.
- **PDF do documento (`documentPDF` em `src/domain.js`):** nova seção **“Registros vinculados”** antes da aprovação, com a contagem,
  assinaturas, aviso de baixadas e tabela paginada (Data, Origem, Registro/tipo, Equipamento/local, Resultado, Responsável,
  Assinatura). Assim a cópia impressa/PDF da RQ-022 lista a limpeza real das máquinas.
- **Estado real (snapshot de 30/12/2026, `form_submissions: []`):** RQ-022 = **22 registros** (19 logs de limpeza — 18 via QR +
  1 manual assinado — e 3 execuções de rotina concluídas), RQ-021 = 16, RQ-025 = 4 (3 corretivas via QR + 1 rotina), RQ-038 = 72
  (35 NCs + 35 CAPAs baixadas + 2 rotinas), RQ-042 = 36 (35 NCs baixadas + 1 rotina), RQ-012 = 2 cópias controladas; RQ-033 = 0 e
  RQ-005 = 0. POP-008 reúne as 19 execuções de sua rotina; MAN-001 reúne 1 ciência assinada + 1 rotina.
- **Testes:** novo `scripts/test_rq_records.mjs` (10 blocos) cobre agregação e ordenação, dedupe submissão/log/rotina, execuções não
  registradas, RQ-022/021/025/033/038/042/012/005/026/045/auditorias/FMEA/POP-008, NCs/CAPAs baixadas como histórico, PDF e UI/build/docs.
- **Versão:** `src/ui.js`/`src/app.js` passam a **v2.6.9**; `index.html` e `SGQ-Moderat.html` idênticos.

## 3.26) ✅ Conformidade RDC 665 honesta: baseline de out/2023 é histórico, situação atual nasce Pendente e só vale o que foi reavaliado com evidência (v2.7.0)

Correção do problema: a tela de **Conformidade RDC 665** apresentava o checklist de auditoria de **outubro/2023**
como se fosse a situação atual — todo item nascia com o status do baseline (126 C · 7 NC · 1 OBS · 12 NA),
o card "% Conformidade atual" mostrava **94,0%** e as 7 NCs + 1 OBS do baseline viravam 8 planos de ação
automáticos (`source: 'seed'`, abertos por "Sistema"). Isso sugeria conformidade comprovada sem nenhuma
evidência registrada no SGQ.

- **Domínio (`src/rdc665.js`):**
  - `initialCurrent()` nasce `status: 'Pendente'`, com responsável, plano, tratamento, evidência de eficácia,
    evidência e observação vazios, `due_date: null` e `last_evaluation: null`; o seed/backfill nunca copia o
    status do baseline para a situação atual.
  - `RDC_DEMAND_STATUSES = ['NC', 'OBS']`: só NC/OBS atuais exigem responsável e plano de ação (em
    `saveRequirement`, `_applyEvaluation` e `createEvaluation`, **sem fallback** para sugestões do seed);
    `Pendente` e `Em análise` não exigem plano e não geram plano. O help de `Pendente` e as mensagens de erro
    citam apenas NC/OBS.
  - Planos atuais (`rdc_actions`) só existem para itens com status **atual** NC/OBS (`ensureActionFor` /
    `makeAction`: `source: 'requisito'`, `origin` = status atual, `occurrence` vazia, ator e data reais); o
    baseline não cria planos. `actionRows` não cai mais na ocorrência/origem do baseline.
  - **Migração idempotente da reanálise** em `ensure()`: itens legados cuja situação atual era só uma cópia
    do baseline (`current.status === baseline.status`, sem `last_evaluation`, sem evidência/observação/
    eficácia/prazo, histórico só com `type: 'baseline'`) passam a `Pendente` com campos atuais limpos,
    recebem histórico `type: 'reanalise'` com a nota *"Reanálise 30/12/2026: situação atual não comprovada
    pelos registros do SGQ; resultado de out/2023 mantido apenas como baseline histórico"* e têm removidos os
    planos `source: 'seed'` / `opened_by_name: 'Sistema'`. A marca `meta.rdc665.reanalysis_version`
    (`2026-12-30.1`), `reanalysis_at` e `reanalysis_items` tornam a migração idempotente; itens com edição
    real, avaliação, evidência, observação ou histórico não-baseline nunca são tocados, e um item NC/OBS
    atual remanescente ganha plano `source: 'requisito'` com o ator real.
  - `stats()` mantém `pct = null` com `evaluated = 0`; `pending` = Pendente + Em análise; o baseline continua
    intacto (126 C · 7 NC · 1 OBS · 12 NA · 94,0%).
  - CSV/PDF: colunas e textos deixam explícito o baseline **histórico** vs. a situação atual; o PDF avisa
    "Situação atual ainda NÃO AVALIADA" quando for o caso, lista "Planos de ação atuais — NC / OBS" (ou diz
    que não há) e a legenda explica que o baseline não representa a situação atual.
- **UI (`src/page_conformidade_rdc.js`, `src/style.css`):**
  - Card **"% Conformidade atual"** mostra **"Não avaliada"** quando `evaluated = 0`, com subtítulo
    *"0 de 146 reavaliados · baseline out/2023 (histórico): 94,0% — não é conformidade atual"*; com itens
    avaliados, mostra o % apenas dos avaliados (C/(C+NC+OBS)) e o baseline ao lado como histórico. Alerta
    "Situação atual ainda não avaliada" com os 146 itens Pendentes. Capítulos mostram `—` sem itens
    avaliados, C/NC/OBS/NA atuais, pendentes e o % do baseline histórico no subtítulo. Cabeçalho e subtítulo
    da página: *"Situação atual considera somente itens avaliados com evidência; o baseline de out/2023 é
    histórico."*
  - Cards de Conformes/Não conformes/Observações/Não aplicáveis mudam de tom apenas com a situação atual
    (0 C não fica verde); filtros, rótulos e modal *Nova avaliação* dizem "obrigatório para NC / OBS" e
    "Somente NC / OBS atuais (com plano)"; filtro `demand` usa só NC/OBS. `rdcDetailHtml` mostra o badge
    "situação atual diferente do baseline" (ou "igual ao baseline histórico") e "não reavaliado na situação
    atual"; a linha do item Pendente mostra "somente baseline 2023".
  - **Cobertura por documento ≠ conformidade:** `rdcDocCoverageBadge` (usado em Documentos e Lista Mestra)
    mostra "RDC 665: N requisito(s) vinculado(s)" + estado de avaliação separado ("pendente de
    reavaliação" sem itens avaliados; "RDC 665 avaliação atual: C · NC · OBS" depois), sem badge verde nem
    percentual. A aba *Cobertura por documento* troca a coluna "% Conformidade" por "Avaliação atual"
    (barra só com itens avaliados) e explica que vínculo documental não é conformidade.
  - **Painel "Diagnóstico de registros do SGQ"** no topo da aba Checklist: `rdcDiagnostics`/`rdcDiagHtml`
    contam `form_submissions` preenchidas, POP/MAN ativos, avaliações internas, auditorias, treinamentos
    (+ ciências assinadas), NCs/CAPAs válidas (não anuladas) vs. anuladas, fornecedores/avaliações, riscos,
    revisões gerenciais, lotes de produção, inspeções de recebimento, rotinas concluídas e **rotinas
    concluídas sem formulário/evidência** (`done` sem `form_submission_id` e sem `evidence_attachment_id`),
    com o aviso fixo **"Nenhum item foi declarado conforme automaticamente; a avaliação é do RT/auditor."**
  - Aba *Planos de ação*: estado vazio honesto (as 7 NCs + 1 OBS do baseline são histórico e não foram
    transformadas automaticamente em planos); removida a frase antiga.
- **Assistente IA (`src/assistant_context.js`, `src/assistant_ai.js`):** `totals.rdc665` expõe a situação
  atual (C=0, NC=0, OBS=0, NA=0, Pendente=146, `pct: null`, `evaluated: 0`, `pending_items`), o baseline
  histórico intacto com `baseline_historical: true` e `reanalysis_version`, `actions_total: 0`,
  `evaluations: 0`, `percent_rule` atualizada e cobertura documental com `pct: null`; `rdc665_actions` fica
  vazio sem NC/OBS atuais; o highlight de pendências e a busca local mostram "situação atual não avaliada /
  pendente de reavaliação (baseline histórico: 94,0%)" em vez de 94,0% como conformidade; o prompt de
  sistema proíbe apresentar o baseline como conformidade atual.
- **Estado real `moderat` (30/12/2026 20:03 UTC):** backup prévio em temp
  (`prod_before_rdc_reanalysis_1_*.json`), simulação (dry-run) validada e PATCH otimista por `updated_at`
  (`2026-12-30T19:57:23.296+00:00` → `2026-12-30T20:03:12.119+00:00`), com 1 log append-only em
  `audit_logs` (`rdc665-reanalise-2026-12-30-audit`, seq 1081). Conferência pela API: **146 itens
  Pendentes**, `rdc_actions: 0`, `rdc_evaluations: 0`, baseline **126 C / 7 NC / 1 OBS / 12 NA (94,0%)**
  inalterado, `current.evidence` vazio nos 146, histórico de cada item = `baseline` + `reanalise`,
  `meta.rdc665.reanalysis_version = 2026-12-30.1` / `reanalysis_items = 146`; nenhuma outra coleção foi
  alterada (68 documentos, 1 `form_submissions`, 37 rotinas, 859 execuções, 35 NCs e 35 CAPAs, 28
  equipamentos, 53 assinaturas eletrônicas). Diagnóstico real: 22 POP/MAN ativos, 0 auditorias, 0
  treinamentos (7 ciências, 1 assinada), 0 NCs/CAPAs válidas (35+35 anuladas), 0 fornecedores/riscos/
  revisões/lotes/inspeções, 27 rotinas concluídas — todas as 27 sem formulário/evidência.
- **Testes:** `scripts/test_rdc665.mjs` reescrito (20 blocos: seed/`Pendente`, migração legada idempotente e
  proteção de itens editados, validações só NC/OBS, planos atuais, tratamento/efetividade, filtros,
  vínculos, cobertura, `rqTarget`, permissões, avaliações internas, UI honesta, diagnóstico, CSV/PDF,
  Assistente IA, não regressão); `scripts/test_rq_catalog.mjs` ajustado (situação atual Pendente + baseline
  histórico intacto); suíte Node inteira (20 arquivos) verde.
- **Versão:** `src/ui.js`/`src/app.js` passam a **v2.7.0** (`v2.7.0 · ALCOA+` / `v2.7.0 · ambiente`);
  `index.html` e `SGQ-Moderat.html` idênticos.

## 3.12) ☁ Nuvem (Supabase) — sincronização em tempo real multi-dispositivo
O workspace completo (estado JSON do aplicativo de arquivo único) pode ser salvo no **projeto
Supabase da empresa** (tabela `app_state`, RLS): os mesmos dados passam a existir em todos os
dispositivos e sobrevivem à limpeza do navegador. Cada usuário autentica na nuvem com o
**mesmo e-mail/senha** do SGQ (Supabase Auth); `anon` não acessa nada e **DELETE é negado** (RN-003).

**Tempo real (v2.3):** um gatilho em `app_state` grava um evento leve em `app_state_events`
(só workspace, data/hora e autor) e publica na tabela `supabase_realtime`; o app ouve os INSERTs
por **WebSocket** (cliente Realtime próprio, sem CDN) e busca o estado completo pela API REST.
O JSON inteiro não trafega pelo Realtime porque o workspace real passa de 1 MB e o limite de
payload do projeto é 256 KB. Cada gravação local sobe ~0,7 s depois e aparece nos outros
dispositivos em seguida, **sem recarregar a página e sem diálogo de conflito**; um chip
"Atualizar agora" aparece se houver modal aberto ou alguém digitando, e a tela se atualiza
sozinha ao fechar o modal/campo. Na topbar, a pílula **Tempo real** fica verde quando conectada,
âmbar enquanto conecta e vermelha se reconecta. Em Configurações › ☁ Nuvem há o status detalhado.
Se o WebSocket cair, o app reconecta sozinho com backoff e reassina; sem Realtime (rede
bloqueada) continua sincronizando por REST ao voltar o foco, ao reconectar a rede e ao abrir a
tela, e há o botão manual "Sincronizar agora".

**Sem conflito (merge automático):** antes do PATCH o app confere o `updated_at` remoto; se
outro dispositivo gravou (inclusive numa corrida entre a checagem e o PATCH), busca o estado
remoto, faz **merge de 3 vias** sobre a última versão sincronizada (base guardada em memória
e no IndexedDB) e reenvia o resultado com a trava da versão remota. O que só um lado mudou é
mantido; listas com `id` (documentos, rotinas, usuários, trilha etc.) são unidas por `id`;
se os dois lados mudaram o mesmo campo, a versão da nuvem prevalece; a chave de API de IA
local nunca é enviada nem sobrescrita. O `bootstrap` pós-login também mescla sozinho (sem
perguntar "Restaurar da nuvem / Manter minha versão"); o botão "Restaurar da nuvem" continua
disponível como ação manual com confirmação.

**Instalação (uma vez por projeto):**
1. Banco novo: execute `sql/setup-supabase.sql` no SQL Editor do Supabase; banco já existente:
   execute `migrations/005_realtime_sync.sql` (cria `app_state_events`, gatilho e publicação);
2. Provisione os usuários (mesmo e-mail/senha): botão "Provisionar usuários" em
   Configurações › ☁ Nuvem (com a chave secreta de administrador, opcional e só no navegador do RT)
   ou em Authentication › Users;
3. O app já vem com o URL do projeto e a chave pública (publishable) padrão em
   `src/supabase.js`; para usar outro projeto, informe URL e chave em Configurações › ☁ Nuvem.
   A chave **secreta** nunca é embutida no app: fica apenas no servidor ou, opcionalmente, no
   navegador do RT para provisionar usuários.

**Comportamento:** ao entrar, o app conecta à nuvem e sincroniza; dispositivo novo **restaura
automaticamente** os dados; cada alteração salva sobe para a nuvem (atraso curto) e os demais
dispositivos recebem pelo Realtime; alterações concorrentes ou offline são **combinadas
automaticamente**; logout encerra o socket, a sessão da nuvem e limpa a base local do merge.
Sem conexão, o app continua 100% funcional offline (IndexedDB) e sincroniza quando voltar.
**Limitações:** anexos (PDF/fotos) continuam locais por dispositivo (sincronize via backup
exportar/restaurar); sincronização é do workspace completo, não registro a registro — para o
modelo multiusuário completo (46 tabelas, RLS por linha), use o pacote de produção
(Next.js + migrations). A exclusão lógica é preservada por união por `id`; apagar um registro
fisicamente não faz parte do app.
**Testes:** `node scripts/test_realtime.mjs` — 14 verificações com WebSocket e REST simulados
(conexão/URL/assinatura, evento remoto adota e redesenha sem eco, eco do próprio PATCH ignorado,
merge no push concorrente, corrida no PATCH com nova tentativa, bootstrap offline mesclando,
evento com alteração local pendente, reconexão com backoff, logout encerra socket e base,
merge de 3 vias, fallback REST, push durante pull aguarda a mescla, reconexão imediata ao voltar
a rede, SQL da migração) — 14/14. `node scripts/test_cloud.mjs` —
10 verificações unitárias (configuração padrão, cabeçalhos do PATCH, chamada administrativa,
teste de conexão, primeiro envio, restauração religando sessão, `api_key` nunca enviada,
IA SGQ) — 10/10. `python3 scripts/test_supabase.py` — 12 verificações E2E com servidor
simulado — 12/12. Validado também contra o Supabase real: RLS (anon sem acesso; authenticated
sem escrita direta em `app_state_events`), gatilho/publicação, evento recebido por WebSocket e
teste E2E no navegador com dois dispositivos (26/26: A altera → B recebe em ~1,9 s sem recarregar
nem diálogo; B offline edita, A edita, B volta e o app mescla sozinho; `api_key` local preservada).

## 3.11) Mobile corrigido e auditado (393px e 320px)
- **Zero de rolagem lateral** em todas as telas (a página inteira rolava de lado no celular por causa
  da trilha `1fr` do grid; agora `minmax(0,1fr)` + `min-width:0` — tabelas largas rolam dentro do
  próprio card).
- **Modal em folha inferior** com botões sempre visíveis e corpo rolável; **primeira coluna fixa** ao
  rolar tabelas largas (ex.: TAG do equipamento na matriz).
- **Alvos de toque ≥ 40px** e **campos com 16px** (sem zoom automático do iOS ao focar).
- Calendário da agenda cabe na tela; área segura do notch respeitada.
- Auditoria automatizada reutilizável: `python3 scripts/test_mobile.py` (108 verificações —
  overflow, cards, alvos, fontes, modal, rota QR e console) em Pixel 393px e iPhone SE 320px.
- **Impressão limpa** (Ctrl+P oculta menus e imprime só o conteúdo).
- Falhas de gravação local são avisadas na tela (nunca silenciosas).

## 4) Regras de negócio implementadas (RN-001 a RN-013)

RN-001 campos obrigatórios por tipo · RN-002 uma revisão vigente (índice único no banco) ·
RN-003 sem exclusão física (DELETE revogado + gatilhos; na fila de ingestão, excluir = cancelamento lógico `cancelled` com auditoria — ver 3.13) · RN-004 geração de rotinas só para o futuro ·
RN-005 recalculo por plano de manutenção · RN-006 alerta de faixa + interdição + NC · RN-007 bloqueio
pós-assinatura + retificação · RN-008 liberação de lote assinada · RN-009 reavaliação de fornecedor ·
RN-010 trilha de integração · RN-011 eficácia obrigatória no encerramento de CAPA ·
RN-012 escalonamento imediato de reclamação grave · RN-013 auditor não audita o próprio setor.
A **regra de prazo Notivisa fica sem número** até a empresa configurar (`NOTIVISA_RULE_DAYS`).

## 5) Limitações conhecidas (transparentes)

- Provedores de IA externos **não foram testados com chaves reais** (não havia credenciais).
- OCR/pdf.js dependem de CDN (internet). PDF digital é lido offline por parser próprio.
- Canal de e-mail é **simulado** (`email_outbox`); o envio SMTP/Resend é um worker a criar no backend.
- PWA instalável/cache offline com fila não existem no arquivo único (Service Worker exige arquivo próprio);
  em produção, adicionar `manifest` + `sw.js`.
- PDF/ZIP são gerados por código próprio (Helvetica/WinAnsi, ZIP sem compressão).
- Demonstração é local (um navegador); multiusuário, criptografia em repouso e NTP vêm do Supabase em produção.
- A integração com o ERP SGC Litos é por planilha CSV/XLSX (sem API).
- Na rodada v2.5.0 (Conformidade RDC 665) a suíte Node foi executada integralmente, mas os testes
  Python (Playwright/PostgreSQL) não rodaram neste ambiente (sem Python); os fluxos novos de UI foram
  verificados com jsdom sobre o build e o snapshot real da nuvem.
- Na rodada v2.6.0 (volumes/QR/rastreabilidade + responsividade global) a suíte Node inteira foi
  executada (10 arquivos, todos verdes), o fluxo de volumes foi coberto por teste de domínio (16 blocos)
  e por smoke jsdom sobre o build, e a responsividade foi auditada em Chrome real com harness de iframe
  em 17 larguras (320–1440 px). Os testes Python (Playwright/PostgreSQL) seguem sem execução neste
  ambiente; o leitor de QR pela câmera depende de permissão do navegador e não foi exercitado sem
  câmera física (o parsing de token/URL/payload offline foi testado no domínio).
- Na rodada v2.6.1 (execução de rotinas) a suíte Node inteira foi executada (11 arquivos, todos verdes),
  incluindo `scripts/test_rotinas.mjs` (domínio + verificações estáticas) e um smoke jsdom do modal
  “Executar rotina” sobre o build. Os testes Python (Playwright/PostgreSQL) seguem sem execução neste
  ambiente; a assinatura por PIN/senha foi exercitada com o serviço de assinatura simulado no jsdom,
  não com um leitor biométrico ou dispositivo físico.
- Na rodada v2.6.2 (tema escuro, tema claro padrão e guarda de “site para computador”) a suíte Node inteira foi
  executada (12 arquivos, todos verdes, incluindo o novo `scripts/test_theme.mjs`) e a interface foi auditada em
  **Chrome real headless** (390×844 com `colorScheme: 'dark'`, mais 980 e 1280 px simulando site para computador
  com `screen.width = 390`, e desktop 1366 px), com 124 verificações verdes e capturas de tela. Os testes Python
  (Playwright/PostgreSQL) seguem sem execução neste ambiente; **Samsung Internet em aparelho físico não foi
  testado** (não havia dispositivo disponível), nem a leitura de QR por câmera ou a impressão física.
- Na rodada v2.6.3 (Agenda limpa por padrão) a suíte Node inteira foi executada (13 arquivos, todos verdes,
  incluindo o novo `scripts/test_agenda_filtros.mjs`). Os testes Python/Playwright/PostgreSQL seguem sem
  execução neste ambiente; a verificação da Agenda combinou testes de domínio/filtro com verificações
  estáticas da UI e do bundle.
- Na rodada v2.6.4 (página pública de validação via QR Code rolável no celular) a suíte Node inteira foi
  executada (14 arquivos, todos verdes, incluindo o novo `scripts/test_public_qr_scroll.mjs`). A rolagem foi
  conferida ainda em **Chrome real headless** em viewport de celular (390×844), medindo `scrollHeight` e o
  deslocamento da janela até o botão **Validar e registrar**; os testes Python/Playwright/PostgreSQL seguem
  sem execução neste ambiente, e **Samsung Internet em aparelho físico não foi testado**.
- Na rodada v2.6.5 (periodicidade dos planos de equipamento / reparo do MAQ3P4) a suíte Node inteira foi
  executada (15 arquivos, todos verdes, incluindo o novo `scripts/test_equipment_intervals.mjs`). O reparo foi
  conferido em **Chrome real headless** (390×844, fixture local do MAQ3P4): 11/11 verificações (migração, ficha,
  página pública do QR, formulário e salvamento). O estado real da nuvem foi inspecionado por API administrativa
  (sem expor segredos), com backup antes do reparo dos três planos do `MAQ3P4` e da atualização da função SQL
  pública; os testes Python/Playwright/PostgreSQL seguem sem execução neste ambiente.
- Na rodada v2.7.0 (Conformidade RDC 665 honesta — baseline histórico, situação atual Pendente, reanálise idempotente e painel de diagnóstico) a suíte Node inteira foi executada (20 arquivos, 248 blocos, todos verdes, incluindo `test_rdc665.mjs` reescrito com 20 blocos e `test_rq_catalog.mjs` ajustado). O estado real `moderat` foi migrado por script com backup prévio em temp, dry-run, PATCH otimista por `updated_at` e conferência pela API administrativa; os testes Python/Playwright/PostgreSQL seguem sem execução neste ambiente e a tela do checklist não foi aberta em navegador nesta rodada (verificação por helpers de HTML sem DOM + suíte estática).
- Na rodada v2.6.9 (registros vinculados nas RQs/documentos — aba “Registros”, contadores e PDF) a suíte Node inteira foi
  executada (20 arquivos, todos verdes, incluindo o novo `scripts/test_rq_records.mjs` com 10 blocos). O agregador foi
  conferido contra o snapshot real da nuvem e a tela/PDF em Chrome real headless; os testes Python/Playwright/PostgreSQL
  seguem sem execução neste ambiente.
- Na rodada v2.6.8 (Meu Dia sem números fantasmas + baixa lógica de NC/CAPA automáticas) a suíte Node inteira foi
  executada (19 arquivos, todos verdes, incluindo o novo `scripts/test_meudia_consistencia.mjs` com 9 blocos). O estado
  real foi conferido pela API administrativa e as 35 NCs + 35 CAPAs automáticas de equipamentos inativados receberam
  baixa lógica com trilha de auditoria; os testes Python/Playwright/PostgreSQL seguem sem execução neste ambiente.
- Na rodada v2.6.7 (correção do rótulo da RQ-038) a suíte Node inteira foi executada (17 arquivos, todos verdes,
  incluindo `scripts/test_rq_catalog.mjs` com 9 blocos). A correção no estado real foi aplicada por script com backup
  prévio e PATCH otimista, e conferida pela API administrativa; os testes Python/Playwright/PostgreSQL seguem sem
  execução neste ambiente.
- Na rodada v2.6.6 (catálogo RQ com 45 registros) a suíte Node inteira foi executada (17 arquivos, todos verdes,
  incluindo o novo `scripts/test_rq_catalog.mjs`). A carga no workspace real `moderat` foi feita por script com backup
  prévio e PATCH otimista, e verificada por leitura da API administrativa (documentos, versões, formulários, vínculos,
  referências, baseline RDC e contagens preservadas); os testes Python/Playwright/PostgreSQL seguem sem execução neste
  ambiente.

Todas as suposições e como mudar cada uma: [`ASSUMPTIONS.md`](ASSUMPTIONS.md).
Evidências de aceite: [`tests/plano-testes.md`](tests/plano-testes.md).
