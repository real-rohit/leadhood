import { executeSearchProducts } from './search-products.handler.js';
import {
  DEFAULT_PRODUCT_SHARING,
  exportPricingOf,
  resolveProductSharingSettings,
} from '../../../../products/product-sharing-settings.util.js';

/** Export buyer: prices in the search result are FOB USD/sqm, never the home ₹/sqft price. */
describe('executeSearchProducts — export pricing', () => {
  const stoneExpert = exportPricingOf(
    resolveProductSharingSettings({
      exportPricingEnabled: true,
      exportPriceAddPerUnit: 45,
      exportPriceUnitFactor: 10.76,
      exportPriceExchangeRate: 90,
    }),
  );

  function deps() {
    return {
      logger: { error: jest.fn() },
      productsService: {
        aiLookup: jest.fn().mockResolvedValue({
          items: [
            {
              id: '1',
              name: 'South Black Granite (Block 4)',
              basePrice: '185',
              unit: 'sqft',
              currency: 'INR',
              categoryName: 'Normal Granite',
              description: 'Thickness: 18 mm\nPrice: ₹185/sqft',
            },
            {
              id: '2',
              name: 'black galaxy (Block s3)',
              basePrice: '0.00',
              unit: 'sqft',
              currency: 'INR',
            },
          ],
          total: 2,
          page: 1,
          matchMode: 'exact',
          resolvedQuery: 'black',
        }),
        getProductSharingSettings: jest.fn().mockResolvedValue(
          resolveProductSharingSettings({
            ...DEFAULT_PRODUCT_SHARING,
            productsPerReply: 5,
          }),
        ),
        recentlySentMediaUrls: jest.fn().mockResolvedValue(new Set()),
        countActiveLotsByVariety: jest.fn().mockResolvedValue(new Map()),
        getVarietyProfiles: jest.fn().mockResolvedValue(new Map()),
        getCategoryDefinitions: jest.fn().mockResolvedValue([
          {
            name: 'Normal Granite',
            definition:
              'Dense granite for kitchen tops. Price range: ₹60–450/sqft.',
            priceRange: '₹60–450/sqft',
          },
        ]),
        recordMissingDemand: jest.fn().mockResolvedValue(false),
        getSendableKindPhotos: jest
          .fn()
          .mockResolvedValue({ settings: null, byProduct: new Map() }),
      },
    } as any;
  }

  const ctx = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    preferredProductIds: [],
    inboundCustomerImages: [],
    currentSearchProductImages: [] as unknown[],
    photoPrematchCalledThisTurn: false,
  };

  it('converts prices to FOB USD/sqm and hides every ₹ figure', async () => {
    const result = await executeSearchProducts(
      deps(),
      { ...ctx, exportPricing: stoneExpert },
      JSON.stringify({ query: 'black' }),
      {},
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    const [south, galaxy] = result.toolResultContent.products as any[];
    expect(south).toMatchObject({
      basePrice: '27.50',
      currency: 'USD',
      unit: 'sqm',
      priceTerm: 'FOB',
      price: '27.50 USD/sqm FOB',
    });
    expect(galaxy).toMatchObject({
      basePrice: 'Price on Request',
      currency: 'USD',
      unit: 'sqm',
    });
    expect(result.toolResultContent.message).toContain('EXPORT BUYER');
    const data = JSON.stringify({
      products: result.toolResultContent.products,
      categories: result.toolResultContent.categories,
    });
    expect(data).not.toMatch(/₹|INR|sqft/);
  });

  it('leaves the home price for a domestic customer', async () => {
    const result = await executeSearchProducts(
      deps(),
      ctx,
      JSON.stringify({ query: 'black' }),
      {},
    );
    if (!result.success) throw new Error('search failed');
    const [south] = result.toolResultContent.products as any[];
    expect(south).toMatchObject({
      basePrice: '185',
      currency: 'INR',
      unit: 'sqft',
    });
    expect(south.price).toBeUndefined();
    expect(result.toolResultContent.message).not.toContain('EXPORT BUYER');
    expect(result.toolResultContent.categories?.[0].priceRange).toBe(
      '₹60–450/sqft',
    );
  });
});
