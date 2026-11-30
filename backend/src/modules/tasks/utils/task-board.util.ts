/**
 * Tasks board (tabs × 3 day-based segments).
 *
 * Tabs: agent (lead work: escalations, system follow-ups, MCP tasks tied to a lead)
 *       office (owner-given work: workplace tasks, MCP tasks without a lead) — kept for old apps
 *       delegation (office + Task Engine delegations: everything given by a person)
 *       fms / checklist / help_slip (Task Engine work of that kind).
 *       all (every tab together: one list for someone who does lead and factory work).
 * Segments use the org's business day, not UTC:
 *   today      — open, due today (or no due date)
 *   overdue    — open, due before today
 *   done_today — completed today (on time or late)
 *   upcoming   — open, due after today (the doer's "aane wale")
 */
import {
  addDaysToKey,
  zonedDateKey,
  zonedWallToUtc,
} from '../../../shared/utils/org-timezone.util.js';
import {
  LEAD_SOURCE_LABELS,
  isLeadSource,
} from '../../leads/utils/lead-source.util.js';

export const BOARD_TABS = [
  'agent',
  'office',
  'delegation',
  'fms',
  'checklist',
  'help_slip',
] as const;
/** `all` is not one of BOARD_TABS: it is their union (counted on its own). */
export type BoardTab = (typeof BOARD_TABS)[number] | 'all';

export const BOARD_KINDS = [
  'all',
  'ai_escalation',
  'human_escalation',
  'mcp',
] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];

export const BOARD_SEGMENTS = ['today', 'overdue', 'done_today', 'upcoming'] as const;
export type BoardSegment = (typeof BOARD_SEGMENTS)[number];

export function parseBoardTab(raw: unknown): BoardTab | null {
  const t = String(raw ?? '').trim().toLowerCase();
  if (t === 'all') return 'all';
  return (BOARD_TABS as readonly string[]).includes(t) ? (t as BoardTab) : null;
}

/** Owner-given tabs, where the task category (Office categories) filters. */
export function isCategoryTab(tab: BoardTab): boolean {
  return tab === 'office' || tab === 'delegation';
}

export function parseBoardKind(raw: unknown): BoardKind {
  const k = String(raw ?? '').trim().toLowerCase();
  return (BOARD_KINDS as readonly string[]).includes(k) ? (k as BoardKind) : 'all';
}

export function isBoardSegment(raw: unknown): raw is BoardSegment {
  return (BOARD_SEGMENTS as readonly string[]).includes(String(raw ?? ''));
}

/** [start, end) of the org's current business day as UTC instants. */
export function orgDayBounds(
  now: Date,
  timeZone: string,
): { dayStart: Date; dayEnd: Date } {
  const key = zonedDateKey(now, timeZone);
  const next = addDaysToKey(key, 1);
  const [y, m, d] = key.split('-').map(Number);
  const [ny, nm, nd] = next.split('-').map(Number);
  return {
    dayStart: zonedWallToUtc(y, m, d, 0, 0, timeZone),
    dayEnd: zonedWallToUtc(ny, nm, nd, 0, 0, timeZone),
  };
}

const OPEN_STATUSES = ['todo', 'in_progress', 'blocked'];

/** JS twin of the SQL segment conditions (used for row labels + tests). */
export function classifyBoardSegment(
  row: { status: string; dueAt: Date | null; completedAt: Date | null },
  bounds: { dayStart: Date; dayEnd: Date },
): BoardSegment | null {
  if (OPEN_STATUSES.includes(row.status)) {
    if (!row.dueAt) return 'today';
    if (row.dueAt < bounds.dayStart) return 'overdue';
    if (row.dueAt < bounds.dayEnd) return 'today';
    return null;
  }
  if (row.status === 'done' && row.completedAt && row.completedAt >= bounds.dayStart) {
    return 'done_today';
  }
  return null;
}

/** Card label for where the task's lead came from; IndiaMART tag covers leads older than leads.source. */
export function leadSourceLabel(
  source: string | null | undefined,
  tags: unknown,
): { key: string; label: string } | null {
  if (isLeadSource(source)) {
    if (source === 'sandbox') return null;
    return { key: source, label: LEAD_SOURCE_LABELS[source] };
  }
  if (Array.isArray(tags) && tags.some((t) => String(t).toLowerCase() === 'indiamart')) {
    return { key: 'indiamart', label: LEAD_SOURCE_LABELS.indiamart };
  }
  return null;
}
