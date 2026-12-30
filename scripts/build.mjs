#!/usr/bin/env node
/* Empacota o SGQ Moderat em um único HTML autocontido (CSS + JS embutidos). */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const src = join(root, 'src');
const ORDER = ['vendor/qrcode.js', 'core.js', 'rq_catalog.js', 'supabase.js', 'ui.js', 'pdf.js', 'parsers.js', 'ai.js', 'ingestion.js', 'seed.js', 'domain.js', 'material_flow.js', 'rdc665_data.js', 'rdc665.js', 'assistant_context.js', 'assistant_actions.js', 'assistant_ai.js', 'assistant_ui.js', 'page_meudia.js', 'page_ingestao.js', 'page_conformidade_rdc.js', 'page_documentos.js', 'page_agenda.js', 'page_formularios.js', 'page_equip.js', 'page_producao.js', 'page_fornecedores_treinamentos.js', 'page_materiais.js', 'page_nc.js', 'page_reclamacoes_auditorias.js', 'page_kpis_dossie.js', 'page_admin.js', 'app.js'];
const css = readFileSync(join(src, 'style.css'), 'utf8');
const guard = readFileSync(join(src, 'viewport_guard.js'), 'utf8');
const js = ["'use strict';", ...ORDER.map((f) => `/* ===== ${f} ===== */\n` + readFileSync(join(src, f), 'utf8'))].join('\n');
const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f3d3a">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="color-scheme" content="light dark">
<meta name="description" content="SGQ Moderat — Sistema Web de Gestão da Qualidade (RDC Anvisa 665/2022) com Ingestão Inteligente de Documentos por IA, trilha de auditoria ALCOA+, assinatura eletrônica, agenda de rotinas, equipamentos com QR Code e Dossiê de inspeção.">
<title>SGQ Moderat — Sistema de Gestão da Qualidade</title>
<script>
${guard}
</script>
<style>
${css}
</style>
</head>
<body>
<div id="toasts"></div>
<script>
${js}
</script>
</body>
</html>
`;
const out = process.argv[2] || join(root, 'SGQ-Moderat.html');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(0);
console.log(`OK: ${out} (${kb} KB, ${html.split('\n').length} linhas)`);
