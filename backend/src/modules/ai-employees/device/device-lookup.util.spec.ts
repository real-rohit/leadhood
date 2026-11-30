import {
  cleanSourceUrl,
  estimateLookup,
  lookupGate,
  lookupMergeValues,
  lookupQuery,
  looksLikeChallenge,
  nextLookupAt,
  normalizeIndianPhone,
  sourceSearchUrl,
} from './device-lookup.util.js';

const quiet = { from: '21:00', to: '08:00' };
const tz = 'Asia/Kolkata';
// 06:30 UTC = 12:00 IST
const noon = new Date('2026-11-10T06:30:00Z');

describe('device-lookup.util (§9)', () => {
  it('pace: min gap plus 0..45 s of jitter', () => {
    const t = noon.getTime();
    expect(nextLookupAt(t, 75, () => 0).getTime()).toBe(t + 75_000);
    expect(nextLookupAt(t, 75, () => 0.999).getTime()).toBe(t + 120_000);
    expect(nextLookupAt(t, 75, () => 0.5).getTime()).toBe(t + (75 + 23) * 1000);
  });

  it('quiet hours (21:00–08:00 IST) pause the job', () => {
    const night = new Date('2026-11-10T17:00:00Z'); // 22:30 IST
    expect(lookupGate({ now: night, timeZone: tz, quietHours: quiet, perDay: 150, dayDate: null, dayDone: 0, nextAt: null })).toMatchObject({ run: false, why: 'quiet_hours' });
    expect(lookupGate({ now: noon, timeZone: tz, quietHours: quiet, perDay: 150, dayDate: null, dayDone: 0, nextAt: null })).toMatchObject({ run: true, dayDate: '2026-11-10', dayDone: 0 });
  });

  it('daily cap counts the org day and resets on a new day', () => {
    expect(lookupGate({ now: noon, timeZone: tz, quietHours: quiet, perDay: 3, dayDate: '2026-11-10', dayDone: 3, nextAt: null })).toMatchObject({ run: false, why: 'daily_cap' });
    expect(lookupGate({ now: noon, timeZone: tz, quietHours: quiet, perDay: 3, dayDate: '2026-11-09', dayDone: 3, nextAt: null })).toMatchObject({ run: true, dayDone: 0 });
  });

  it('next_at not reached → wait with seconds', () => {
    const g = lookupGate({ now: noon, timeZone: tz, quietHours: quiet, perDay: 150, dayDate: null, dayDone: 0, nextAt: new Date(noon.getTime() + 40_000) });
    expect(g).toMatchObject({ run: false, why: 'wait', waitSec: 40 });
  });

  it('query and fixed source URLs', () => {
    const q = lookupQuery({ name: ' Shree  Marbles ', city: 'Kishangarh', firm: 'Pvt Ltd' }, { nameColumn: 'name', cityColumn: 'city', extraColumns: ['firm'] });
    expect(q).toBe('Shree Marbles Pvt Ltd Kishangarh phone');
    expect(lookupQuery({ name: '' }, { nameColumn: 'name' })).toBeNull();
    expect(sourceSearchUrl('google', 'a b')).toBe('https://www.google.com/search?q=a%20b');
    expect(sourceSearchUrl('indiamart', 'x')).toBe('https://dir.indiamart.com/search.mp?ss=x');
    expect(sourceSearchUrl('justdial', 'x')).toBe('https://www.justdial.com/search?q=x');
  });

  it('Indian phones', () => {
    expect(normalizeIndianPhone('+91 98290-12345')).toBe('+919829012345');
    expect(normalizeIndianPhone('09829012345')).toBe('+919829012345');
    expect(normalizeIndianPhone('919829012345')).toBe('+919829012345');
    expect(normalizeIndianPhone('0141-2345678')).toBe('01412345678');
    expect(normalizeIndianPhone('12345')).toBeNull();
    expect(normalizeIndianPhone('5829012345')).toBeNull();
  });

  it('a challenge page is detected (and never solved)', () => {
    expect(looksLikeChallenge({ url: 'https://www.google.com/sorry/index?continue=x' })).toBe(true);
    expect(looksLikeChallenge({ text: 'Our systems have detected unusual traffic from your computer' })).toBe(true);
    expect(looksLikeChallenge({ url: 'https://consent.google.com/ml' })).toBe(true);
    expect(looksLikeChallenge({ url: 'https://www.google.com/search?q=x', text: 'Results' })).toBe(false);
  });

  it('merge values keep the source page and never touch detail fields', () => {
    const at = new Date('2026-11-10T06:30:00Z');
    const found = lookupMergeValues({ phone: '+919829012345', source: 'justdial', sourceUrl: 'https://www.justdial.com/x', at });
    expect(found).toEqual({
      phone: '+919829012345',
      phone_source: 'justdial',
      phone_source_url: 'https://www.justdial.com/x',
      phone_checked_at: at.toISOString(),
      phone_lookup: 'found',
    });
    expect(Object.keys(found).some((k) => k.startsWith('detail'))).toBe(false);
    expect(lookupMergeValues({ phone: null, source: 'google', sourceUrl: null, at })).toEqual({
      phone_lookup: 'not_found',
      phone_checked_at: at.toISOString(),
      phone_source: 'google',
    });
  });

  it('source URLs must be on a lookup host', () => {
    const hosts = ['www.google.com', 'www.justdial.com', 'dir.indiamart.com'];
    expect(cleanSourceUrl('https://www.justdial.com/Jaipur/x#y', hosts)).toBe('https://www.justdial.com/Jaipur/x');
    expect(cleanSourceUrl('https://evil.example.com/x', hosts)).toBeNull();
    expect(cleanSourceUrl('javascript:alert(1)', hosts)).toBeNull();
  });
});

describe('estimateLookup', () => {
  const quietHours = { from: '21:00', to: '08:00' };
  // 12:00 IST
  const noon = new Date('2026-11-10T06:30:00Z');

  it('defaults: 75 s gap → 120 s a row → 30 an hour, 150 a day', () => {
    expect(estimateLookup({ rows: 29, minGapSec: 75, perDay: 150, quietHours, timeZone: 'Asia/Kolkata', now: noon })).toEqual({
      rows: 29,
      secondsPerRow: 120,
      rowsPerHour: 30,
      perDay: 150,
      minutes: 58,
      days: 1,
      quietNow: false,
      resumesAt: null,
      quietHours: { from: '21:00', to: '08:00', timeZone: 'Asia/Kolkata' },
    });
  });

  it('more rows than a day can do: days, no minutes', () => {
    const e = estimateLookup({ rows: 1062, minGapSec: 75, perDay: 150, quietHours, now: noon });
    expect(e).toMatchObject({ days: 8, minutes: null, perDay: 150 });
  });

  it('a slow pace is limited by the hours outside quiet time, not by the daily cap', () => {
    // 600 s gap → 660 s a row; 13 active hours = 46,800 s → 70 rows a day.
    const e = estimateLookup({ rows: 100, minGapSec: 600, perDay: 300, quietHours, now: noon });
    expect(e).toMatchObject({ secondsPerRow: 660, rowsPerHour: 5, perDay: 70, days: 2 });
  });

  it('at night it says when it starts again', () => {
    // 22:30 IST on 10 Nov → 08:00 IST on 11 Nov = 02:30 UTC
    const e = estimateLookup({ rows: 10, minGapSec: 75, perDay: 150, quietHours, timeZone: 'Asia/Kolkata', now: new Date('2026-11-10T17:00:20Z') });
    expect(e.quietNow).toBe(true);
    expect(e.resumesAt).toBe('2026-11-11T02:30:00.000Z');
  });

  it('no rows and no quiet hours', () => {
    const e = estimateLookup({ rows: 0, minGapSec: 45, perDay: 10, quietHours: { from: '00:00', to: '00:00' }, now: noon });
    expect(e).toMatchObject({ rows: 0, days: 0, minutes: 0, secondsPerRow: 120, perDay: 10, quietNow: false });
  });
});
