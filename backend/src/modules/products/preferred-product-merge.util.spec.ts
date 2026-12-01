import {
  isProductRelevantToSearch,
  mergePreferredProducts,
} from './preferred-product-merge.util';

describe('preferred-product-merge.util', () => {
  const whiteMarble = {
    id: '1',
    name: 'White Carrara Marble',
    description: 'Premium white marble slab',
    categoryName: 'Marble',
    metadata: { color: 'white' },
  };
  const blackGranite = {
    id: '2',
    name: 'Black Galaxy Granite',
    description: 'Dark black granite',
    categoryName: 'Granite',
    metadata: { color: 'black' },
  };
  const catalogHit = {
    id: '3',
    name: 'Black Absolute Granite',
    description: 'Jet black',
    categoryName: 'Granite',
    metadata: { color: 'black' },
  };

  it('marks preferred products as relevant when there is no filter', () => {
    expect(isProductRelevantToSearch(whiteMarble)).toBe(true);
  });

  it('excludes preferred white when customer asks for black', () => {
    expect(
      isProductRelevantToSearch(whiteMarble, '', undefined, 'black'),
    ).toBe(false);
    expect(
      isProductRelevantToSearch(blackGranite, '', undefined, 'black'),
    ).toBe(true);
  });

  it('prioritizes matching preferred, then falls back to full catalog', () => {
    const merged = mergePreferredProducts(
      [whiteMarble, blackGranite],
      [catalogHit, blackGranite],
      '',
      undefined,
      'black',
    );

    expect(merged.map((p) => p.id)).toEqual(['2', '3']);
    expect(merged[0].isPreferred).toBe(true);
    expect(merged[1].isPreferred).toBe(false);
  });

  it('puts all preferred first when suggesting with empty query', () => {
    const merged = mergePreferredProducts(
      [whiteMarble, blackGranite],
      [catalogHit],
      '',
    );

    expect(merged.map((p) => p.id)).toEqual(['1', '2', '3']);
    expect(merged[0].isPreferred).toBe(true);
    expect(merged[1].isPreferred).toBe(true);
  });

  it('drops a preferred product the named query does not match, even inside its category', () => {
    const alaskaWhite = {
      id: '9',
      name: 'Alaska white (Alaska Granite - Block SRS KL)',
      description: 'White granite with grey veins',
      categoryName: 'Alaska granite',
      metadata: {},
    };
    expect(isProductRelevantToSearch(alaskaWhite, 'absolute black', 'Alaska granite')).toBe(false);
    expect(isProductRelevantToSearch(alaskaWhite, 'alaska white', 'Alaska granite')).toBe(true);
    const merged = mergePreferredProducts([alaskaWhite], [catalogHit], 'absolute black', 'Granite');
    expect(merged.map((p) => p.id)).toEqual(['3']);
  });
});
