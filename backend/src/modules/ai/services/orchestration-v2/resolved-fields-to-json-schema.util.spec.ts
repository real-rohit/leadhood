import { resolvedFieldsToJsonSchema } from './resolved-fields-to-json-schema.util.js';

describe('resolvedFieldsToJsonSchema', () => {
  it('returns an empty properties object for empty/null/undefined input', () => {
    expect(resolvedFieldsToJsonSchema([])).toEqual({ properties: {} });
    expect(resolvedFieldsToJsonSchema(null)).toEqual({ properties: {} });
    expect(resolvedFieldsToJsonSchema(undefined)).toEqual({ properties: {} });
  });

  it('maps a plain string/number/boolean field through with its type and label', () => {
    const result = resolvedFieldsToJsonSchema([
      { key: 'quantity', label: 'Quantity', type: 'string', source: 'stage' },
      { key: 'sqft', label: 'Sqft', type: 'number', source: 'segment' },
      { key: 'hasSite', label: 'Has site', type: 'boolean', source: 'stage' },
    ]);
    expect(result).toEqual({
      properties: {
        quantity: { type: 'string', description: 'Quantity' },
        sqft: { type: 'number', description: 'Sqft' },
        hasSite: { type: 'boolean', description: 'Has site' },
      },
    });
  });

  it('maps an enum field to type "string" with an enum array', () => {
    const result = resolvedFieldsToJsonSchema([
      {
        key: 'budgetRange',
        label: 'Budget range',
        type: 'enum',
        enumValues: ['< 5 lac', '5-10 lac'],
        source: 'segment',
      },
    ]);
    expect(result).toEqual({
      properties: {
        budgetRange: { type: 'string', enum: ['< 5 lac', '5-10 lac'], description: 'Budget range' },
      },
    });
  });

  it('maps an enum field with no enumValues to a plain string type', () => {
    const result = resolvedFieldsToJsonSchema([
      { key: 'notes', label: 'Notes', type: 'enum', source: 'stage' },
    ]);
    expect(result).toEqual({ properties: { notes: { type: 'string', description: 'Notes' } } });
  });

  it('maps an array field to items.enum when enumValues is present', () => {
    const result = resolvedFieldsToJsonSchema([
      {
        key: 'colorPreference',
        label: 'Colours',
        type: 'array',
        enumValues: ['White', 'Beige', 'Black'],
        source: 'segment',
      },
    ]);
    expect(result).toEqual({
      properties: {
        colorPreference: {
          type: 'array',
          items: { enum: ['White', 'Beige', 'Black'] },
          description: 'Colours',
        },
      },
    });
  });

  it('maps an array field with no enumValues to a plain array type with no items constraint', () => {
    const result = resolvedFieldsToJsonSchema([
      { key: 'notes', label: 'Notes', type: 'array', source: 'stage' },
    ]);
    expect(result).toEqual({ properties: { notes: { type: 'array', description: 'Notes' } } });
  });

  it('tells the model what a field means: label and description', () => {
    expect(
      resolvedFieldsToJsonSchema([
        { key: 'city', label: 'City', description: 'Delivery/site city', type: 'string', source: 'stage' },
      ]).properties.city,
    ).toEqual({ type: 'string', description: 'City — Delivery/site city' });
  });
});
