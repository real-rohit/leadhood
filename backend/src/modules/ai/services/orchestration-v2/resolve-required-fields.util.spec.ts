import { resolveRequiredFields } from './resolve-required-fields.util.js';
import { DEFAULT_LEAD_FIELD_INDEX } from '../../../leads/utils/lead-fields.util.js';

describe('resolveRequiredFields', () => {
  it('returns an empty array when both sources are empty/null/undefined', () => {
    expect(resolveRequiredFields([], [])).toEqual([]);
    expect(resolveRequiredFields(null, undefined)).toEqual([]);
  });

  it('includes stage-only fields with source "stage" and a default string type', () => {
    const result = resolveRequiredFields(
      [{ key: 'quantity', label: 'Quantity known' }],
      [],
    );
    expect(result).toEqual([
      { key: 'quantity', label: 'Quantity known', type: 'string', source: 'stage' },
    ]);
  });

  it('includes segment-only fields with source "segment" and their real type/enum/description', () => {
    const result = resolveRequiredFields([], [
      {
        key: 'budgetRange',
        label: 'Budget range',
        type: 'enum',
        enumValues: ['< 5 lac', '5-10 lac'],
        description: "Customer's estimated budget.",
      },
    ]);
    expect(result).toEqual([
      {
        key: 'budgetRange',
        label: 'Budget range',
        type: 'enum',
        enumValues: ['< 5 lac', '5-10 lac'],
        description: "Customer's estimated budget.",
        source: 'segment',
      },
    ]);
  });

  it('merges a field required by both sources into one entry, segment definition winning on type/label', () => {
    const result = resolveRequiredFields(
      [{ key: 'quantity', label: 'Quantity known (stage)' }],
      [
        {
          key: 'quantity',
          label: 'Required sqft (segment)',
          type: 'number',
          description: 'Approximate sqft needed.',
        },
      ],
    );
    expect(result).toEqual([
      {
        key: 'quantity',
        label: 'Required sqft (segment)',
        type: 'number',
        description: 'Approximate sqft needed.',
        source: 'stage+segment',
      },
    ]);
  });

  it('does not duplicate a field or lose either source when merging multiple overlapping and unique fields', () => {
    const result = resolveRequiredFields(
      [
        { key: 'quantity', label: 'Quantity' },
        { key: 'location', label: 'Location' },
      ],
      [
        { key: 'quantity', label: 'Quantity (rich)', type: 'number' },
        { key: 'budgetRange', label: 'Budget', type: 'enum', enumValues: ['low', 'high'] },
      ],
    );
    expect(result).toHaveLength(3);
    const byKey = Object.fromEntries(result.map((f) => [f.key, f]));
    expect(byKey.quantity.source).toBe('stage+segment');
    expect(byKey.quantity.type).toBe('number');
    expect(byKey.location.source).toBe('stage');
    expect(byKey.budgetRange.source).toBe('segment');
  });

  it('omits enumValues/description keys entirely when not provided (does not add them as undefined)', () => {
    const result = resolveRequiredFields([], [{ key: 'k', label: 'K', type: 'string' }]);
    expect('enumValues' in result[0]).toBe(false);
    expect('description' in result[0]).toBe(false);
  });

  describe('with the org Lead Fields', () => {
    it('asks one field once when stage and customer type spell it differently, and skips signals', () => {
      const fields = resolveRequiredFields(
        [
          { key: 'first_reply_sent', label: 'Reply sent' },
          { key: 'location', label: 'Delivery/site location known' },
        ],
        [{ key: 'customerCity', label: 'Customer City', type: 'string' }],
        DEFAULT_LEAD_FIELD_INDEX,
      );
      expect(fields.map((f) => f.key)).toEqual(['city']);
      expect(fields[0]).toMatchObject({ label: 'Customer City', source: 'stage+segment' });
      expect(fields[0].description).toBeTruthy();
    });
  });
});
