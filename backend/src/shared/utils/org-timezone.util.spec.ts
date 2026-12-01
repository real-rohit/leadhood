import {
  parseNaiveInZone,
  rangeBoundary,
  resolveOrgTimezone,
  zonedDateKey,
  zonedDayBounds,
  zonedDayStart,
} from './org-timezone.util';
import { runWithOrgTimezone } from './request-timezone.context';
import { parseClientDateTime } from './client-datetime.util';
import { resolveFilterDateValue } from '../../modules/leads/filter/lead-filter-date.util';
import {
  enumerateHeatmapBuckets,
  heatmapBucketToUtcRange,
  istDate,
  istHour,
  istWeekMonday,
} from '../../modules/agent-reports/agent-reports-advanced.metrics';

describe('org timezone helpers', () => {
  it('org timezone: settings.timezone → businessHours → IST; aliases folded', () => {
    expect(resolveOrgTimezone({})).toBe('Asia/Kolkata');
    expect(resolveOrgTimezone({ businessHours: { timezone: 'Asia/Calcutta' } })).toBe('Asia/Kolkata');
    expect(resolveOrgTimezone({ timezone: 'Asia/Dubai', businessHours: { timezone: 'Asia/Kolkata' } })).toBe('Asia/Dubai');
    expect(resolveOrgTimezone({ timezone: 'Nope/Zone' })).toBe('Asia/Kolkata');
  });

  it('IST day at 02:00 IST is the IST date, not the UTC one', () => {
    const at = new Date('2026-09-28T20:30:00Z'); // 29 Sep 02:00 IST
    expect(zonedDateKey(at, 'Asia/Kolkata')).toBe('2026-09-29');
    expect(zonedDayStart(at, 'Asia/Kolkata').toISOString()).toBe('2026-09-28T18:30:00.000Z');
  });

  it('Dubai and New York day bounds (incl. DST day = 25h)', () => {
    const dubai = zonedDayBounds(new Date('2026-09-29T10:00:00Z'), 'Asia/Dubai');
    expect(dubai.start.toISOString()).toBe('2026-09-28T20:00:00.000Z');
    const ny = zonedDayBounds(new Date('2026-11-01T12:00:00Z'), 'America/New_York');
    expect(ny.start.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(ny.end.toISOString()).toBe('2026-11-02T05:00:00.000Z');
  });

  it('naive client times are the org wall clock', () => {
    expect(parseNaiveInZone('2026-09-29T21:15:00', 'Asia/Kolkata')!.toISOString()).toBe('2026-09-29T15:45:00.000Z');
    expect(parseClientDateTime('2026-09-29 21:15', 'Asia/Dubai')!.toISOString()).toBe('2026-09-29T17:15:00.000Z');
    expect(parseClientDateTime('2026-09-29T21:15:00Z')!.toISOString()).toBe('2026-09-29T21:15:00.000Z');
    // no context → IST (old behaviour)
    expect(parseClientDateTime('2026-09-29T21:15')!.toISOString()).toBe('2026-09-29T15:45:00.000Z');
    runWithOrgTimezone('America/New_York', () => {
      expect(parseClientDateTime('2026-09-29T21:15')!.toISOString()).toBe('2026-09-30T01:15:00.000Z');
    });
  });

  it('report range boundaries are whole org days', () => {
    expect(rangeBoundary('2026-09-29', 'Asia/Kolkata', 'start')!.toISOString()).toBe('2026-09-28T18:30:00.000Z');
    expect(rangeBoundary('2026-09-29', 'Asia/Kolkata', 'end')!.toISOString()).toBe('2026-09-29T18:29:59.999Z');
    expect(rangeBoundary('', 'Asia/Kolkata', 'end')).toBeNull();
  });

  it('lead filter "today" = start of the org day', () => {
    const now = new Date('2026-09-28T20:30:00Z'); // 02:00 IST on the 29th
    expect(resolveFilterDateValue('today', 'Asia/Kolkata', now)).toBe('2026-09-28T18:30:00.000Z');
    expect(resolveFilterDateValue('aaj', 'Asia/Kolkata', now)).toBe('2026-09-28T18:30:00.000Z');
    expect(resolveFilterDateValue('yesterday', 'America/New_York', now)).toBe('2026-09-27T04:00:00.000Z');
  });
});

describe('agent report buckets follow the org timezone', () => {
  const at = new Date('2026-09-28T20:30:00Z');
  it('IST by default (unchanged)', () => {
    expect(istDate(at)).toBe('2026-09-29');
    expect(istHour(at)).toBe(2);
    expect(istWeekMonday('2026-09-29')).toBe('2026-09-28');
  });
  it('Dubai org', () => {
    runWithOrgTimezone('Asia/Dubai', () => {
      expect(istDate(at)).toBe('2026-09-29');
      expect(istHour(at)).toBe(0);
      const keys = enumerateHeatmapBuckets(
        new Date('2026-09-28T20:00:00Z'),
        new Date('2026-09-29T20:00:00Z'),
        'daily',
      );
      expect(keys).toEqual(['2026-09-29']);
      expect(heatmapBucketToUtcRange('2026-09-29', 'daily')).toEqual({
        from: new Date('2026-09-28T20:00:00Z'),
        to: new Date('2026-09-29T20:00:00Z'),
      });
      expect(heatmapBucketToUtcRange('2026-09-29T05:00', 'hourly')!.from.toISOString()).toBe(
        '2026-09-29T01:00:00.000Z',
      );
    });
  });
  it('IST hourly buckets align to IST hours', () => {
    const keys = enumerateHeatmapBuckets(
      new Date('2026-09-29T03:40:00Z'), // 09:10 IST
      new Date('2026-09-29T05:30:00Z'), // 11:00 IST
      'hourly',
    );
    expect(keys).toEqual(['2026-09-29T09:00', '2026-09-29T10:00']);
  });
});
