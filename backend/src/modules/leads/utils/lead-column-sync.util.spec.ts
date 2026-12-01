import {
  buildLeadColumnUpdates,
  buildLeadColumnUpdatesFromExtractedData,
  EXTRACTED_FIELD_LEAD_COLUMNS,
  type SyncableLeadColumn,
} from './lead-column-sync.util.js';

describe('lead-column-sync.util', () => {
  const mappings = new Map<string, SyncableLeadColumn>([
    ['phoneNumber', 'phone'],
    ['customerName', 'name'],
  ]);

  it('maps the legacy extracted keys to name / phone', () => {
    expect(EXTRACTED_FIELD_LEAD_COLUMNS.get('customer_name')).toBe('name');
    expect(EXTRACTED_FIELD_LEAD_COLUMNS.get('customerName')).toBe('name');
    expect(EXTRACTED_FIELD_LEAD_COLUMNS.get('mobileNumber')).toBe('phone');
    expect(EXTRACTED_FIELD_LEAD_COLUMNS.has('budget')).toBe(false);
  });

  it('syncs mapped payload keys to lead columns', () => {
    const updates = buildLeadColumnUpdates(
      { phoneNumber: '098370 20390' },
      mappings,
      { phone: null },
    );
    expect(updates.phone).toBe('919837020390');
  });

  it('does not sync unmapped non-phone keys', () => {
    const updates = buildLeadColumnUpdates({ budget: '50000' }, mappings, {
      phone: null,
    });
    expect(Object.keys(updates)).toHaveLength(0);
  });

  it('promotes customer phone aliases onto leads.phone without mapping', () => {
    const updates = buildLeadColumnUpdates(
      { mobileNumber: '098959 56699' },
      new Map(),
      { phone: null },
    );
    expect(updates.phone).toBe('919895956699');
  });

  it('does not replace an existing chatting number with a form/extracted phone', () => {
    const updates = buildLeadColumnUpdates(
      { phone: '9762261145' },
      new Map(),
      { phone: '7817833006' },
    );
    expect(updates.phone).toBeUndefined();
  });

  it('replaces PSID stored as phone', () => {
    const updates = buildLeadColumnUpdates(
      { phoneNumber: '919799068266' },
      mappings,
      { phone: '10234567890123456' },
    );
    expect(updates.phone).toBe('919799068266');
  });

  it('backfills from full extractedData', () => {
    const updates = buildLeadColumnUpdatesFromExtractedData(
      { phoneNumber: '919799068266', customerName: 'Girish Bansal' },
      mappings,
      { phone: null, name: 'Messenger User 123' },
    );
    expect(updates.phone).toBe('919799068266');
    expect(updates.name).toBe('Girish Bansal');
  });
});
