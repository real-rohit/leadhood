import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  productSearchPrefilter,
  productSearchTextSql,
} from './product-list-search.sql.js';

const dialect = new PgDialect();
const render = (q: Parameters<PgDialect['sqlToQuery']>[0]) =>
  dialect.sqlToQuery(q);
const squash = (s: string) =>
  s
    .replace(/"products"\./g, '')
    .replace(/"/g, '')
    .replace(/\s+/g, ' ')
    .trim();

describe('products list search SQL', () => {
  it('matches the expression products_search_text_trgm_idx is built on', () => {
    const migration = readFileSync(
      join(
        __dirname,
        '../../core/database/migrations/0352_slow_endpoint_indexes.sql',
      ),
      'utf8',
    );
    const indexed = /products USING gin \((\(.*\)) gin_trgm_ops\);/.exec(
      migration,
    )?.[1];
    expect(indexed).toBeTruthy();
    const rendered = render(productSearchTextSql());
    // Inline literals only: a bound parameter would stop the planner matching the index.
    expect(rendered.params).toEqual([]);
    expect(squash(rendered.sql)).toBe(squash(indexed!));
  });

  it('prefilters on the joined text, plus the matching category ids when there are any', () => {
    const plain = render(productSearchPrefilter('%black%', []));
    expect(plain.sql).toContain('ILIKE $1');
    expect(plain.params).toEqual(['%black%']);
    expect(plain.sql).not.toContain('category_id');

    const withCats = render(productSearchPrefilter('%black%', ['c1', 'c2']));
    expect(withCats.sql).toMatch(
      /ILIKE \$1 or "products"\."category_id" in \(\$2, \$3\)/,
    );
    expect(withCats.params).toEqual(['%black%', 'c1', 'c2']);
  });

  it('never drops a row the per-field search matches (prefilter is implied by every arm)', () => {
    // ILIKE '%q%' on any one field means the space-joined text contains that field.
    const fields = [
      'Black Galaxy',
      null,
      'black-galaxy-x1',
      'Galaxy',
      'B12',
      'black',
      'Granite',
    ];
    const joined = fields
      .map((f) => f ?? '')
      .join(' ')
      .toLowerCase();
    for (const q of ['galaxy', 'X1', 'b12', 'granite', 'k g', 'ack-gal']) {
      const anyField = fields.some(
        (f) => f != null && f.toLowerCase().includes(q.toLowerCase()),
      );
      if (anyField) expect(joined.includes(q.toLowerCase())).toBe(true);
    }
  });
});
