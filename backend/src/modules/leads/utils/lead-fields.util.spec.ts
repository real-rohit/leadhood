import {
  DEFAULT_LEAD_FIELD_INDEX,
  LeadFieldIndex,
  normalizeFactKeys,
  normalizeLeadFields,
  proposeLeadFields,
  STARTER_LEAD_FIELDS,
} from './lead-fields.util.js';

describe('lead fields dictionary', () => {
  it('starter dictionary maps the old spellings of one fact to one key', () => {
    const idx = DEFAULT_LEAD_FIELD_INDEX;
    for (const k of ['location', 'customerCity', 'fitterCity', 'companyCity', 'projectLocation'])
      expect(idx.canonical(k)).toBe('city');
    for (const k of ['requirementSqft', 'approxSqft', 'approxQuantity', 'quantity_sqft'])
      expect(idx.canonical(k)).toBe('quantity_sqft');
    expect(idx.canonical('budget_or_target_price')).toBe('budget');
    expect(idx.canonical('laying_start_timeline')).toBe('timeline');
    expect(idx.canonical('colorPreference')).toBe('colour');
    expect(idx.canonical('monthlyQuantity')).toBe('monthlyQuantity');
    expect(idx.forRole('quantity')?.key).toBe('quantity_sqft');
    expect(idx.forStorage('phone')?.key).toBe('phone');
  });

  it('proposes the org own keys from stage criteria and customer types, minus signals', () => {
    const fields = proposeLeadFields({
      exitCriteria: [
        { key: 'first_reply_sent', label: 'AI or agent has sent at least one reply' },
        { key: 'location', label: 'Delivery/site location known' },
        { key: 'colour', label: 'Colour known' },
        { key: 'customer_interest_confirmed', label: 'Customer confirmed interest' },
      ],
      segmentFields: [
        { key: 'fitterCity', label: 'Fitter City', type: 'string' },
        { key: 'teamSize', label: 'Team Size', type: 'enum', enumValues: ['Only me', '2-5 people'] },
        { key: 'monthlyQuantity', label: 'Monthly Quantity', type: 'string' },
      ],
    });
    const keys = fields.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['teamSize', 'monthlyQuantity', 'customer_interest_confirmed']));
    expect(keys).not.toContain('first_reply_sent');
    expect(keys).not.toContain('fitterCity');
    expect(fields.find((f) => f.key === 'teamSize')).toMatchObject({ type: 'enum', options: ['Only me', '2-5 people'] });
    expect(() => normalizeLeadFields(fields)).not.toThrow();
  });

  it('rejects a broken dictionary with a readable reason', () => {
    const base = STARTER_LEAD_FIELDS;
    expect(() => normalizeLeadFields([...base, { key: 'site', label: 'Site', aliases: ['location'] }])).toThrow(/location/);
    expect(() => normalizeLeadFields([...base, { key: 'area', label: 'Area', role: 'quantity' }])).toThrow(/quantity/);
    expect(() => normalizeLeadFields([...base, { key: 'quote_sent', label: 'Quote' }])).toThrow(/signal/);
    expect(() => normalizeLeadFields([...base, { key: 'grade', label: 'Grade', type: 'enum' }])).toThrow(/options/);
    expect(() => normalizeLeadFields([...base, { key: '9lives', label: 'x' }])).toThrow(/letter/);
  });

  it('always keeps the four lead-column fields', () => {
    const fields = normalizeLeadFields([{ key: 'teamSize', label: 'Team size' }]);
    expect(fields.map((f) => f.storage)).toEqual(expect.arrayContaining(['name', 'phone', 'email', 'company']));
  });

  it('saves facts under the org key and never as a signal', () => {
    const idx = new LeadFieldIndex(STARTER_LEAD_FIELDS);
    expect(normalizeFactKeys({ customerCity: 'Jaipur', approxSqft: '2000', price_shared: true, teamSize: 'Only me' }, idx)).toEqual({
      city: 'Jaipur',
      quantity_sqft: '2000',
      teamSize: 'Only me',
    });
  });
});
