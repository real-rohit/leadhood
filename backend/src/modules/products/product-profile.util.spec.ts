import {
  buildProductSearchText,
  normalizeTags,
  profileNeedsGenerating,
} from './product-profile.util.js';

describe('variety profile helpers', () => {
  it('cleans tags', () => {
    expect(
      normalizeTags([' Gold Veins ', '#white', 'white', '', 3, 'x'.repeat(60)]),
    ).toEqual(['gold veins', 'white', 'x'.repeat(40)]);
    expect(normalizeTags('nope')).toEqual([]);
  });

  it('generates when missing, or when its own photo changed — never over an edit', () => {
    expect(profileNeedsGenerating(null, 'p1', 'a.jpg')).toBe(true);
    expect(profileNeedsGenerating(null, 'p1', null)).toBe(false);
    const ai = {
      source: 'ai' as const,
      sourceProductId: 'p1',
      sourceImageUrl: 'a.jpg',
    };
    expect(profileNeedsGenerating(ai, 'p1', 'a.jpg')).toBe(false);
    expect(profileNeedsGenerating(ai, 'p1', 'b.jpg')).toBe(true);
    expect(profileNeedsGenerating(ai, 'p2', 'b.jpg')).toBe(false); // another lot's photo
    expect(
      profileNeedsGenerating({ ...ai, source: 'edited' }, 'p1', 'b.jpg'),
    ).toBe(false);
  });

  it('treats the same photo on another media host as unchanged', () => {
    const ai = {
      source: 'ai' as const,
      sourceProductId: 'p1',
      sourceImageUrl: 'https://media.ventaiq.in/products/o/p/a.jpg',
    };
    expect(
      profileNeedsGenerating(
        ai,
        'p1',
        'https://media.ventaiq.si/products/o/p/a.jpg',
      ),
    ).toBe(false);
    expect(
      profileNeedsGenerating(
        ai,
        'p1',
        'https://media.ventaiq.si/products/o/p/b.jpg',
      ),
    ).toBe(true);
  });

  it('adds the category definition when there is one', () => {
    const text = buildProductSearchText(
      { name: 'X' },
      null,
      'Italian Marble',
      'Imported from Italy.',
    );
    expect(text).toBe('X\nCategory: Italian Marble — Imported from Italy.');
  });

  it('builds the text vector input from name, category, colour, profile and notes', () => {
    const text = buildProductSearchText(
      {
        name: 'Statuario (Italian Marble - Block 1)',
        description: '',
        metadata: { color: 'White' },
      },
      {
        description: 'Bright white with grey veins.',
        tags: ['white', 'grey veins'],
      },
      'Italian Marble',
    );
    expect(text).toBe(
      'Statuario (Italian Marble - Block 1)\nCategory: Italian Marble\nColour: White\nBright white with grey veins.\nTags: white, grey veins',
    );
  });

  describe('with a truth card (D1)', () => {
    const product = {
      name: 'Statuario (Italian Marble - Block 1)',
      description: 'Color: White / Thickness: 18 mm',
      metadata: { color: 'White' },
    };
    const profile = {
      description: 'Elegant white marble for flooring and wall cladding.',
      tags: ['white', 'flooring'],
    };
    const card = {
      lines: [
        { label: 'Stone type', value: 'marble' },
        { label: 'Base colour', value: 'white' },
        { label: 'Vein style', value: 'linear' },
        { label: 'Vein colour', value: 'grey' },
      ],
    };

    it('builds the text from the card facts, not the marketing paragraph', () => {
      const text = buildProductSearchText(product, profile, 'Italian Marble', null, card);
      expect(text).toBe(
        'Statuario (Italian Marble - Block 1)\nCategory: Italian Marble\nStone type: marble\nBase colour: white\nVein style: linear\nVein colour: grey\nColor: White / Thickness: 18 mm',
      );
      expect(text).not.toContain('Elegant');
      expect(text).not.toContain('Tags:');
    });

    it('keeps the old text when the org has no truth card (or it is too thin)', () => {
      const old = buildProductSearchText(product, profile, 'Italian Marble');
      expect(buildProductSearchText(product, profile, 'Italian Marble', null, null)).toBe(old);
      expect(buildProductSearchText(product, profile, 'Italian Marble', null, undefined)).toBe(old);
      expect(buildProductSearchText(product, profile, 'Italian Marble', null, { lines: card.lines.slice(0, 2) })).toBe(old);
      expect(buildProductSearchText(product, profile, 'Italian Marble', null, { lines: [{ label: '', value: 'x' }, { label: 'A', value: ' ' }, { label: 'B', value: 'b' }] })).toBe(old);
      expect(old).toContain('Elegant white marble');
    });
  });
});
