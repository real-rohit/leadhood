import { parseProductNeeds, requiredDetailKeys } from './product-needs.util';
import { productChanges } from './products.service';

describe('parseProductNeeds', () => {
  it('keeps known needs and missing_kind for the org photo types only', () => {
    expect(parseProductNeeds('no_video, Missing_Kind:kitchen,missing_kind:moon,bogus,no_video', ['kitchen'])).toEqual([
      'no_video',
      'missing_kind:kitchen',
    ]);
    expect(parseProductNeeds(['no_photo', 'inactive'], [])).toEqual(['no_photo', 'inactive']);
    expect(parseProductNeeds(undefined, [])).toEqual([]);
  });
});

describe('requiredDetailKeys', () => {
  it('skips name / price (own columns) and optional fields', () => {
    expect(
      requiredDetailKeys({
        fields: [
          { key: 'product_name', label: 'Name', type: 'text', required: true, role: 'name' },
          { key: 'rate', label: 'Rate', type: 'number', required: true, role: 'price' },
          { key: 'size', label: 'Size', type: 'text', required: true },
          { key: 'finish', label: 'Finish', type: 'text', required: false },
        ],
      }),
    ).toEqual(['size']);
  });
});

describe('productChanges (history)', () => {
  it('lists only real changes, prices as numbers and details key by key', () => {
    expect(
      productChanges(
        { name: 'A', basePrice: '450.00', categoryId: null, metadata: { size: '60x120', easystoneConversion: { x: 1 } } },
        { name: 'A', basePrice: 500, categoryId: '', metadata: { size: '60x60', finish: 'gloss' } },
      ),
    ).toEqual({
      basePrice: { from: 450, to: 500 },
      'details.size': { from: '60x120', to: '60x60' },
      'details.finish': { from: null, to: 'gloss' },
    });
  });
});
