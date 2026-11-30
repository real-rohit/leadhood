import {
  cleanText,
  dateKeyIn,
  parseDateKey,
  parseRate,
  rateOn,
  withCostingStart,
} from './ops-costing.util.js';

describe('ops costing util', () => {
  afterEach(() => {
    delete process.env.OPS_COSTING;
  });

  it('picks the latest rate on or before the day, none before the first', () => {
    const rates = [
      { id: 'a', rate: '100', effectiveFrom: '2026-10-01' },
      { id: 'b', rate: '120', effectiveFrom: '2026-10-15' },
      { id: 'c', rate: '90', effectiveFrom: '2026-11-01' },
    ];
    expect(rateOn(rates, '2026-09-30')).toBeNull();
    expect(rateOn(rates, '2026-10-01')?.id).toBe('a');
    expect(rateOn(rates, '2026-10-14')?.id).toBe('a');
    expect(rateOn(rates, '2026-10-15')?.id).toBe('b');
    expect(rateOn(rates, '2026-10-31')?.id).toBe('b');
    expect(rateOn(rates, '2027-01-01')?.id).toBe('c');
    // order of the list does not matter
    expect(rateOn([...rates].reverse(), '2026-10-20')?.id).toBe('b');
  });

  it('accepts only real dates', () => {
    expect(parseDateKey('2026-10-19')).toBe('2026-10-19');
    expect(parseDateKey('2026-10-19T10:00:00Z')).toBe('2026-10-19');
    expect(parseDateKey('2026-02-30')).toBeNull();
    expect(parseDateKey('19/10/2026')).toBeNull();
    expect(parseDateKey(42)).toBeNull();
  });

  it('rates: 0 or more, 4 decimals, commas allowed', () => {
    expect(parseRate('1,250.123456')).toBe(1250.1235);
    expect(parseRate(0)).toBe(0);
    expect(parseRate(-1)).toBeNull();
    expect(parseRate('abc')).toBeNull();
    expect(parseRate(1e10)).toBeNull();
  });

  it('cleans text', () => {
    expect(cleanText('  Machine   hour ', 120)).toBe('Machine hour');
    expect(cleanText('   ', 10)).toBeNull();
    expect(cleanText(5, 10)).toBeNull();
    expect(cleanText('abcdef', 3)).toBe('abc');
  });

  it('date in the org time zone', () => {
    // 20:00 UTC is already the next day in India.
    expect(dateKeyIn(new Date('2026-10-18T20:00:00Z'), 'Asia/Kolkata')).toBe(
      '2026-10-19',
    );
    expect(dateKeyIn(new Date('2026-10-18T20:00:00Z'), 'UTC')).toBe(
      '2026-10-18',
    );
  });

  it('stamps the start day once, only when costing is on', () => {
    // 20:00 UTC on the 18th is the 19th in India (the org's own day, not UTC).
    const late = new Date('2026-10-18T20:00:00Z');
    expect(
      withCostingStart(
        { enabledModules: { opsCosting: true }, timezone: 'Asia/Kolkata' },
        late,
      ),
    ).toMatchObject({ opsCosting: { startedOn: '2026-10-19' } });
    expect(
      withCostingStart(
        { enabledModules: { opsCosting: true }, timezone: 'UTC' },
        late,
      ),
    ).toMatchObject({ opsCosting: { startedOn: '2026-10-18' } });
    const now = new Date('2026-10-19T08:00:00Z');
    const off = { enabledModules: { opsCosting: false } };
    expect(withCostingStart(off, now)).toBe(off);
    const on = { enabledModules: { opsCosting: true } };
    expect(withCostingStart(on, now)).toEqual({
      ...on,
      opsCosting: { startedOn: '2026-10-19' },
    });
    const started = { ...on, opsCosting: { startedOn: '2026-10-01' } };
    expect(withCostingStart(started, now)).toBe(started);
    process.env.OPS_COSTING = 'false';
    expect(withCostingStart(on, now)).toBe(on);
  });
});
