import { PgDialect } from 'drizzle-orm/pg-core';
import {
  applyColourMap,
  colourClusters,
  estimateReembedCost,
  liveVectorFilterSql,
  readColourMap,
  searchableInputKey,
  textVectorHash,
  textVectorNeed,
  titleCaseColour,
} from './discovery-repair.util';

const render = (q: ReturnType<typeof liveVectorFilterSql>) =>
  new PgDialect().sqlToQuery(q);

describe('discovery repair helpers (D0)', () => {
  it('hash changes with title or text, not with surrounding spaces', () => {
    const a = textVectorHash('Statuario\nColour: White', 'Statuario');
    expect(textVectorHash(' Statuario\nColour: White ', 'Statuario ')).toBe(a);
    expect(textVectorHash('Statuario\nColour: Grey', 'Statuario')).not.toBe(a);
    expect(textVectorHash('Statuario\nColour: White', 'Other')).not.toBe(a);
  });

  describe('searchable fields (re-embed trigger)', () => {
    const base = {
      name: 'Statuario',
      description: '18 mm',
      categoryId: 'c1',
      metadata: {
        color: 'White',
        category_name: 'Italian',
        price: 100,
        total_slabs: 20,
      },
    };
    const key = searchableInputKey(base);
    it.each([
      ['name', { name: 'Statuario Gold' }],
      ['description', { description: '20 mm' }],
      ['category', { categoryId: 'c2' }],
      ['colour', { metadata: { ...base.metadata, color: 'Grey' } }],
      [
        'catalog category name',
        { metadata: { ...base.metadata, category_name: 'Indian' } },
      ],
    ])('a %s change re-queues', (_label, patch) => {
      expect(searchableInputKey({ ...base, ...patch })).not.toBe(key);
    });
    it('price or slab count alone does not (not in the search text)', () => {
      expect(
        searchableInputKey({
          ...base,
          metadata: { ...base.metadata, price: 120, total_slabs: 3 },
        }),
      ).toBe(key);
    });
    it('trailing spaces do not', () => {
      expect(searchableInputKey({ ...base, name: 'Statuario  ' })).toBe(key);
    });
  });

  describe('live vector filter', () => {
    it('always requires a live product and the current model', () => {
      const { sql, params } = render(
        liveVectorFilterSql({ model: 'm', cutover: false, format: 'f2' }),
      );
      expect(sql).toContain('p.is_active = true');
      expect(sql).toContain('p.deleted_at IS NULL');
      expect(sql).toContain('pe.model IS NULL OR pe.model =');
      expect(sql).not.toContain('model_version');
      expect(params).toEqual(['m']);
    });
    it('after cutover drops text vectors of the old format only', () => {
      const { sql, params } = render(
        liveVectorFilterSql({ model: 'm', cutover: true, format: 'f2' }),
      );
      expect(sql).toContain("pe.kind <> 'text' OR (pe.model_version =");
      expect(params).toEqual(['m', 'f2', 'm']);
    });
  });

  it('says why a text vector needs work', () => {
    const want = { model: 'm', format: 'f2', hash: 'h' };
    expect(textVectorNeed(null, want)).toBe('missing');
    expect(
      textVectorNeed(
        { model: 'm', modelVersion: null, contentHash: null },
        want,
      ),
    ).toBe('old_format');
    expect(
      textVectorNeed(
        { model: 'x', modelVersion: 'f2', contentHash: 'h' },
        want,
      ),
    ).toBe('other_model');
    expect(
      textVectorNeed(
        { model: 'm', modelVersion: 'f2', contentHash: 'old' },
        want,
      ),
    ).toBe('text_changed');
    expect(
      textVectorNeed(
        { model: 'm', modelVersion: 'f2', contentHash: 'h' },
        want,
      ),
    ).toBeNull();
  });

  it('estimates tokens and cost of the document texts', () => {
    const e = estimateReembedCost([
      { text: 'a'.repeat(400), title: 'T' },
      { text: 'b'.repeat(40) },
    ]);
    expect(e.items).toBe(2);
    expect(e.tokens).toBeGreaterThan(110);
    expect(e.usd).toBeGreaterThan(0);
    expect(e.usd).toBeLessThan(0.001);
  });

  describe('colours', () => {
    it('finds case and space duplicates, keeps the most used spelling', () => {
      const c = colourClusters([
        'White',
        'White',
        'white',
        'WHITE',
        'Grey',
        ' grey ',
        'Beige',
        '',
        null,
      ]);
      expect(c).toEqual([
        {
          keep: 'White',
          others: expect.arrayContaining([
            { value: 'white', count: 1 },
            { value: 'WHITE', count: 1 },
          ]),
          count: 2,
        },
        { keep: 'Grey', others: [{ value: ' grey ', count: 1 }], count: 1 },
      ]);
    });
    it('ties go to Title Case', () => {
      expect(colourClusters(['black', 'Black'])[0].keep).toBe('Black');
    });
    it('title-cases a value', () => {
      expect(titleCaseColour('  light   GREY ')).toBe('Light Grey');
    });
    it('applies a confirmed map to the feed value, case-insensitively', () => {
      const map = readColourMap({
        catalogDataFixes: { colourMap: { WHITE: 'White', bad: 1 } },
      });
      expect(map).toEqual({ white: 'White' });
      expect(applyColourMap('white ', map)).toBe('White');
      expect(applyColourMap('Grey', map)).toBe('Grey');
      expect(applyColourMap(undefined, map)).toBeUndefined();
      expect(readColourMap(null)).toEqual({});
    });
  });
});
