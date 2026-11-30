import { CAPTURE_LATEST_VERSION, compareVersions, memberVersions, siteHealth, type RunLite } from './capture-health.util.js';

const run = (o: Partial<RunLite> & { at: string }): RunLite => ({
  site: 'stonecontact',
  createdAt: new Date(o.at),
  read: 10,
  saved: 8,
  failed: 0,
  readerBroken: false,
  error: null,
  url: null,
  ...o,
});

describe('capture health', () => {
  it('compares versions as numbers', () => {
    expect(compareVersions('1.2.10', '1.2.9')).toBe(1);
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    expect(compareVersions('1.1.9', '1.2.0')).toBe(-1);
    expect(compareVersions(null, '1.0.0')).toBe(-1);
    expect(compareVersions('x', null)).toBe(0);
  });

  it('is green with good runs and red once a reader breaks after the last good run', () => {
    const good = run({ at: '2026-11-01T10:00:00Z' });
    expect(siteHealth([good])[0]).toMatchObject({ status: 'green', runs: 1, read: 10, saved: 8 });
    const broken = run({ at: '2026-11-02T10:00:00Z', read: 3, saved: 0, readerBroken: true, error: 'No supplier card', url: 'https://x/p/1' });
    expect(siteHealth([good, broken])[0]).toMatchObject({
      status: 'red',
      lastError: 'No supplier card',
      brokenUrl: 'https://x/p/1',
    });
    // A good run after the break turns it green again.
    const fixed = run({ at: '2026-11-03T10:00:00Z' });
    const h = siteHealth([good, broken, fixed])[0];
    expect(h.status).toBe('green');
    expect(h.lastError).toBeNull();
  });

  it('a run that read pages but failed all of them is not a good run', () => {
    const allFailed = run({ at: '2026-11-01T10:00:00Z', read: 5, saved: 0, failed: 5 });
    const broken = run({ at: '2026-11-01T09:00:00Z', readerBroken: true });
    expect(siteHealth([broken, allFailed])[0].status).toBe('red');
  });

  it('keeps sites apart', () => {
    const rows = siteHealth([run({ at: '2026-11-01T10:00:00Z' }), run({ at: '2026-11-01T11:00:00Z', site: 'indiamart', readerBroken: true })]);
    expect(rows.find((r) => r.site === 'indiamart')?.status).toBe('red');
    expect(rows.find((r) => r.site === 'stonecontact')?.status).toBe('green');
  });

  it('lists the newest version per member and flags old ones', () => {
    const rows = memberVersions([
      { userId: 'a', extensionVersion: '1.1.1', createdAt: new Date('2026-11-01T00:00:00Z') },
      { userId: 'a', extensionVersion: CAPTURE_LATEST_VERSION, createdAt: new Date('2026-11-03T00:00:00Z') },
      { userId: 'b', extensionVersion: '1.1.1', createdAt: new Date('2026-11-02T00:00:00Z') },
      { userId: null, extensionVersion: '1.0.0', createdAt: new Date('2026-11-02T00:00:00Z') },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.userId === 'a')).toMatchObject({ version: CAPTURE_LATEST_VERSION, outdated: false, blocked: false });
    expect(rows.find((r) => r.userId === 'b')).toMatchObject({ version: '1.1.1', outdated: true, blocked: true });
  });
});
