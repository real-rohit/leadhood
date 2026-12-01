import type { AppKey, AppT } from '@/i18n/app';
import type { CalendarItem, CalendarItemType, ColourBy } from './calendarTypes';
import { dayKey, personKeyOf, seriesFor, spanOf } from './calendarUtils';
import { ownerLabel } from './calendarLabels';

/**
 * Busy orgs have hundreds of follow-ups, tasks and AI jobs a day, each at its own minute. Drawn one
 * by one they turn a week into confetti. These types are collapsed into one count chip per person
 * per hour ("12 follow-ups · Priyanka"); visits, plans, reminders and Veda stay full blocks.
 */
export const GROUPED_TYPES = new Set<CalendarItemType>([
  'followup',
  'task',
  'delegation',
  'ai_duty',
  'ai_wakeup',
  'status_post',
  'email_campaign',
  'social_post',
]);

type Family = 'followup' | 'task' | 'ai' | 'post';
const FAMILY: Partial<Record<CalendarItemType, Family>> = {
  followup: 'followup',
  task: 'task',
  delegation: 'task',
  ai_duty: 'ai',
  ai_wakeup: 'ai',
  status_post: 'post',
  email_campaign: 'post',
  social_post: 'post',
};

export interface CalendarGroup {
  key: string;
  family: Family | 'mixed';
  items: CalendarItem[];
  /** Representative item: colour and owner come from it. */
  lead: CalendarItem;
  /** All items share one owner. */
  oneOwner: boolean;
  start: number;
  end: number;
  allDay: boolean;
  overdue: number;
}

export type Entry = { kind: 'item'; key: string; item: CalendarItem; start: number; end: number } | { kind: 'group'; key: string; group: CalendarGroup; start: number; end: number };

function makeGroup(key: string, items: CalendarItem[], start: number, end: number, allDay: boolean): CalendarGroup {
  const sorted = [...items].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.key.localeCompare(b.key));
  const fams = new Set(sorted.map((i) => FAMILY[i.type] ?? 'task'));
  const owners = new Set(sorted.map((i) => `${i.owner.kind}:${i.owner.id ?? ''}`));
  return {
    key,
    family: fams.size === 1 ? [...fams][0] : 'mixed',
    items: sorted,
    lead: sorted[0],
    oneOwner: owners.size === 1,
    start,
    end,
    allDay,
    overdue: sorted.filter((i) => i.overdue).length,
  };
}

/**
 * One day's timed items as entries: full blocks for real events (and lone items), one chip per
 * person per hour per family for the rest.
 */
export function timedEntries(dayItems: CalendarItem[], viewerId: string): Entry[] {
  const out: Entry[] = [];
  const buckets = new Map<string, CalendarItem[]>();
  for (const it of dayItems) {
    const fam = FAMILY[it.type];
    if (!fam || !GROUPED_TYPES.has(it.type)) {
      const { start, end } = spanOf(it);
      out.push({ kind: 'item', key: it.key, item: it, start, end });
      continue;
    }
    const hourStart = new Date(it.startAt);
    hourStart.setMinutes(0, 0, 0);
    const k = `${hourStart.getTime()}|${personKeyOf(it, viewerId)}|${fam}`;
    const list = buckets.get(k) ?? [];
    list.push(it);
    buckets.set(k, list);
  }
  for (const [k, list] of buckets) {
    if (list.length === 1) {
      const it = list[0];
      const { start, end } = spanOf(it);
      out.push({ kind: 'item', key: it.key, item: it, start, end });
      continue;
    }
    const start = Number(k.split('|')[0]);
    out.push({ kind: 'group', key: `g:${k}`, group: makeGroup(`g:${k}`, list, start, start + 60 * 60_000, false), start, end: start + 60 * 60_000 });
  }
  return out;
}

/**
 * All-day / date-only items of one day: lone items stay pills; anything a person has more than one
 * of becomes "N due · name". `byPerson=false` (month view) groups by family only.
 */
export function dayEntries(dayItems: CalendarItem[], viewerId: string, byPerson: boolean): Entry[] {
  const out: Entry[] = [];
  const buckets = new Map<string, CalendarItem[]>();
  for (const it of dayItems) {
    const fam = FAMILY[it.type];
    if (!fam) {
      out.push({ kind: 'item', key: it.key, item: it, start: Date.parse(it.startAt), end: Date.parse(it.startAt) });
      continue;
    }
    const k = `${dayKey(it.startAt)}|${byPerson ? personKeyOf(it, viewerId) : '*'}|${fam}`;
    const list = buckets.get(k) ?? [];
    list.push(it);
    buckets.set(k, list);
  }
  for (const [k, list] of buckets) {
    const start = Math.min(...list.map((i) => Date.parse(i.startAt)));
    if (list.length === 1) out.push({ kind: 'item', key: list[0].key, item: list[0], start, end: start });
    else out.push({ kind: 'group', key: `d:${k}`, group: makeGroup(`d:${k}`, list, start, start, true), start, end: start });
  }
  // Biggest piles first, then by time.
  return out.sort((a, b) => sizeOf(b) - sizeOf(a) || a.start - b.start);
}

export const sizeOf = (e: Entry) => (e.kind === 'group' ? e.group.items.length : 1);

export function entrySeries(e: Entry, by: ColourBy): number {
  return seriesFor(e.kind === 'group' ? e.group.lead : e.item, by);
}

/** "12 follow-ups", "3 AI jobs", "5 due". */
export function groupCount(t: AppT, g: CalendarGroup, due = false): string {
  const n = g.items.length;
  if (due) return t('webCalendar.group.due', { n });
  const key: Record<CalendarGroup['family'], AppKey> = {
    followup: 'webCalendar.group.followups',
    task: 'webCalendar.group.tasks',
    ai: 'webCalendar.group.aiJobs',
    post: 'webCalendar.group.posts',
    mixed: 'webCalendar.group.items',
  };
  return t(key[g.family], { n });
}

/** Owner part of a chip: the person's name, or "N people". */
export function groupOwner(t: AppT, g: CalendarGroup): string {
  if (g.oneOwner) return ownerLabel(t, g.lead);
  const n = new Set(g.items.map((i) => `${i.owner.kind}:${i.owner.id ?? ''}`)).size;
  return t('webCalendar.group.people', { n });
}

export interface PlacedEntry {
  entry: Entry;
  lane: number;
  lanes: number;
}

/**
 * Lays entries side by side. When a cluster needs more than `maxLanes`, the first `maxLanes - 1`
 * lanes are drawn and everything else becomes one "+N" chip in the last lane, which opens a list.
 */
export function layoutEntries(entries: Entry[], maxLanes = 3): { placed: PlacedEntry[]; overflow: Array<{ start: number; end: number; entries: Entry[] }> } {
  // Big piles first so the cluster's lanes hold the most information.
  const sorted = [...entries].sort((a, b) => a.start - b.start || sizeOf(b) - sizeOf(a) || a.key.localeCompare(b.key));
  const placed: PlacedEntry[] = [];
  const overflow: Array<{ start: number; end: number; entries: Entry[] }> = [];
  let cluster: Array<{ entry: Entry; lane: number }> = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const lanes = Math.max(...cluster.map((c) => c.lane)) + 1;
    if (lanes <= maxLanes) {
      for (const c of cluster) placed.push({ entry: c.entry, lane: c.lane, lanes });
    } else {
      const keep = maxLanes - 1;
      const hidden = cluster.filter((c) => c.lane >= keep).map((c) => c.entry);
      for (const c of cluster) if (c.lane < keep) placed.push({ entry: c.entry, lane: c.lane, lanes: maxLanes });
      // One "+N" per hour run so it sits next to what it hides.
      const runs = new Map<number, Entry[]>();
      for (const h of hidden) {
        const hour = Math.floor(h.start / 3_600_000);
        runs.set(hour, [...(runs.get(hour) ?? []), h]);
      }
      for (const list of runs.values()) {
        overflow.push({
          start: Math.min(...list.map((h) => h.start)),
          end: Math.max(...list.map((h) => h.end)),
          entries: list,
        });
      }
    }
    cluster = [];
  };
  for (const entry of sorted) {
    if (entry.start >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    const used = new Set(cluster.filter((c) => c.entry.end > entry.start).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    cluster.push({ entry, lane });
    clusterEnd = Math.max(clusterEnd, entry.end);
  }
  flush();
  return { placed, overflow };
}

/** Everything inside some entries, flattened (for a "+N" list). */
export function itemsOf(entries: Entry[]): CalendarItem[] {
  return entries.flatMap((e) => (e.kind === 'group' ? e.group.items : [e.item]));
}
