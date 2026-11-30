import {
  afterQuietHours,
  brokenReason,
  guessImportMapping,
  inQuietHours,
  istParts,
  mergeScheduleFields,
  mergeScheduleSettings,
  nextRun,
  resolveScheduleSettings,
  urlOnHosts,
} from './capture-schedule.util';
import { nextHref } from './capture-schedules.service';

/** An instant given in India time. */
const ist = (s: string) => new Date(`${s}+05:30`);
const NO_QUIET = { from: '00:00', to: '00:00' };
const QUIET = { from: '21:00', to: '08:00' };

describe('capture schedule timing (India time)', () => {
  it('daily: today at the time when still ahead, else tomorrow', () => {
    expect(nextRun({ every: 'daily', atTime: '09:30' }, ist('2026-11-10T08:00:00'), NO_QUIET).toISOString()).toBe(ist('2026-11-10T09:30:00').toISOString());
    expect(nextRun({ every: 'daily', atTime: '09:30' }, ist('2026-11-10T09:30:00'), NO_QUIET).toISOString()).toBe(ist('2026-11-11T09:30:00').toISOString());
  });

  it('daily across a UTC date change (05:00 IST is the previous UTC day)', () => {
    expect(nextRun({ every: 'daily', atTime: '05:00' }, ist('2026-11-10T23:00:00'), NO_QUIET).toISOString()).toBe('2026-11-10T23:30:00.000Z');
  });

  it('weekdays never lands on a Sunday', () => {
    // 2026-11-14 is a Saturday.
    const r = nextRun({ every: 'weekdays', atTime: '10:00' }, ist('2026-11-14T11:00:00'), NO_QUIET);
    expect(istParts(r).weekday).toBe(1);
    expect(r.toISOString()).toBe(ist('2026-11-16T10:00:00').toISOString());
  });

  it('every N hours, moved out of the quiet hours', () => {
    expect(nextRun({ every: 'hours', atTime: '06:00', everyHours: 3 }, ist('2026-11-10T12:00:00'), QUIET).toISOString()).toBe(ist('2026-11-10T15:00:00').toISOString());
    expect(nextRun({ every: 'hours', atTime: '06:00', everyHours: 3 }, ist('2026-11-10T20:00:00'), QUIET).toISOString()).toBe(ist('2026-11-11T08:00:00').toISOString());
  });

  it('a daily time inside the quiet hours runs at their end', () => {
    expect(nextRun({ every: 'daily', atTime: '06:00' }, ist('2026-11-10T12:00:00'), QUIET).toISOString()).toBe(ist('2026-11-11T08:00:00').toISOString());
  });

  it('quiet hours across midnight; equal ends mean none', () => {
    expect(inQuietHours(ist('2026-11-10T22:00:00'), QUIET)).toBe(true);
    expect(inQuietHours(ist('2026-11-10T07:59:00'), QUIET)).toBe(true);
    expect(inQuietHours(ist('2026-11-10T08:00:00'), QUIET)).toBe(false);
    expect(inQuietHours(ist('2026-11-10T03:00:00'), NO_QUIET)).toBe(false);
    expect(afterQuietHours(ist('2026-11-10T22:00:00'), QUIET).toISOString()).toBe(ist('2026-11-11T08:00:00').toISOString());
    expect(afterQuietHours(ist('2026-11-10T02:00:00'), QUIET).toISOString()).toBe(ist('2026-11-10T08:00:00').toISOString());
    // Same-day window.
    expect(inQuietHours(ist('2026-11-10T13:30:00'), { from: '13:00', to: '14:00' })).toBe(true);
  });

  it('the same instant gives the same answer every day (no daylight saving in India)', () => {
    const a = nextRun({ every: 'daily', atTime: '07:15' }, ist('2026-03-28T12:00:00'), NO_QUIET);
    const b = nextRun({ every: 'daily', atTime: '07:15' }, ist('2026-10-31T12:00:00'), NO_QUIET);
    expect(a.getUTCHours() * 60 + a.getUTCMinutes()).toBe(b.getUTCHours() * 60 + b.getUTCMinutes());
  });
});

describe('capture schedule settings', () => {
  it('defaults: off, 21:00–08:00, 60 pages a site', () => {
    expect(resolveScheduleSettings(undefined)).toEqual({ scheduleOn: false, quietHours: { from: '21:00', to: '08:00' }, pagesPerSitePerDay: 60 });
  });

  it('only the fields sent change; clamps; bad values refused', () => {
    const saved = { scheduleOn: true, quietHours: { from: '22:00', to: '07:00' }, pagesPerSitePerDay: 30 };
    expect(mergeScheduleSettings(saved, { pagesPerSitePerDay: 9999 }).next).toEqual({ ...saved, pagesPerSitePerDay: 500 });
    expect(mergeScheduleSettings(saved, { quietHours: { to: '06:30' } }).next?.quietHours).toEqual({ from: '22:00', to: '06:30' });
    expect(mergeScheduleSettings(saved, {}).next).toEqual(saved);
    expect(mergeScheduleSettings(saved, { scheduleOn: 'yes' }).error).toMatch(/scheduleOn/);
    expect(mergeScheduleSettings(saved, { quietHours: { from: '25:00' } }).error).toMatch(/quietHours.from/);
  });
});

describe('capture schedule fields', () => {
  const HOSTS = ['cpwd.gov.in'];
  it('a list schedule needs a recipe and pages on its site; data set defaults to the recipe key', () => {
    const ok = mergeScheduleFields(null, { name: 'CPWD', kind: 'list', recipeKey: 'cpwd', urls: ['https://www.cpwd.gov.in/list?p=1'] }, HOSTS);
    expect(ok.fields).toMatchObject({ kind: 'list', datasetKey: 'cpwd', every: 'daily', atTime: '06:00', via: 'browser', active: true });
    expect(mergeScheduleFields(null, { name: 'x', kind: 'list', recipeKey: 'cpwd', urls: ['https://evil.com/'] }, HOSTS).error).toMatch(/not on the recipe/);
    expect(mergeScheduleFields(null, { name: 'x', kind: 'list', recipeKey: 'cpwd', urls: [] }, HOSTS).error).toMatch(/urls/);
    expect(mergeScheduleFields(null, { kind: 'list', recipeKey: 'cpwd', urls: ['https://cpwd.gov.in/'] }, HOSTS).error).toMatch(/name/);
  });

  it('a change keeps the fields not sent', () => {
    const saved = mergeScheduleFields(null, { name: 'CPWD', kind: 'list', recipeKey: 'cpwd', urls: ['https://cpwd.gov.in/a'], atTime: '07:00' }, HOSTS).fields!;
    const next = mergeScheduleFields(saved, { maxPages: 50, every: 'hours', everyHours: 6 }, HOSTS).fields!;
    expect(next).toMatchObject({ name: 'CPWD', atTime: '07:00', maxPages: 20, every: 'hours', everyHours: 6, urls: ['https://cpwd.gov.in/a'] });
    expect(mergeScheduleFields(saved, { every: 'hours' }, HOSTS).error).toMatch(/everyHours/);
  });

  it('lookup runs only in the browser and needs a data set', () => {
    expect(mergeScheduleFields(null, { name: 'Phones', kind: 'lookup' }, null).error).toMatch(/datasetKey/);
    expect(mergeScheduleFields(null, { name: 'Phones', kind: 'lookup', datasetKey: 'cpwd', via: 'server' }, null).error).toMatch(/browser/);
    expect(mergeScheduleFields(null, { name: 'Phones', kind: 'lookup', datasetKey: 'cpwd', urls: ['https://x.com'] }, null).fields?.urls).toEqual([]);
  });

  it('urlOnHosts ignores www.', () => {
    expect(urlOnHosts('https://www.cpwd.gov.in/x', ['cpwd.gov.in'])).toBe(true);
    expect(urlOnHosts('ftp://cpwd.gov.in/x', ['cpwd.gov.in'])).toBe(false);
  });
});

describe('broken reader check', () => {
  const base = { columns: ['name', 'phone', 'city', 'address'], keyColumns: ['name'], emptyColumns: [] as string[], firstPageRows: [25] };
  it('fine when rows and columns read', () => {
    expect(brokenReason(base)).toBeNull();
  });
  it('a first page with no row, every key column empty, or most columns empty is broken', () => {
    expect(brokenReason({ ...base, firstPageRows: [25, 0] })).toBe('no_rows');
    expect(brokenReason({ ...base, emptyColumns: ['name'] })).toBe('key_columns_empty');
    expect(brokenReason({ ...base, emptyColumns: ['phone', 'city', 'address'] })).toBe('columns_empty');
    expect(brokenReason({ ...base, emptyColumns: ['phone', 'city'] })).toBeNull();
  });
  it('an anti-bot page is a hand-over, not a broken reader', () => {
    expect(brokenReason({ ...base, firstPageRows: [0], challenge: true })).toBeNull();
  });
});

describe('import mapping guess', () => {
  it('finds the phone and name columns', () => {
    expect(guessImportMapping(['contractorName', 'mobileNo', 'city', 'state', 'email'])).toEqual({
      phone: 'mobileNo',
      name: 'contractorName',
      email: 'email',
      city: 'city',
      state: 'state',
    });
    expect(guessImportMapping(['firm', 'address'])).toBeNull();
  });
});

describe('nextHref', () => {
  it('follows a next link, refuses javascript and the same page', () => {
    const html = '<a class="next" href="?page=2">Next</a><a class="js" href="javascript:void(0)">x</a><a class="same" href="list">y</a>';
    expect(nextHref(html, 'https://cpwd.gov.in/list', 'a.next')).toBe('https://cpwd.gov.in/list?page=2');
    expect(nextHref(html, 'https://cpwd.gov.in/list', 'a.js')).toBeNull();
    expect(nextHref(html, 'https://cpwd.gov.in/list', 'a.same')).toBeNull();
    expect(nextHref(html, 'https://cpwd.gov.in/list', 'a.none')).toBeNull();
  });
});
