import { ProductsService } from './products.service.js';

/**
 * aiLookup ranking rules found on prod (2026-11-03/04, Stone eXpert): the name asked this turn beats
 * lead memory, a named hit beats a customer-photo match, and a budget ask leaves the ad's category.
 */
describe('ProductsService.aiLookup ranking', () => {
  const product = (id: string, name: string, basePrice: string, categoryName: string) => ({
    id,
    name,
    basePrice,
    categoryName,
    images: [`https://x/${id}.jpg`],
    metadata: {},
  });
  const alaskaWhite = product('aw', 'Alaska white (Alaska Granite - Block SRS KL)', '170.00', 'Alaska granite');
  const alaskaPink = product('apk', 'Alaska Pink (Alaska Granite - Block 7)', '190.00', 'Alaska granite');
  const absoluteBlack = product('ab', 'absolute black (Normal Granite - Block SRS-06)', '0.00', 'Normal Granite');
  const kRed = product('kr', 'K RED GRANITE (Normal Granite - Block sample)', '0.00', 'Normal Granite');
  const greyGranite = product('gg', 'Grey Granite', '110.00', 'Normal Granite');
  const pWhite = product('pw', 'P White (Normal Granite - Block SRS 1/02)', '60.00', 'Normal Granite');
  const all = [alaskaWhite, alaskaPink, absoluteBlack, kRed, greyGranite, pWhite];

  let service: ProductsService;
  let embedding: any;

  beforeEach(() => {
    const redis = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) };
    embedding = {
      hybridSearchByText: jest.fn().mockResolvedValue([]),
      searchSimilarByImage: jest.fn().mockResolvedValue([]),
      searchSimilarByText: jest.fn().mockResolvedValue([]),
    };
    service = new ProductsService({} as any, redis as any, embedding, {} as any, {
      getSettings: async () => ({ engine: 'classic' }),
    } as any);
    jest.spyOn(service as any, 'shouldUseLocalMirror').mockResolvedValue(true);
    jest.spyOn(service, 'resolveCategoryName').mockImplementation(async (_o, n) => String(n));
    jest
      .spyOn(service, 'findManyByIds')
      .mockImplementation(async (_o, ids) => ids.map((id) => all.find((p) => p.id === id)).filter(Boolean));
    jest.spyOn(service as any, 'filterProductsWithLiveImages').mockImplementation(async (items: any) => items);
    jest.spyOn(service, 'findAll').mockResolvedValue({ items: [], total: 0, page: 1, limit: 10 } as any);
    jest.spyOn(service, 'mainPriceUnit').mockResolvedValue(null);
  });

  const hits = (...ids: string[]) => ids.map((productId, i) => ({ productId, rrfScore: 1 - i * 0.1 }));

  it('searches the name the AI asked for before the lead memory hint', async () => {
    embedding.hybridSearchByText.mockImplementation(async (_o: string, q: string) =>
      q === 'Absolute Black' ? hits('ab') : hits('aw'),
    );
    const r = await service.aiLookup('org', 'conv', 'Absolute Black', '', '', [], ['Alaska granite']);
    expect(embedding.hybridSearchByText.mock.calls[0][1]).toBe('Absolute Black');
    expect(r.items.map((p: any) => p.id)).toEqual(['ab']);
    expect(r.matchMode).toBe('exact');
  });

  it('keeps the named product over a customer-photo match', async () => {
    embedding.hybridSearchByText.mockResolvedValue(hits('ab'));
    embedding.searchSimilarByImage.mockResolvedValue([{ productId: 'kr', distance: 0.3 }]);
    const r = await service.aiLookup('org', 'conv', 'absolute black', '', '', [], [], [
      { url: 'https://x/customer.jpg' },
    ]);
    expect(r.items[0].id).toBe('ab');
    expect(r.items.map((p: any) => p.id)).not.toContain('kr');
    expect(r.namedMatch).toBe(true);
  });

  it('a lead memory hint is not a named product: the customer photo still wins', async () => {
    // Alaska ad lead (memory "Alaska White", category Alaska) sends a photo of another stone and the
    // AI searches with an empty query: the memory hint finds Alaska White, but the photo match wins.
    embedding.hybridSearchByText.mockResolvedValue(hits('aw'));
    embedding.searchSimilarByImage.mockResolvedValue([{ productId: 'kr', distance: 0.3 }]);
    const r = await service.aiLookup('org', 'conv', '', 'Alaska granite', '', [], ['Alaska White'], [
      { url: 'https://x/statuario.jpg' },
    ]);
    expect(r.items[0].id).toBe('kr');
    expect(r.items.map((p: any) => p.id)).not.toContain('aw');
    expect(r.matchMode).toBe('similar');
    expect(r.namedMatch).toBe(false);
  });

  it('a memory-hint exact hit without photos is not reported as a named match', async () => {
    embedding.hybridSearchByText.mockResolvedValue(hits('aw'));
    const r = await service.aiLookup('org', 'conv', '', '', '', [], ['Alaska White']);
    expect(r.items[0].id).toBe('aw');
    expect(r.matchMode).toBe('exact');
    expect(r.namedMatch).toBe(false);
  });

  it('a generic AI query does not outrank the stone in lead memory', async () => {
    embedding.hybridSearchByText.mockImplementation(async (_o: string, q: string) =>
      q === 'Absolute Black' ? hits('ab') : hits('gg'),
    );
    const r = await service.aiLookup('org', 'conv', 'flooring', '', '', [], ['Absolute Black']);
    expect(embedding.hybridSearchByText.mock.calls[0][1]).toBe('Absolute Black');
    expect(r.items[0].id).toBe('ab');
  });

  it('still uses the photo match when the text search did not find a named product', async () => {
    embedding.hybridSearchByText.mockResolvedValue(hits('gg'));
    embedding.searchSimilarByImage.mockResolvedValue([{ productId: 'kr', distance: 0.3 }]);
    const r = await service.aiLookup('org', 'conv', 'granite', '', '', [], [], [{ url: 'https://x/c.jpg' }]);
    expect(r.items[0].id).toBe('kr');
  });

  it('a cheaper ask lists the whole catalog by price, not just the ad category, without the rejected stone', async () => {
    const spainWhite = product('sw', 'Spain white (Alaska Granite - Block 10/1039)', '125.00', 'Alaska granite');
    all.push(spainWhite);
    embedding.hybridSearchByText.mockResolvedValue(hits('aw', 'apk', 'sw'));
    const priceSpy = jest
      .spyOn(service, 'findInPriceRange')
      .mockResolvedValue([pWhite, greyGranite, spainWhite, alaskaWhite]);
    const r = await service.aiLookup('org', 'conv', '', 'Alaska granite', '', ['aw'], ['Alaska granite'], [], {
      limit: 10,
      price: { maxPrice: 169, cheapest: true },
      exclude: ['Alaska White'],
    });
    all.pop();
    expect(priceSpy.mock.calls[0][2]?.categoryName).toBeUndefined();
    expect(r.items.map((p: any) => p.id)).toEqual(['pw', 'gg', 'sw']);
  });

  it('a budget ask without "cheapest" alternates the ad category with other categories', async () => {
    const spainWhite = product('sw', 'Spain white (Alaska Granite - Block 10/1039)', '125.00', 'Alaska granite');
    all.push(spainWhite);
    embedding.hybridSearchByText.mockResolvedValue(hits('sw'));
    jest.spyOn(service, 'findInPriceRange').mockResolvedValue([greyGranite, pWhite]);
    const r = await service.aiLookup('org', 'conv', '', 'Alaska granite', '', [], [], [], {
      price: { minPrice: 100, maxPrice: 150 },
    });
    all.pop();
    // pWhite (₹60) is under the budget's minimum.
    expect(r.items.map((p: any) => p.id)).toEqual(['sw', 'gg']);
  });

  it('a budget ask keeps in-budget text hits first', async () => {
    embedding.hybridSearchByText.mockResolvedValue(hits('aw', 'gg'));
    jest.spyOn(service, 'findInPriceRange').mockResolvedValue([pWhite]);
    const r = await service.aiLookup('org', 'conv', 'grey granite', '', '', [], [], [], {
      price: { maxPrice: 150 },
    });
    expect(r.items.map((p: any) => p.id)).toEqual(['gg', 'pw']);
  });

  it("a budget ask is read in the catalog's main unit: other units' prices are dropped", async () => {
    const perPiece = { ...product('pc', 'Granite Tile Box', '120.00', 'Tiles'), unit: 'pcs' };
    const perSqft = { ...greyGranite, unit: 'sqft' };
    all.push(perPiece);
    (service.mainPriceUnit as jest.Mock).mockResolvedValue('sqft');
    embedding.hybridSearchByText.mockResolvedValue(hits('pc'));
    const priceSpy = jest.spyOn(service, 'findInPriceRange').mockResolvedValue([perSqft]);
    const r = await service.aiLookup('org', 'conv', 'granite', '', '', [], [], [], {
      price: { maxPrice: 150 },
    });
    all.pop();
    expect(priceSpy.mock.calls[0][1]).toEqual({ maxPrice: 150, unit: 'sqft' });
    expect(r.items.map((p: any) => p.id)).toEqual(['gg']);
  });

  it('returns empty when nothing at all fits the budget', async () => {
    jest.spyOn(service, 'findInPriceRange').mockResolvedValue([]);
    const r = await service.aiLookup('org', 'conv', '', '', '', [], [], [], { price: { maxPrice: 20 } });
    expect(r.matchMode).toBe('empty');
    expect(r.items).toEqual([]);
  });
});
