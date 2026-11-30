import { normalizeBlock, normalizeBlocks } from './site-blocks.util.js';
import { packBlocks, packFor } from './site-packs.util.js';

describe('industry sections (G3.3)', () => {
  it('cleans a specs table: columns 2–6, rows padded to the columns, empty rows dropped', () => {
    const block = normalizeBlock({
      type: 'specs',
      heading: 'Stones',
      columns: ['Stone', 'Finish', '', 'Sizes'],
      rows: [
        ['Statuario', 'Polished', 'ignored-extra', 'x', 'y'],
        ['', 'Honed'],
        'bad',
        ['Kota'],
      ],
    });
    expect(block).toMatchObject({
      columns: ['Stone', 'Finish', 'Sizes'],
      rows: [
        ['Statuario', 'Polished', 'ignored-extra'],
        ['Kota', '', ''],
      ],
    });
    expect(
      normalizeBlock({ type: 'specs', columns: ['Only one'], rows: [['a']] }),
    ).toBeNull();
    expect(
      normalizeBlock({ type: 'specs', columns: ['A', 'B'], rows: [] }),
    ).toBeNull();
  });

  it('keeps titled items with valid photo ids only', () => {
    const id = '7d3f8a3e-2b1c-4c1e-9f7a-1a2b3c4d5e6f';
    expect(
      normalizeBlock({
        type: 'portfolio',
        items: [
          {
            title: 'Hotel lobby',
            location: 'Jaipur',
            materialIds: [id, 'nope', id],
          },
          { location: 'no title' },
        ],
        variant: 'alternating',
      }),
    ).toMatchObject({
      variant: 'alternating',
      items: [{ title: 'Hotel lobby', location: 'Jaipur', materialIds: [id] }],
    });
    expect(
      normalizeBlock({ type: 'story', items: [{ text: 'x' }] }),
    ).toBeNull();
    expect(
      normalizeBlock({
        type: 'applications',
        items: [{ title: 'Flooring', materialId: 'x' }],
      }),
    ).toMatchObject({ items: [{ title: 'Flooring', materialId: undefined }] });
  });

  it('picks the pack from the industry, description or name', () => {
    expect(packFor('Natural stone', null, null)).toBe('stone');
    expect(packFor(null, null, 'Shree Granites')).toBe('stone');
    expect(packFor('Steel fabrication', null, null)).toBe('manufacturing');
    expect(packFor('Sweets', null, null)).toBe('food');
    expect(packFor('Consulting', null, 'Acme')).toBe('general');
  });

  it('pre-fills stone sections with matching library photos and a table of the products', () => {
    const pack = packBlocks(
      'stone',
      ['Black Galaxy', 'Statuario'],
      [
        { id: 'a1', name: 'Kitchen counter in Black Galaxy', tags: [] },
        { id: 'a2', name: 'Showroom', tags: ['flooring'] },
      ],
    );
    const blocks = normalizeBlocks([...pack.home, ...pack.products]);
    expect(blocks.map((b) => b.type)).toEqual([
      'applications',
      'story',
      'specs',
    ]);
    const uses = pack.home[0].items as { title: string; materialId?: string }[];
    expect(uses.find((u) => u.title === 'Flooring')?.materialId).toBe('a2');
    expect(uses.find((u) => u.title === 'Kitchen tops')?.materialId).toBe('a1');
    expect(blocks[2]).toMatchObject({
      rows: [
        ['Black Galaxy', '', '', ''],
        ['Statuario', '', '', ''],
      ],
    });
    // The public note talks to customers, not to the owner.
    expect(blocks[2].note).toBe('Ask us for current stock, sizes and prices.');
  });

  it('gives a general business only the how-it-works steps', () => {
    const pack = packBlocks('general', ['Consulting hour'], []);
    expect(
      normalizeBlocks([...pack.home, ...pack.products]).map((b) => b.type),
    ).toEqual(['story']);
  });
});
