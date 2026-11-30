import {
  PRODUCT_FIELD_PRESETS,
  resolveProductFieldTemplate,
} from '../products/product-fields-settings.util.js';
import {
  buildProductFields,
  crmProductValues,
  easyStoneBlockFields,
  easyStoneChanges,
  productQuestionHints,
  productShortTitle,
  productSubject,
  productSummaryText,
  productTitle,
} from './product-fields-flow.util.js';

const STONE = PRODUCT_FIELD_PRESETS.stone.template;
const stoneCtx = {
  categories: ['Italian Marble', 'Alaska Granite'],
  hints: { slab_type_name: ['Gangsaw', 'Cutter'] },
};

describe('product fields from a group post', () => {
  it('cleans a stone lot like before (category, slab type, thickness, slabs, price)', () => {
    const r = buildProductFields(
      {
        product_name: 'Similar white',
        block_name: '683',
        price: '130 to 135',
        slab_dimension: '124 X 39',
        total_slabs: '45 pics',
        category_name: 'italian marble',
        slab_thickness: '18',
      },
      STONE,
      stoneCtx,
    );
    expect(r.fields).toEqual({
      category_name: 'Italian Marble',
      product_name: 'Similar white',
      block_name: '683',
      slab_dimension: '124 X 39',
      slab_thickness: '18 mm',
      total_slabs: '45',
      price: '130',
    });
    expect(r.missing).toEqual(['Slab type']);
    expect(productQuestionHints(STONE, stoneCtx)['Slab type']).toEqual([
      'Gangsaw',
      'Cutter',
    ]);
    expect(
      buildProductFields({ category_name: 'Quartz' }, STONE, stoneCtx)
        .missing[0],
    ).toBe('Category');
  });

  it('sends stone lots to EasyStone with the mapped field names', () => {
    const fields = {
      category_name: 'Italian Marble',
      product_name: 'A',
      block_name: '1',
      slab_type_name: 'Gangsaw',
      slab_dimension: '1 X 2',
      slab_thickness: '18 mm',
      total_slabs: '4',
    };
    expect(easyStoneBlockFields(STONE, fields).missing).toEqual([]);
    expect(
      easyStoneBlockFields(STONE, { product_name: 'A' }).missing,
    ).toContain('block_name');
    expect(
      easyStoneChanges(STONE, {
        price: '470',
        category_name: 'Alaska Granite',
      }),
    ).toEqual({ price: '470', category_name: 'Alaska Granite' });
    expect(productTitle(STONE, fields)).toBe('A · Lot 1');
    expect(
      crmProductValues(STONE, { ...fields, price: '130' }, 'cat-1'),
    ).toMatchObject({
      name: 'A (Italian Marble - Block 1)',
      basePrice: 130,
      unit: 'sqft',
      categoryId: 'cat-1',
    });
  });

  it('works for other businesses (cement)', () => {
    const cement = resolveProductFieldTemplate(
      {
        fields: [
          { label: 'Brand', type: 'text', role: 'name' },
          {
            label: 'Grade',
            type: 'select',
            options: ['OPC 43', 'OPC 53', 'PPC'],
            required: true,
          },
          { label: 'Bag weight', type: 'number', unit: 'kg', required: true },
          { label: 'Rate', type: 'number', unit: '₹/bag', role: 'price' },
        ],
      },
      STONE,
    );
    const ctx = { categories: [], hints: {} };
    const r = buildProductFields(
      {
        brand: 'UltraTech',
        grade: 'opc53',
        bag_weight: '50kg',
        rate: 'Rs 390-400',
      },
      cement,
      ctx,
    );
    expect(r).toEqual({
      fields: {
        brand: 'UltraTech',
        grade: 'OPC 53',
        bag_weight: '50',
        rate: '390',
      },
      missing: [],
      unmatched: [],
    });
    expect(
      buildProductFields({ brand: 'ACC', grade: 'Slag' }, cement, ctx),
    ).toMatchObject({
      missing: ['Bag weight'],
      unmatched: [
        { label: 'Grade', value: 'Slag', options: ['OPC 43', 'OPC 53', 'PPC'] },
      ],
    });
    expect(
      productSummaryText(
        cement,
        r.fields,
        { photos: 1, videos: 0 },
        { duplicate: false, target: 'Leadhood catalog' },
      ),
    ).toBe(
      '📦 *UltraTech* — this will be saved in Leadhood catalog:\n• Grade: OPC 53\n• Bag weight: 50 kg\n• Rate: ₹390/bag\n• Media: 1 photo, 0 video',
    );
    expect(crmProductValues(cement, r.fields)).toMatchObject({
      name: 'UltraTech',
      basePrice: 390,
      unit: 'piece',
      description: 'Grade: OPC 53\nBag weight: 50 kg',
    });
  });
});

describe('short product replies', () => {
  it('titles the upload as "name (lot)"', () => {
    expect(productShortTitle(STONE, { product_name: 'Venatino', block_name: 'EMG 2641' })).toBe('Venatino (EMG 2641)');
    expect(productShortTitle(STONE, { product_name: 'Venatino' })).toBe('Venatino');
    expect(productShortTitle(STONE, { block_name: 'EMG 2641' })).toBe('EMG 2641');
  });
  it('asks about the lot, else the name, else the photo / post', () => {
    expect(productSubject(STONE, { product_name: 'Venatino', block_name: 'EMG 2641' }, true)).toBe('EMG 2641');
    expect(productSubject(STONE, { product_name: 'Venatino' }, true)).toBe('Venatino');
    expect(productSubject(STONE, {}, true)).toBe('this photo');
    expect(productSubject(STONE, {}, false)).toBe('this post');
  });
});
