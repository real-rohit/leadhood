// The service file pulls the leads graph; only its pure helper (suggestColumns) is needed here.
jest.mock('../leads/leads.service.js', () => ({ LeadsService: class LeadsService {} }));
jest.mock('../ai-employees/events/domain-events.service.js', () => ({ DomainEventsService: class DomainEventsService {} }));
jest.mock('../../core/database/database.service.js', () => ({ DatabaseService: class DatabaseService {} }));

import { suggestColumns } from './capture-datasets.service.js';
import { DATASET_MAX_COLUMNS, DATASET_VALUE_MAX, mergeDetail } from './capture-recipe.util.js';

describe('mergeDetail (detail values into a data set row)', () => {
  it('adds new columns and replaces old values with the detail page value', () => {
    const m = mergeDetail({ name: 'A Co', phone: '' as string, city: 'Delhi' }, { phone: '98100 12345', city: 'New Delhi', email: 'a@co.in' });
    expect(m.data).toEqual({ name: 'A Co', phone: '98100 12345', city: 'New Delhi', email: 'a@co.in' });
    expect(m.added).toEqual(['email']);
    expect(m.changed).toBe(true);
  });

  it('never wipes a value with an empty one, and skips bad column names', () => {
    const m = mergeDetail({ name: 'A Co', city: 'Delhi' }, { city: '   ', name: null, '1bad': 'x', 'a-b': 'y', note: 42 });
    expect(m.data).toEqual({ name: 'A Co', city: 'Delhi', note: '42' });
    expect(m.added).toEqual(['note']);
  });

  it('reports no change for the same values (a second read)', () => {
    const m = mergeDetail({ name: 'A Co', phone: '1' }, { phone: '1' });
    expect(m.changed).toBe(false);
    expect(m.added).toEqual([]);
  });

  it('cuts long values and stops new columns at the data set limit', () => {
    expect(mergeDetail({}, { about: 'x'.repeat(5000) }).data.about).toHaveLength(DATASET_VALUE_MAX);
    const full = Object.fromEntries(Array.from({ length: DATASET_MAX_COLUMNS }, (_, i) => [`c${i}`, 'v']));
    const m = mergeDetail(full, { c0: 'new', extra: 'dropped' });
    expect(m.data.c0).toBe('new');
    expect(m.data.extra).toBeUndefined();
    expect(Object.keys(m.data)).toHaveLength(DATASET_MAX_COLUMNS);
  });

  it('ignores values that are not an object', () => {
    expect(mergeDetail({ a: '1' }, null)).toEqual({ data: { a: '1' }, added: [], changed: false });
    expect(mergeDetail({ a: '1' }, ['x'])).toEqual({ data: { a: '1' }, added: [], changed: false });
  });
});

describe('suggestColumns (name, city and phone columns of a data set)', () => {
  it('CPWD contractors: a name and a city, no phone yet', () => {
    expect(suggestColumns(['contractor', 'city', 'documentLink'])).toEqual({ nameColumn: 'contractor', cityColumn: 'city', phoneColumn: null });
  });

  it('after a phone lookup the phone column is "phone", never its source columns', () => {
    expect(suggestColumns(['contractor', 'city', 'phone_source', 'phone_lookup', 'phone', 'phone_checked_at'])).toEqual({
      nameColumn: 'contractor',
      cityColumn: 'city',
      phoneColumn: 'phone',
    });
  });

  it('picks by meaning: mobile / contact number, town, company', () => {
    expect(suggestColumns(['srNo', 'companyName', 'contactPerson', 'mobileNo', 'district'])).toEqual({ nameColumn: 'companyName', cityColumn: 'district', phoneColumn: 'mobileNo' });
    expect(suggestColumns(['firm', 'contactNo', 'town', 'websiteLink'])).toEqual({ nameColumn: 'firm', cityColumn: 'town', phoneColumn: 'contactNo' });
  });

  it('gives null when nothing fits', () => {
    expect(suggestColumns(['a', 'b'])).toEqual({ nameColumn: null, cityColumn: null, phoneColumn: null });
    expect(suggestColumns(null)).toEqual({ nameColumn: null, cityColumn: null, phoneColumn: null });
  });
});
