import {
  backfillMarker,
  backupTableName,
  breakdownBySegment,
  dateStamp,
  emptyTally,
  estimateCostUsd,
  isLocalDatabaseUrl,
  parseBackfillArgs,
  perCallCostUsd,
  recordTransition,
} from './segment-backfill.util';

describe('parseBackfillArgs', () => {
  it('defaults to dry-run with documented defaults', () => {
    const a = parseBackfillArgs(['--org', 'org-1']);
    expect(a).toMatchObject({
      org: 'org-1',
      days: 60,
      batch: 25,
      sleepMs: 500,
      maxUsd: 5,
      limit: null,
      mode: 'dry-run',
      undoMarker: null,
      allowRemote: false,
      concurrency: 1,
      skipDoneSince: null,
    });
  });

  it('reads --concurrency (capped at 16) and --skip-done-since', () => {
    const a = parseBackfillArgs(['--concurrency', '6', '--skip-done-since', '2026-11-03T07:21:27Z']);
    expect(a.concurrency).toBe(6);
    expect(a.skipDoneSince?.toISOString()).toBe('2026-11-03T07:21:27.000Z');
    expect(parseBackfillArgs(['--concurrency', '40']).concurrency).toBe(16);
    expect(() => parseBackfillArgs(['--skip-done-since', 'yesterday'])).toThrow();
  });

  it('reads --run with overrides', () => {
    const a = parseBackfillArgs([
      '--org', 'o', '--run', '--days', '30', '--batch', '10', '--sleep-ms', '0',
      '--max-usd', '2.5', '--limit', '5', '--allow-remote',
    ]);
    expect(a).toMatchObject({ mode: 'run', days: 30, batch: 10, sleepMs: 0, maxUsd: 2.5, limit: 5, allowRemote: true });
  });

  it('reads --undo <marker>', () => {
    const a = parseBackfillArgs(['--org', 'o', '--undo', 'segment-backfill-20261103']);
    expect(a.mode).toBe('undo');
    expect(a.undoMarker).toBe('segment-backfill-20261103');
  });

  it('rejects --run together with --undo and bad numbers', () => {
    expect(() => parseBackfillArgs(['--run', '--undo', 'x'])).toThrow();
    expect(() => parseBackfillArgs(['--days', 'abc'])).toThrow();
    expect(() => parseBackfillArgs(['--undo'])).toThrow();
  });
});

describe('isLocalDatabaseUrl', () => {
  it('accepts localhost / 127.0.0.1 / [::1]', () => {
    expect(isLocalDatabaseUrl('postgres://u:p@localhost:5433/db')).toBe(true);
    expect(isLocalDatabaseUrl('postgres://u:p@127.0.0.1:5432/db')).toBe(true);
    expect(isLocalDatabaseUrl('postgres://u:p@[::1]:5432/db')).toBe(true);
  });
  it('rejects remote hosts and empty', () => {
    expect(isLocalDatabaseUrl('postgres://u:p@93.127.167.73:5432/db')).toBe(false);
    expect(isLocalDatabaseUrl('')).toBe(false);
    expect(isLocalDatabaseUrl(undefined)).toBe(false);
  });
});

describe('names', () => {
  it('builds stamp, table and marker', () => {
    const stamp = dateStamp(new Date('2026-11-03T10:00:00Z'));
    expect(stamp).toBe('20261103');
    expect(backupTableName(stamp)).toBe('leads_segment_backup_20261103');
    expect(backfillMarker(stamp)).toBe('segment-backfill-20261103');
    expect(() => backupTableName('2026-11-03')).toThrow();
  });
});

describe('pricing', () => {
  it('prices Gemini flash-lite at ~6k in / 300 out', () => {
    // 6000 * 0.25/1M + 300 * 1.5/1M = 0.0015 + 0.00045
    expect(perCallCostUsd('gemini', 'gemini-3.1-flash-lite')).toBeCloseTo(0.00195, 6);
    expect(estimateCostUsd(100, 'gemini', 'gemini-3.1-flash-lite')).toBeCloseTo(0.195, 6);
  });
  it('routes claude models to the claude table', () => {
    const gem = perCallCostUsd('gemini', 'gemini-3.1-flash-lite');
    const cl = perCallCostUsd('claude', 'claude-haiku-5-5');
    expect(cl).toBeGreaterThan(0);
    expect(cl).not.toBe(gem);
    expect(estimateCostUsd(0, 'claude', 'claude-haiku-5-5')).toBe(0);
  });
});

describe('breakdownBySegment', () => {
  it('groups by slug and marks provisional', () => {
    const out = breakdownBySegment([
      { segment_id: 'a', segment_slug: 'retail', segment_classification_status: null },
      { segment_id: 'a', segment_slug: 'retail', segment_classification_status: 'provisional' },
      { segment_id: null, segment_slug: null, segment_classification_status: null },
      { segment_id: 'b', segment_slug: null, segment_classification_status: null },
    ]);
    expect(out).toEqual({ retail: 1, 'retail (provisional)': 1, '(none)': 1, b: 1 });
  });
});

describe('recordTransition', () => {
  it('counts from -> to pairs', () => {
    const t = emptyTally();
    recordTransition(t, null, 'retail');
    recordTransition(t, 'retail', 'vendor');
    recordTransition(t, null, 'retail');
    expect(t.changed).toBe(3);
    expect(t.transitions).toEqual({ '(none) -> retail': 2, 'retail -> vendor': 1 });
  });
});
