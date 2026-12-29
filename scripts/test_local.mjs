// Teste do motor local de regras + validador em Node (sem navegador)
import { readFileSync } from 'node:fs';
const src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const api = new Function(src('core.js') + '\n' + src('ai.js') + '\n' + src('seed.js') + '\n; return { LocalExtractor, SAMPLE_DOCS, validateSchema, INGESTION_SCHEMA, semanticCheck, maskPII, activeDocByCode: () => null };')();
let fails = 0;
for (const def of api.SAMPLE_DOCS) {
  const blocks = def.blocks.map((b, i) => ({ ...b, id: (b.type === 'table' ? 't' : 'p') + (i + 1), page: 1 }));
  try {
    const out = api.LocalExtractor.extract(blocks); if (def.rev) out.document_metadata.revision = def.rev;
    const errs = api.validateSchema(out, api.INGESTION_SCHEMA); const warns = api.semanticCheck(out, blocks);
    const m = out.document_metadata; const bad = errs.length > 0; if (bad) fails++;
    console.log(`${bad ? 'FAIL' : 'OK  '} ${def.code} ${def.rev} → ${m.code} ${m.doc_type} "${m.title.slice(0, 40)}" rev ${m.revision} emis ${m.issue_date} val ${m.expiry_date} conf ${m.confidence.toFixed(2)} | rot ${out.routines.length} evt ${out.event_triggers.length} form ${out.form_template ? out.form_template.fields.length + 'c/' + out.form_template.print_orientation + '/' + out.form_template.quick_mobile_mode : '-'} eq ${out.equipment_plans.length} xr ${out.cross_references.length} tr ${out.training_targets.length} kpi ${out.kpis.length}`);
    out.routines.forEach((r) => console.log(`      rot: ${r.frequency_type}/${r.interval_days} conf ${r.confidence.toFixed(2)} rq ${(r.related_rq_codes || []).join(',')} — ${r.exact_rule.slice(0, 70)}`));
    out.equipment_plans.forEach((p) => console.log(`      eq: ${p.equipment_scope} ${p.maintenance_type} ${p.interval_days} ${JSON.stringify(p.acceptable_range)} conf ${p.confidence}`));
    if (out.form_template) console.log(`      form: ${out.form_template.print_orientation} rows ${out.form_template.rows_per_page} quick ${out.form_template.quick_mobile_mode} grid ${JSON.stringify(out.form_template.grid)} fields: ${out.form_template.fields.map((f) => f.label + ':' + f.type).join(', ')}`);
    if (errs.length) console.log('      ERRS', errs); if (warns.length) console.log('      warns', warns);
  } catch (e) { fails++; console.log('FAIL', def.code, e.stack.split('\n').slice(0, 3).join(' | ')); }
}
const mp = api.maskPII('Contato: 5199999-1234, CPF 123.456.789-09, paciente: Maria da Silva, e-mail x@y.com');
console.log('maskPII:', mp);
console.log(fails ? `${fails} falha(s)` : 'TODOS OK');
