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
schemas/ingestion.schema.json  Contrato JSON Schema 2020-12 da saída do LLM
schemas/ingestion.zod.ts    Mesmo contrato em Zod (TypeScript)
src/                        Código-fonte modular (core, ui, pdf, parsers, ai, ingestion, seed, domain, páginas)
scripts/                    build do arquivo único + testes automatizados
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
   Produção · Fornecedores · Treinamentos · NCs/CAPA/Mudanças · Reclamações · Auditorias/FMEA ·
   KPIs e Revisão Gerencial · Dossiê Anvisa · Configurações.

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

# 2.2 Variáveis de ambiente
cp .env.example .env    # preencha DATABASE_URL, SUPABASE_*, AI_*, SMTP_*

# 2.3 Acesso inicial do RT: convite pelo provedor de autenticação
#     (o seed NÃO grava senha) e vínculo em users.auth_id; troca obrigatória no 1º acesso.

# 2.4 Testes
node scripts/test_local.mjs        # extrator local
node scripts/test_ingest_cancel.mjs  # exclusão lógica da fila de ingestão (RN-003/CT-013)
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
| Limite de resposta | secret `AI_MAX_TOKENS` no Supabase | 16384 tokens |
| Mascaramento LGPD | `AI_MASK_PII` | ligado — CPF, telefone, e-mail, RG e nomes são substituídos por marcadores antes do envio |
| Não treinamento | checkbox "contrato garante não treinamento / ZDR" | obrigatório somente para provedores externos configurados no navegador |
| Teto mensal | `AI_MONTHLY_TOKEN_LIMIT` | 500.000 tokens, alerta aos 80% |
| OCR | `TESSERACT_CDN`, `PDFJS_CDN`, `OCR_MAX_PAGES` | CDN jsDelivr (internet), 100 páginas |

Outros provedores continuam disponíveis em Configurações › IA (`local`, `openai`, `anthropic`,
`gemini`, `openai-compatible`); nesses casos a chave fica somente no navegador e não é sincronizada.
A saída é sempre validada pelo contrato (`schemas/ingestion.schema.json`); falha ⇒ 3 tentativas com
espera exponencial e mensagem clara; **nada é ativado**.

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
- **Tema claro/escuro** alternável (topo e tela de login), persistente e respeitando a preferência do sistema (`prefers-color-scheme`).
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

## 3.12) ☁ Nuvem (Supabase) — persistência multi-dispositivo
O workspace completo (estado JSON do aplicativo de arquivo único) pode ser salvo no **projeto
Supabase da empresa** (tabela `app_state`, RLS): os mesmos dados passam a existir em todos os
dispositivos e sobrevivem à limpeza do navegador. Cada usuário autentica na nuvem com o
**mesmo e-mail/senha** do SGQ (Supabase Auth); `anon` não acessa nada e **DELETE é negado** (RN-003).

**Instalação (uma vez por projeto):**
1. Execute `sql/setup-supabase.sql` no SQL Editor do Supabase;
2. Provisione os usuários (mesmo e-mail/senha): botão "Provisionar usuários" em
   Configurações › ☁ Nuvem (com a chave secreta de administrador, opcional e só no navegador do RT)
   ou em Authentication › Users;
3. O app já vem com o URL do projeto e a chave pública (publishable) padrão em
   `src/supabase.js`; para usar outro projeto, informe URL e chave em Configurações › ☁ Nuvem.
   A chave **secreta** nunca é embutida no app: fica apenas no servidor ou, opcionalmente, no
   navegador do RT para provisionar usuários.

**Comportamento:** ao entrar, o app conecta à nuvem e sincroniza; dispositivo novo **restaura
automaticamente** os dados; cada alteração salva sobe para a nuvem (atraso curto); se outro
dispositivo gravou antes, o app avisa o conflito e pergunta o que fazer (trava otimista por
`updated_at`); logout encerra a sessão da nuvem. Sem conexão, o app continua 100% funcional
offline (IndexedDB) e sincroniza quando voltar. **Limitações:** anexos (PDF/fotos) continuam
locais por dispositivo (sincronize via backup exportar/restaurar); sincronização é do workspace
completo, não registro a registro — para o modelo multiusuário completo (46 tabelas, RLS por
linha), use o pacote de produção (Next.js + migrations).
**Testes:** `python3 scripts/test_supabase.py` — 12 verificações com servidor simulado
(configuração, autenticação, primeiro envio, sincronização automática, restauração em
dispositivo novo, logout) — 12/12. `node scripts/test_cloud.mjs` — 7 verificações unitárias
(configuração padrão, cabeçalhos do PATCH, chamada administrativa, teste de conexão,
primeiro envio e restauração em dispositivo novo) — 7/7.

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

Todas as suposições e como mudar cada uma: [`ASSUMPTIONS.md`](ASSUMPTIONS.md).
Evidências de aceite: [`tests/plano-testes.md`](tests/plano-testes.md).
