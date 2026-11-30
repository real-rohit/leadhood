import { builtInItems } from './built-in-lists.js';
import {
  buildIndex,
  cleanValueText,
  clusterValues,
  editDistance,
  itemKeyFromLabel,
  leftoverPrompt,
  resolveDeterministic,
  type ListItem,
} from './value-resolver.util.js';

const cities: ListItem[] = [
  ...builtInItems('city'),
  {
    key: 'kishangarh',
    label: 'Kishangarh',
    region: 'Rajasthan',
    country: 'IN',
    aliases: ['kishan garh'],
  },
  { key: 'jaipur', label: 'Jaipur', region: 'Rajasthan', country: 'IN' },
  { key: 'abu_road', label: 'Abu Road' },
  {
    key: 'los_angeles',
    label: 'Los Angeles',
    region: 'California',
    country: 'US',
    aliases: ['LA'],
  },
  { key: 'retired_city', label: 'Oldtown', status: 'retired' },
];
const idx = buildIndex(cities, 'city');

describe('S4 resolver: cleaning', () => {
  it('drops empty words, pin codes, fillers and address parts', () => {
    expect(cleanValueText('Unknown', 'city')).toBe('');
    expect(cleanValueText('N/A', 'city')).toBe('');
    expect(cleanValueText('__DECLINED__', 'city')).toBe('');
    expect(cleanValueText('302001', 'city')).toBe('');
    expect(cleanValueText('Jaipur, Rajasthan', 'city')).toBe('jaipur');
    expect(cleanValueText('Jaipur - 302001', 'city')).toBe('jaipur');
    expect(cleanValueText('Near bus stand, Kota', 'city')).toBe('kota');
    expect(cleanValueText('Jaipur City', 'city')).toBe('jaipur');
    expect(cleanValueText('  São Paulo ', 'city')).toBe('sao paulo');
  });
});

describe('S4 resolver: deterministic first', () => {
  it('exact names and spelling variants are said', () => {
    expect(resolveDeterministic('Kishangarh', 'city', idx)).toMatchObject({
      itemKey: 'kishangarh',
      standing: 'said',
      method: 'code',
    });
    expect(resolveDeterministic('kishan garh', 'city', idx)).toMatchObject({
      itemKey: 'kishangarh',
      standing: 'said',
    });
    expect(resolveDeterministic('Bangalore', 'city', idx)).toMatchObject({
      itemKey: 'bengaluru',
      standing: 'said',
    });
    expect(resolveDeterministic('GURGAON', 'city', idx)).toMatchObject({
      itemKey: 'gurugram',
    });
    expect(resolveDeterministic('abu road', 'city', idx)).toMatchObject({
      itemKey: 'abu_road',
    });
  });

  it('one close spelling is inferred, ties and far spellings are left for the model', () => {
    expect(resolveDeterministic('Kishangadh', 'city', idx)).toMatchObject({
      itemKey: 'kishangarh',
      standing: 'inferred',
      method: 'fuzzy',
    });
    expect(resolveDeterministic('Jaipurr', 'city', idx)).toMatchObject({
      itemKey: 'jaipur',
      standing: 'inferred',
    });
    expect(resolveDeterministic('Kota', 'city', idx)).toBeNull(); // not on the list, too short for fuzzy
    expect(resolveDeterministic('Raipur', 'city', idx)).toBeNull(); // a different city, not a slip of Jaipur
    expect(resolveDeterministic('Jaipru', 'city', idx)).toBeNull(); // 6 letters: no fuzzy
    expect(resolveDeterministic('Makrana', 'city', idx)).toBeNull();
  });

  it('a known name followed by more words is inferred', () => {
    expect(
      resolveDeterministic('Jaipur Rajasthan India', 'city', idx),
    ).toMatchObject({
      itemKey: 'jaipur',
      standing: 'inferred',
      method: 'code',
    });
  });

  it('retired items and Other never match', () => {
    expect(resolveDeterministic('Oldtown', 'city', idx)).toBeNull();
    expect(resolveDeterministic('Other', 'city', idx)).toBeNull();
  });

  it('works for any country and any list', () => {
    expect(resolveDeterministic('Los Angeles, CA', 'city', idx)).toMatchObject({
      itemKey: 'los_angeles',
    });
    const sources = buildIndex(builtInItems('lead_source'), 'lead_source');
    expect(
      resolveDeterministic('indiamart', 'lead_source', sources),
    ).toMatchObject({ itemKey: 'indiamart', standing: 'said' });
    expect(
      resolveDeterministic('meta_form', 'lead_source', sources),
    ).toMatchObject({ itemKey: 'meta_form' });
    expect(
      resolveDeterministic('easystone', 'lead_source', sources),
    ).toBeNull();
    const lost = buildIndex(
      [
        {
          key: 'price_too_high',
          label: 'Price too high',
          aliases: ['mehenga', 'costly'],
        },
      ],
      'lost_reason',
    );
    expect(resolveDeterministic('Mehenga', 'lost_reason', lost)).toMatchObject({
      itemKey: 'price_too_high',
    });
  });
});

describe('S4 resolver: helpers', () => {
  it('edit distance counts a swap as one', () => {
    expect(editDistance('jaipur', 'jaipru')).toBe(1);
    expect(editDistance('abc', 'abc')).toBe(0);
    expect(editDistance('abcdef', 'uvwxyz', 2)).toBe(3);
  });

  it('keys from labels', () => {
    expect(itemKeyFromLabel('Abu Road')).toBe('abu_road');
    expect(itemKeyFromLabel('São Paulo')).toBe('sao_paulo');
  });

  it('clusters spellings of the same place from data', () => {
    const groups = clusterValues(
      [
        { text: 'Kishangarh', count: 100 },
        { text: 'kishangarh ', count: 20 },
        { text: 'Kishangadh', count: 5 },
        { text: 'Makrana', count: 9 },
        { text: 'Unknown', count: 500 },
        { text: 'Rare', count: 1 },
      ],
      'city',
    );
    expect(groups.map((g) => g.key)).toEqual(['kishangarh', 'makrana']);
    expect(groups[0].count).toBe(125);
    expect(groups[0].aliases).toContain('kishangadh');
  });

  it('the model sees keys and values, never lead data', () => {
    const p = leftoverPrompt(cities, ['Kota', 'Makrana']);
    expect(p).toContain('kishangarh: Kishangarh (Rajasthan)');
    expect(p).toContain('1. Kota');
    expect(p).not.toContain('retired_city');
  });
});
