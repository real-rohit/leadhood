// Runs shared/formula/vectors.json against the web formula engine.
// Usage: npm run test:formula   (npx tsx scripts/check-formula-vectors.mjs [path])
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateFormula } from '../src/components/operations/ops-formula.ts';

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(process.argv[2] ?? resolve(here, '../../shared/formula/vectors.json'));
if (!existsSync(file)) {
  console.error(`vectors file not found: ${file}`);
  process.exit(2);
}
const raw = JSON.parse(readFileSync(file, 'utf8'));
const cases = Array.isArray(raw) ? raw : raw.cases ?? [];
const EPS = 1e-9;
let failed = 0;
for (const c of cases) {
  const res = evaluateFormula(c.expression, c.values ?? {}, {
    unitsByKey: c.units ?? c.unitsByKey,
    catalog: c.catalog,
    row: c.row,
    parent: c.parent,
    lists: c.lists,
    repeats: c.repeats,
  });
  const got = res.ok ? res.value : null;
  const want = c.expect;
  const pass =
    want === null
      ? got === null
      : got !== null && Math.abs(got - want) <= EPS * Math.max(1, Math.abs(want));
  if (!pass) {
    failed += 1;
    console.log(`FAIL ${c.name}: ${c.expression} → got ${got}${res.ok ? '' : ` (${res.reason})`}, want ${want}`);
  }
}
console.log(`${cases.length - failed}/${cases.length} formula vectors pass`);
process.exit(failed ? 1 : 0);
