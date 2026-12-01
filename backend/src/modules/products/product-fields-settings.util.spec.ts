import {
  DEFAULT_PRODUCT_FIELDS,
  PRODUCT_FIELD_PRESETS,
  productFieldsForCategory,
  resolveProductFieldSettings,
  usesOneFieldList,
} from './product-fields-settings.util.js';

const TILES = '11111111-2222-3333-4444-555555555555';

describe('product field settings', () => {
  it('defaults to the stone fields (today’s behaviour)', () => {
    const s = resolveProductFieldSettings(undefined);
    expect(s).toEqual(DEFAULT_PRODUCT_FIELDS);
    expect(s.default.fields.map((f) => f.key)).toContain('slab_thickness');
    expect(usesOneFieldList(s)).toBe(true);
  });

  it('cleans a custom list: keys from labels, unique keys/roles, select options, a required name', () => {
    const s = resolveProductFieldSettings({
      default: {
        fields: [
          { label: 'Brand', type: 'text' },
          {
            label: 'Grade',
            type: 'select',
            options: ['OPC 53', 'OPC 53', ' PPC ', ''],
            required: true,
          },
          { label: 'Bag weight (kg)', type: 'number', role: 'price' },
          { label: 'Rate', type: 'number', role: 'price' },
          { label: 'Brand', type: 'text' },
          { label: '', type: 'text' },
          { label: 'Weird', type: 'date' },
        ],
      },
    });
    expect(s.default.fields).toEqual([
      {
        key: 'brand',
        label: 'Brand',
        type: 'text',
        required: true,
        role: 'name',
      },
      {
        key: 'grade',
        label: 'Grade',
        type: 'select',
        required: true,
        options: ['OPC 53', 'PPC'],
      },
      {
        key: 'bag_weight_kg',
        label: 'Bag weight (kg)',
        type: 'number',
        required: false,
        role: 'price',
      },
      { key: 'rate', label: 'Rate', type: 'number', required: false },
      { key: 'weird', label: 'Weird', type: 'text', required: false },
    ]);
  });

  it('per category lists override the default; others use the default', () => {
    const s = resolveProductFieldSettings({
      default: PRODUCT_FIELD_PRESETS.stone.template,
      byCategory: {
        [TILES]: PRODUCT_FIELD_PRESETS.general.template,
        'not-a-uuid': PRODUCT_FIELD_PRESETS.general.template,
      },
    });
    expect(Object.keys(s.byCategory)).toEqual([TILES]);
    expect(productFieldsForCategory(s, TILES).fields[0].key).toBe('name');
    expect(productFieldsForCategory(s, 'other').fields[0].key).toBe(
      'product_name',
    );
    expect(productFieldsForCategory(s, null)).toBe(s.default);
    expect(usesOneFieldList(s)).toBe(false);
  });
});
