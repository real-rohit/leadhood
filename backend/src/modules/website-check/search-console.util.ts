/**
 * G7.4: what Google search numbers mean for a small business — totals against the previous
 * period, the searches and pages that bring people, pages Google shows that few people click
 * (a better title helps), searches just off page one, and sudden drops.
 */

export interface StatRow {
  date: string; // YYYY-MM-DD
  kind: 'page' | 'query' | 'pq';
  key: string;
  clicks: number;
  impressions: number;
  position: number;
}

export interface Totals {
  clicks: number;
  impressions: number;
  /** Click-through rate, 0–1. */
  ctr: number;
  /** Average position, weighted by impressions (1 = top). Null without impressions. */
  position: number | null;
}

export interface KeyTotals extends Totals {
  key: string;
}

/** Roughly how often people click a result at each position on page one (industry studies). */
const EXPECTED_CTR = [
  0.28, 0.15, 0.11, 0.08, 0.06, 0.045, 0.035, 0.03, 0.025, 0.02,
];

export function expectedCtr(position: number): number {
  const i = Math.min(Math.max(Math.round(position), 1), 10) - 1;
  return EXPECTED_CTR[i];
}

export const DAY_MS = 86_400_000;

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return isoDate(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));
}

/** Google's numbers settle after about two days: sync up to the day before yesterday. */
export function syncRange(
  now: Date,
  lastSyncedAt: Date | null,
): { startDate: string; endDate: string } {
  const endDate = addDays(isoDate(now), -2);
  // First time: 16 weeks (two 28-day periods and more for the chart). Later: re-read the last
  // 10 days, as Google keeps filling in recent days.
  return { startDate: addDays(endDate, lastSyncedAt ? -9 : -111), endDate };
}

function total(rows: StatRow[]): Totals {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    weighted += r.position * r.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions
      ? Math.round((weighted / impressions) * 10) / 10
      : null,
  };
}

function byKey(rows: StatRow[]): KeyTotals[] {
  const groups = new Map<string, StatRow[]>();
  for (const r of rows) {
    const list = groups.get(r.key);
    if (list) list.push(r);
    else groups.set(r.key, [r]);
  }
  return [...groups.entries()].map(([key, list]) => ({ key, ...total(list) }));
}

const inRange = (rows: StatRow[], from: string, to: string) =>
  rows.filter((r) => r.date >= from && r.date <= to);

export interface LowClickPage extends KeyTotals {
  expectedCtr: number;
  /** Clicks a page at this position would usually get, minus what it got. */
  missedClicks: number;
}

export interface Drop {
  key: string;
  clicks: number;
  previousClicks: number;
}

export interface SearchOverview {
  /** The last day with data, and the two 28-day periods compared. */
  endDate: string | null;
  current: Totals;
  previous: Totals;
  daily: { date: string; clicks: number; impressions: number }[];
  topQueries: KeyTotals[];
  topPages: KeyTotals[];
  lowClickPages: LowClickPage[];
  nearPageOne: KeyTotals[];
  drops: { site: Drop | null; pages: Drop[] };
}

const PERIOD = 28;

/** Everything the search screen shows, from the stored daily rows. */
export function searchOverview(rows: StatRow[]): SearchOverview {
  const pages = rows.filter((r) => r.kind === 'page');
  const queries = rows.filter((r) => r.kind === 'query');
  const endDate = pages.reduce<string | null>(
    (max, r) => (!max || r.date > max ? r.date : max),
    null,
  );
  const empty = { clicks: 0, impressions: 0, ctr: 0, position: null };
  if (!endDate) {
    return {
      endDate: null,
      current: empty,
      previous: empty,
      daily: [],
      topQueries: [],
      topPages: [],
      lowClickPages: [],
      nearPageOne: [],
      drops: { site: null, pages: [] },
    };
  }
  const from = addDays(endDate, -(PERIOD - 1));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(PERIOD - 1));
  const cur = inRange(pages, from, endDate);
  const curQueries = inRange(queries, from, endDate);

  const daily = new Map<
    string,
    { date: string; clicks: number; impressions: number }
  >();
  for (let d = addDays(endDate, -89); d <= endDate; d = addDays(d, 1))
    daily.set(d, { date: d, clicks: 0, impressions: 0 });
  for (const r of pages) {
    const day = daily.get(r.date);
    if (day) {
      day.clicks += r.clicks;
      day.impressions += r.impressions;
    }
  }

  const rank = (a: KeyTotals, b: KeyTotals) =>
    b.clicks - a.clicks || b.impressions - a.impressions;
  const pageTotals = byKey(cur);
  const queryTotals = byKey(curQueries);

  const lowClickPages = pageTotals
    .filter(
      (p) => p.impressions >= 100 && p.position !== null && p.position <= 10,
    )
    .map((p) => {
      const expected = expectedCtr(p.position!);
      return {
        ...p,
        expectedCtr: expected,
        missedClicks: Math.round(p.impressions * expected - p.clicks),
      };
    })
    .filter((p) => p.ctr < p.expectedCtr * 0.5 && p.missedClicks >= 5)
    .sort((a, b) => b.missedClicks - a.missedClicks)
    .slice(0, 10);

  const nearPageOne = queryTotals
    .filter(
      (q) =>
        q.position !== null &&
        q.position > 7.5 &&
        q.position <= 20 &&
        q.impressions >= 30,
    )
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10);

  return {
    endDate,
    current: total(cur),
    previous: total(inRange(pages, prevFrom, prevTo)),
    daily: [...daily.values()],
    topQueries: queryTotals.sort(rank).slice(0, 20),
    topPages: pageTotals.sort(rank).slice(0, 20),
    lowClickPages,
    nearPageOne,
    drops: weeklyDrops(pages, endDate),
  };
}

/**
 * Last 7 days against the 7 before. The whole site counts as a drop at -30% (from 20+ clicks),
 * a page at -40% (from 10+), so small numbers going up and down don't raise alarms.
 */
export function weeklyDrops(
  pages: StatRow[],
  endDate: string,
): { site: Drop | null; pages: Drop[] } {
  const from = addDays(endDate, -6);
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -6);
  const cur = new Map(
    byKey(inRange(pages, from, endDate)).map((p) => [p.key, p.clicks]),
  );
  const prev = byKey(inRange(pages, prevFrom, prevTo));
  const siteNow = [...cur.values()].reduce((a, b) => a + b, 0);
  const sitePrev = prev.reduce((a, b) => a + b.clicks, 0);
  const pageDrops = prev
    .map((p) => ({
      key: p.key,
      clicks: cur.get(p.key) ?? 0,
      previousClicks: p.clicks,
    }))
    .filter((p) => p.previousClicks >= 10 && p.clicks <= p.previousClicks * 0.6)
    .sort((a, b) => b.previousClicks - b.clicks - (a.previousClicks - a.clicks))
    .slice(0, 5);
  return {
    site:
      sitePrev >= 20 && siteNow <= sitePrev * 0.7
        ? { key: 'site', clicks: siteNow, previousClicks: sitePrev }
        : null,
    pages: pageDrops,
  };
}

export interface SearchProperty {
  siteUrl: string;
  permissionLevel: string;
}

/** Search Console sites the person really has (not "unverified"), the checked website first. */
export function usableProperties(
  sites: SearchProperty[],
  website: string | null,
): SearchProperty[] {
  const host = (u: string) =>
    u
      .replace(/^sc-domain:/, '')
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/^www\./, '')
      .toLowerCase();
  const target = website ? host(website) : '';
  return sites
    .filter(
      (s) => s.permissionLevel && s.permissionLevel !== 'siteUnverifiedUser',
    )
    .sort(
      (a, b) =>
        Number(host(b.siteUrl) === target) -
          Number(host(a.siteUrl) === target) ||
        a.siteUrl.localeCompare(b.siteUrl),
    );
}

/** Search numbers for the Monday brief: last 7 days of data against the 7 before. */
export interface BriefSearch {
  clicks: number;
  previousClicks: number;
  impressions: number;
  topQuery: string | null;
  droppedPages: string[];
}

export function briefSearch(rows: StatRow[]): BriefSearch | null {
  const pages = rows.filter((r) => r.kind === 'page');
  const endDate = pages.reduce<string | null>(
    (max, r) => (!max || r.date > max ? r.date : max),
    null,
  );
  if (!endDate) return null;
  const from = addDays(endDate, -6);
  const cur = inRange(pages, from, endDate);
  const prev = inRange(pages, addDays(from, -7), addDays(from, -1));
  const topQuery = byKey(
    inRange(
      rows.filter((r) => r.kind === 'query'),
      from,
      endDate,
    ),
  ).sort((a, b) => b.clicks - a.clicks)[0];
  return {
    clicks: total(cur).clicks,
    previousClicks: total(prev).clicks,
    impressions: total(cur).impressions,
    topQuery: topQuery?.clicks ? topQuery.key : null,
    droppedPages: weeklyDrops(pages, endDate).pages.map((p) => p.key),
  };
}

/** Words in a search that a title can't promise unless the page does (it's a plain draft). */
const PROMISE_WORDS =
  /\b(price|prices|cost|costs|rate|rates|cheap|cheapest|best|top|near me|nearby|discount|offer|free|wholesale)\b/gi;

/**
 * A plain title from what people search most for a page, when the AI isn't available:
 * "black galaxy granite price" → "Black galaxy granite | Stone Expert".
 */
export function searchTitle(query: string, business: string): string | null {
  const words = query.replace(PROMISE_WORDS, ' ').replace(/\s+/g, ' ').trim();
  if (words.replace(/[^\p{L}]/gu, '').length < 4) return null;
  if (words.toLowerCase() === business.toLowerCase()) return null;
  return `${words[0].toUpperCase()}${words.slice(1)} | ${business}`;
}
