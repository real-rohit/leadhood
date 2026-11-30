import {
  buildFollowupInterestHints,
  enrichFollowupMessageWithProducts,
  excludeAlreadySharedProducts,
  mergeFollowupSharedProductIds,
  pickNextUnsharedProduct,
  pickRotatedProducts,
  stableSeedOffset,
} from './followup-product-suggest.util.js';
import {
  buildLeadProfile,
  DECLINED,
} from '../../leads/utils/lead-profile.util.js';
import {
  LeadFieldIndex,
  STARTER_LEAD_FIELDS,
} from '../../leads/utils/lead-fields.util.js';

describe('followup-product-suggest.util', () => {
  describe('buildFollowupInterestHints', () => {
    it('reads material + colour from the profile (facts beat extracted_data)', () => {
      const hints = buildFollowupInterestHints(
        buildLeadProfile({
          facts: { material: 'Italian Marble Breccia', colour: 'Beige' },
          extractedData: { materialName: 'Old Stone' },
        }),
        {},
      );
      expect(hints.query).toContain('Italian Marble Breccia');
      expect(hints.query).not.toContain('Old Stone');
      expect(hints.color).toBe('Beige');
      expect(hints.memoryHints).toContain('Italian Marble Breccia');
    });

    it('resolves any alias of the material field (e.g. property_type from ai_memory)', () => {
      const hints = buildFollowupInterestHints(
        buildLeadProfile({ aiMemory: { property_type: 'Granite' } }),
        {},
      );
      expect(hints.query).toBe('Granite');
      expect(hints.categoryName).toBeUndefined();
    });

    it('uses category / colour keys only when the org keeps them as their own fields', () => {
      const index = new LeadFieldIndex([
        ...STARTER_LEAD_FIELDS.map((f) =>
          f.key === 'material'
            ? { ...f, aliases: f.aliases.filter((a) => a !== 'productTypeInterest') }
            : f,
        ),
        { key: 'productTypeInterest', label: 'Category', type: 'string', aliases: [], storage: 'facts' },
      ]);
      const hints = buildFollowupInterestHints(
        buildLeadProfile({
          facts: { materialName: 'Breccia', productTypeInterest: 'Marble', colorPreference: 'Beige' },
          index,
        }),
        {},
      );
      expect(hints.query).toBe('Breccia Marble Beige');
      expect(hints.categoryName).toBe('Marble');
      expect(hints.color).toBe('Beige');
    });

    it('skips declined answers and keeps unknown product keys like marbleOrigin', () => {
      const hints = buildFollowupInterestHints(
        buildLeadProfile({ facts: { material: DECLINED, marbleOrigin: 'Italy' } }),
        {},
      );
      expect(hints.query).toBe('Italy');
    });

    it('falls back to aiMemory summary when the profile is empty', () => {
      const hints = buildFollowupInterestHints(
        buildLeadProfile({}),
        { summary: 'Customer asked about Lasa White slabs' },
      );
      expect(hints.query).toContain('Lasa White');
      expect(hints.memoryHints[0]).toContain('Lasa White');
    });
  });

  describe('enrichFollowupMessageWithProducts', () => {
    it('appends a single product when message does not mention it', () => {
      const out = enrichFollowupMessageWithProducts('Just checking in', [
        'Breccia',
        'Statuario',
      ]);
      expect(out).toContain('Just checking in');
      expect(out).toContain('Breccia');
      expect(out).not.toContain('Statuario');
      expect(out.toLowerCase()).toContain('one option');
      expect(out).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    });

    it('does not duplicate when names already present', () => {
      const out = enrichFollowupMessageWithProducts(
        'Sharing Breccia photos for you',
        ['Breccia'],
      );
      expect(out).toBe('Sharing Breccia photos for you');
    });

    it('builds a standalone pitch when message empty', () => {
      const out = enrichFollowupMessageWithProducts('', ['Breccia']);
      expect(out.toLowerCase()).toContain('breccia');
    });
  });

  describe('pickRotatedProducts', () => {
    it('rotates starting index by followup count', () => {
      const items = ['a', 'b', 'c', 'd'];
      expect(pickRotatedProducts(items, 2, 0)).toEqual(['a', 'b']);
      expect(pickRotatedProducts(items, 2, 2)).toEqual(['c', 'd']);
      expect(pickRotatedProducts(items, 2, 3)).toEqual(['d', 'a']);
    });
  });

  describe('pickNextUnsharedProduct', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

    it('gives different leads different first products', () => {
      const firsts = ['lead-1', 'lead-2', 'lead-3', 'lead-4'].map(
        (seed) => pickNextUnsharedProduct(items, [], seed).items[0]?.id,
      );
      expect(new Set(firsts).size).toBeGreaterThan(1);
    });

    it('does not repeat a shared product until the set is exhausted', () => {
      const seed = 'lead-same';
      const first = pickNextUnsharedProduct(items, [], seed).items[0]?.id;
      expect(first).toBeTruthy();
      const second = pickNextUnsharedProduct(items, [first as string], seed)
        .items[0]?.id;
      expect(second).toBeTruthy();
      expect(second).not.toBe(first);
    });

    it('cycles after every campaign product was shared', () => {
      const picked = pickNextUnsharedProduct(items, ['a', 'b', 'c', 'd'], 'lead-x');
      expect(picked.resetShared).toBe(true);
      expect(picked.items).toHaveLength(1);
    });

    it('stableSeedOffset stays in range', () => {
      expect(stableSeedOffset('abc', 4)).toBeGreaterThanOrEqual(0);
      expect(stableSeedOffset('abc', 4)).toBeLessThan(4);
      expect(stableSeedOffset('abc', 4)).toBe(stableSeedOffset('abc', 4));
    });
  });

  describe('excludeAlreadySharedProducts', () => {
    it('filters out previously shared ids', () => {
      const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
      expect(excludeAlreadySharedProducts(items, ['a', 'c'])).toEqual({
        items: [{ id: 'b' }],
        resetShared: false,
      });
    });

    it('returns empty + reset when all candidates already shared', () => {
      const items = [{ id: 'a' }, { id: 'b' }];
      expect(excludeAlreadySharedProducts(items, ['a', 'b', 'x'])).toEqual({
        items: [],
        resetShared: true,
      });
    });
  });

  describe('mergeFollowupSharedProductIds', () => {
    it('appends and dedupes', () => {
      expect(mergeFollowupSharedProductIds(['a'], ['a', 'b'])).toEqual([
        'a',
        'b',
      ]);
    });

    it('resets list when cycling', () => {
      expect(mergeFollowupSharedProductIds(['a', 'b'], ['c'], true)).toEqual([
        'c',
      ]);
    });
  });
});
