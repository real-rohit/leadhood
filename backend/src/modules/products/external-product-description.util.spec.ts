import { cleanExternalField, externalProductDescription } from './external-product-description.util.js';

describe('externalProductDescription', () => {
  it('drops a "nullxnull" size instead of showing it to the customer', () => {
    const text = externalProductDescription({
      color: 'White',
      slab_dimension: 'nullxnull',
      slab_thickness: '18mm',
      total_slabs: 42,
      price: 170,
    });
    expect(text).toBe('Color: White\nThickness: 18mm\nTotal Slabs: 42');
    expect(text).not.toMatch(/null/i);
  });

  it('keeps a real size and the price-on-request line', () => {
    expect(
      externalProductDescription({ slab_dimension: '290x180', price: 0 }),
    ).toBe('Dimension: 290x180\nPrice: Price on Request');
  });

  it('treats half-missing and zero sizes as missing', () => {
    expect(cleanExternalField('120xnull')).toBeNull();
    expect(cleanExternalField('0x0')).toBeNull();
    expect(cleanExternalField(' N/A ')).toBeNull();
    expect(cleanExternalField(null)).toBeNull();
    expect(cleanExternalField('305 x 190')).toBe('305 x 190');
  });
});
