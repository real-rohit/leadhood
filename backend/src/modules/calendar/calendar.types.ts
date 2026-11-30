/**
 * One calendar for everything scheduled in an org (docs/calendar/spec.md).
 * Every item has a type, an owner (a member, an AI employee or Veda), a start, a link and a status.
 */

export const CALENDAR_ITEM_TYPES = [
  'followup',
  'visit',
  'task',
  'delegation',
  'reminder',
  'plan',
  'ai_wakeup',
  'ai_duty',
  'veda',
  'status_post',
  'email_campaign',
  'social_post',
] as const;
export type CalendarItemType = (typeof CALENDAR_ITEM_TYPES)[number];

/** Types a person works on (they count towards the day's load). */
export const WORK_TYPES: readonly CalendarItemType[] = ['followup', 'visit', 'task', 'delegation'];

export type CalendarOwnerKind = 'member' | 'ai' | 'veda' | 'none';

export interface CalendarOwner {
  kind: CalendarOwnerKind;
  /** User id (member), AI employee id (ai), null for Veda / nobody. */
  id: string | null;
  name: string;
}

export interface CalendarItem {
  /** `<type>:<id>` or `<type>:<id>:<YYYY-MM-DD>` for one day of a repeating item. */
  key: string;
  id: string;
  type: CalendarItemType;
  /** Duty kind, Veda schedule key or plan kind — the UI names it when the title is empty. */
  subtype: string | null;
  title: string;
  detail: string | null;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  owner: CalendarOwner;
  leadId: string | null;
  leadName: string | null;
  /** App path that opens the item. */
  link: string | null;
  status: string;
  done: boolean;
  overdue: boolean;
  canMove: boolean;
  canComplete: boolean;
  recurring: boolean;
  /** Same as startAt: kept for the old `/calendar/events` readers. */
  dueAt: string;
}

export interface CalendarPerson {
  kind: 'member' | 'ai';
  id: string;
  name: string;
  /** Member role, or the AI employee's job title. */
  role: string;
  /** The viewer themself. */
  me: boolean;
  /** An AI employee that reports to, acts for or looks after the viewer. */
  mine: boolean;
}

export interface CalendarWarning {
  kind: 'overload' | 'clash';
  ownerId: string;
  ownerName: string;
  /** YYYY-MM-DD in the org time zone. */
  day: string;
  count: number;
  cap: number | null;
  itemKeys: string[];
}

export interface CalendarView {
  from: string;
  to: string;
  timezone: string;
  now: string;
  viewer: { userId: string; role: string; orgWide: boolean };
  people: CalendarPerson[];
  items: CalendarItem[];
  warnings: CalendarWarning[];
  /** Org default work hours "HH:MM" (task-load settings), used for the time grid and free slots. */
  workHours: { start: string; end: string };
}

export interface FreeSlot {
  startAt: string;
  endAt: string;
  minutes: number;
}
