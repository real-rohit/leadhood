import {
  askedNameQueries,
  buildCatalogFallbackQueries,
  buildCatalogQueryCandidates,
  isChattyCatalogQuery,
  isGenericCatalogQuery,
  sanitizeCatalogSearchQuery,
  slidingCatalogWindows,
} from './similar-product-query.util.js';

describe('isChattyCatalogQuery', () => {
  it('flags long sentences in any language by word count', () => {
    expect(isChattyCatalogQuery('lasa white')).toBe(false);
    expect(isChattyCatalogQuery('Send me lasa white photo')).toBe(true);
    expect(isChattyCatalogQuery('मुझे लासा व्हाइट फोटो भेजो')).toBe(true);
  });
});

describe('slidingCatalogWindows', () => {
  it('prefers rightmost product-sized windows without stopwords', () => {
    const windows = slidingCatalogWindows('Send me lasa white photo');
    expect(windows[0]).toBe('lasa white photo');
    expect(windows).toContain('lasa white');
    expect(windows).toContain('white photo');
  });
});

describe('buildCatalogQueryCandidates', () => {
  it('puts memory hints before chat windows', () => {
    expect(
      buildCatalogQueryCandidates({
        query: 'Send me lasa white photo',
        memoryHints: ['Lasa White'],
      })[0],
    ).toBe('Lasa White');
  });

  it('expands chatty queries into short windows', () => {
    const c = buildCatalogQueryCandidates({
      query: 'Send me lasa white photo',
    });
    expect(c).toContain('lasa white');
    expect(c.every((q) => q.split(/\s+/).length <= 3)).toBe(true);
  });

  it('puts a short query before memory hints (the name asked this turn wins)', () => {
    expect(
      buildCatalogQueryCandidates({
        query: 'Absolute Black',
        memoryHints: ['Flooring', 'Alaska granite'],
      }),
    ).toEqual(['Absolute Black', 'Flooring', 'Alaska granite']);
    expect(
      buildCatalogQueryCandidates({
        query: 'Makrana',
        memoryHints: ['stairs (4000 square feet)'],
      })[0],
    ).toBe('Makrana');
  });

  it('puts a generic short query after memory hints (it names no stone)', () => {
    expect(
      buildCatalogQueryCandidates({ query: 'flooring', memoryHints: ['Absolute Black'] }),
    ).toEqual(['Absolute Black', 'flooring']);
    expect(
      buildCatalogQueryCandidates({ query: 'rate batao', memoryHints: ['Absolute Black'] })[0],
    ).toBe('Absolute Black');
    // No memory: the generic query is still searched.
    expect(buildCatalogQueryCandidates({ query: 'granite' })).toEqual(['granite']);
  });

  it('keeps a stone name first even when it is also the category', () => {
    expect(
      buildCatalogQueryCandidates({ query: 'Alaska', categoryName: 'Alaska', memoryHints: ['Flooring'] })[0],
    ).toBe('Alaska');
  });

  it('keeps short queries as-is', () => {
    expect(
      buildCatalogQueryCandidates({ query: 'Breccia Onichita' }),
    ).toEqual(['Breccia Onichita']);
  });
});

describe('sanitizeCatalogSearchQuery (compat)', () => {
  it('returns first candidate', () => {
    expect(sanitizeCatalogSearchQuery('Send me lasa white photo')).toBe(
      'lasa white photo',
    );
  });
});

describe('buildCatalogFallbackQueries', () => {
  it('includes category and color', () => {
    expect(
      buildCatalogFallbackQueries({
        query: 'lasa white',
        categoryName: 'Marble',
        color: 'White',
      }),
    ).toEqual(['lasa white', 'Marble', 'White']);
  });
});

describe('isGenericCatalogQuery', () => {
  it('is true for material, colour, use, size and price words only', () => {
    for (const q of ['flooring', 'granite', 'rate batao', 'white marble', '4000 sqft', 'Kitchen top', '']) {
      expect(isGenericCatalogQuery(q)).toBe(true);
    }
  });

  it('is false once any word names a stone', () => {
    for (const q of ['Absolute Black', 'Makrana', 'Alaska', 'P White', 'Travertine', 'Golden']) {
      expect(isGenericCatalogQuery(q)).toBe(false);
    }
  });
});

describe('askedNameQueries', () => {
  it('is the short query itself, the windows of a chatty one, or nothing', () => {
    expect(askedNameQueries('Absolute Black')).toEqual(['Absolute Black']);
    expect(askedNameQueries('')).toEqual([]);
    expect(askedNameQueries(null)).toEqual([]);
    const windows = askedNameQueries('customer wants to see the statuario marble slab');
    expect(windows.length).toBeGreaterThan(1);
    expect(windows.every((w) => w.split(/\s+/).length <= 3)).toBe(true);
  });
});
