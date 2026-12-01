import {
  inferStrictEnumFieldsFromText,
  resolveStrictEnumValue,
  sanitizeExtractionPayload,
} from './field-extraction-validation.util.js';

const GRANITE_TYPE_ALLOWED = ['Normal Granite', 'Exotic Alaska Granite'];

describe('resolveStrictEnumValue fuzzy match', () => {
  it('matches exact values', () => {
    expect(
      resolveStrictEnumValue('Exotic Alaska Granite', GRANITE_TYPE_ALLOWED),
    ).toBe('Exotic Alaska Granite');
  });

  it('maps alaska fragment to Exotic Alaska Granite', () => {
    expect(resolveStrictEnumValue('alaska', GRANITE_TYPE_ALLOWED)).toBe(
      'Exotic Alaska Granite',
    );
    expect(resolveStrictEnumValue('Alaska Granite', GRANITE_TYPE_ALLOWED)).toBe(
      'Exotic Alaska Granite',
    );
    expect(resolveStrictEnumValue('alasaka', GRANITE_TYPE_ALLOWED)).toBeNull();
  });

  it('maps normal to Normal Granite without matching exotic', () => {
    expect(resolveStrictEnumValue('normal', GRANITE_TYPE_ALLOWED)).toBe(
      'Normal Granite',
    );
  });

  it('does not guess on bare granite', () => {
    expect(resolveStrictEnumValue('granite', GRANITE_TYPE_ALLOWED)).toBeNull();
  });
});

describe('inferStrictEnumFieldsFromText', () => {
  const properties = {
    granite_type: {
      type: 'string',
      enum: GRANITE_TYPE_ALLOWED,
      description: 'Granite subtype',
    },
  };

  it('fills granite_type from aggregated alaska photo request', () => {
    const updates = inferStrictEnumFieldsFromText(
      properties,
      'granite cheye\nalaska ki photo send kro',
      {},
    );
    expect(updates).toEqual({ granite_type: 'Exotic Alaska Granite' });
  });

  it('skips fields already satisfied', () => {
    const updates = inferStrictEnumFieldsFromText(
      properties,
      'alaska ki photo send kro',
      { granite_type: 'Normal Granite' },
    );
    expect(updates).toEqual({});
  });
});

describe('sanitizeExtractionPayload with fuzzy enums', () => {
  it('canonicalizes free-text alaska extract onto enum', () => {
    const cleaned = sanitizeExtractionPayload(
      { granite_type: 'Alaska' },
      {
        type: 'object',
        properties: {
          granite_type: { type: 'string', enum: GRANITE_TYPE_ALLOWED },
        },
      },
    );
    expect(cleaned.granite_type).toBe('Exotic Alaska Granite');
  });
});
