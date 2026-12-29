/* Valida o contrato Zod (schemas/ingestion.zod.ts) contra saídas reais do motor
 * local de regras e contra entradas inválidas. Requer Node 22+ e `npm i zod`.
 * Uso: node scripts/test_zod.cjs   (raiz do pacote)   */
const fs = require('fs'); const path = require('path'); const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
globalThis.AppError = class extends Error { constructor(m, c) { super(m); this.code = c; } };
let z; try { z = require('zod'); } catch (e) { console.error('Instale o zod: npm i zod'); process.exit(2); }

// Transpilação mínima do .ts (remoção de tipos) para execução sem bundler
let ts = read('schemas/ingestion.zod.ts')
  .replace("import { z } from 'zod';", "const { z } = __ZOD__;")
  .replace(/export type .*;/g, '').replace(/export const /g, 'const ').replace(/ as const/g, '');
const tmp = path.join(os.tmpdir(), 'ingestion.zod.test.cjs');
fs.writeFileSync(tmp, 'const __ZOD__ = require("zod");\n' + ts + '\nmodule.exports = { IngestionOutput };\n');
const { IngestionOutput } = require(tmp);

(0, eval)(read('src/core.js') + '\n' + read('src/ai.js') + '\n' + read('src/seed.js') + '\n;globalThis.__api = { LocalExtractor, SAMPLE_DOCS, INGESTION_SCHEMA, validateSchema };');
const { LocalExtractor, SAMPLE_DOCS } = globalThis.__api;

let ok = 0, bad = 0;
for (const def of SAMPLE_DOCS) {
  const blocks = def.blocks.map((b, i) => ({ ...b, id: 'p' + (i + 1), page: 1 }));
  const out = LocalExtractor.extract(blocks); if (def.rev) out.document_metadata.revision = def.rev;
  const r = IngestionOutput.safeParse(out);
  if (r.success) { ok++; console.log(`OK   ${def.code} ${def.rev} — contrato Zod aceito`); }
  else { bad++; console.log(`FAIL ${def.code}: ${JSON.stringify(r.error.issues.slice(0, 3))}`); }
}
const neg1 = IngestionOutput.safeParse({ document_metadata: { code: 'X-1' } });
const extra = IngestionOutput.safeParse(Object.assign({}, LocalExtractor.extract(SAMPLE_DOCS[0].blocks.map((b, i) => ({ ...b, id: 'p' + (i + 1), page: 1 }))), { prazo_legal_inventado: '30 dias' }));
console.log('Rejeita entrada inválida:', !neg1.success, '| Rejeita campo extra na raiz:', !extra.success);
console.log(bad ? `${bad} falha(s)` : 'ZOD OK — todas as saídas locais respeitam o contrato');
process.exit(bad || neg1.success || extra.success ? 1 : 0);
