import { preferDistinctProducts, productBaseName } from './ai-agent.service.js';

describe('photo match — distinct products first', () => {
  it('strips the lot / block part of the name', () => {
    expect(productBaseName('Similar White (Alaska Granite - Block 754)')).toBe('similar white');
    expect(productBaseName('similar white (Alaska Granite - Block 682)')).toBe('similar white');
    expect(productBaseName('Azul White Block 3/118')).toBe('azul white');
  });

  it('puts one lot per product first, keeping rank order, and repeats after', () => {
    const items = [
      { name: 'Similar White (Alaska Granite - Block 754)' },
      { name: 'similar white (Alaska Granite - Block 682)' },
      { name: 'Azul White (Alaska Granite - Block 3/118)' },
      { name: 'Snow White (Alaska Granite - Block 9)' },
    ];
    expect(preferDistinctProducts(items).map((i) => i.name)).toEqual([
      'Similar White (Alaska Granite - Block 754)',
      'Azul White (Alaska Granite - Block 3/118)',
      'Snow White (Alaska Granite - Block 9)',
      'similar white (Alaska Granite - Block 682)',
    ]);
  });
});
