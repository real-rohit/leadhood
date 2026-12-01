/**
 * Accuracy report on a real catalog. Skipped unless GOLDEN_CATALOG points at the catalog JSON:
 *   GOLDEN_CATALOG=/path/catalog.json npx jest discovery/golden --silent=false
 */
import { existsSync, readFileSync } from 'node:fs';
import { buildLexicon, understandQuery } from '../discovery-intent.util';
import { limitLotsPerVariety, rankCandidates } from '../discovery-rank.util';
import { DEFAULT_PRODUCT_DISCOVERY as settings } from '../product-discovery-settings.util';
import { GENERIC_QUERY_WORDS } from '../../similar-product-query.util';
import { GOLDEN, type GoldenCase } from './golden-set';

const file = process.env.GOLDEN_CATALOG || '';
const run = file && existsSync(file) ? describe : describe.skip;

run('golden set', () => {
  const data = JSON.parse(file ? readFileSync(file, 'utf8') : '{}');
  const rows = (data.rows || []).map((r: any) => ({ ...r, tags: r.tags || [] }));
  const lexicon = buildLexicon(rows, data.cats || []);

  function failures(c: GoldenCase): { errors: string[]; shown: string } {
    const intent = understandQuery(
      { query: c.q, category: c.category, color: c.color, memoryHints: c.memory },
      lexicon,
      { synonyms: [], colorPolicy: 'strict', genericWords: GENERIC_QUERY_WORDS },
    );
    const price = c.price ? { ...c.price, unit: 'sqft' } : null;
    const r = rankCandidates({
      catalog: rows,
      intent,
      meaningById: new Map(),
      price,
      exclude: [],
      preferredIds: [],
      settings,
      knownColors: lexicon.colors,
      clusterOf: lexicon.clusterOf,
    });
    const top = limitLotsPerVariety(r.items, 2, intent.varietyKeys, lexicon.clusterOf).slice(0, 3);
    const label = (i: any) => `${i.name} ${i.color || ''}`;
    const errors: string[] = [];
    if (c.top1 && !(top[0] && c.top1.test(top[0].name))) errors.push('top1');
    for (const n of c.names || []) if (!top.some((i) => n.test(i.name))) errors.push(`missing ${n.source}`);
    if (c.onlyCats && (!top.length || !top.every((i) => !!i.categoryName && c.onlyCats!.includes(i.categoryName)))) errors.push('category');
    if (c.allMatch && (!top.length || !top.every((i) => c.allMatch!.test(label(i))))) errors.push('allMatch');
    if (c.none && top.some((i) => c.none!.test(i.name))) errors.push('none');
    if (c.outcome && !c.outcome.includes(r.outcome)) errors.push(`outcome=${r.outcome}`);
    if (c.notOutcome?.includes(r.outcome)) errors.push(`outcome=${r.outcome}`);
    return { errors, shown: `${r.outcome}: ${top.map((i) => i.name.split(' (')[0]).join(' | ')}` };
  }

  it('reports accuracy', () => {
    const byType = new Map<string, { pass: number; total: number }>();
    const lines: string[] = [];
    let pass = 0;
    for (const c of GOLDEN) {
      const { errors, shown } = failures(c);
      const t = byType.get(c.type) || { pass: 0, total: 0 };
      t.total++;
      if (errors.length === 0) {
        t.pass++;
        pass++;
      } else {
        lines.push(`#${c.id} ${c.q} -> ${errors.join(',')} [${shown}]`);
      }
      byType.set(c.type, t);
    }
    const summary = [...byType.entries()].map(([k, v]) => `${k} ${v.pass}/${v.total}`).join('  ');
    console.log(`GOLDEN ${pass}/${GOLDEN.length}  ${summary}\n${lines.join('\n')}`);
    expect(pass).toBeGreaterThan(0);
  });
});
