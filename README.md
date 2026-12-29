# SGQ Moderat — Sistema Web de Gestão da Qualidade (RDC Anvisa 665/2022)

Sistema completo de gestão da qualidade para a **Moderat Confecções Ltda.** (fabricante de malhas
e vestimentas de compressão pós-cirúrgicas — produtos médicos, AFE 8.17664-2), construído a
partir do PRD Técnico v2.0 e alinhado à **RDC Anvisa 665/2022**.

**Demonstração online:** <https://sgq-moderat-vx4q.zai-ai.site> — senha de demonstração `Moderat@2026` (conta do RT); no "Meu Dia" clique em "Carregar conjunto de demonstração".

## O que é

Aplicação web responsiva (mobile-first) com perfil visual no estilo SciNote e um diferencial
central: **Motor de Ingestão Inteligente de Documentos por IA**. O Responsável Técnico envia os
POPs, MAN e RQs da fábrica (.docx, .xlsx, .pdf ou foto) e o sistema extrai — com âncora de
origem e pontuação de confiança — documentos controlados, rotinas da agenda, formulários
digitais, planos de manutenção, treinamentos, vínculos cruzados e KPIs. **Nada vale antes da
revisão humana e da assinatura eletrônica do RT** (human-in-the-loop).

Módulos: Ingestão IA · Documentos e Lista Mestra · Agenda de Rotinas · Equipamentos com QR Code
e matriz multi-manutenção · RQs dinâmicos com lançamento rápido (PIN de 6 dígitos) · Produção e
rastreabilidade de lote (DHR) com FEFO e importação do ERP · Fornecedores · Treinamentos com
ciência automática · Não Conformidades, CAPA e Controle de Mudanças · Reclamações e
tecnovigilância · Auditorias e FMEA · KPIs e Revisão Gerencial · Dossiê de Inspeção Anvisa ·
Trilha de auditoria ALCOA+ imutável · Tema claro/escuro · Backup/Restauração.

## Como usar

**Opção 1 — abrir direto:** baixe/clon e abra `index.html` no Chrome, Edge ou Firefox.
Funciona offline; os dados ficam no navegador (IndexedDB). Na tela de acesso use a senha de
demonstração `Moderat@2026` (conta do RT) e clique em **"Carregar conjunto de demonstração"**.

**Opção 2 — GitHub Pages (já ativo):** o app também está publicado em
<https://projecgenheath.github.io/sgq-moderat/> (Settings → Pages → Deploy from a branch → `main` / root).

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `index.html` | Aplicação completa (HTML+CSS+JS embutidos, ~670 KB, sem dependências) |
| `src/` | Código-fonte modular (`core`, `ui`, `pdf`, `parsers`, `ai`, `ingestion`, `seed`, `domain`, páginas) |
| `scripts/` | `build.mjs` (gera o arquivo único) + testes automatizados |
| `migrations/` | PostgreSQL: 46 tabelas (Seção 8), **Row Level Security**, 129 políticas, trilha automática append-only |
| `schemas/` | Contratos da IA: JSON Schema 2020-12 + Zod (TypeScript) |
| `tests/plano-testes.md` | CT-001 a CT-018 mapeados para implementação e evidências |
| `exemplos/` | Documentos sintéticos (.docx/.xlsx/.pdf/.png) para testar a ingestão |
| `ASSUMPTIONS.md` | Todas as suposições técnicas registradas (exigência da Seção 0.4 do PRD) |
| `.env.example` | Variáveis para o stack de produção (Supabase/Vercel, IA, OCR, SMTP) |

## Reconstruir e testar

```bash
node scripts/build.mjs            # gera index.html a partir de src/
node scripts/test_local.mjs       # motor local de extração (Node)
python3 scripts/test_smoke.py     # E2E — 72 verificações (Playwright + pypdf)
python3 scripts/test_flows.py     # E2E — 43 verificações
python3 scripts/test_preview.py   # pré-visualização com armazenamento bloqueado — 8
python3 scripts/test_sql.py       # PostgreSQL real — 27 (pip install pgserver)
npm i zod && node scripts/test_zod.cjs
```

## Produção

O app de arquivo único é autocontido (dados por navegador). Para multiusuário real, use o
stack recomendado no PRD: **Next.js + Supabase** (Postgres + Auth + Storage + RLS) com as
migrations deste repositório e fila `pgmq` para OCR/IA. Limitações e decisões registradas em
[`ASSUMPTIONS.md`](ASSUMPTIONS.md) (ex.: provedores de IA externos não testados com chaves
reais; canal de e-mail simulado; regra de prazo Notivisa só com configuração da empresa —
**nenhum prazo legal é inventado**).

---
Projeto entregue conforme o PRD "ESPECIFICAÇÃO DE REQUISITOS DE SOFTWARE (PRD TÉCNICO
AUTOSSUFICIENTE) v2.0" (28/12/2026). Conteúdo de demonstração é ilustrativo e não substitui
os procedimentos reais da fábrica.
