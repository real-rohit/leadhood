import {
  buildUsageSummary,
  cleanScreenViews,
  dayRange,
  MAX_BATCH_ROWS,
  resolveRange,
  toRoutePattern,
} from './screen-views.util';

const NOW = Date.parse('2026-11-16T10:00:00Z');

describe('toRoutePattern', () => {
  it('turns ids into [id] and drops the query and hash', () => {
    expect(
      toRoutePattern('/dashboard/leads/3f2b8c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f?tab=chat#x'),
    ).toBe('/dashboard/leads/[id]');
    expect(toRoutePattern('/dashboard/proformas/1234/edit')).toBe('/dashboard/proformas/[id]/edit');
    expect(toRoutePattern('/dashboard/x/65a1f0c2e4b0a1b2c3d4e5f6')).toBe('/dashboard/x/[id]');
  });

  it('keeps plain route names', () => {
    expect(toRoutePattern('/dashboard')).toBe('/dashboard');
    expect(toRoutePattern('/dashboard/settings/app-usage')).toBe('/dashboard/settings/app-usage');
  });

  it('rejects anything outside the dashboard or with odd text', () => {
    expect(toRoutePattern('/login')).toBeNull();
    expect(toRoutePattern('https://evil.example/dashboard')).toBeNull();
    expect(toRoutePattern('/dashboard/leads/Ramesh Kumar')).toBeNull();
    expect(toRoutePattern('/dashboardx')).toBeNull();
    expect(toRoutePattern(42)).toBeNull();
  });
});

describe('cleanScreenViews', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    route: '/dashboard/leads',
    shell: 'classic',
    startedAt: NOW - 60_000,
    seconds: 42,
    ...over,
  });

  it('accepts { views: [...] } and plain arrays', () => {
    expect(cleanScreenViews({ views: [row()] }, NOW)).toHaveLength(1);
    expect(cleanScreenViews([row()], NOW)[0]).toMatchObject({
      routePattern: '/dashboard/leads',
      shell: 'classic',
      seconds: 42,
    });
  });

  it('clamps seconds to 0..14400 and rounds them', () => {
    const out = cleanScreenViews(
      [row({ seconds: -5 }), row({ seconds: 99_999 }), row({ seconds: 12.6 }), row({ seconds: 'x' })],
      NOW,
    );
    expect(out.map((v) => v.seconds)).toEqual([0, 14_400, 13, 0]);
  });

  it('drops bad rows but keeps the good ones', () => {
    const out = cleanScreenViews(
      [
        row({ shell: 'mobile' }),
        row({ route: '/admin' }),
        row({ startedAt: 'not a date' }),
        row({ startedAt: NOW - 8 * 86_400_000 }),
        row({ startedAt: NOW + 3_600_000 }),
        null,
        'x',
        row({ shell: 'desktop', startedAt: new Date(NOW).toISOString() }),
      ],
      NOW,
    );
    expect(out).toHaveLength(1);
    expect(out[0].shell).toBe('desktop');
  });

  it('reads at most 50 rows', () => {
    const many = Array.from({ length: 80 }, () => row());
    expect(cleanScreenViews(many, NOW)).toHaveLength(MAX_BATCH_ROWS);
  });

  it('returns nothing for junk', () => {
    expect(cleanScreenViews(undefined, NOW)).toEqual([]);
    expect(cleanScreenViews('{"views":[]}', NOW)).toEqual([]);
    expect(cleanScreenViews({ views: 'x' }, NOW)).toEqual([]);
  });
});

describe('resolveRange', () => {
  it('defaults to the last 14 IST days', () => {
    expect(resolveRange(undefined, undefined, NOW)).toEqual({ from: '2026-11-03', to: '2026-11-16' });
  });
  it('caps the range at 180 days and ignores a future end', () => {
    expect(resolveRange('2020-01-01', '2030-01-01', NOW)).toEqual({ from: '2026-05-21', to: '2026-11-16' });
  });
  it('ignores a start after the end', () => {
    expect(resolveRange('2026-11-15', '2026-11-10', NOW).from).toBe('2026-10-28');
  });
});

describe('buildUsageSummary', () => {
  it('shapes screens, sparkline days, members and totals', () => {
    const s = buildUsageSummary({
      from: '2026-11-14',
      to: '2026-11-16',
      routes: [
        {
          route: '/dashboard/inbox',
          opens: '4',
          total_seconds: '400',
          median_seconds: 90.5,
          members: 2,
          desktop_opens: 1,
          desktop_seconds: 50,
          last_seen: '2026-11-16T09:00:00Z',
        },
        {
          route: '/dashboard/leads',
          opens: 6,
          total_seconds: 120,
          median_seconds: null,
          members: 1,
          desktop_opens: 6,
          desktop_seconds: 120,
          last_seen: new Date('2026-11-15T09:00:00Z'),
        },
      ],
      daily: [
        { route: '/dashboard/inbox', day: '2026-11-14', opens: 3 },
        { route: '/dashboard/inbox', day: '2026-11-16', opens: '1' },
      ],
      members: [
        {
          user_id: 'u1',
          name: 'Asha',
          role: 'agent',
          opens: 7,
          total_seconds: 300,
          screens: 2,
          desktop_opens: 3,
          last_seen: null,
        },
      ],
      lastSeenAllTime: [
        { route: '/dashboard/inbox', last_seen: '2026-11-16T09:00:00Z' },
        { route: '/dashboard/vendors', last_seen: '2026-09-01T09:00:00Z' },
      ],
    });
    expect(s.days).toEqual(['2026-11-14', '2026-11-15', '2026-11-16']);
    expect(s.screens.map((x) => x.route)).toEqual(['/dashboard/leads', '/dashboard/inbox']);
    const inbox = s.screens[1];
    expect(inbox).toMatchObject({
      opens: 4,
      totalSeconds: 400,
      medianSeconds: 91,
      members: 2,
      desktopOpens: 1,
      classicOpens: 3,
      desktopShare: 25,
      daily: [3, 0, 1],
    });
    expect(s.notInRange).toEqual([
      { route: '/dashboard/vendors', lastSeenAt: '2026-09-01T09:00:00.000Z' },
    ]);
    expect(s.members[0]).toMatchObject({ userId: 'u1', name: 'Asha', role: 'agent', lastSeenAt: null });
    expect(s.totals).toEqual({
      opens: 10,
      totalSeconds: 520,
      desktopOpens: 7,
      screens: 2,
      members: 1,
      desktopShare: 70,
    });
  });

  it('dayRange is inclusive', () => {
    expect(dayRange('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
  });
});
