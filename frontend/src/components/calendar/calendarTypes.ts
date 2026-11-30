/** Mirrors backend/src/modules/calendar/calendar.types.ts (GET /calendar/view). */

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

export const TYPE_GROUPS: Array<{ key: 'work' | 'ai' | 'marketing'; types: CalendarItemType[] }> = [
  { key: 'work', types: ['followup', 'visit', 'task', 'delegation', 'reminder', 'plan'] },
  { key: 'ai', types: ['ai_wakeup', 'ai_duty', 'veda'] },
  { key: 'marketing', types: ['status_post', 'email_campaign', 'social_post'] },
];

export interface CalendarOwner {
  kind: 'member' | 'ai' | 'veda' | 'none';
  id: string | null;
  name: string;
}

export interface CalendarItem {
  key: string;
  id: string;
  type: CalendarItemType;
  subtype: string | null;
  title: string;
  detail: string | null;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  owner: CalendarOwner;
  leadId: string | null;
  leadName: string | null;
  link: string | null;
  status: string;
  done: boolean;
  overdue: boolean;
  canMove: boolean;
  canComplete: boolean;
  recurring: boolean;
  dueAt: string;
}

export interface CalendarPerson {
  kind: 'member' | 'ai';
  id: string;
  name: string;
  role: string;
  me: boolean;
  mine: boolean;
}

export interface CalendarWarning {
  kind: 'overload' | 'clash';
  ownerId: string;
  ownerName: string;
  day: string;
  count: number;
  cap: number | null;
  itemKeys: string[];
}

export interface CalendarViewData {
  from: string;
  to: string;
  timezone: string;
  now: string;
  viewer: { userId: string; role: string; orgWide: boolean };
  people: CalendarPerson[];
  items: CalendarItem[];
  warnings: CalendarWarning[];
  workHours: { start: string; end: string };
}

export interface FreeSlot {
  startAt: string;
  endAt: string;
  minutes: number;
}

export interface CalendarDayData {
  day: string;
  timezone: string;
  counts: Partial<Record<CalendarItemType, number>>;
  total: number;
  open: number;
  overdue: number;
  next: CalendarItem | null;
  warnings: CalendarWarning[];
  freeSlots: FreeSlot[];
  workHours: { start: string; end: string };
}

export type CalendarMode = 'day' | 'week' | 'month' | 'agenda';
export type ColourBy = 'person' | 'type';
