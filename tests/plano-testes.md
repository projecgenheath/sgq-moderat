# Plano de Testes — SGQ Moderat (CT-001 a CT-018 e requisitos funcionais)

Casos de aceite da **Seção 13** do PRD, mapeados para a implementação e para as
evidências automatizadas. Executados em Chromium headless (Playwright) sobre o
build `SGQ-Moderat.html`, em 29/12/2026 — resultado: **smoke 76/76, fluxos 43/43,
pré-visualização 8/8, mobile 108/108, nuvem 12/12, extração local OK, banco de dados 27/27,
contrato Zod OK** (0 falhas).

## Nuvem (Supabase) — persistência multi-dispositivo (12/12)

Servidor simulado do REST/Auth do Supabase em localhost + dois "dispositivos" (contextos de
navegador independentes): configuração por dispositivo e teste de tabela → autenticação do
usuário ao entrar → **primeiro envio** do workspace (7 usuários, 10 equipamentos, 5 documentos) →
sincronização **automática** de alteração local (debounce) → **restauração automática** em
dispositivo novo (incluindo a edição feita no outro) → logout encerra a sessão da nuvem.
A trava otimista por `updated_at` e a corrida entre dispositivos são exercitadas pelo mock
(PATCH com filtro `updated_at=eq.` retorna vazio ⇒ busca, merge e nova tentativa, sem diálogo).

## Sincronização em tempo real (v2.3) — `node scripts/test_realtime.mjs` (14/14, WebSocket e REST simulados)

| Caso | O que verifica |
|------|----------------|
| Conexão Realtime | URL `wss://…/realtime/v1/websocket?apikey=…&vsn=1.0.0`, `phx_join` com `postgres_changes` INSERT em `app_state_events` filtrado por `workspace=eq.moderat`, token da sessão e status conectando → conectado |
| Evento de outro dispositivo | INSERT remoto → busca REST do estado completo → adota, redesenha a tela, mostra "Atualizado em tempo real" e **não** gera PATCH de eco |
| Eco do próprio envio | Evento com timestamp próprio ou igual ao `base_ts` é ignorado, sem busca nem redesenho |
| Push concorrente | Nuvem alterada antes do PATCH → merge de 3 vias, mantém edição local e remota, envia uma vez com a trava da versão remota, sem `confirmDlg` |
| Corrida no PATCH | Trava retorna vazio → pull, merge, segunda tentativa; nenhum dado dos dois lados é perdido |
| Bootstrap offline | Edições locais offline + alterações da nuvem são combinadas e reenviadas automaticamente, sem diálogo |
| Alteração local pendente + evento | Merge preserva o que foi digitado localmente e o que chegou da nuvem; envia o combinado após o debounce |
| Reconexão | Queda do WebSocket muda status, abre nova conexão com backoff e reassina |
| Logout | `signOutLocal` fecha o socket, impede reconexão, limpa sessão/sync e a base local (`kv:cloud_base`); busca em andamento é invalidada |
| Merge de 3 vias | Listas com `id` unidas; conflito no mesmo campo mantém a nuvem; `settings.ai.api_key` local preservada; sem base, registros novos locais são acrescentados |
| Fallback REST | `pullIfNewer(true)` adota novidades e não pede confirmação; chamada repetida só confere o timestamp |
| Push durante pull | Um envio que chega enquanto o pull/merge está em andamento não sobrescreve nem perde a edição local; a mescla termina e o estado combinado é reenviado |
| Reconexão imediata | `realtimeReconnectNow` (chamado ao voltar a rede/foco) cancela o backoff, reabre o WebSocket na hora e o timer antigo não cria conexão duplicada |
| Migração 005 | SQL contém `app_state_events`, RLS, gatilho `after insert or update`, grant SELECT a `authenticated` e publicação Realtime idempotente |

**Validado no Supabase real (29/12/2026):** migração aplicada via Management API; conferido
`app_state_events` na publicação `supabase_realtime`, gatilho `app_state_touch_event`, política
SELECT apenas para `authenticated` e ausência de escrita direta para `authenticated`/`anon`.
Sonda com usuário Auth temporário e workspace `moderat-rt-probe`: `phx_join` aceito, INSERT via
REST disparou o gatilho e o evento chegou pelo WebSocket em ~30 ms; cliente sem token não
recebeu evento. Usuário e linhas temporárias removidos ao final; workspace `moderat` intacto.

**E2E no navegador com dois dispositivos reais (Chrome + Playwright, Supabase real, 26/26):**
build de produção servido em HTML temporário com workspace e usuário Auth temporários (o
workspace `moderat` não foi alterado; tudo removido no final). Dois contextos de navegador
independentes (A e B): A conectou o Realtime (pílula verde "Tempo real") e enviou o estado
inicial; B restaurou automaticamente sem diálogo; A alterou um equipamento e **B recebeu em
~1,9 s** (incluindo o debounce de 0,7 s), com a tela aberta atualizada **sem recarregar** e sem
modal; Configurações › Nuvem mostrou "Tempo real: conectado"; B ficou offline (pílula vermelha
e status offline), editou o equipamento OV.002 sem conseguir enviar; A editou OV.003 e enviou;
ao voltar a rede, B reconectou na hora, mesclou as duas edições e reenviou em ~1,8 s, e A recebeu
o estado combinado em tempo real; `settings.ai.api_key` local não apareceu em `app_state` e
foi preservada em A após as sincronizações; sem erros relevantes de console/página.

## Mobile (celular) — auditoria automatizada

`python3 scripts/test_mobile.py` roda as telas principais em emulação de toque em duas larguras
(**393px** — Pixel — e **320px** — iPhone SE) e verifica em cada tela: **overflow horizontal zero**
(nenhuma tela rola de lado), nenhum card mais largo que a tela, **alvos de toque ≥ 32px**,
**campos com fonte ≥ 16px** (o iOS não dá zoom automático ao focar), **modal cabe na tela com corpo
rolável** e a **rota QR** (ficha rápida pelo celular) renderiza sem erros. Resultado: **108/108**.

Correções que o audit mobile revelou (todas em `style.css`):
- `#app{grid-template-columns:minmax(0,1fr)}` no mobile — a trilha `1fr` tinha mínimo automático
  (= largura mínima das tabelas) e fazia **a página inteira rolar de lado** (448–490px numa tela de
  393px). Era o defeito principal relatado no celular.
- `min-width:0` nos itens de grid/flex (`.grid2>*`, `.split>*`, `.row>*`, cards, `#searchbox`) —
  tabelas largas agora rolam **dentro** do próprio card (`.tbl-wrap`), nunca empurram o layout.
- Calendário da agenda: `repeat(7,minmax(0,1fr))` (eventos com texto sem quebra expandiam as colunas).
- Modal em **folha inferior** no mobile, corpo rolável e botões de ação sempre visíveis (o modal
  nunca ultrapassa a tela).
- Primeira coluna das tabelas **fixa ao rolar lateralmente** (TAG do equipamento sempre visível na
  matriz).
- Alvos de toque ampliados (botões ≥ 40px, células da matriz, checkboxes/radios 22px, links em
  tabelas ≥ 36px) e campos com 16px no mobile.
- Área segura (notch/barra de gestos): `env(safe-area-inset-bottom)` na barra inferior e no rodapé.

## Como executar

```bash
# 1) Extrator local (Node): amostras .docx/.xlsx → código, título, revisão
node scripts/test_local.mjs

# 1b) Exclusão lógica da fila de ingestão (Node): cancelar, auditoria, duplicidade, aprovação bloqueada
node scripts/test_ingest_cancel.mjs

# 2) Fumaça E2E (rotas, ingestão, diff, RBAC, equipamentos, RQs, FEFO, dossiê)
python3 scripts/test_smoke.py

# 3) Fluxos complementares (PDF digital, OCR, reprocesso, LGPD, CAPA, NC, auditoria, mudança, Revisão Gerencial, backup)
python3 scripts/test_flows.py

# 4) Banco de dados real (PostgreSQL embutido temporário): migrations, RLS, trilha, append-only
python3 scripts/test_sql.py

# 5) Contrato Zod contra saídas reais do extrator
node scripts/test_zod.cjs

# 6) Pré-visualização com armazenamento bloqueado (iframe/preview de apps)
python3 scripts/test_preview.py

# 7) Auditoria mobile (emulação de toque em 393px e 320px: overflow, alvos, fontes, modal, QR)
python3 scripts/test_mobile.py

# 8) Nuvem (Supabase) com servidor simulado: configuração, autenticação, envio, restauração
python3 scripts/test_supabase.py

# 9) Tempo real + merge de 3 vias (Node, WebSocket/REST simulados, sem rede)
node scripts/test_realtime.mjs

# 10) v2.6.0 — Recebimento de matéria-prima por volumes/QR, aprovação, FEFO, estorno e rastreabilidade (Node, 16 blocos)
node scripts/test_material_flow.mjs

# 11) v2.6.0 — Responsividade global (CSS/UI/build), drawer, alvos ≥44px, regressões loadDemo/NC sem CAPA (Node, estático)
node scripts/test_responsive.mjs

# 12) v2.6.1 — Execução de rotinas: resultado, evidência opcional (Sim/Não), motivo obrigatório, assinatura, histórico e RQ associado (Node + estático)
node scripts/test_rotinas.mjs

# 13) v2.6.2 — Tema claro padrão/escuro persistente, contraste ≥4,5:1, exceções papel branco, guarda de viewport (site para computador) e build (Node, estático)
node scripts/test_theme.mjs
```

## CT-001 — Upload de POP .docx (POP-010) → rascunho com confiança e âncoras; nada ativa sem o RT
- **Implementação:** `ingestion.js` (runJob: validação → extração → ancoragem → IA → validação/confiança → `ready_review`), `page_ingestao.js` (revisão).
- **Evidência:** `test_smoke.py` "CT-001 upload POP novo — status ready_review, diff false, code POP-008"; "CT-005 revisão concluída — 0 pendentes"; ativação só ocorre após assinatura do RT (`activateJob` exige `signature`).
- **Resultado:** PASS.

## CT-002 — RQ em .docx e .xlsx (RQ-022) → FormTemplate JSON válido, orientação, modo rápido
- **Implementação:** `parsers.js` (docx/xlsx XML), `ai.js` LocalExtractor (campos a partir da legenda/grade), `page_formularios.js` renderizador.
- **Evidência:** `test_flows.py` "CT-002 RQ .xlsx extraído (modo diff, campos de grade)", "9 campos", "ativação R02→R03 e template único ativo"; `test_local.mjs` RQ-022 (grid batch, landscape); `test_smoke.py` "CT-011 lote em RQ-022" e "1 toque em RQ-033".
- **Resultado:** PASS.

## CT-003 — PDF escaneado / foto (OCR) → itens de baixa legibilidade em confiança baixa exigindo conferência
- **Implementação:** `parsers.js` (detecta ausência de texto → `ocrPdf`/`ocrImage` com Tesseract.js, `quality_score`, `low_pages`), `ingestion.js` (confiança reduzida por OCR e marcação `checked` obrigatória).
- **Evidência:** `test_flows.py` "CT-003 PDF digital com texto (sem OCR)" e "CT-003 foto de POP → OCR → documento reconhecido — qualidade 0,94"; `approve_all()` só aprova após marcar conferência (`[data-check]`) quando exigida.
- **Resultado:** PASS (OCR depende de CDN — internet).

## CT-004 — Revisão lado a lado, edição inline, rejeição parcial e assinatura em transação única
- **Implementação:** `page_ingestao.js` (evidência destacada por item, aprovar/editar/rejeitar, "aprovar alta confiança"), `ingestion.js activateJob` (`DB.tx` com rollback: sem pendências, sem baixa sem conferência), `core.js requestSignature`.
- **Evidência:** `test_smoke.py` "CT-005 ativação R04 (R03 obsoleta + ciências)", "revisão concluída — 0 pendentes"; `test_flows.py` "CT-007 reprocessar preserva versões".
- **Resultado:** PASS.

## CT-005 — Nova revisão (R04 sobre R03) → modo Diff; R03 obsoleta; histórico intacto; nova ciência
- **Implementação:** `ingestion.js buildExtractedItems` (diff added/modified/removed via `matchPair`), `activateJob` (RN-002, cópias controladas → `collect`, `training_acknowledgments` pendentes).
- **Evidência:** `test_smoke.py` "CT-005 upload R04 → diff {26 itens, 16 added, 1 modified}", "R03:obsolete / R04:active / 23 ciências".
- **Resultado:** PASS.

## CT-006 — Referência cruzada não resolvida e resolução posterior
- **Implementação:** `unresolved_references` em `activateJob`; resolução automática ao ativar o documento citado; `activeTemplateFor` vincula formulários a rotinas.
- **Evidência:** `test_smoke.py` "CT-006 referências pendentes criadas — RQ-021←POP-008, RQ-025←POP-010" e "resolução automática — 1 resolvida".
- **Resultado:** PASS.

## CT-007 — Reprocessamento e falha segura (arquivo protegido/inválido, erro de API)
- **Implementação:** `validateUpload` (MIME real por bytes mágicos, duplicidade por hash, PDF criptografado recusado), `AIProviderAdapter` (3 tentativas, mensagem em português, nada ativado), `reprocessJob` (nova `job_version`, histórico preservado).
- **Evidência:** `test_smoke.py` "CT-007 arquivo corrompido rejeitado", "Etapa1 duplicidade (hash) bloqueada"; `test_flows.py` "CT-007 reprocessar → nova versão de job (1→2)", "CT-008 provedor sem declaração é bloqueado".
- **Resultado:** PASS.

## CT-008 — LGPD: CPF/telefone mascarados antes do provedor; auditoria registra modelo, hash e tokens
- **Implementação:** `ai.js maskPII` (CPF, telefone, e-mail, nome após "Paciente/Cliente/Responsável", RG), `audit('ai_call', {provider, model, hash, tokens, masked})`.
- **Evidência:** `test_flows.py` "CT-008 mascaramento LGPD antes do provedor", "5.8 auditoria de uso de IA registra provedor/modelo/hash/tokens".
- **Resultado:** PASS.

## CT-009 — 1 linha por máquina; manutenções independentes; histórico imutável
- **Implementação:** `equipment_maintenance_plans` (um plano por tipo, RN-005 recalcula só o plano executado), `equipment_maintenance_logs` append-only, matriz em `page_equip.js`.
- **Evidência:** `test_smoke.py` "CT-009 planos independentes intactos" (OV.001: limpeza diária alterada, óleo anual e preventiva sem mudança); `test_sql.py` "assinaturas/manutenção append-only".
- **Resultado:** PASS.

## CT-010 — MOD.001 a 220 °C → alerta vermelho imediato; interdição e NC oferecidas
- **Evidência:** `test_smoke.py` "CT-010 alerta térmico 220 °C — faixa 197 a 214 °C" e "interdição + NC automática — Interditado|1".
- **Resultado:** PASS.

## CT-011 — QR no celular, lote em RQ-022 e 1 toque em RQ-033 exigem PIN de 6 dígitos
- **Implementação:** `page_equip.js` (etiquetas QR, leitura com `BarcodeDetector` + entrada manual), `page_formularios.js` (`batch_grid`, `single_tap`), teclado de PIN em `core.js`.
- **Evidência:** `test_flows.py` "CT-011 PIN 6 dígitos (operador) lança lote", "RF-030 ciência assinada com PIN", "PIN incorreto é recusado e registrado"; `test_smoke.py` "1 toque pós-venda — 15 registros".
- **Resultado:** PASS.

## CT-012 — Bloqueio pós-assinatura e retificação (ALCOA+)
- **Evidência:** `test_smoke.py` "CT-012 bloqueio + retificação — locked=True, 1 retificação" (registro vinculado, original visível, trilha); `test_sql.py` política de update + gatilho `form_submissions_guard`.
- **Resultado:** PASS.

## CT-013 — RBAC: Operador e Auditor recebem 403; nenhuma rota de DELETE físico
- **Evidência:** `test_smoke.py` "CT-013 operador → 403 + trilha", "operador: editar equipamento negado, registrar limpeza permitido", "auditor externo somente leitura", "acesso temporário expirado é recusado"; `test_flows.py` "RBAC Diretoria", "RN-003 nenhuma função de exclusão física"; `test_sql.py` "DELETE físico negado mesmo ao RT", "OPERADOR não insere documento", "GQ não ativa aprovação", "Auditor externo não altera dados".
- **Exclusão lógica da fila de ingestão (extensão 29/12/2026):** `test_ingest_cancel.mjs` — RT exclui envio `ready_review`/`failed`/`queued`/`processing`, job e upload ficam `cancelled` (sem remoção física), trilha `cancel` gravada com motivo, itens extraídos/aprovações/consumo preservados; job `processing` cancelado não volta para `ready_review`/`failed` e tokens gastos continuam em `ai_usage`; excluir versão mais recente cancela todas as versões vivas do envio; versão antiga/substituída pode ser cancelada isoladamente; job `approved` é bloqueado com orientação de nova revisão/obsolescência; perfil sem "A" (GQ/Operador/Auditor) recebe 403; fila ignora cancelados e mostra só a versão mais recente; duplicidade por SHA-256 ignora envios cancelados e permite reenviar o mesmo arquivo; reparo em banco: CHECKs/índice único parcial em `001_schema.sql`/`004_ingest_cancel.sql`.
- **Resultado:** PASS.

## CT-014 — Agenda automática, vencido em vermelho, notificação no "Meu Dia" e por e-mail
- **Evidência:** `test_smoke.py` "CT-014 agenda gerada — 10 rotinas, 232 execuções, 1 atrasada", rotas `agenda?tab=calendario|anual|eventos`; `test_flows.py` "RN-004 ocorrência vinculada ao POP de origem", `email_outbox` com 2 mensagens na escalada (canal simulado — ver ASSUMPTIONS F1).
- **Resultado:** PASS (e-mail: caixa de saída registrada; envio SMTP é worker de produção).

## CT-015 — DHR: importação CSV/XLSX cria lotes; FEFO vencido/desordenado bloqueia
- **Evidência:** `test_smoke.py` "CT-015 pré-visualização válida", "importação de lotes — 4 lotes" (XLSX do ERP); bloqueio FEFO em `domain.js` (ASSUMPTIONS D11).
- **Resultado:** PASS (importação); regra FEFO implementada e visível na tela de entregas.

## CT-016 — NC → CAPA: impedir encerramento sem evidência de eficácia
- **Evidência:** `test_flows.py` "RF-033 verificação agendada (RN-011)", "CT-016 encerramento bloqueado sem evidência", "CAPA encerrada com evidência e assinatura do RT"; `test_sql.py` "CAPA fechada sem evidência é recusada".
- **Resultado:** PASS.

## CT-017 — Reclamação notificável: prazo calculado, alerta fixado no "Meu Dia", RT e Diretoria notificados
- **Evidência:** `test_smoke.py` "CT-017 regra de prazo não configurada → sem número inventado"; `test_flows.py` "CT-017 reclamação grave → prazo pela regra configurada + escalonamento (2 e-mails)", "alerta fixado na tela da reclamação".
- **Resultado:** PASS (o número de dias é configuração da empresa — nunca inventado).

## CT-018 — PDF oficial fiel (A4 retrato/paisagem, assinatura, hash) e Dossiê ZIP em 1 clique
- **Evidência:** `test_smoke.py` "PDF Lista Mestra válido", "CT-018 Dossiê ZIP — 45 arquivos, 7 pastas", "Índice PDF válido"; `test_flows.py` "RF-017 etiquetas QR em PDF", "RF-038 relatório de auditoria (PDF)", "Revisão Gerencial (PDF)"; verificação de parse dos PDFs com pypdf/fitz.
- **Resultado:** PASS.

## Manutenção corretiva sob demanda (por evento)

- Registrável **em qualquer máquina, mesmo sem plano prévio**: o modal de execução sempre oferece
  "Manutenção Corretiva (por evento — com OS)"; ao confirmar, o sistema cria o plano "por evento"
  (sem intervalo, sem próxima data — RN-005 intacto) e grava o registro assinado com nº de OS.
- Disparadores: botão **"🚑 Registrar corretiva"** na ficha do equipamento, ação **"Abrir chamado
  corretivo"** na ficha rápida do QR Code e o modal geral de execução (qualquer célula da matriz).
- A matriz consolidada continua exibindo apenas os tipos **agendados** (corretiva é por evento).
- Evidências: smoke "QR oferece ação", "corretiva sob demanda: plano 'por evento' criado e registro
  assinado com OS (OS-7777)", "modal oferece 'Manutenção Corretiva (por evento)'", "ficha tem botão
  dedicado" e "matriz segue sem coluna de corretiva".

## Certificado de execução obrigatório (preventiva/corretiva → autorização de funcionamento)

Regra confirmada pela empresa (29/12/2026 — ASSUMPTIONS **D19**): *"manutenções preventivas ou
corretivas o certificado é sempre emitido, após a correção feita, isso é obrigatório para autorizar
o equipamento a funcionar."*

| Comportamento | Evidência automatizada (smoke) |
|---------------|---------------------------------|
| Registro de preventiva/corretiva **sem** certificado é recusado (validação antes da assinatura) | "corretiva sem certificado é recusada" |
| O aviso "📋 Certificado de execução obrigatório…" aparece no modal quando o tipo exige | hint dinâmico + `#cert-req` em `page_equip.js` |
| **Reativar equipamento interditado** exige registro de preventiva/corretiva **com** certificado | "reativação bloqueada sem certificado de execução" |
| Registrada a preventiva/corretiva com certificado → o sistema **oferece autorizar o funcionamento** e o equipamento volta a "Ativo" | "corretiva com certificado autoriza o equipamento a funcionar — Ativo\|cert=true\|anexo=true" |
| Certificado fica anexado ao registro e é **aberto/baixado pelo histórico** da ficha | "certificado abrível no histórico" |
| Alteração de status (interdição/reativação) gera trilha de auditoria + notificação | `setEquipmentStatus` em `domain.js` |
| Conjunto de demonstração traz o **Certificado_Preventiva_OV.002.pdf** (PDF real, baixável) na preventiva OS-1230 | `seed.js › loadDemo` |

Outros tipos (limpeza diária/semanal, troca de óleo, calibração, verificação térmica) mantêm o
certificado opcional; a calibração continua exigindo certificado RBC/INMETRO por boa prática
(documentada no registro INS.001 da demonstração).

## Refinamentos verificados (tema escuro, tabelas, gráficos, sessão)

| Refinamento | Evidência |
|-------------|-----------|
| Tema escuro alternável (topo e login), persistente e seguindo a preferência do sistema | smoke "tema escuro: paleta muda", "persiste após recarregar", "volta ao claro" |
| Botões acessíveis (aria-label) e foco visível | smoke "botão de tema acessível", "foco visível definido" |
| Contagem de registros e paginação nas tabelas | smoke "tabelas mostram contagem" |
| Mini-gráficos de tendência (SVG) nos KPIs + gráfico com cores do tema | smoke "5 sparkline(s)", "cores do tema" |
| Aviso de sessão 2 min antes de expirar com botão "Continuar sessão" | flows "aviso de sessão", "sessão estendida (≈30 min)" |
| Falha de gravação local avisada (não silenciosa) | `core.js DB.persist` (toast) |
| Impressão limpa (oculta navegação) | `style.css @media print` |

## Cobertura adicional de requisitos funcionais (além dos CT)

| Requisito | Evidência automatizada |
|-----------|------------------------|
| RF-006/007 assinatura eletrônica com hash | `test_flows.py` "CAPA encerrada com evidência e assinatura do RT — password", `esign.failed` na trilha |
| RF-017 etiquetas QR | `test_flows.py` "RF-017" (3 páginas, 10 equipamentos) |
| RF-028 inspeção de recebimento → NC | `test_flows.py` "RF-028 — Reprovado\|nc\|Alta" |
| RF-030 ciência de documento | `test_flows.py` "RF-030" |
| RF-032/033 NC e CAPA | `test_flows.py` "NC-001/2026", "verificação agendada" |
| RF-034 controle de mudança RT + Diretoria | `test_flows.py` "1ª aprovação — pending", "approved\|2\|DIRETORIA+RT" |
| RF-038/039 auditoria → NCs e relatório assinado | `test_flows.py` "Auditoria:NC-003/2026", "relatório assinado" |
| RF-040 FMEA (RPN) | `test_flows.py` "[[84,28],[36,12]]" |
| RF-041 métricas automáticas | `test_flows.py` "5 métricas recalculadas" |
| RF-043 Revisão Gerencial | `test_flows.py` "compilada automaticamente", "draft\|DIRETORIA", "signed\|DIRETORIA+RT + PDF" |
| RF-047 trilha de auditoria | `test_flows.py` "access.denied, activate, ai_call, esign, esign.failed, export…" |
| RN-002 uma revisão vigente | `test_flows.py` "R03 … obs R02"; `test_sql.py` índice único |
| RN-003 sem exclusão física | `test_flows.py`, `test_sql.py`, `test_ingest_cancel.mjs` (exclusão lógica da fila com auditoria) |
| RN-004 geração só p/ o futuro | `test_flows.py` "RN-004"; `test_smoke.py` "agenda gerada" |
| RN-009 fornecedor abaixo da meta | `test_flows.py` "Reavaliação / Restrição — 56" |
| RNF-007 backup | `test_flows.py` "backup exportado — 880 KB, 98 eventos" |
| CT-046 acesso temporário expirado | `test_smoke.py` |
| Console | `test_smoke.py` e `test_flows.py` "sem erros de console/pageerror" |

## Assistente IA do SGQ (v2.2) — `node scripts/test_assistant.mjs` (20/20, IA simulada)

| Caso | O que verifica | Evidência |
|------|----------------|-----------|
| CT-047 Contexto compacto e RBAC | Contexto com seções permitidas por perfil, totais, usuários sem hash/salt/PIN, chaves de API fora, PII mascarada, tag `</dados_do_workspace>` maliciosa escapada; Operador não vê fornecedores/KPIs/ingestão | `test_assistant.mjs` "contexto compacto respeita permissoes..." |
| CT-048 Pergunta com fontes e links | Resposta validada em JSON, links `#/documentos/:id` e `#/agenda`, contrato do system prompt, `ai_usage` com `feature/kind assistant_chat` e tokens somados; chat não conta em `monthlyUsage().docs` | "pergunta com links e fontes..." |
| CT-049 Editar POP ativo → nova revisão | Proposta mostra diff antes/depois e diff textual; confirmar cria R03 `draft` (`origin: 'assistant'`, `based_on_version_id`), mantém `current_version_id` em R02, R02 intacta, rotinas antigas ativas até a assinatura, auditoria `create document_versions` + `update documents`; reaplicar a mesma proposta é bloqueado (409) | "editar POP ativo cria nova revisao R03..." |
| CT-050 Rascunho pendente / rascunho direto | Com rascunho pendente, nova edição altera o mesmo rascunho (não cria R04); documento em rascunho é editado direto com auditoria | "ja existindo rascunho pendente..." e "rascunho sem versao vigente..." |
| CT-051 Ativação assinada pelo RT | `activateRevision` chama `requestSignature` (crítica, `sign_doc`), R03 vira ativa com assinatura, R02 vira `obsolete` preservada; rotinas antigas desativadas; ocorrência futura antiga `skipped` e passada `done` preservada; 2 rotinas novas com ocorrências futuras; obrigação antiga desativada e nova criada; plano de limpeza semanal em OV.001; KPI atualizado; ciência pendente da nova revisão; referência RQ-010 resolvida; auditoria `approve` | "RT aprova e assina a nova revisao..." |
| CT-052 Criar rotina | Valida periodicidade (lista `FREQ_LABEL`), deriva formulário ativo do RQ-010, gera ~13 ocorrências semanais futuras, audita `create routines`; data no passado recusada com RN-004; periodicidade inválida recusada | "criar rotina valida campos..." |
| CT-053 Editar/desativar/reativar rotina manual | Alterar intervalo recalcula futuras (antigas `skipped`), audita; desativar ignora futuras e preserva histórico; reativar restaura as ocorrências ignoradas por essa desativação; rotina vinculada a POP é recusada | "editar e desativar rotina manual..." |
| CT-054 Obrigação sob demanda | `create_event_trigger` valida evento, vincula template ativo, salva, audita; evento inválido recusado | "criar obrigacao sob demanda..." |
| CT-055 Permissão negada | Operador não prepara edição (403 Documentos) nem desativa rotina; Diretoria não cria rotina (403 Agenda); GQ edita mas não ativa (403, sem assinatura); auditor temporário é somente leitura; nada muda na base | "sem permissao a proposta e recusada..." |
| CT-056 JSON inválido e erro de rede | 3 tentativas para JSON inválido com mensagem amigável e sem consumo; contrato inválido (sem `reply`, `actions` não-lista, ação sem `params`) rejeitado (422); erro de rede na 1ª tentativa recupera na 2ª; 401 não repete; provedor externo sem ZDR é bloqueado | "JSON invalido e erro de rede..." |
| CT-056b Resposta truncada na ingestão | `parseJSON` marca JSON cortado como `truncated`; `AIProviderAdapter.run` rejeita a resposta parcial, mostra na 2ª tentativa "repetindo após resposta incompleta" e recupera quando a resposta seguinte é válida; se as 3 vierem truncadas, falha com mensagem sobre o limite de resposta e nada é ativado | "resposta truncada da IA na ingestao..." |
| CT-057 Fallback do proxy | Proxy responde 400 a `messages`; cliente reenvia em `prompt` único e obtém resposta | "fallback de compatibilidade..." |
| CT-058 LGPD no histórico | Pergunta e histórico com e-mail/CPF são mascarados antes do provedor e tipos ficam em `masked_types` | "historico da conversa tambem e mascarado..." |
| CT-059 Workspace grande/truncado | 70+ documentos com orçamento de 6.000 chars: alvo `POP-077` lidera o ranking, `truncated`, `omitted.documents > 0`, totais preservados, aviso no contexto e no retorno | "workspace grande: ranking local..." |
| CT-060 Motor local e teto mensal | Motor `local` não chama a nuvem, não consome tokens, explica e devolve busca local com link; teto mensal bloqueia antes de chamar a IA (429); abaixo do teto volta a responder | "motor local explica..." e "limite mensal de tokens..." |
| CT-061 Histórico por usuário e XSS | Sessões separadas por usuário (`user:<id>`/`temp:<id>`), GQ não vê conversa do RT; HTML malicioso em resposta é escapado (`<img>`, `<script>`), negrito/lista seguros | "historico fica isolado por usuario..." |
| CT-062 Cartões de confirmação | Cartão pendente tem diff Antes/Depois, diff textual, avisos, "Confirmar e aplicar" e "Cancelar"; cancelada não tem botão; rejeitada mostra "Não executável" e motivo; "Aprovar e assinar" só para RT; GQ vê orientação de pendência do RT | "cartoes de confirmacao..." |
| CT-063 Contrato do ai-proxy | Fonte do `ai-proxy` aceita `messages` com validação de roles/tamanho, mantém `prompt`/`system`, resposta JSON, rejeita `finish_reason = length` com `AI_TRUNCATED` e registra logs só com métricas (sem conteúdo) | "ai-proxy aceita messages..." |

**Verificação manual no navegador (29/12/2026, build local servido em HTTP):** login RT, barra visível acima do upload com placeholder e 4 sugestões; busca local de "POP-000 revisão" retornou documento, rotinas e ingestões com links; pergunta real "Resuma o POP-000..." respondeu com fontes e consumo; pedido real "Crie uma rotina semanal..." gerou cartão com diff e botões (proposta **cancelada**, nenhuma rotina criada, `routines.length` 2 → 2); "Limpar conversa" ocultou o painel. Depois do deploy do `ai-proxy` v2, nova pergunta real respondeu sem erros de rede (caminho `messages`). O `ai-proxy` versão 2 está ACTIVE e sem JWT devolve 401 com a mensagem orientando login na nuvem.

## Conformidade RDC 665/2022 (v2.5.0) — `node scripts/test_rdc665.mjs` (17/17, Node 22 sem navegador)

Executado em 30/12/2026 sobre o código-fonte (harness que carrega `core.js`, `ui.js`, `pdf.js`, `ai.js`,
`ingestion.js`, `domain.js`, `rdc665_data.js`, `rdc665.js`, `assistant_context.js`, `assistant_ai.js` e
`page_conformidade_rdc.js` em memória, com `IndexedDB`/rede simulados).

| Caso | O que verifica | Evidência |
|------|----------------|-----------|
| CT-064 Seed idempotente e baseline | 146 itens únicos (`rdc665-req-001`…`146`), baseline 126 C / 7 NC / 1 OBS / 12 NA, NCs exatas (22, 24, 25, 26, 39, 76, 86), OBS 14, NA 35/55/57/75/80/82/137–142, itens 137–142 sem vínculo documental; `ensure()` repetido não duplica nem altera edições | "seed idempotente: 146 itens únicos…" |
| CT-065 Dedupe e backfill | Duplicata antiga do mesmo id é descartada mantendo a versão mais recente; item legado sem `current`/`baseline` recebe backfill sem sobrescrever edição local; histórico preservado | "ensure remove duplicatas…" |
| CT-066 Migração de estado antigo | `migrateSettings` cria `rdc_*` e baseline em estado sem essas chaves, preservando as demais coleções e `meta.rdc665` | "migrateSettings cria coleções…" |
| CT-067 Planos das 7 NCs + 1 OBS | 8 planos `PA-665-nnn` (`rdc_actions`) com origem, ocorrência, responsável e plano sugeridos do seed, tratamento `Aberta`; itens sem NC/OBS não geram plano | "7 NCs + 1 OBS viram 8 planos rastreáveis…" |
| CT-068 Validação do checklist | NC/OBS/Pendente sem responsável ou plano são recusados (400); status/prazo inválidos recusados; nada muda | "saveRequirement valida NC/OBS/Pendente…" |
| CT-069 Salvar NC e persistir | Salvar NC com responsável, prazo, evidência e plano persiste no estado, cria plano automático, histórico (`status`, `prazo`, `plano`…) e auditoria; recarregar do JSON persistido mantém tudo e o baseline intacto | "salvar NC com responsável, prazo, evidência e plano…" |
| CT-070 Tratamento do plano e permissão A | `Concluída`/`Validada` exigem evidência de eficácia; GQ edita (E) mas recebe 403 ao validar; Diretoria (só A) recebe 403 ao editar campos e consegue validar plano `Concluída` (`Validada`) | "tratamento do plano: Concluída/Validada…" |
| CT-071 Filtros e dashboard | Status, capítulo, seção, responsável, texto livre (inclui "NCs abertas"), somente NCs/OBS/NA/abertos/pendentes e documento; `chapterStats` (8 capítulos, soma 146); % = C/(C+NC+OBS) | "filtros: status, capítulo, seção…" |
| CT-072 Vínculos editáveis | Adicionar/remover POP/MAN e RQ grava `doc_codes`/`rq_codes`, histórico `vinculo` e auditoria; baseline e vínculos originais preservados; código inválido recusado (400) | "vínculos editáveis POP/MAN/RQ…" |
| CT-073 Cobertura por documento | Ativos POP/MAN + códigos citados sem documento ativo; `total` 146, `linked`, % entre vinculados; documento sem vínculo com "—"; badge/botão gerados com o link `#/conformidade-rdc?tab=checklist&doc=CODIGO` | "cobertura por documento: ativos POP/MAN + códigos citados…" |
| CT-074 RQ pendente | RQ sem documento ativo/template → `rqTarget().kind === 'pending'` com orientação e rotinas da Agenda; com rotina aponta para a Agenda; com RQ ativo/template aponta para o registro | "rqTarget: RQ sem documento ativo = registro esperado/pendente…" |
| CT-075 Permissões | Matriz `conformidade_rdc` para RT/DIRETORIA/GQ/LÍDER/OPERADOR/AUDITOR; auditor temporário só V/R (`can('conformidade_rdc','R')` verdadeiro, `E/C/A` falsos); `require` audita `access.denied` | "matriz de permissões conformidade_rdc…" |
| CT-076 Avaliações internas | 146 resultados por ciclo (`AV-RDC-AAAA-001`), aplicar atualiza status atual (NC→C, C→Pendente), última avaliação e histórico `avaliacao`, cria plano para novo pendente, audita e **nunca altera o baseline**; pré-validação atômica recusa ciclo com pendência sem responsável/plano sem alterar nada; reaplicar gera 409; segundo ciclo preserva o primeiro | "avaliação interna: 146 resultados por item…" |
| CT-077 Exportação CSV/PDF | CSV com BOM UTF-8, separador `;`, 147 linhas, colunas de baseline e atual; PDF começa com `%PDF-`, termina com `%%EOF`, > 5 KB, contém resumo/capítulos/planos; `exportCSV`/`exportPDF` via UI (stubs) devolvem nomes datados; pacote do Dossiê (`buildDocCoverageReport`) com CSV e PDF | "exportação CSV (BOM, ;, 146 linhas…) e PDF…" |
| CT-078 Assistente IA — contexto RDC | Seções `rdc665_actions`, `rdc665_requirements`, `rdc665_doc_coverage` e `totals.rdc665` presentes; "Quais NCs da RDC 665 estão abertas?" lidera com NCs/planos abertos; "O que o POP-004 cobre da RDC 665?" traz POP-004 e os 9 itens vinculados em `doc_coverage`; "Como está a conformidade por capítulo?" traz os 8 capítulos; totais refletem avaliação aplicada (NC 7→5, C 126→128, baseline 7 NC preservado, 1 avaliação, 7 planos abertos); nenhum segredo no contexto | "Assistente IA: seções rdc665_actions/…" |
| CT-079 Assistente IA — sugestões, busca e prompt | 3 sugestões RDC em `ASSISTANT_SUGGESTIONS`; busca local devolve `#/conformidade-rdc`, `?item=22` (uma vez), `?tab=planos` para "NC RDC 665" e item vinculado a POP-004 para "POP-004 RDC 665"; `asstSystemPrompt` cita as seções RDC, a regra de % e os links permitidos | "Assistente IA: sugestões RDC, busca local com deep links…" |
| CT-080 Sem regressão | `DB.empty()` mantém todas as chaves originais + `rdc_requirements`/`rdc_actions`/`rdc_evaluations`; defaults intactos | "sem regressão: DB.empty mantém todas as chaves originais…" |

**Verificação de UI com jsdom (30/12/2026, `index.html` gerado + snapshot real da nuvem, 22 documentos
ativos, 146 requisitos recém-semeados):** render das 4 abas; dashboard `94,0% · 7 NC · 1 OBS · 12 NA ·
8 planos · 8 capítulos`; 146 itens (25 por página, "Página 2 de 6"); filtro *Somente NCs* → #22, #24,
#25, #26, #39, #76, #86; clique em capítulo; busca "POP-004" (14 itens, por vínculo e texto); modal do
item #22 com baseline, 3 vínculos, histórico e atividade; adicionar vínculo POP-021 e salvar prazo +
tratamento `Em andamento` (histórico `vinculo`, `prazo`, `tratamento`; baseline inalterado); plano do
#24 `Em andamento` e recusa de `Concluída` sem eficácia; nova avaliação interna (146 linhas) salva e
aplicada (#22 → C, #1 → Pendente, baseline #22 continua NC, código `AV-RDC-2026-001`); cobertura com
POP-021 passando a vinculado; detalhe do POP-004 com badge "RDC 665: 9 req. · 55,6%" e botão "✅ Ver
requisitos RDC relacionados (9)" (`#/conformidade-rdc?tab=checklist&doc=POP-004`); deep links
`?item=86` e `?doc=POP-004`; auditor temporário vê CSV/PDF e não vê "Nova avaliação". Com o roteador
real: menu "✅ Conformidade RDC 665", `#/conformidade-rdc?tab=checklist&doc=POP-004` → 9 itens,
`?item=22` → modal, chip POP-004 → `#/documentos/<id>` com o botão de cobertura. Sem erros de runtime
do app (apenas o `crypto.subtle` ausente no jsdom, contornado com `webcrypto` no teste de rota).

## Volumes, QR, rastreabilidade e responsividade global (v2.6.0) — 30/12/2026

### 1) Domínio de matérias-primas — `node scripts/test_material_flow.mjs` (16/16 blocos OK)
Cobre, sem navegador e com estado em memória: `ensure` idempotente e migração única de `input_lots`
legados (`mrec-leg-*`/`mvol-leg-*`, `status: approved`, `migrated: true`, `legacy_input_lot_id`);
sequência anual `MP-AAAA-NNNN-CX` (legados consomem a sequência; lotes diferentes → códigos/QRs
diferentes; token `MV…` único contra equipamentos); `receive` com N caixas/volumes e preview;
`approveVolumes` individual e em lote (só quarentena e não vencidos; `skipped` com motivo; 409 se nada
elegível, sem alterar nada); `rejectVolume` (observação obrigatória, NC `origin_type: Recebimento`
severidade Alta, `receiving_inspections` com `volume_id`/`nc_id`, bloqueio); `reopenVolume` (só
reprovado, volta a quarentena); `consumeVolume` (bloqueia quarentena/reprovado/vencido/consumido/saldo
insuficiente/qtd ≤ 0 com erros 409/422/400 e auditoria `consumption.blocked`; mensagens com vírgula
pt-BR; re-resolve `batchRef`/`volumeRef` após rollback/sync); FEFO (`consumableVolumes`, `fefoCheck`);
`reverseConsumption` por `volume_id` ou `input_lot_id` legado com evento `consumption_reversed`;
`registerPrint` (`prints`, `last_printed_*`, eventos `label_printed`/`label_reprinted`);
`volumeByToken` (token puro, `#/qr/<token>`, `qr/<token>` e payload offline
`MODERAT-SGQ|MP|<código>|<token>`); `trace` bidirecional (lote do produto final → volumes, código do
volume → lotes finais, token/QR normalizado, lote do fornecedor); `stats`/`receiptSummary`.

### 2) Smoke de rotas/UI em jsdom sobre o build — `mf_route_smoke.mjs` (harness temporário, não versionado)
Resultado: **MATERIAL FLOW ROUTE SMOKE OK**, `ERROS: []`. Percorre login RT → `loadDemo` → `renderShell`
e exercita: `#/fornecedores` com 4 abas (`Volumes e aprovação`, `Recebimentos`, `Produtos e
matérias-primas`, `Fornecedores`); modal `#new-mf` com preview de 3 volumes; confirmação gera recibo
`REC-2026-0003` e volumes `MP-2026-0003-01..03` com QRs distintos; aba Recebimentos com 3 linhas;
aprovação em lote via checkboxes (`#mf-sel-count`, `#mf-approve-note`); ficha `#/volumes/<id>` com QR
e ações; aprovação individual; reprovação pela ficha (`#mf-reject-note`) cria NC e
`receiving_inspections=1` e mostra “Reabrir para quarentena”; `#/qr/<token do volume>` abre a mesma
ficha; `[data-vact=print]` gera `Rotulo_MP_MP-2026-0003-0X.pdf` e `prints=1`; `#/qr/EQ…` continua
abrindo o equipamento; `#/producao` com abas `lotes`/`insumos`/`rastreio`; modal de vínculo lista
consumíveis por FEFO e bloqueados em `<details>` (5 linhas), vincula volume legado e estorna; modal
`#trace-btn` e consulta inline do recall mostram `L2026/0451` e `MP-2026-0001-01`; aba `materiais`
mostra “Matérias-primas recebidas”.

### 3) Responsividade global — estático (`node scripts/test_responsive.mjs`) + auditoria em Chrome real
- **Estático (Node, 24 verificações):** `#app` e `.kv` com `minmax(0,…)`; sticky só em
  `.tbl.sticky-first`; topbar compacta em ≤1240/960/640 px; drawer/backdrop e z-index; alvos ≥44 px
  com `!important` em `.btn`, `.btn.sm`, `.btn.xs`, `button:not(.btn)`, abas, paginador, chips, campos
  e `.icon-btn`; ficha em 1 coluna ≤760 px; grids/filtros/RDC/calendário/popover/toasts/modais em
  ≤640 px; cards 1 coluna e `env-tag` oculta ≤360 px; componentes `mf-*`; shell (backdrop após a
  sidebar, handlers de fechamento, busca acessível); `wrapBareTables`/`MutationObserver`/`dt-colmenu`;
  agenda `.cal-wrap`; matriz `sticky-first`; rotas/componentes de volumes, abas e rastreabilidade;
  domínio; correções de `loadDemo` e NC sem CAPA; `ORDER` do build; `index.html` ≡ `SGQ-Moderat.html`;
  documentação.
- **Chrome real (harness de iframe redimensionável, 30 rotas × 17 larguras = 510 medições):**
  larguras **320, 360, 390, 414, 600, 640, 768, 900, 901, 960, 961, 1024, 1100, 1240, 1241, 1280,
  1440 px**. Rotas: Meu Dia, Ingestão IA, Documentos, Conformidade RDC 665, Agenda, Equipamentos,
  Formulários/RQs, Produção (`lotes`, `insumos`, `rastreio`), Fornecedores (4 abas), Treinamentos,
  NC/CAPA, Reclamações, Auditorias/Riscos, Indicadores/KPI, Dossiê, Configurações, Volumes e os
  detalhes de documento, equipamento, lote de produção, fornecedor, NC, reclamação, auditoria e
  volume. Resultado: **0 overflow horizontal** (`scrollWidth` da página = viewport; `#main` sem
  estouro), **0 estouro/sobreposição na topbar**, **0 alvos < 44 px** (≤900 px), **0 erros de
  renderização** em todas as 510 medições.
- **Abas e modais (Chrome real, animações desativadas no harness):** todas as abas de Fornecedores,
  Produção, Conformidade RDC 665, Configurações, Auditorias e Treinamentos medidas em 360 px — sem
  overflow, sem alvos pequenos e sem sobreposição. Modais `#new-mf`, `#new`, `#trace-btn`, `#insp` e
  `#add-input` medidos em 360/390/768/1280 px: largura ≤ viewport, altura ≤ viewport com `.m-body`
  rolável (`#new-mf`: 1228 px de conteúdo em 528 px visíveis a 360×780), 0 controles < 44 px, tabelas
  do modal rolando dentro de `.tbl-wrap` (`overflow-x:auto`). Drawer a 360/768 px: sidebar 260 px,
  backdrop cobrindo a viewport, z-index 80 > 75, fecha ao clicar no backdrop; busca vira botão
  44×44 e a paleta abre em tela cheia retornando resultados (ex.: “POP” → POP-010).
- **Defeitos encontrados e corrigidos durante a auditoria:** (a) em 901–1024 px a topbar estourava
  porque `#app` usava `1fr` e os botões grandes não cediam — corrigido com `minmax(0,1fr)` nas duas
  trilhas e compactação da topbar em ≤1240 px (esconde “Novo” e QR) e ≤960 px (esconde workspace e
  ambiente); (b) `.kv` com `170px 1fr` estourava a
  ficha de equipamento em ~901 px — corrigido com `minmax(0,1fr)` e `overflow-wrap:anywhere`;
  (c) a barra de filtros RDC (4 colunas) estourava em ~1024 px — agora 2 colunas até 1380 px e 1
  coluna em ≤640 px; (d) botões/abas/controles ficavam em 36–40 px porque `button:not(.btn.xs)`
  vencia `.btn` por especificidade — corrigido com `!important` nas regras de alvo de toque ≤900 px;
  (e) `#add-input`/`#add-act` e a ficha de NC sem CAPA quebravam — ver correções abaixo.
- **Regressões corrigidas e cobertas:** `loadDemo` (atribuição prematura `job.status='approved'` antes
  de `activateJob()`; agora carrega 7 usuários, 5 documentos, 5 uploads/40 itens, 19 registros, 2
  lotes, 3 fornecedores, 3 volumes legados, 146 requisitos RDC, 8 ações, 7 KPIs, 10 equipamentos, 45
  logs de manutenção e CAPA da NC-001/2026); `Routes.nc_detalhe` (NC sem CAPA abre em somente-leitura
  e cria `CAPA-…` sob demanda ao adicionar/concluir a primeira ação — `ensureCapa()`).

### 4) Suíte Node completa na rodada v2.6.0 (30/12/2026)
`test_material_flow` 16/16 · `test_rdc665` 17/17 · `test_assistant` 20/20 · `test_cloud` 10/10 ·
`test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_ingest_cancel` 14/14 · `test_local` OK ·
`test_realtime` 14/14 · `test_responsive` (estático, ver acima).

## Execução de rotinas — resultado, evidência opcional e assinatura (v2.6.1) — 30/12/2026

Ajuste do fluxo **Agenda › Executar rotina** (pedido do Alisson). A v2.6.0 (volumes/QR/rastreabilidade e
responsividade global) e a v2.5.0 (RDC 665) foram preservadas.

### 1) Domínio e persistência — `node scripts/test_rotinas.mjs` (12 blocos de domínio + 5 estáticos = 17 testes)

| Cenário | Verificação | Resultado |
|---|---|---|
| Concluir **sem evidência** | RT escolhe `Concluída`, “Precisa indexar registro/evidência?” = **Não** (padrão); status `done`, `result: 'done'`, `evidence_required: false`, `evidence_indexed: false`, `evidence_attachment_id: null`, nenhum anexo criado; responsável (`executed_by`), `completed_at`/`completed_date`/`recorded_at`; `signature_id`; auditoria `submit` (“sem anexo (evidência dispensada pelo responsável)”) e `esign`; indicador de pendentes/atrasadas diminui; nova tentativa → 409. | PASS |
| Concluir **com evidência** | “Sim” + arquivo: `attachments` com `entity: 'routine_executions'`, `entity_id`, `file_id`, `name`, `size`, `type`, `kind: 'routine_evidence'`, `routine_id`, `rq_codes: ['RQ-010']`, `signature_id`, `uploaded_by`, `result: 'done'`; `evidence_attachment_id`/`evidence_name`/`evidence_indexed: true`; auditoria “com evidência indexada”; nova tentativa não duplica o anexo. | PASS |
| “Sim” **sem arquivo** | Bloqueia com **422** (“Você escolheu indexar um registro/evidência: anexe o arquivo (PDF ou foto) ou responda ‘Não’.”); ocorrência permanece pendente, sem anexo e sem auditoria. | PASS |
| **Concluída parcialmente** | `result: 'partial'`, `status: 'done'`, `pending_reason`/`result_reason` = observação (opcional; sem observação também é aceita), responsável/assinatura, badge “Concluída parcialmente” (amber), auditoria “Concluída parcialmente”. | PASS |
| **Não concluída sem motivo** | Vazio, só espaços ou <3 caracteres → **422** (“Informe o motivo da não conclusão…”); nada alterado (status `pending`, `result: null`, `completed_at: null`, `notes: ''`), nenhuma auditoria, nenhuma ocorrência `not_done`. | PASS |
| **Não concluída com motivo** | `status: 'not_done'`, `result: 'not_done'`, motivo trimado em `notes` e `result_reason`, responsável, `completed_at`/`completed_date`, `signature_id`, `evidence_required: false`; badge “Não concluída” (red); auditoria com “Motivo: …”; notificação “Rotina não concluída” para RT e GQ (+ `email_outbox`); demais ocorrências intactas; histórico append-only (nova tentativa ou `skipExecution` → 409 “já foi registrada (Não concluída)”). | PASS |
| **Assinatura inválida** | Sem `signature_id`, assinatura de outra ocorrência ou de outro usuário → **422**; ocorrência intacta; com assinatura própria conclui. | PASS |
| **Permissões** | RT, GQ, Líder e Operador registram com assinatura própria (cada um vira `executed_by`); Diretoria → **403**; auditor temporário → **403** em `completeExecution` e `skipExecution`; sem sessão → **403** (perfil —); nada alterado nos bloqueios. | PASS |
| **Não aplicável / ignorada** | `completeExecution({result:'skipped'})` delega a `skipExecution`: justificativa <5 caracteres → **422**; com justificativa grava `status: 'skipped'`, `result: 'skipped'`, `notes`/`result_reason`, `executed_by`, `recorded_at`/`reported_at`/`reported_date`, **sem assinatura** (`signature_id: null`), auditoria `status`; repetição → 409; equivalente ao botão “Ignorar com justificativa”. | PASS |
| **Ocorrências legadas** | `done`/`skipped` sem campo `result` → `routineResultOf` devolve `done`/`skipped`; badges corretos (Pendente/Atrasado/Concluída/Ignorada); resultado inválido → 400; ocorrência terminal → 409; execução nula → erro “não informada”. | PASS |
| **RQ associado** | `afterSignEffects` ao assinar RQ vinculado: ocorrência pendente vira `status: 'done'`, `result: 'done'`, `form_submission_id`, `signature_id` do RQ, `verified: true`, `evidence_required: false` e **sem anexo extra**; auditoria “concluída com RQ assinado (evidência opcional)”. Ocorrência já registrada como **Não concluída** **não é sobrescrita** pelo RQ assinado depois (nenhum log alterado). | PASS |
| **Agenda/recorrência/persistência** | `materializeRoutines` não duplica nem reverte ocorrências registradas (Concluída, parcial, Não concluída, Ignorada) nas mesmas datas; apenas datas novas são criadas como pendentes; snapshot persistido preserva `status`/`result`/`result_reason`/`executed_by`/`signature_id`/`completed_at` e a auditoria; erro em transação não altera a persistência. | PASS |
| **Estático (UI/CSS/domínio/docs)** | Modal contém `exec-result-card`, radios `exec-result` (`done`/`partial`/`not_done`/`skipped`), pergunta “A rotina foi realizada? Qual o resultado?”, “Precisa indexar registro/evidência?”, radios `exec-ev` com `nao` **checked**, bloco `#ev-upload` oculto, `#ev-file`, `#ev-notes`, `#ev-err`, `exec-sign-hint`, `ESIGN_MEANINGS.sign_routine`, `completeExecution`/`skipExecution`, coluna *Ver histórico*, textos de motivo obrigatório e de “Sim” sem arquivo; **ausência** dos textos antigos “Anexe a evidência (PDF ou foto) antes de concluir”, “Anexar evidência assinada” e “Concluir com assinatura”; “Registro digital (RQ) — opcional”; `ROUTINE_RESULT`/`routineResultOf`/`routineResultBadge`; `STATUS_LABEL.not_done`/`STATUS_COLOR.not_done`; `sign_routine` em `ESIGN_MEANINGS`; CSS `.res-opts`/`.res-opt` (2 colunas → 1 em ≤640 px, rádio sem 44 px forçado, alvo ≥44 px); `afterSignEffects` com condição `['pending','overdue']` e `result = 'done'`; README/ASSUMPTIONS/plano citam v2.6.1, G13 e `test_rotinas.mjs`. | PASS |

### 2) Smoke jsdom do modal sobre o build
Exercita o modal real “Executar rotina” (aberto por `#/agenda`, botão `Executar`): mostra as 4 opções de
resultado **sem pré-seleção**, “Não” marcado por padrão em evidência, bloco de upload oculto, rótulo do
botão “Assinar e registrar”; clicar em confirmar sem resultado exibe erro e não fecha; selecionar
**Concluída** mantém upload oculto e conclui sem anexo (com assinatura registrada); selecionar
**Não concluída** exige motivo (erro visível) e salva com motivo; “Ver histórico” abre o modal
somente-leitura com resultado, responsável, data/hora, motivo, evidência e assinatura.

### 3) Suíte Node completa na rodada v2.6.1 (30/12/2026)
`test_rotinas` 17/17 (12 domínio + 5 estáticos) · `test_material_flow` 16/16 · `test_rdc665` 17/17 ·
`test_assistant` 20/20 · `test_cloud` 10/10 · `test_cloud_conflict` 13/13 · `test_doc_code` OK ·
`test_ingest_cancel` 14/14 · `test_local` OK · `test_realtime` 14/14 · `test_responsive` 24/24.

## Tema escuro legível, tema claro padrão e proteção contra “site para computador” (v2.6.2) — 30/12/2026

Correção do relato do Alisson (“meu celular está no modo dark, não consigo ver nada”). A v2.6.1 (execução de
rotinas), a v2.6.0 (volumes/QR e responsividade) e a v2.5.0 (RDC 665) foram preservadas.

### 1) Estático — `node scripts/test_theme.mjs` (21 testes)

| Bloco | Verificação | Resultado |
|---|---|---|
| Tema padrão e alternância | `THEME.get()` devolve `light` sem `sgq_theme` salvo (mesmo com `prefers-color-scheme: dark` no ambiente), `dark` apenas com `sgq_theme === 'dark'`; `setTheme` persiste e alterna; falha de `localStorage` não quebra; botões `#li-theme` e `#btn-theme` presentes (inclusive na topbar móvel ≤900 px e no layout forçado). | PASS |
| Tokens e contraste no escuro | `:root` e `[data-theme=dark]` definem `--on-solid`, `--hover`, `--locked-bg`, `--warn-bg/--warn-ink/--warn-line`; pares de contraste calculados ≥4,5:1 para texto/fundo, texto/cartão, texto/gray-l, texto/hover, muted/secundário, botões sólidos (`--on-solid`), alertas, badges, sidebar e herói de login (`#cfe3e0` sobre verde-escuro). | PASS |
| Superfícies tokenizadas | Inputs, selects, textarea, `select option`, placeholder, botões (`.btn`, primary/danger/success e hovers), `.tbl*`, pager, `#topbar`, `#searchbox kbd`, `.popover`, `.action-list .act`, `.step`, `.split .pane`, `.pane-head`, `.item-card`, células fixas, `.modal`, `.drawer`, `.comment`, `.drop`, `.file-row`, paleta de busca, cartões de KPI, `.calendar`, `.list-group .li`, `.login-card`, `.profile-pick`, `#mobile-bar`, `#storage-warn`, `.bell .count`, `.locked:after`, bolha do assistente usam tokens; nenhum fundo claro fixo remanescente no CSS base; overrides específicos do escuro para `.alert.*`, `.badge.*`, `.step.done/.blocked`, `.btn.danger:hover`. | PASS |
| Exceções papel branco | `[data-theme=dark] .form-sheet` e `.qr-label` remapeiam tokens locais para papel branco/texto escuro; `.mf-qr-box` branco; `.form-sheet .locked:after` branco translúcido; `@media print` força tokens claros e oculta `#sgq-desktop-warn`. | PASS |
| Estilos inline | Ingestão (cartão de aviso e abas fixas), sparkline dos KPIs e cartões primários do Meu Dia usam tokens (`--warn-line`, `--card`, `--primary`, `--on-solid`). | PASS |
| Media queries e CSS forçado | Todas as consultas móveis incluem `(max-device-width:Npx)`; bloco `html.sgq-device-mobile` (coluna única, drawer, `#mobile-bar`, grades 1 coluna, modal folha inferior, popover fixo, tabelas roláveis) e `html.sgq-desktop-warn-on` (deslocamento de `#app`/`#login` e do drawer/backdrop abaixo do aviso). | PASS |
| `viewport_guard.js` | Tema aplicado antes da pintura; detecção `screen.width <= 900 && innerWidth > 900`; `html.sgq-device-mobile`; reforço do meta viewport; reload único com `sessionStorage.sgq_viewport_reload`; aviso com o texto pedido, `role="alert"`, botões Recarregar/Fechar; Fechar em memória; `MutationObserver`; `window.SGQViewport` com `smallDevice/desktopMode/forcedMobile/ensureNotice/hideNotice`. | PASS |
| Build | `scripts/build.mjs` lê `viewport_guard.js` e injeta `<script>${guard}</script>` antes do `<style>`; `index.html` e `SGQ-Moderat.html` idênticos com v2.6.2 e tokens. | PASS |

### 2) Chrome real headless (Playwright, 390×844, 980×800 e 1280×800; script temporário não versionado) — 124 verificações

| Seção | Cenário | Resultado |
|---|---|---|
| A) Celular 390×844, sistema em modo escuro | Login abre **claro** por padrão; tocar no tema aplica escuro e persiste após recarregar. No escuro: Meu Dia, Agenda, Documentos, Fornecedores, Volumes, Produção, Conformidade RDC, Configurações, Equipamentos, Registros, Ingestão, KPIs, Dossiê, Treinamentos, NC/CAPA, Auditorias e Reclamações — auditoria de contraste ≥4,5:1 em todos os textos visíveis (exceto `#li-theme` sobre o gradiente e emojis), nenhuma superfície branca fixa (exceto folha RQ/QR, sidebar, herói de login e logos) e sem rolagem horizontal. Drawer da sidebar, popover do usuário, busca global, modal (inputs/select/textarea/tabela/badges/alertas/botões), modal real “Executar rotina” (rotina diária criada no seed) e exceções papel branco (`form-sheet`, `qr-label`, `mf-qr-box`) auditados no escuro; fecha por X e Escape. | PASS |
| B) Celular 390×844 em tema claro | Login, Meu Dia, Agenda, Volumes, Conformidade RDC e Configurações: contraste ≥4,5:1, sem superfícies escuras e sem rolagem horizontal (após ajuste de `--ink-3`/`--ink-4` e do `small` do herói). | PASS |
| C) “Site para computador” em 980 px (`screen.width = 390`) | Detectado; recarrega exatamente 1 vez e marca `sessionStorage.sgq_viewport_reload`; aviso grande no topo com o texto pedido, fonte ~40 px, botões ~38 px, altura >100 px; login em 1 coluna abaixo do aviso; tema continua claro por padrão; contraste do aviso ≥4,5:1; botão Recarregar recarrega uma única vez e mantém o aviso; após login o layout móvel forçado está ativo (drawer, `#mobile-bar`, 1 coluna, `#btn-theme` visível), `#app` deslocado pela altura do aviso, drawer abre e fecha, aviso é reinserido após `renderShell`; auditoria de contraste no dashboard escuro forçado passa; Fechar remove o aviso, libera o topo e não volta sozinho (inclusive após mutação do `body`), mantendo o tema escuro; Agenda no escuro sem aviso passa. | PASS |
| D) “Site para computador” em 1280 px (`screen.width = 390`) | Aviso grande + login em 1 coluna (layout móvel forçado), sem laço de recarga. | PASS |
| E) Desktop normal 1366 px (`screen.width = 1920`), sistema dark | Tema claro por padrão, sem aviso, sem layout forçado. | PASS |

### 3) Suíte Node completa na rodada v2.6.2 (30/12/2026)
`test_theme` 21/21 · `test_responsive` 24/24 · `test_rotinas` 17/17 · `test_material_flow` 16/16 ·
`test_rdc665` 17/17 · `test_assistant` 20/20 · `test_cloud` 10/10 · `test_cloud_conflict` 13/13 ·
`test_doc_code` OK · `test_ingest_cancel` 14/14 · `test_local` OK · `test_realtime` 14/14.

## Agenda limpa por padrão — lista só de abertas e filtro de histórico (v2.6.3) — 30/12/2026

Ajuste do relato do Alisson (“as tarefas já foram concluídas e permanecem na tela, fazendo com que eu tenha
sempre que rolar a página”). A v2.6.2 (tema e viewport) e as anteriores foram preservadas.

### 1) Domínio e regressão — `node scripts/test_agenda_filtros.mjs` (13 testes)

| Bloco | Verificação | Resultado |
|---|---|---|
| Padrão e opções | `agendaSituationOf('')/undefined/legado` → `open`; rótulos e status de `AGENDA_SITUATIONS` (Abertas (pendentes e atrasadas), Concluídas (total/parcial), Não concluídas, Ignoradas / não aplicáveis, Todas). | PASS |
| Lista padrão | Somente `pending` + `overdue`, ordenados por vencimento; 120 ignorados históricos, concluídas, parciais, não concluídas e legadas ficam fora. | PASS |
| Histórico | Concluídas (total/parcial/legadas/inativa), Não concluídas, Ignoradas (sem inativas/fora do período) e Todas; período ±30/90/todo. | PASS |
| Filtros existentes | Setor, POP, período, rotina inativa e rotina inexistente. | PASS |
| Execução | Concluir, concluir parcialmente, não concluir e ignorar removem da lista padrão e aparecem no filtro correspondente; contador de abertas cai. | PASS |
| Persistência | Após salvar/recarregar, lista padrão continua sem as registradas e o histórico as contém; recorrência não reverte. | PASS |
| Atalho | `agendaHistoryHash` mapeia done/partial→done, not_done, skipped, remove `exec`, preserva filtros e amplia período quando necessário. | PASS |
| Estático | UI do filtro/opções/banner/voltar às abertas, contador da aba, toast “Ver histórico”, botões `data-view`, calendário/visão anual/eventos, versão v2.6.3, bundle idêntico e docs. | PASS |

### 2) Suíte Node completa na rodada v2.6.3 (30/12/2026)
`test_agenda_filtros` 13/13 · `test_theme` 21/21 · `test_responsive` 24/24 · `test_rotinas` 17/17 ·
`test_material_flow` 16/16 · `test_rdc665` 17/17 · `test_assistant` 20/20 · `test_cloud` 10/10 ·
`test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_ingest_cancel` 14/14 · `test_local` OK ·
`test_realtime` 14/14. **13 arquivos, todos verdes.**

## Página pública de validação via QR Code rolável no celular (v2.6.4) — 30/12/2026

Correção do relato do Alisson (“Não consigo rolar a página pra concluir a leitura”): a tela pública
**SGQ Moderat · Validação via QR Code** (`#/qr/<token>`) substitui o `body`, mas o CSS global mantinha
`body{overflow:hidden}` (a rolagem do app fica em `#main`), cortando o formulário antes do botão
**✓ Validar e registrar**. A página pública passa a usar documento rolável com `sgq-public-root`/`sgq-public`,
e `boot`/`renderLogin`/`renderShell` removem essas classes ao sair do modo público.

### 1) Regressão automatizada — `node scripts/test_public_qr_scroll.mjs` (10 testes)

| Bloco | Verificação | Resultado |
|---|---|---|
| App preservado | `body{overflow:hidden}` continua no CSS e `#main` segue com `overflow:auto`. | PASS |
| Regra pública | Bloco v2.6.4 vem depois da regra global, `height:auto!important;min-height:100%`, `overflow-y:visible!important;overflow-x:clip!important`, especificidade `html.sgq-public-root body`; sem `overflow:hidden` vertical. | PASS |
| Aviso de viewport | `html.sgq-desktop-warn-on body.sgq-public{padding-top:var(--sgq-warn-h,0px)}` evita sobreposição do aviso de “Site para computador”. | PASS |
| Login em tela baixa | Regras `#login{height:100vh;overflow-y:auto;-webkit-overflow-scrolling:touch;place-items:start center}` e `#login>*{margin-block:auto}` adicionadas sem alterar a regra base. | PASS |
| Funções de classe | `enterPublicQRMode()`/`exitPublicQRMode()` adicionam/removem `sgq-public-root` e `sgq-public` (DOM simulado). | PASS |
| Ciclo de vida | `renderShell`, `boot` e `renderLogin` chamam `exitPublicQRMode()`; `renderPublicQR` chama `enterPublicQRMode()` antes de substituir o `body`. | PASS |
| Bundle e docs | `index.html` e `SGQ-Moderat.html` idênticos com as regras/funções e versão v2.6.4; README (3.20), ASSUMPTIONS (G24/G25) e este plano atualizados. | PASS |

### 2) Verificação em Chrome real headless (390×740, 360×640 e 980×800)

Além dos testes estáticos, a página pública foi aberta em Chrome headless com viewport de celular
(390×740, equivalente à altura útil com a barra do Chrome) e mediu-se `scrollHeight = 1335 px`,
`body` com altura 1335 px (não preso em 100%), `overflow-y: visible` e `window.scrollTo` deslocando a
janela até o botão **✓ Validar e registrar** (que começa em `top = 787`, abaixo da dobra) e até o fim
dos cartões; o toque no botão responde com a validação inline e foco no nome, sem gravar nada na nuvem.
Repetiu-se com `sgq_theme=dark` manual: continua rolável, sem rolagem lateral. A tela de login em
360×640 tinha `scrollHeight = 885 px` para 640 px de viewport — agora rola dentro de `#login` até a
última dica. Ao clicar em “Entrar no sistema completo”, as classes públicas são removidas e o body volta a
`overflow:hidden`; após login, `#app` ocupa a viewport e `#main` fica com `overflow:auto`. O aviso de
“site para computador” também foi conferido com `screen.width = 390` e viewport largo (980×800): o body
recebe `padding-top` igual à altura do aviso (496 px), o conteúdo começa abaixo dele e a página pública
rola até o botão. Resultado do harness temporário (não versionado): **20/20 verificações OK**.

### 3) Suíte Node completa na rodada v2.6.4 (30/12/2026)
`test_public_qr_scroll` 10/10 · `test_agenda_filtros` 13/13 · `test_theme` 21/21 · `test_responsive` 24/24 ·
`test_rotinas` 17/17 · `test_material_flow` 16/16 · `test_rdc665` 17/17 · `test_assistant` 20/20 ·
`test_cloud` 10/10 · `test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_ingest_cancel` 14/14 ·
`test_local` OK · `test_realtime` 14/14. **14 arquivos, todos verdes.**

## Periodicidade dos planos de equipamento e reparo do MAQ3P4 (v2.6.5) — 30/12/2026

Correção do relato do Alisson na ficha **MAQ3P4 — Máquina 3 Pontos**: os registros de **Limpeza Diária** via QR
Code apareciam no histórico, mas os três planos do equipamento estavam com `interval_days = null` (cadastro
manual com o campo “Intervalo (dias)” em branco), exibindo **“por evento”**, **“Próxima prevista —”** e status
**“por evento”**. A migração passa a aplicar a periodicidade padrão dos tipos conhecidos e a recalcular a próxima
data/status; o formulário e o SQL público do QR ganharam o mesmo fallback.

### 1) Regressão automatizada — `node scripts/test_equipment_intervals.mjs` (10 testes)

| Bloco | Verificação | Resultado |
|---|---|---|
| Padrões | `MAINT_DEFAULT_INTERVAL` e `defaultIntervalForMaintenance()`: diária=1, semanal=7, óleo=365, preventiva=180, calibração=365, térmica=30; corretiva/personalizado sem padrão. | PASS |
| MAQ3P4 | Estado com os três planos sem intervalo: migração aplica 1/7/365, recalcula `next_due_at` (diária a partir de `last_done_at`; semanal/óleo hoje) e status (`warn`/`pend`/`pend`). | PASS |
| Idempotência | Segunda migração não altera planos/datas. | PASS |
| Exceções | Corretiva permanece por evento (inclusive se tiver intervalo legado); `custom_*` permanece sem intervalo. | PASS |
| Registro | `registerMaintenance` corrige plano legado sem intervalo, preenche `next_due_at` em registro repetido no mesmo dia e grava histórico append-only. | PASS |
| Novo equipamento | `makeEquipment` (seed/CSV) mantém 1/7/365/180 e a matriz calcula próxima data/status. | PASS |
| Formulário | Pré-preenchimento de intervalo/rótulo, troca automática ao mudar o tipo, fallback no salvamento e recálculo ao alterar intervalo existente. | PASS |
| Boot/SQL público | `migrateSettings` chama `normalizeEquipmentPlans`; `sql/qr-public-validation.sql` contém os mesmos padrões e atualização de `interval_days`/`next_due_at`. | PASS |
| Bundle | `index.html` e `SGQ-Moderat.html` idênticos, com funções e versão v2.6.5. | PASS |

### 2) Verificação do estado real da nuvem e correção aplicada

O snapshot `app_state` do workspace `moderat` (API administrativa, sem exposição de segredos) mostrava 28
equipamentos, 85 planos e 21 registros; entre os tipos conhecidos, somente os três planos do `MAQ3P4` estavam sem
intervalo (limpeza diária/semanal/óleo anual, criados em 30/12/2026 17:18 UTC). Os dois registros de Limpeza
Diária via QR (30/12/2026) já estavam no histórico e `last_done_at` estava preenchido, mas `next_due_at` seguia nulo.
Foi salvo backup do JSON antes do reparo; os três planos foram atualizados para `interval_days` 1/7/365 e
`next_due_at` 31/12/2026 / 30/12/2026 / 30/12/2026 (limpeza diária com última execução em 30/12/2026; semanal e óleo
nunca executados, próxima data inicial = hoje), e a função `submit_equipment_qr_log` foi atualizada no projeto.
Os registros do histórico não foram alterados (o snapshot prévio tinha 22 registros, incluindo um novo registro
via QR feito por Kayla às 18:14 UTC; o backup íntegro está em `sb_state_backup_v265.json` no diretório temporário
de testes). Após a correção, a RPC pública `get_equipment_by_qr` devolveu: Limpeza Diária 1 dia / última 30/12/2026 /
próxima 31/12/2026; Limpeza Semanal 7 dias / próxima 30/12/2026; Troca de Óleo Anual 365 dias / próxima 30/12/2026
(planos nunca executados ficam com a data-base de hoje, como no seed/`newPlan`).

### 2.1) E2E em Chrome real headless — 11/11 verificações
Cenário com a fixture legada do MAQ3P4 (três planos conhecidos com `interval_days=null`) em viewport 390×844:
migração no navegador aplica 1/7/365 e recalcula a próxima data; a ficha do equipamento não mostra “por evento”,
mostra periodicidades em dias e as três próximas datas; o histórico via QR permanece; a página pública de QR mostra
a situação sem “Próxima: —” (diária 31/12/2026 “Vence em breve”, semanal e óleo “Pendente”); o formulário de novo
equipamento já nasce com Limpeza Diária/rótulo/intervalo 1, ao trocar para Semanal/Preventiva atualiza para 7/180
e rótulo, corretiva fica sem intervalo, e ao salvar grava o plano com intervalo 1 e próxima data. Nenhum erro de
página/console. Capturas em `shots/40-ficha-maq3p4-390.png` e `shots/41-qr-maq3p4-390.png`.

### 3) Suíte Node completa na rodada v2.6.5 (30/12/2026)
`test_equipment_intervals` 10/10 · `test_public_qr_scroll` 10/10 · `test_agenda_filtros` 13/13 · `test_theme`
21/21 · `test_responsive` 24/24 · `test_rotinas` 17/17 · `test_material_flow` 16/16 · `test_rdc665` 17/17 ·
`test_assistant` 20/20 · `test_cloud` 10/10 · `test_cloud_conflict` 13/13 · `test_doc_code` OK ·
`test_ingest_cancel` 14/14 · `test_local` OK · `test_realtime` 14/14. **15 arquivos, todos verdes.**

## Catálogo RQ completo: 45 registros ativos com formulário (v2.6.6) — 30/12/2026

Carga idempotente e não destrutiva das 45 RQs do catálogo (`RQ-001`..`RQ-045`, 447 campos) no SGQ Moderat, com
documento RQ ativo, versão vigente `R00` e formulário (`form_template`) ativo vinculado, preservando o baseline RDC 665
e todos os documentos, versões, rotinas, treinamentos, equipamentos, submissões e auditoria existentes. Os campos são
um modelo digital proposto a partir dos POPs/MAN-001 (não havia formulários RQ oficiais no estado); `RQ-022` usa
`batch_grid`/grade de 31 dias por categoria `Máquina de Costura` e `RQ-033` usa `single_tap` com vínculo resolvido pela
tag `OV.003` na base real e fallback para equipamento ativo de Pós-Venda/Ajuste.

### 1) Regressão automatizada — `node scripts/test_rq_catalog.mjs` (8 testes)

| Bloco | Verificação | Resultado |
|---|---|---|
| Catálogo | 45 códigos RQ-001..RQ-045 únicos e sequenciais, 447 campos, chaves únicas por RQ, tipos/opções/faixas válidos, orientações, modos rápidos, grade de RQ-022 e tag de RQ-033. | PASS |
| Criação | Estado existente com POPs/MAN: 45 documentos RQ ativos, 45 versões R00 (28/12/2026 a 28/12/2028) e 45 formulários ativos vinculados; metadados e schema conferem com o catálogo; IDs determinísticos. | PASS |
| Vínculos | Preenche apenas `related_form_template_id` nulo de rotinas/obrigações ativas e resolve referências abertas de RQ; preserva vínculos não nulos, inativos, referências já resolvidas e não-RQ; trilha append-only com seq único. | PASS |
| Idempotência | Segunda execução retorna criação/vinculação zero, `changed=false` e estado idêntico. | PASS |
| Preservação | RQ-022 existente (doc/versão/formulário/submissões) permanece intacto; RQ-033 existente sem formulário recebe apenas o template ativo; sem duplicar documentos ou formulários; nova execução é idempotente. | PASS |
| Equipamento RQ-033 | Sem OV.003 usa equipamento ativo de Pós-Venda/Ajuste; sem correspondência fica sem vínculo e não falha. | PASS |
| RDC 665 | 146 itens e baseline 126 C / 7 NC / 1 OBS / 12 NA (94,0%) intactos; `rdc_requirements`/`rdc_actions` inalterados; as 28 RQs do checklist e as 45 do catálogo retornam `rqTarget.kind="doc"` com template ativo e href de registro. | PASS |
| Integração | `boot()` e `loadDemo()` chamam `RQCatalog.ensure` (e não `migrateSettings()`); ORDER inclui `rq_catalog.js` antes de `seed.js`; `index.html` e `SGQ-Moderat.html` idênticos com catálogo/tokens v2.6.6; documentação atualizada. | PASS |

### 2) Suíte Node completa na rodada v2.6.6 (30/12/2026)
`test_rq_catalog` 8/8 · `test_pop_reader` 10/10 · `test_agenda_filtros` 13/13 · `test_assistant` 20/20 · `test_cloud` 10/10 ·
`test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_equipment_intervals` 10/10 · `test_ingest_cancel` 14/14 ·
`test_local` OK · `test_material_flow` 16/16 · `test_public_qr_scroll` 10/10 · `test_rdc665` 17/17 ·
`test_realtime` 14/14 · `test_responsive` 24/24 · `test_rotinas` 17/17 · `test_theme` 21/21.
**17 arquivos, todos verdes.**

### 3) Estado real da nuvem (workspace `moderat`)
Carga aplicada por script com backup prévio do JSON e PATCH otimista em `app_state` (sem exposição de segredos),
verificada pela API administrativa: 68 documentos (23 existentes preservados + 45 RQs ativos), 45 versões R00 e
45 formulários ativos, 81 referências RQ resolvidas, vínculos nulos de rotinas/obrigações preenchidos, baseline
RDC 665 e demais coleções preservados; auditoria 813 → 984 logs (+171 append-only).

## Correção do rótulo da RQ-038 e correção conservadora de typo (v2.6.7) — 30/12/2026

O catálogo compartilhado corrigiu o rótulo do campo `requisito_violado` da **RQ-038**:
`Requisito / procedimentoviolado` → `Requisito / procedimento violado`. O catálogo embutido (`src/rq_catalog.js`) e o
bundle foram atualizados; `RQCatalog.ensure()` ganhou a lista `label_fixes` para corrigir templates existentes de forma
conservadora (somente match exato do texto antigo), alterando apenas o `label` do campo no template ativo e na cópia da
versão vigente, com uma única entrada de auditoria append-only e sem tocar em outros campos, submissões ou logs.

### 1) Regressão automatizada — `node scripts/test_rq_catalog.mjs` (9 testes)

| Bloco | Verificação | Resultado |
|---|---|---|
| Catálogo | 45 códigos, 447 campos, chaves/tipos/opções/faixas válidos, orientações, modos rápidos, grade de RQ-022, tag de RQ-033 e rótulo corrigido da RQ-038. | PASS |
| Criação | 45 documentos RQ ativos, 45 versões R00 e 45 formulários ativos vinculados; metadados/schema do catálogo; IDs determinísticos. | PASS |
| Vínculos | Preenche apenas vínculos nulos de rotinas/obrigações ativas e referências abertas de RQ; trilha append-only. | PASS |
| Idempotência | Segunda execução retorna tudo zerado (`changed=false`) e estado idêntico. | PASS |
| Preservação | RQ-022 existente intacto; RQ-033 existente sem formulário recebe apenas o template ativo. | PASS |
| Equipamento RQ-033 | Fallback ativo de Pós-Venda/Ajuste e ausência de vínculo sem correspondência. | PASS |
| Typo RQ-038 | Match exato corrige só o label no template e na cópia da versão; outro campo e submissão intactos; 1 log append-only determinístico; segunda execução não altera nem audita; rótulo parecido com espaço no fim não é corrigido; RQ-038 nova já nasce correta. | PASS |
| RDC 665 | 146 itens e baseline 126 C / 7 NC / 1 OBS / 12 NA (94,0%) intactos; 28 RQs do checklist e 45 do catálogo abrem registro (`rqTarget.kind="doc"`). | PASS |
| Integração | `boot()`/`loadDemo()` chamam ensure e `migrateSettings()` não; ORDER inclui `rq_catalog.js`; bundle idêntico com tokens v2.6.7; docs atualizados. | PASS |

### 2) Suíte Node completa na rodada v2.6.7 (30/12/2026)
`test_rq_catalog` 9/9 · `test_pop_reader` 10/10 · `test_agenda_filtros` 13/13 · `test_assistant` 20/20 · `test_cloud` 10/10 ·
`test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_equipment_intervals` 10/10 · `test_ingest_cancel` 14/14 ·
`test_local` OK · `test_material_flow` 16/16 · `test_public_qr_scroll` 10/10 · `test_rdc665` 17/17 ·
`test_realtime` 14/14 · `test_responsive` 24/24 · `test_rotinas` 17/17 · `test_theme` 21/21.
**17 arquivos, todos verdes.**

### 3) Estado real da nuvem (workspace `moderat`)
Script com backup prévio e PATCH otimista em `app_state`: apenas o `label` do campo `requisito_violado` no template
ativo da RQ-038 (`00000000-0000-4000-8000-300000000038`) e na cópia da versão R00 foi alterado para
`Requisito / procedimento violado`; 1 log append-only novo (`rqseed-audit-fix-RQ-038-00000000-0000-4000-8000-300000000038`,
auditoria 984 → 985). Nenhum outro campo, documento, versão, formulário, submissão, requisito RDC ou log existente foi alterado.

## Meu Dia consistente e baixa lógica de NC/CAPA automáticas (v2.6.8) — 30/12/2026

| Caso | Verificação | Resultado |
|------|-------------|-----------|
| Ingestão IA no Meu Dia | `ingestionQueue()` (última versão viva por upload): 22 uploads vivos, 25 jobs `ready_review` antigos de uploads já aprovados não contam; Rascunhos de IA 0, sem ação "revisar IA", fluxo Enviados 22 · Extração IA 0 · Revisão do RT 0 · Ativados 22 · Ciência 0/7. | PASS |
| Equipamentos ativos | `equipmentIsActive` exclui `Inativo` e `is_active === false` de contadores, `equipmentCriticalAlerts()` e KPI de calibração; `equipmentPlanSummary()` conta equipamentos ativos distintos: 15 (0 atrasados · 15 vencem em breve); `planStatus()` do inativo inalterado para ficha/QR. | PASS |
| Baixa lógica NC/CAPA | `reconcileAutoOverdueNCs()` baixa 35 NCs + 35 CAPAs `auto_overdue` de equipamentos inativados (status `voided`, sem exclusão física), 70 eventos `void` na trilha com motivo/TAG/RN-003; idempotente na 2ª execução; NCs manuais, de equipamento ativo e fechadas preservadas. | PASS |
| Reativação | `setEquipmentStatus(..., 'Inativo')` baixa na hora; `checkOverdueOrdersForNC()` não recria para inativo, não duplica para ativo e, após reativação com ordem ainda vencida, abre nova NC (a baixada não bloqueia o `exists`); nova inativação baixa a nova. | PASS |
| UI/versão/build/docs | Lista de NCs oculta baixadas por padrão com "Mostrar baixadas"; ficha em leitura com banner de baixa; `STATUS_LABEL`/`humanAction` para `voided`/`void`; v2.6.8 nos fontes; `index.html` e `SGQ-Moderat.html` idênticos; README/ASSUMPTIONS/plano de testes atualizados. | PASS |

### 2) Suíte Node completa na rodada v2.6.8 (30/12/2026)
`test_meudia_consistencia` 9/9 (novo) · `test_agenda_filtros` 13/13 · `test_assistant` 20/20 · `test_cloud` 10/10 ·
`test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_equipment_intervals` 10/10 · `test_ingest_cancel` 14/14 ·
`test_local` OK · `test_material_flow` 16/16 · `test_pdf_layout` 7/7 · `test_pop_reader` 10/10 ·
`test_public_qr_scroll` 10/10 · `test_rdc665` 17/17 · `test_realtime` 14/14 · `test_responsive` 24/24 ·
`test_rotinas` 17/17 · `test_rq_catalog` 9/9 · `test_theme` 21/21. **19 arquivos, todos verdes.**

### 3) Estado real da nuvem (workspace `moderat`)
Backup prévio do `app_state` e PATCH condicional por `updated_at`: 35 NCs e 35 CAPAs automáticas (`auto_overdue`) de
equipamentos inativados receberam baixa lógica (`status: "voided"` + metadados da baixa) e 70 eventos append-only
`action: "void"` (35 `non_conformities` + 35 `capas`), com ator `Sistema (reconciliação automática)` e motivo citando a
TAG do equipamento e a RN-003. Nenhum registro foi excluído fisicamente; demais coleções preservadas (Documentos 0,
Reclamações 0, Treinamentos 7, Rotinas 54/54, 22 uploads vivos, 58 jobs, 28 equipamentos, 85 planos).

## Registros vinculados nas RQs/documentos (v2.6.9) — 30/12/2026

| Caso | Verificação | Resultado |
|------|-------------|-----------|
| RQ-022 (limpeza das máquinas) | `rqLinkedRecords('RQ-022')` reúne os logs de limpeza do histórico dos equipamentos (QR público + manual assinado) e as execuções de rotina concluídas; a submissão assinada do RQ não é duplicada por log/rotina com `form_submission_id`; execuções pendentes/ignoradas não contam; OV.003 (`single_tap` da RQ-033) não entra na RQ-022. No snapshot real: 22 registros (19 logs + 3 rotinas). | PASS |
| RQ-025 / RQ-033 / RQ-021 | RQ-025 recebe logs não-limpeza (corretiva etc.) + rotinas ligadas por código/ID (a rotina antiga de limpeza com título igual não migra para RQ-022); RQ-033 recebe só a limpeza dos equipamentos vinculados ao seu template; RQ-021 só suas execuções. | PASS |
| NCs/CAPAs baixadas | RQ-038 e RQ-042 listam NCs/CAPAs `voided` com resultado “Baixada (cancelada)”, tom neutro, `voided: true` e motivo da baixa — histórico, sem contar como pendência ativa; NC/CAPA abertas mantêm tom de alerta. | PASS |
| Demais fontes | Cópias controladas (RQ-012), treinamentos (RQ-005), ciências assinadas da versão (POP/MAN), fornecedores/avaliações/inspeções/recebimentos/volumes (RQ-009/010/045/026), produção (RQ-020/044), mudanças (RQ-031/032), reclamações/recall (RQ-034..037), auditorias (RQ-039..041), FMEA (RQ-006..008) e revisões gerenciais (RQ-002) recebem apenas os registros do seu escopo. | PASS |
| PDF do documento | `documentPDF(RQ-022)` gera a seção “Registros vinculados” com contagem, assinaturas, baixadas e tabela paginada contendo as máquinas e responsáveis dos logs. | PASS |
| UI/versão/build/docs | Aba “Registros” em `documento_detalhe` (com `?tab=records`), contador real nos cartões de formulários e histórico no modo rápido em lote/1 toque; v2.6.9 nos fontes; `index.html` e `SGQ-Moderat.html` idênticos; README/ASSUMPTIONS/plano de testes atualizados. | PASS |

### 2) Suíte Node completa na rodada v2.6.9 (30/12/2026)
`test_rq_records` 10/10 (novo) · `test_agenda_filtros` 13/13 · `test_assistant` 20/20 · `test_cloud` 10/10 ·
`test_cloud_conflict` 13/13 · `test_doc_code` OK · `test_equipment_intervals` 10/10 · `test_ingest_cancel` 14/14 ·
`test_local` OK · `test_material_flow` 16/16 · `test_meudia_consistencia` 9/9 · `test_pdf_layout` 7/7 · `test_pop_reader` 10/10 ·
`test_public_qr_scroll` 10/10 · `test_rdc665` 17/17 · `test_realtime` 14/14 · `test_responsive` 24/24 ·
`test_rotinas` 17/17 · `test_rq_catalog` 9/9 · `test_theme` 21/21. **20 arquivos, todos verdes.**

### 3) Estado real da nuvem (snapshot de 30/12/2026, workspace `moderat`)
O agregador foi conferido contra o snapshot real (`form_submissions: []`): RQ-022 = 22 (18 logs via QR + 1 manual assinado + 3 rotinas),
RQ-021 = 16, RQ-025 = 4, RQ-038 = 72, RQ-042 = 36, RQ-012 = 2, RQ-033 = 0, RQ-005 = 0; POP-008 = 19 execuções de rotina;
MAN-001 = 1 ciência assinada + 1 rotina. Nenhuma alteração de dados foi necessária no servidor (o agregador apenas lê o estado existente).

## Conformidade RDC 665 honesta: baseline histórico, situação atual Pendente e reanálise (v2.7.0) — 30/12/2026

| Caso | Verificação | Resultado |
|------|-------------|-----------|
| Seed e baseline | 146 itens únicos; baseline histórico 126 C / 7 NC (22, 24, 25, 26, 39, 76, 86) / 1 OBS (14) / 12 NA (35, 55, 57, 75, 80, 82, 137–142); 94,0% (126/134); situação atual toda `Pendente`, campos atuais vazios, `rdc_actions` 0, `rdc_evaluations` 0; `ensure` repetido idempotente. | PASS |
| Migração legada idempotente | Estado no formato antigo (current = baseline + 8 planos seed) → 146 `Pendente`, histórico `baseline` + `reanalise` (nota "Reanálise 30/12/2026… baseline histórico"), 0 planos seed, baseline inalterado, `reanalysis_items` 146; 2ª execução não duplica histórico nem recria planos; itens com responsável/plano real, evidência, `last_evaluation`, histórico `vinculo` ou observação **não** são migrados; item NC atual remanescente ganha plano `source: 'requisito'` com ator real. | PASS |
| Validações e planos atuais | NC/OBS exigem responsável e plano (mensagem cita só NC/OBS; sem fallback do seed); `Pendente` e `Em análise` não exigem plano nem geram plano; NC/OBS atuais geram PA-665 com `source: 'requisito'`, `origin` = status atual, `occurrence` vazia, ator/data reais; 7 NCs + 1 OBS do baseline não viram planos. | PASS |
| Tratamento e permissões | `Em andamento` livre; `Concluída`/`Validada` exigem evidência de eficácia; `Validada` exige `A` (RT/Diretoria); matriz `conformidade_rdc` e auditor temporário sem regressão. | PASS |
| Filtros e vínculos | Filtros refletem a situação atual (Pendente por padrão; NC/OBS/NA só após avaliação; `demand` = NC/OBS atuais); vínculos POP/MAN/RQ editáveis com histórico/auditoria; cobertura por documento é vínculo documental e fica `pct: null`/pendente sem itens avaliados. | PASS |
| Avaliações internas | Ciclo `AV-RDC-AAAA-NNN` registra os 146 itens; aplicar sem responsável/plano em NC/OBS é bloqueado e nada muda; `Pendente` não exige plano; aplicar atualiza status/histórico e nunca altera o baseline; reaplicar bloqueado (409). | PASS |
| UI honesta (sem DOM) | Card "% Conformidade atual" = "Não avaliada" com "0 de 146 reavaliados · baseline out/2023 (histórico): 94,0% — não é conformidade atual"; alerta de situação não avaliada; capítulos `—` sem avaliados; badge do documento "RDC 665: N requisito(s) vinculado(s)" + "pendente de reavaliação" (sem verde/%); aba Cobertura com "Avaliação atual"; detalhe com "situação atual diferente do baseline", "não reavaliado na situação atual" e rótulos "obrigatório para NC / OBS"; ausência das frases antigas que equiparavam baseline a situação atual/planos. | PASS |
| Diagnóstico e aba Planos | `rdcDiagnostics`/`rdcDiagHtml` contam formulários, POP/MAN ativos, avaliações, auditorias, treinamentos, NCs/CAPAs válidas × anuladas, fornecedores/avaliações, riscos, revisões gerenciais, lotes, inspeções de recebimento, rotinas concluídas e rotinas concluídas sem formulário/evidência; aviso "Nenhum item foi declarado conforme automaticamente; a avaliação é do RT/auditor."; aba Planos vazia explica que 7 NCs + 1 OBS do baseline são histórico e não viraram planos. | PASS |
| CSV / PDF / Dossiê | CSV com BOM, `;`, 147 linhas, colunas de baseline rotuladas como histórico, 146 `Pendente (Pendente)` e 7 `Não conforme (NC)` só na coluna baseline; exportação filtrada por NC atual; PDF `%PDF-`/`%%EOF` com avisos de situação não avaliada e baseline histórico; pacote do Dossiê (PDF + CSV) íntegro. | PASS |
| Assistente IA | `totals.rdc665`: total 146, C/NC/OBS/NA 0, Pendente 146, `pct: null`, `evaluated: 0`, baseline histórico 126/7/1/12 (94,0%) com `baseline_historical: true`, `actions_total: 0`, `evaluations: 0`, `percent_rule` atualizada; `rdc665_actions` vazio; `rdc665_doc_coverage` com `pct: null`; highlight e busca mostram "situação atual não avaliada/pendente (baseline histórico: 94,0%)"; cenário com NC/OBS atuais + avaliação aplicada (C=1, NC=1, OBS=1, Pendente=143, 33,3%); prompt proíbe apresentar o baseline como conformidade atual; auditor temporário recebe as seções (V) e read_only. | PASS |
| Não regressão | `DB.empty` mantém todas as chaves + coleções novas vazias; `migrateSettings` cria baseline Pendente e 0 planos; `RDC_STATUS`, `RDC_ACTION_STATUS`, `RDC665.DEMAND_STATUSES = ['NC','OBS']`, help de Pendente e rota inalterados. | PASS |
| `test_rq_catalog` | Baseline histórico intacto (126/7/1/12, 94,0%) e situação atual Pendente/0 planos após `RQCatalog.ensure`; 28 RQs do checklist abrem registro. | PASS |
| Dados reais `moderat` | Backup em temp, dry-run validado, PATCH otimista (`updated_at` 19:57:23.296Z → 20:03:12.119Z) e conferência pela API: 146 `Pendente`, `evidence` vazio nos 146, `last_evaluation` nulo, histórico 2 eventos/item (`baseline` + `reanalise`), `rdc_actions: 0`, `rdc_evaluations: 0`, baseline 126/7/1/12 (94,0%) inalterado, `meta.rdc665.reanalysis_version: 2026-12-30.1`/`reanalysis_items: 146`, 1 log append-only (`rdc665-reanalise-2026-12-30-audit`, seq 1081); nenhuma outra coleção alterada (68 documentos, 1 `form_submissions`, 37 rotinas, 859 execuções, 35 NCs, 35 CAPAs, 28 equipamentos, 53 assinaturas). | PASS |

### 2) Suíte Node completa na rodada v2.7.0 (30/12/2026)
`test_agenda_filtros` 13/13 · `test_assistant` 20/20 · `test_cloud` 10/10 · `test_cloud_conflict` 13/13 ·
`test_doc_code` OK · `test_equipment_intervals` 10/10 · `test_ingest_cancel` 14/14 · `test_local` OK ·
`test_material_flow` 16/16 · `test_meudia_consistencia` 9/9 · `test_pdf_layout` 8/8 · `test_pop_reader` 10/10 ·
`test_public_qr_scroll` 10/10 · `test_rdc665` 20/20 · `test_realtime` 14/14 · `test_responsive` 24/24 ·
`test_rotinas` 17/17 · `test_rq_catalog` 9/9 · `test_rq_records` 10/10 · `test_theme` 21/21.
**20 arquivos, todos verdes.** Build regenerado (`SGQ-Moderat.html` e `index.html` idênticos, v2.7.0).
Testes Python/Playwright/PostgreSQL seguem sem execução neste ambiente (sem Python); a UI foi verificada
pelos helpers de HTML sem DOM e pela suíte estática do bundle.

## Limitações dos testes (honestidade)
- **Rodada v2.6.9 (30/12/2026):** a suíte Node inteira passou (20 arquivos, incluindo o novo `test_rq_records.mjs` com 10 blocos).
  A aba “Registros” e o PDF da RQ-022 foram verificados em Chrome real headless sobre o estado real; testes
  Python/Playwright/PostgreSQL seguem sem execução neste ambiente.
- **Rodada v2.6.8 (30/12/2026):** a suíte Node inteira passou (19 arquivos, incluindo o novo `test_meudia_consistencia.mjs`
  com 9 blocos). A baixa lógica no estado real foi conferida pela API administrativa do Supabase; testes
  Python/Playwright/PostgreSQL seguem sem execução neste ambiente.
- **Rodada v2.6.7 (30/12/2026):** a suíte Node inteira passou (17 arquivos; `test_rq_catalog.mjs` com 9 blocos). A correção
  no estado real foi conferida pela API administrativa do Supabase; testes Python/Playwright/PostgreSQL seguem sem
  execução neste ambiente.
- **Rodada v2.6.6 (30/12/2026):** a suíte Node inteira passou (17 arquivos, incluindo o novo `test_rq_catalog.mjs`).
  A carga no estado real foi conferida pela API administrativa do Supabase; testes Python/Playwright/PostgreSQL seguem
  sem execução neste ambiente. Os campos dos formulários RQ são um modelo digital proposto a partir dos POPs/MAN-001;
  ajustes específicos de equipamento/área podem ser feitos pela revisão normal de documentos.
- **Rodada v2.6.5 (30/12/2026):** a suíte Node inteira passou (15 arquivos, incluindo o novo
  `test_equipment_intervals.mjs`). O reparo dos dados e a atualização da função SQL pública foram aplicados no
  projeto Supabase real e conferidos pela API; a gravação de um novo registro via QR público não foi repetida para
  não criar linhas artificiais no histórico do equipamento. Testes Python/Playwright/PostgreSQL seguem sem execução
  neste ambiente.
- **Rodada v2.6.4 (30/12/2026):** a suíte Node inteira passou (14 arquivos, incluindo o novo
  `test_public_qr_scroll.mjs`). A rolagem da página pública foi confirmada em **Chrome real headless**
  (390×844) por medição de `scrollHeight`/`scrollY` e pelo botão de salvar visível; **Samsung Internet em
  aparelho físico não foi testado**. Os testes **Python** (`test_smoke.py`, `test_flows.py`, `test_sql.py`,
  `test_mobile.py`, `test_preview.py`, `test_supabase.py`, `test_zod.cjs`) seguem sem execução neste ambiente
  (sem Python/PostgreSQL/Playwright/`zod`).
- **Rodada v2.6.3 (30/12/2026):** a suíte Node inteira passou (13 arquivos, incluindo o novo `test_agenda_filtros.mjs`).
  A Agenda foi coberta por testes de domínio/filtro (lista padrão só de abertas, histórico, execução,
  persistência) e por verificações estáticas de UI, atalho “Ver histórico”, calendário/visão anual/obrigações
  sob demanda, bundle e documentação. Os testes **Python** (`test_smoke.py`, `test_flows.py`, `test_sql.py`,
  `test_mobile.py`, `test_preview.py`, `test_supabase.py`, `test_zod.cjs`) seguem sem execução neste ambiente
  (sem Python/PostgreSQL/Playwright/`zod`).
- **Rodada v2.6.2 (30/12/2026):** a suíte Node inteira passou (12 arquivos, incluindo o novo `test_theme.mjs`).
  A auditoria de tema foi feita em **Chrome real headless** (Playwright) com script temporário **não versionado**
  (não substitui `test_mobile.py`/`test_smoke.py` no CI); as capturas de tela ficaram fora do repositório.
  **Samsung Internet em aparelho físico não foi testado** (não havia dispositivo disponível) — a detecção de
  “site para computador” foi validada simulando `screen.width = 390` com viewport 980/1280 px no Chrome; o
  comportamento do menu “Site para computador” de cada navegador pode variar. A impressão foi verificada só por
  regras CSS (`@media print`), não em impressora física; a leitura de QR por câmera também não foi exercitada.
  Os testes **Python** (`test_smoke.py`, `test_flows.py`, `test_sql.py`, `test_mobile.py`, `test_preview.py`,
  `test_supabase.py`, `test_zod.cjs`) seguem sem execução neste ambiente (sem Python/PostgreSQL/Playwright/`zod`).
- **Rodada v2.6.1 (30/12/2026):** a suíte Node inteira passou (11 arquivos). O fluxo de rotinas foi
  coberto por teste de domínio (12 blocos) + verificações estáticas (5) e por smoke jsdom do modal
  sobre o build; a assinatura por PIN/senha foi exercitada com o serviço de assinatura simulado no
  jsdom, não em dispositivo físico. Os testes **Python** (`test_smoke.py`, `test_flows.py`,
  `test_sql.py`, `test_mobile.py`, `test_preview.py`, `test_supabase.py`, `test_zod.cjs`) **não foram
  executados** por ausência de Python/PostgreSQL/Playwright/`zod` neste ambiente. O CSS novo dos
  cartões de resultado (`.res-opts`/`.res-opt`) foi verificado estaticamente e por auditoria de layout
  no harness; recomenda-se rodar `test_mobile.py`/`test_smoke.py` no CI com Playwright.
- **Rodada v2.6.0 (30/12/2026):** a suíte Node inteira passou (10 arquivos). Os testes **Python**
  (`test_smoke.py`, `test_flows.py`, `test_sql.py`, `test_mobile.py`, `test_preview.py`,
  `test_supabase.py`, `test_zod.cjs`) **não foram executados** por ausência de Python/PostgreSQL/
  Playwright/`zod` neste ambiente. A responsividade foi validada em **Chrome real** por harness de
  iframe temporário (não versionado; não substitui `test_mobile.py` no CI) e o fluxo de volumes por
  teste de domínio + smoke jsdom. O **leitor de QR pela câmera** não foi exercitado com câmera física
  (o parsing de token/URL/payload offline foi testado no domínio); a **impressão física** dos rótulos
  não foi testada (o PDF A4 de 8 e 4 etiquetas é gerado e o registro de impressão é validado).
  O `loadDemo` deixou de falhar em `POP-010`; o harness Chrome carregou a demo duas vezes no mesmo
  perfil descartável sem erro (a carga é idempotente o suficiente para o conjunto de demonstração).
- **Rodada v2.5.0 (30/12/2026):** a suíte Node foi executada integralmente (`test_assistant` 20/20,
  `test_cloud` 10/10, `test_cloud_conflict` 13/13, `test_doc_code` OK, `test_ingest_cancel` 14/14,
  `test_local` OK, `test_rdc665` 17/17, `test_realtime` 14/14). Os testes **Python** (`test_smoke.py`,
  `test_flows.py`, `test_sql.py`, `test_mobile.py`, `test_zod.cjs`) **não foram executados nesta
  rodada** porque o ambiente não tinha Python/PostgreSQL nem `zod` instalados; a verificação de UI
  equivalente para o módulo novo foi feita com jsdom (acima), não com Playwright. Rodar a suíte Python
  completa no ambiente de sempre antes de promover o build a produção.
- Provedores externos de IA **não** foram chamados (sem credenciais): testou-se contrato, mascaramento, bloqueio e motor local. A **IA SGQ (nuvem)** foi validada com a chave real da empresa em 29/12/2026 (respostas de leitura e proposta de rotina cancelada).
- OCR foi testado com uma foto de documento sintético (qualidade 0,94); fotos muito ruins ficam em confiança baixa por design.
- `test_sql.py` usa PostgreSQL 16 embutido (sem pgcrypto/pgmq), simulando `authenticated` com `request.jwt.claim.sub`; no Supabase a sessão vem do JWT real.
