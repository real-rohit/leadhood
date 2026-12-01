/** The extension version Leadhood currently ships, and the oldest one it still accepts. */
// Raise in the same change that rebuilds frontend/public/downloads/ventaiq-capture.zip (else every older
// install shows "update needed" for a version that cannot be downloaded yet).
export const CAPTURE_LATEST_VERSION = '1.12.0';
export const CAPTURE_MIN_VERSION = '1.2.0';
/** The oldest extension that may pair as a browser device (WS8 browser hands). */
export const BROWSER_HANDS_MIN_VERSION = '1.8.0';

/** Compares "1.2.10" and "1.2.9" as numbers; a missing or bad version is older than any. */
export function compareVersions(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const parse = (v: string | null | undefined) => {
    const m = String(v ?? '').match(/^(\d+)\.(\d+)\.(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x && !y) return 0;
  if (!x) return -1;
  if (!y) return 1;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export interface RunLite {
  site: string;
  createdAt: Date;
  read: number;
  saved: number;
  failed: number;
  readerBroken: boolean;
  error: string | null;
  url: string | null;
}

export type SiteStatus = 'green' | 'red' | 'unknown';

/**
 * A site is red when its latest report of a broken reader is newer than its latest good run (a run
 * that read pages and did not break). No runs at all: unknown.
 */
export function siteHealth(runs: RunLite[]) {
  const bySite = new Map<string, RunLite[]>();
  for (const r of runs) bySite.set(r.site, [...(bySite.get(r.site) ?? []), r]);
  return [...bySite.entries()].map(([site, rs]) => {
    const sorted = [...rs].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const lastOk = sorted.find(
      (r) => !r.readerBroken && r.read > 0 && r.failed < r.read,
    );
    const lastBroken = sorted.find((r) => r.readerBroken);
    const red =
      !!lastBroken && (!lastOk || lastBroken.createdAt > lastOk.createdAt);
    return {
      site,
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc needs it
      status: (red ? 'red' : sorted.length ? 'green' : 'unknown') as SiteStatus,
      runs: sorted.length,
      read: sorted.reduce((t, r) => t + r.read, 0),
      saved: sorted.reduce((t, r) => t + r.saved, 0),
      lastRunAt: sorted[0]?.createdAt ?? null,
      lastOkAt: lastOk?.createdAt ?? null,
      lastBrokenAt: lastBroken?.createdAt ?? null,
      lastError: red ? (lastBroken?.error ?? null) : null,
      brokenUrl: red ? (lastBroken?.url ?? null) : null,
    };
  });
}

/** Latest version each member's extension reported, newest report per member. */
export function memberVersions<
  T extends {
    userId: string | null;
    extensionVersion: string | null;
    createdAt: Date;
  },
>(runs: T[]) {
  const m = new Map<string, T>();
  for (const r of [...runs].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )) {
    if (r.userId && !m.has(r.userId)) m.set(r.userId, r);
  }
  return [...m.values()].map((r) => ({
    userId: r.userId as string,
    version: r.extensionVersion,
    lastSeenAt: r.createdAt,
    outdated: compareVersions(r.extensionVersion, CAPTURE_LATEST_VERSION) < 0,
    blocked: compareVersions(r.extensionVersion, CAPTURE_MIN_VERSION) < 0,
  }));
}
