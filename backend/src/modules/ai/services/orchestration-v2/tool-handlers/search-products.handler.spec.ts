import { executeSearchProducts } from './search-products.handler.js';
import { buildLeadProfile } from '../../../../leads/utils/lead-profile.util.js';
import {
  DEFAULT_PRODUCT_SHARING,
  resolveProductSharingSettings,
} from '../../../../products/product-sharing-settings.util.js';
import { mediaMatchKey } from '../../../../products/product-share.util.js';
import { resolveProductMediaSettings } from '../../../../products/product-media-settings.util.js';

describe('executeSearchProducts', () => {
  const baseCtx = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    preferredProductIds: ['p-preferred'],
    inboundCustomerImages: [],
    currentSearchProductImages: [] as unknown[],
    photoPrematchCalledThisTurn: false,
  };

  function buildDeps(
    aiLookupImpl?: jest.Mock,
    opts: { settings?: Record<string, unknown>; sent?: string[] } = {},
  ) {
    const aiLookup =
      aiLookupImpl ??
      jest.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        matchMode: 'empty',
        resolvedQuery: '',
      });
    const logger = { error: jest.fn() };
    const productsService = {
      aiLookup,
      getProductSharingSettings: jest
        .fn()
        .mockResolvedValue(resolveProductSharingSettings(opts.settings ?? DEFAULT_PRODUCT_SHARING)),
      recentlySentMediaUrls: jest
        .fn()
        .mockResolvedValue(new Set((opts.sent ?? []).map((u) => mediaMatchKey(u)))),
      countActiveLotsByVariety: jest.fn().mockResolvedValue(new Map()),
      getVarietyProfiles: jest.fn().mockResolvedValue(new Map()),
      getCategoryDefinitions: jest.fn().mockResolvedValue([]),
      recordMissingDemand: jest.fn().mockResolvedValue(false),
      getSendableKindPhotos: jest.fn().mockResolvedValue({ settings: null, byProduct: new Map() }),
    };
    return { deps: { productsService, logger }, aiLookup, logger, productsService };
  }

  it('derives memoryHints from leadState.extractedData and passes them to aiLookup', async () => {
    const { deps, aiLookup } = buildDeps();
    const leadState = {
      extractedData: {
        materialName: 'Marble',
        property_type: 'flooring',
        colorPreference: 'white',
        unrelatedField: 123, // non-string, must be dropped
      },
    };
    await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'slab' }), leadState);
    expect(aiLookup).toHaveBeenCalledWith(
      'org-1',
      'conv-1',
      'slab',
      '',
      '',
      ['p-preferred'],
      // materialName / property_type are both the material field → one hint (the later key wins).
      ['flooring', 'white'],
      [],
      { limit: 20 },
    );
  });

  it('takes memoryHints from the lead profile (lead_states.facts beat extracted_data)', async () => {
    const { deps, aiLookup } = buildDeps();
    const profile = buildLeadProfile({
      facts: { material: 'Statuario', colour: 'White' },
      extractedData: { materialName: 'Old Breccia', marbleOrigin: 'Italian' },
    });
    await executeSearchProducts(
      deps,
      { ...baseCtx, profile },
      JSON.stringify({ query: 'slab' }),
      { extractedData: { materialName: 'Old Breccia' } },
    );
    expect(aiLookup.mock.calls[0][6]).toEqual(['Statuario', 'White']);
  });

  it('maps a zero/"0"/missing basePrice to "Price on Request", passes through a real price', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [
          { id: '1', name: 'A', basePrice: '0' },
          { id: '2', name: 'B', basePrice: 0 },
          { id: '3', name: 'C' },
          { id: '4', name: 'D', basePrice: '500' },
        ],
        total: 4,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'slab',
      }),
      { settings: { productsPerReply: 5 } },
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'slab' }), {});
    expect(result.success).toBe(true);
    if (result.success) {
      const prices = (result.toolResultContent.products as any[]).map((p) => p.basePrice);
      expect(prices).toEqual(['Price on Request', 'Price on Request', 'Price on Request', '500']);
    }
  });

  it('returns matchMode/resolvedQuery/success derived from the result (empty => success:false)', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        matchMode: 'empty',
        resolvedQuery: 'nonexistent',
      }),
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'x' }), {});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.toolResultContent.success).toBe(false);
      expect(result.toolResultContent.matchMode).toBe('empty');
      expect(result.searchProductsMatchMode).toBe('empty');
    }
  });

  it('offers application photos per product, labelled when AI-made, never as auto-attached product media', async () => {
    const { deps, productsService } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: 'p1', name: 'Statuario', images: ['https://x/cover.jpg'] }],
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'statuario',
      }),
    );
    const settings = resolveProductMediaSettings({ aiGeneratedLabel: 'Sample visualisation' });
    productsService.getSendableKindPhotos.mockResolvedValue({
      settings,
      byProduct: new Map([
        ['p1', [
          { url: 'https://x/kitchen.jpg', kind: 'application', kindLabel: 'Application photos', tags: ['kitchen'], caption: null, aiGenerated: true },
          { url: 'https://x/bath.jpg', kind: 'application', kindLabel: 'Application photos', tags: ['bathroom'], caption: 'Real bathroom', aiGenerated: false },
        ]],
      ]),
    });
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'statuario' }), {});
    expect(result.success).toBe(true);
    if (!result.success) return;
    const product = (result.toolResultContent.products as any[])[0];
    expect(product.inUsePhotos).toEqual([
      { url: 'https://x/kitchen.jpg', type: 'Application photos', scenes: ['kitchen'], caption: 'Statuario — kitchen (Sample visualisation)', aiGenerated: true },
      { url: 'https://x/bath.jpg', type: 'Application photos', scenes: ['bathroom'], caption: 'Real bathroom' },
    ]);
    expect(result.kindPhotos.map((k) => k.url)).toEqual(['https://x/kitchen.jpg', 'https://x/bath.jpg']);
    expect(result.toolResultContent.message).toContain('sample visualisation (made with AI)');
    expect((result.searchProductImages as any[]).map((m) => m.url)).toEqual(['https://x/cover.jpg']);
  });

  it('skips application photos this chat already received', async () => {
    const { deps, productsService } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: 'p1', name: 'Statuario', images: ['https://x/cover.jpg'] }],
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'statuario',
      }),
      { sent: ['https://x/kitchen.jpg'] },
    );
    productsService.getSendableKindPhotos.mockResolvedValue({
      settings: resolveProductMediaSettings({}),
      byProduct: new Map([
        ['p1', [{ url: 'https://x/kitchen.jpg', kind: 'application', kindLabel: 'Application photos', tags: [], caption: null, aiGenerated: false }]],
      ]),
    });
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'statuario' }), {});
    if (!result.success) throw new Error('expected success');
    expect((result.toolResultContent.products as any[])[0].inUsePhotos).toBeUndefined();
    expect(result.kindPhotos).toEqual([]);
  });

  it('sets searchProductImages when fromSearch has images and current images are empty', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: '1', name: 'A', images: ['https://x/1.jpg'] }],
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'slab',
      }),
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'slab' }), {});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.searchProductImages).toBeDefined();
      expect(result.searchProductImages!.length).toBeGreaterThan(0);
    }
  });

  it('does NOT overwrite existing prematch images when current images exist, results are not visually ranked, AND prematch was called this turn', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: '1', name: 'A', images: ['https://x/1.jpg'] }], // no matchDistance => not visually ranked
        total: 1,
        page: 1,
        matchMode: 'similar',
        resolvedQuery: 'slab',
      }),
    );
    const result = await executeSearchProducts(
      deps,
      { ...baseCtx, currentSearchProductImages: ['existing'], photoPrematchCalledThisTurn: true },
      JSON.stringify({ query: 'slab' }),
      {},
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.searchProductImages).toBeUndefined();
    }
  });

  it('DOES overwrite existing images when the new results are visually ranked (matchDistance present), even with prematch active', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: '1', name: 'A', images: ['https://x/1.jpg'], matchDistance: 0.12 }],
        total: 1,
        page: 1,
        matchMode: 'similar',
        resolvedQuery: 'slab',
      }),
    );
    const result = await executeSearchProducts(
      deps,
      { ...baseCtx, currentSearchProductImages: ['existing'], photoPrematchCalledThisTurn: true },
      JSON.stringify({ query: 'slab' }),
      {},
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.searchProductImages).toBeDefined();
    }
  });

  it('produces the exact-match hint text for matchMode "exact"', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: '1', name: 'A' }],
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'marble slab',
      }),
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'marble slab' }), {});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.toolResultContent.message).toContain('EXACT match — we HAVE "marble slab" (1 shown)');
    }
  });

  const lots = (name: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${name}-${i + 1}`,
      name: `${name} (Italian Marble - Block ${i + 1})`,
      images: [`https://x/${name}-${i + 1}.jpg`],
      videos: [`https://x/${name}-${i + 1}.mp4`],
    }));

  it('sends photo + video per product and shows different varieties first', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [...lots('Statuario', 3), ...lots('Bianco', 1)],
        total: 4,
        page: 1,
        matchMode: 'similar',
        resolvedQuery: 'white marble',
      }),
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'white marble' }), {});
    if (!result.success) throw new Error('expected success');
    expect((result.toolResultContent.products as any[]).map((p) => p.id)).toEqual(['Statuario-1', 'Bianco-1']);
    expect((result.searchProductImages as any[]).map((m) => m.url)).toEqual([
      'https://x/Statuario-1.jpg',
      'https://x/Statuario-1.mp4',
      'https://x/Bianco-1.jpg',
      'https://x/Bianco-1.mp4',
    ]);
  });

  it('shows lots of the one variety the customer named', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [...lots('Statuario', 4), ...lots('Bianco', 1)],
        total: 5,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'statuario',
      }),
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'statuario' }), {});
    if (!result.success) throw new Error('expected success');
    expect((result.toolResultContent.products as any[]).map((p) => p.id)).toEqual([
      'Statuario-1',
      'Statuario-2',
      'Statuario-3',
    ]);
    expect(result.toolResultContent.message).toContain('we HAVE "Statuario"');
  });

  it('skips media this chat already received, unless showAgain', async () => {
    const lookup = () =>
      jest.fn().mockResolvedValue({
        items: lots('Statuario', 1),
        total: 1,
        page: 1,
        matchMode: 'similar',
        resolvedQuery: 'x',
      });
    const sent = ['https://x/Statuario-1.jpg', 'https://x/Statuario-1.mp4'];
    const a = buildDeps(lookup(), { sent });
    const skipped = await executeSearchProducts(a.deps, baseCtx, JSON.stringify({ query: 'x' }), {});
    if (!skipped.success) throw new Error('expected success');
    expect(skipped.searchProductImages).toBeUndefined();
    expect((skipped.toolResultContent.products as any[])[0].alreadySentToCustomer).toBe(true);

    const b = buildDeps(lookup(), { sent });
    const again = await executeSearchProducts(
      b.deps,
      baseCtx,
      JSON.stringify({ query: 'x', showAgain: true }),
      {},
    );
    if (!again.success) throw new Error('expected success');
    expect(again.showAgain).toBe(true);
    expect(b.productsService.recentlySentMediaUrls).not.toHaveBeenCalled();
    expect((again.searchProductImages as any[]).length).toBe(2);
  });

  it('gives the AI each stone\'s look and tags from its variety profile', async () => {
    const { deps, productsService } = buildDeps(
      jest.fn().mockResolvedValue({
        items: lots('Statuario', 1),
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'statuario',
      }),
    );
    productsService.getVarietyProfiles.mockResolvedValue(
      new Map([['statuario', { description: 'White with bold grey veins.', tags: ['white', 'grey veins'] }]]),
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'statuario' }), {});
    if (!result.success) throw new Error('expected success');
    const p = (result.toolResultContent.products as any[])[0];
    expect(p.look).toBe('White with bold grey veins.');
    expect(p.tags).toEqual(['white', 'grey veins']);
  });

  it('reports a named product we do not have, never an exact hit', async () => {
    const similar = buildDeps(
      jest.fn().mockResolvedValue({ items: lots('Statuario', 1), total: 1, page: 1, matchMode: 'similar', resolvedQuery: 'monte cristo' }),
    );
    await executeSearchProducts(similar.deps, baseCtx, JSON.stringify({ query: 'monte cristo' }), {});
    expect(similar.productsService.recordMissingDemand).toHaveBeenCalledWith('org-1', 'conv-1', 'monte cristo', 'similar');

    const exact = buildDeps(
      jest.fn().mockResolvedValue({ items: lots('Statuario', 1), total: 1, page: 1, matchMode: 'exact', resolvedQuery: 'statuario' }),
    );
    await executeSearchProducts(exact.deps, baseCtx, JSON.stringify({ query: 'statuario' }), {});
    expect(exact.productsService.recordMissingDemand).not.toHaveBeenCalled();
  });

  it('sends no videos when turned off in settings', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: lots('Statuario', 1),
        total: 1,
        page: 1,
        matchMode: 'similar',
        resolvedQuery: 'x',
      }),
      { settings: { sendVideos: false } },
    );
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'x' }), {});
    if (!result.success) throw new Error('expected success');
    expect((result.searchProductImages as any[]).map((m) => m.url)).toEqual(['https://x/Statuario-1.jpg']);
    expect(result.toolResultContent.message).toContain('No videos');
  });

  it('returns a failure result (not a throw) when aiLookup rejects', async () => {
    const { deps, logger } = buildDeps(jest.fn().mockRejectedValue(new Error('meili down')));
    const result = await executeSearchProducts(deps, baseCtx, JSON.stringify({ query: 'x' }), {});
    expect(result).toEqual({ success: false, toolResultContent: { error: 'Failed to search products' } });
    expect(logger.error).toHaveBeenCalledWith('Failed to search products: meili down');
  });

  it('returns a failure result when the arguments JSON is malformed', async () => {
    const { deps } = buildDeps();
    const result = await executeSearchProducts(deps, baseCtx, '{not json', {});
    expect(result.success).toBe(false);
  });

  it('replaces photo pre-match images when the search found the product the customer named', async () => {
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: 'ab', name: 'absolute black (Normal Granite - Block SRS-06)', images: ['https://x/ab.jpg'] }],
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'absolute black',
        namedMatch: true,
      }),
    );
    const result = await executeSearchProducts(
      deps,
      {
        ...baseCtx,
        currentSearchProductImages: [{ url: 'https://x/k-red.jpg', caption: 'K RED GRANITE' }],
        photoPrematchCalledThisTurn: true,
      },
      JSON.stringify({ query: 'absolute black' }),
      {},
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect((result.searchProductImages as any[]).map((m) => m.url)).toEqual(['https://x/ab.jpg']);
    }
  });

  it('keeps photo pre-match images when the exact hit came from lead memory, not the asked name', async () => {
    // Alaska ad lead sends a Statuario photo: aiLookup's text pass hit "Alaska White" via a memory
    // hint (matchMode exact) but nothing the AI asked this turn (namedMatch false).
    const { deps } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: 'aw', name: 'Alaska White (Granite - Block A1)', images: ['https://x/aw.jpg'] }],
        total: 1,
        page: 1,
        matchMode: 'exact',
        resolvedQuery: 'Alaska White',
        namedMatch: false,
      }),
    );
    const result = await executeSearchProducts(
      deps,
      {
        ...baseCtx,
        currentSearchProductImages: [{ url: 'https://x/statuario.jpg', caption: 'Statuario' }],
        photoPrematchCalledThisTurn: true,
      },
      JSON.stringify({ query: '' }),
      {},
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.searchProductImages).toBeUndefined();
  });

  it('passes a budget ask and rejected names to aiLookup and tells the model the budget', async () => {
    const { deps, aiLookup } = buildDeps(
      jest.fn().mockResolvedValue({
        items: [{ id: 'g', name: 'Grey Granite', basePrice: '110' }],
        total: 1,
        page: 1,
        matchMode: 'similar',
        resolvedQuery: '',
      }),
    );
    const result = await executeSearchProducts(
      deps,
      baseCtx,
      JSON.stringify({ query: '', maxPrice: 169, minPrice: '100', cheapest: true, exclude: ['Alaska White', 5] }),
      {},
    );
    expect(aiLookup.mock.calls[0][8]).toEqual({
      limit: 20,
      price: { minPrice: 100, maxPrice: 169, cheapest: true },
      exclude: ['Alaska White'],
    });
    if (result.success) {
      expect(result.toolResultContent.message).toContain('BUDGET: only products priced from 100 up to 169, cheapest first');
    }
  });

  it('ignores a price number for an export buyer (quoted in another currency), keeps cheapest', async () => {
    const { deps, aiLookup } = buildDeps();
    await executeSearchProducts(
      deps,
      {
        ...baseCtx,
        exportPricing: { enabled: true, currency: 'USD', unit: 'sqm', term: 'FOB', inrPerUnit: 85, sqftPerUnit: 10.764, homeCountry: 'IN' } as any,
      },
      JSON.stringify({ query: 'granite', maxPrice: 20, cheapest: true }),
      {},
    );
    expect(aiLookup.mock.calls[0][8]).toEqual({ limit: 20, price: { cheapest: true } });
  });
});
