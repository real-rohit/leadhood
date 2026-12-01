import dayjs, { type Dayjs } from 'dayjs';
import type { CalendarItem, CalendarItemType, CalendarMode, ColourBy } from './calendarTypes';
import { CALENDAR_ITEM_TYPES } from './calendarTypes';

/** Weeks start on Monday (Indian business week). */
export function startOfWeek(d: Dayjs): Dayjs {
  const wd = d.day(); // 0 = Sun
  return d.subtract((wd + 6) % 7, 'day').startOf('day');
}

/** The days a view shows and the range to fetch for it. */
export function viewRange(mode: CalendarMode, anchor: Dayjs, narrow: boolean): { days: Dayjs[]; from: Dayjs; to: Dayjs } {
  const a = anchor.startOf('day');
  let first: Dayjs;
  let count: number;
  if (mode === 'day') {
    first = a;
    count = 1;
  } else if (mode === 'week') {
    // A phone shows three days from the anchor; a window shows the whole week.
    first = narrow ? a : startOfWeek(a);
    count = narrow ? 3 : 7;
  } else if (mode === 'agenda') {
    first = a;
    count = 14;
  } else {
    first = startOfWeek(a.startOf('month'));
    const last = startOfWeek(a.endOf('month')).add(6, 'day');
    count = last.diff(first, 'day') + 1;
  }
  const days = Array.from({ length: count }, (_, i) => first.add(i, 'day'));
  return { days, from: days[0].startOf('day'), to: days[days.length - 1].endOf('day') };
}

/** Steps the anchor one view back or forward. */
export function stepAnchor(mode: CalendarMode, anchor: Dayjs, dir: 1 | -1, narrow: boolean): Dayjs {
  if (mode === 'day') return anchor.add(dir, 'day');
  if (mode === 'week') return anchor.add(dir * (narrow ? 3 : 7), 'day');
  if (mode === 'agenda') return anchor.add(dir * 14, 'day');
  return anchor.add(dir, 'month').startOf('month');
}

export const dayKey = (d: Dayjs | string | Date) => dayjs(d).format('YYYY-MM-DD');

/** Fixed series colour per type (see --color-series-1..8 tokens: light + dark). */
const TYPE_SERIES: Record<CalendarItemType, number> = {
  followup: 1,
  visit: 4,
  task: 3,
  delegation: 6,
  reminder: 8,
  plan: 5,
  ai_wakeup: 2,
  ai_duty: 2,
  veda: 7,
  status_post: 4,
  email_campaign: 5,
  social_post: 6,
};

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function seriesFor(item: Pick<CalendarItem, 'type' | 'owner'>, by: ColourBy): number {
  if (by === 'type' || !item.owner.id) return item.owner.kind === 'veda' ? 7 : TYPE_SERIES[item.type];
  return (hash(item.owner.id) % 8) + 1;
}

export function personSeries(id: string): number {
  return (hash(id) % 8) + 1;
}

export const seriesVar = (n: number) => `var(--color-series-${n})`;

/** Item time span in ms (point items get a small block). */
export function spanOf(item: CalendarItem): { start: number; end: number } {
  const start = Date.parse(item.startAt);
  const end = item.endAt ? Date.parse(item.endAt) : start + (item.type === 'plan' ? 30 : 20) * 60_000;
  return { start, end: Math.max(end, start + 15 * 60_000) };
}

export interface PlacedItem {
  item: CalendarItem;
  lane: number;
  lanes: number;
}

export interface Overflow {
  start: number;
  count: number;
  keys: string[];
}

/**
 * Lays one day's timed items into side-by-side lanes. When a cluster needs more than `maxLanes`,
 * only the first lanes are drawn and the rest becomes one "+N" chip.
 */
export function layoutDay(items: CalendarItem[], maxLanes = 3): { placed: PlacedItem[]; overflow: Overflow[] } {
  const sorted = [...items].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.key.localeCompare(b.key));
  const placed: PlacedItem[] = [];
  const overflow: Overflow[] = [];
  let cluster: Array<{ item: CalendarItem; lane: number; end: number }> = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const lanes = Math.max(...cluster.map((c) => c.lane)) + 1;
    const shown = Math.min(lanes, maxLanes);
    const hidden = cluster.filter((c) => c.lane >= maxLanes);
    for (const c of cluster) if (c.lane < maxLanes) placed.push({ item: c.item, lane: c.lane, lanes: shown + (hidden.length ? 1 : 0) });
    if (hidden.length) {
      overflow.push({
        start: Math.min(...hidden.map((h) => spanOf(h.item).start)),
        count: hidden.length,
        keys: hidden.map((h) => h.item.key),
      });
    }
    cluster = [];
  };
  for (const item of sorted) {
    const { start, end } = spanOf(item);
    if (start >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    const used = new Set(cluster.filter((c) => c.end > start).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    cluster.push({ item, lane, end });
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();
  return { placed, overflow };
}

export const ALL_TYPES = new Set<CalendarItemType>(CALENDAR_ITEM_TYPES);

/** The person key used by the people filter. Veda and nobody's items follow "me" / everyone. */
export function personKeyOf(item: CalendarItem, viewerId: string): string {
  if (item.owner.kind === 'veda') return `member:${viewerId}`;
  if (!item.owner.id) return 'none';
  return `${item.owner.kind}:${item.owner.id}`;
}

export function minutesOfDay(hhmm: string, fallback: number): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}
