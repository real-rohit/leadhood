/**
 * Morning Brief setup per member (`settings.app.aiAgentBrief`, docs/ai-agent/brief-and-ai-employees-spec.md
 * Part A): which sections the Morning Edition shows, in what order, the owner's own sections, the
 * member's ready time and days. Pure: no DB, no Nest (member-brief.spec.ts).
 */
import { createHash } from 'crypto';

/** Built-in sections (ids = the edition's sections), in today's order. */
export const BRIEF_SECTION_IDS = [
  'top3',
  'handoff',
  'instructions',
  'directives',
  'autopilot',
  'plan',
  'waiting',
  'dontLose',
  'webJobs',
  'pulse',
  'target',
  'team',
  'week',
  'taskLoad',
  'recap',
  'coach',
  'chips',
] as const;
export type BriefSectionId = (typeof BRIEF_SECTION_IDS)[number];

/** Shown only to members who lead people (owner / admin / manager), whatever the setup says. */
export const BRIEF_LEADER_SECTIONS: readonly BriefSectionId[] = ['team', 'week', 'webJobs', 'taskLoad'];

/** Sections that are lists: `size` (and `length`) cap how many rows they show. */
export const BRIEF_LIST_SECTIONS: readonly BriefSectionId[] = ['top3', 'handoff', 'instructions', 'plan', 'waiting', 'dontLose', 'webJobs', 'taskLoad', 'team'];

export const BRIEF_LENGTHS = ['short', 'standard', 'full'] as const;
export type BriefLength = (typeof BRIEF_LENGTHS)[number];

/** Index = JS weekday (0 = Sunday). */
export const BRIEF_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type BriefDay = (typeof BRIEF_DAYS)[number];
/** A saved setup without `days` is written Monday to Saturday. */
export const BRIEF_DEFAULT_DAYS: readonly BriefDay[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export const BRIEF_CUSTOM_KINDS = ['leads', 'tasks', 'ask', 'text'] as const;
export type BriefCustomKind = (typeof BRIEF_CUSTOM_KINDS)[number];
export const BRIEF_MAX_CUSTOM = 5;
export const BRIEF_TASK_KINDS = ['lead', 'delegation', 'fms', 'checklist', 'help_slip'] as const;
export const BRIEF_TASK_DUE = ['open', 'today', 'overdue'] as const;
export const BRIEF_MAX_SIZE = 30;
export const BRIEF_NOTE_MAX = 280;
export const BRIEF_TITLE_MAX = 60;
export const BRIEF_PROMPT_MAX = 500;
export const BRIEF_TEXT_MAX = 1000;
/** Prefix of an owner section's id inside `sections`. */
export const BRIEF_CUSTOM_PREFIX = 'custom:';
/** How long after the ready time the edition is still written ahead (same as the org window). */
export const BRIEF_WINDOW_MINUTES = 180;

export type BriefSectionEntry = { id: string; on: boolean; size?: number };

export type BriefCustomSection = {
  id: string;
  title: string;
  kind: BriefCustomKind;
  /** leads: saved lead filter (Leads → saved filters). */
  presetId?: string;
  /** leads: only this member's leads (default true; false is honoured for owner / admin). */
  assigned?: boolean;
  /** leads / tasks: rows shown (default 5). */
  limit?: number;
  /** tasks: work kind. */
  taskKind?: (typeof BRIEF_TASK_KINDS)[number];
  /** tasks: category name. */
  category?: string;
  /** tasks: open (default) | today | overdue. */
  due?: (typeof BRIEF_TASK_DUE)[number];
  /** ask: what the agent answers each morning. */
  prompt?: string;
  /** text: the fixed note / checklist. */
  text?: string;
};

export interface MemberBrief {
  sections?: BriefSectionEntry[];
  custom?: BriefCustomSection[];
  /** HH:MM, the member's own ready time. */
  time?: string;
  days?: BriefDay[];
  length?: BriefLength;
  note?: string;
  memberCanEdit?: boolean;
  /** The member's own order / hidden built-in sections (used only while memberCanEdit). */
  mine?: Array<{ id: BriefSectionId; on: boolean }>;
}

const plain = (raw: unknown): raw is Record<string, unknown> => !!raw && typeof raw === 'object' && !Array.isArray(raw);
const text = (raw: unknown, max: number): string => (typeof raw === 'string' ? raw.replace(/[ \t]+/g, ' ').trim().slice(0, max) : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUSTOM_ID = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const isBuiltIn = (id: unknown): id is BriefSectionId => (BRIEF_SECTION_IDS as readonly unknown[]).includes(id);
const sizeOf = (raw: unknown): number | undefined =>
  typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= BRIEF_MAX_SIZE ? raw : undefined;

/** "9:5" / "09:05" → "09:05"; null when not a time of day. */
export function briefTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** A custom section id from its title ("Gujarat builders" → "gujarat-builders"), unique among `taken`. */
export function briefCustomId(title: string, taken: readonly string[]): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'section';
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base.slice(0, 20)}-${n}`;
  return id;
}

/** One owner section; null when it cannot be used (no title, unknown kind, missing filter / prompt / text). */
function customSection(raw: unknown): BriefCustomSection | null {
  if (!plain(raw)) return null;
  const kind = raw.kind as BriefCustomKind;
  if (!(BRIEF_CUSTOM_KINDS as readonly unknown[]).includes(kind)) return null;
  const title = text(raw.title, BRIEF_TITLE_MAX);
  const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!title || !CUSTOM_ID.test(id)) return null;
  const out: BriefCustomSection = { id, title, kind };
  const limit = sizeOf(raw.limit);
  if (kind === 'leads') {
    if (typeof raw.presetId !== 'string' || !UUID.test(raw.presetId)) return null;
    out.presetId = raw.presetId.toLowerCase();
    if (raw.assigned === false) out.assigned = false;
    if (limit) out.limit = limit;
  } else if (kind === 'tasks') {
    if ((BRIEF_TASK_KINDS as readonly unknown[]).includes(raw.taskKind)) out.taskKind = raw.taskKind as BriefCustomSection['taskKind'];
    const category = text(raw.category, 80);
    if (category) out.category = category;
    if ((BRIEF_TASK_DUE as readonly unknown[]).includes(raw.due)) out.due = raw.due as BriefCustomSection['due'];
    if (limit) out.limit = limit;
  } else if (kind === 'ask') {
    const prompt = text(raw.prompt, BRIEF_PROMPT_MAX);
    if (!prompt) return null;
    out.prompt = prompt;
  } else {
    const body = typeof raw.text === 'string' ? raw.text.replace(/\r/g, '').trim().slice(0, BRIEF_TEXT_MAX) : '';
    if (!body) return null;
    out.text = body;
  }
  return out;
}

/**
 * The stored setup: known fields with the right types; unknown section ids, unusable owner
 * sections and anything past 5 owner sections are dropped. null when it is not an object.
 */
export function parseMemberBrief(raw: unknown): MemberBrief | null {
  if (!plain(raw)) return null;
  const out: MemberBrief = {};
  if (Array.isArray(raw.custom)) {
    const custom: BriefCustomSection[] = [];
    for (const item of raw.custom) {
      const c = customSection(item);
      if (c && !custom.some((x) => x.id === c.id) && custom.length < BRIEF_MAX_CUSTOM) custom.push(c);
    }
    if (custom.length) out.custom = custom;
  }
  const customIds = new Set((out.custom ?? []).map((c) => `${BRIEF_CUSTOM_PREFIX}${c.id}`));
  if (Array.isArray(raw.sections)) {
    const sections: BriefSectionEntry[] = [];
    for (const item of raw.sections) {
      if (!plain(item) || typeof item.id !== 'string') continue;
      if (!isBuiltIn(item.id) && !customIds.has(item.id)) continue;
      if (sections.some((s) => s.id === item.id)) continue;
      const size = isBuiltIn(item.id) && BRIEF_LIST_SECTIONS.includes(item.id) ? sizeOf(item.size) : undefined;
      sections.push({ id: item.id, on: item.on !== false, ...(size ? { size } : {}) });
    }
    if (sections.length) out.sections = sections;
  }
  const time = briefTime(raw.time);
  if (time) out.time = time;
  if (Array.isArray(raw.days)) {
    out.days = BRIEF_DAYS.filter((d) => (raw.days as unknown[]).includes(d));
  }
  if ((BRIEF_LENGTHS as readonly unknown[]).includes(raw.length)) out.length = raw.length as BriefLength;
  const note = text(raw.note, BRIEF_NOTE_MAX);
  if (note) out.note = note;
  if (typeof raw.memberCanEdit === 'boolean') out.memberCanEdit = raw.memberCanEdit;
  if (Array.isArray(raw.mine)) {
    const mine: NonNullable<MemberBrief['mine']> = [];
    for (const item of raw.mine) {
      if (plain(item) && isBuiltIn(item.id) && !mine.some((m) => m.id === item.id)) mine.push({ id: item.id, on: item.on !== false });
    }
    if (mine.length) out.mine = mine;
  }
  return out;
}

/** Why a setup sent in a request cannot be saved (null = fine). Stricter than the stored parse. */
export function briefProblem(raw: unknown): string | null {
  if (!plain(raw)) return 'The brief setup must be an object';
  if (raw.time !== undefined && raw.time !== null && !briefTime(raw.time)) return 'time must be HH:MM (24 hours)';
  if (raw.days !== undefined && raw.days !== null) {
    if (!Array.isArray(raw.days) || raw.days.some((d) => !(BRIEF_DAYS as readonly unknown[]).includes(d))) {
      return `days must be a list of ${BRIEF_DAYS.join(', ')}`;
    }
  }
  if (raw.length !== undefined && raw.length !== null && !(BRIEF_LENGTHS as readonly unknown[]).includes(raw.length)) {
    return `length must be one of ${BRIEF_LENGTHS.join(', ')}`;
  }
  if (raw.note !== undefined && raw.note !== null && (typeof raw.note !== 'string' || raw.note.trim().length > BRIEF_NOTE_MAX)) {
    return `note can be at most ${BRIEF_NOTE_MAX} characters`;
  }
  if (raw.memberCanEdit !== undefined && raw.memberCanEdit !== null && typeof raw.memberCanEdit !== 'boolean') {
    return 'memberCanEdit must be true or false';
  }
  if (raw.custom !== undefined && raw.custom !== null) {
    if (!Array.isArray(raw.custom)) return 'custom must be a list';
    if (raw.custom.length > BRIEF_MAX_CUSTOM) return `At most ${BRIEF_MAX_CUSTOM} custom sections`;
    const seen = new Set<string>();
    for (const item of raw.custom) {
      const c = customSection(item);
      if (!c) {
        const title = plain(item) ? text(item.title, BRIEF_TITLE_MAX) : '';
        return `Custom section ${title ? `"${title}" ` : ''}is not complete: it needs a title, a kind (${BRIEF_CUSTOM_KINDS.join(' | ')}) and its saved filter (leads), prompt (ask) or text (text)`;
      }
      if (seen.has(c.id)) return `Two custom sections share the id "${c.id}"`;
      seen.add(c.id);
    }
  }
  if (raw.sections !== undefined && raw.sections !== null) {
    if (!Array.isArray(raw.sections) || raw.sections.some((s) => !plain(s) || typeof s.id !== 'string')) {
      return 'sections must be a list of { id, on, size? }';
    }
    const bad = raw.sections.find((s: Record<string, unknown>) => s.size !== undefined && s.size !== null && !sizeOf(s.size));
    if (bad) return `size must be a whole number from 1 to ${BRIEF_MAX_SIZE}`;
  }
  return null;
}

/**
 * Every section id in screen order. Listed ids keep the setup's order; a built-in the setup does
 * not list goes at its default place (after its nearest default neighbour that is listed); an
 * owner section the setup does not list goes last, before the chips when they close the brief.
 */
export function briefOrder(sections: readonly BriefSectionEntry[] | undefined, custom: readonly BriefCustomSection[] | undefined): string[] {
  const order = (sections ?? []).map((s) => s.id);
  BRIEF_SECTION_IDS.forEach((id, i) => {
    if (order.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const k = order.indexOf(BRIEF_SECTION_IDS[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    order.splice(at, 0, id);
  });
  for (const c of custom ?? []) {
    const id = `${BRIEF_CUSTOM_PREFIX}${c.id}`;
    if (order.includes(id)) continue;
    if (order[order.length - 1] === 'chips') order.splice(order.length - 1, 0, id);
    else order.push(id);
  }
  return order;
}

/** The member's own order of the built-in sections laid over the owner's: owner sections keep their slots. */
export function withMemberOrder(order: readonly string[], mine: ReadonlyArray<{ id: string }>): string[] {
  const builtIns = order.filter(isBuiltIn);
  const wanted = [...mine.map((m) => m.id).filter((id) => builtIns.includes(id as BriefSectionId))];
  // Built-ins the member's list does not have keep their relative order, after their old neighbour.
  const merged = briefOrder(
    wanted.map((id) => ({ id, on: true })),
    [],
  ).filter((id) => builtIns.includes(id as BriefSectionId));
  let i = 0;
  return order.map((id) => (isBuiltIn(id) ? merged[i++] : id));
}

export interface ResolvedBrief {
  /** A setup is saved for the member (false = today's fixed recipe, every day). */
  saved: boolean;
  /** Every section id (built-in and `custom:<id>`), in screen order. */
  order: string[];
  on: Record<string, boolean>;
  size: Record<string, number>;
  custom: BriefCustomSection[];
  /** HH:MM in the org's time zone. */
  time: string;
  days: BriefDay[];
  length: BriefLength;
  note: string;
  memberCanEdit: boolean;
}

/** The setup with defaults applied (and the member's own order while they may edit). */
export function resolveBrief(brief: MemberBrief | null | undefined, opts: { startHour?: number } = {}): ResolvedBrief {
  const b = brief ?? {};
  const custom = b.custom ?? [];
  let order = briefOrder(b.sections, custom);
  const on: Record<string, boolean> = Object.fromEntries(order.map((id) => [id, true]));
  const size: Record<string, number> = {};
  for (const s of b.sections ?? []) {
    on[s.id] = s.on;
    if (s.size) size[s.id] = s.size;
  }
  const memberCanEdit = b.memberCanEdit === true;
  if (memberCanEdit && b.mine?.length) {
    order = withMemberOrder(order, b.mine);
    // The member may hide a built-in section; one the owner switched off stays off.
    for (const m of b.mine) if (!m.on) on[m.id] = false;
  }
  const hour = Number.isInteger(opts.startHour) ? Math.min(23, Math.max(0, opts.startHour as number)) : 9;
  return {
    saved: !!brief,
    order,
    on,
    size,
    custom,
    time: b.time ?? `${String(hour).padStart(2, '0')}:00`,
    days: b.days ?? (brief ? [...BRIEF_DEFAULT_DAYS] : [...BRIEF_DAYS]),
    length: b.length ?? 'standard',
    note: b.note ?? '',
    memberCanEdit,
  };
}

/** Rows a list section shows: its own `size`, else by `length` (short = 3, full = the larger cap). */
export function briefCap(r: Pick<ResolvedBrief, 'size' | 'length'>, id: string, standard: number, full = standard): number {
  if (r.size[id]) return r.size[id];
  if (r.length === 'short') return Math.min(3, standard);
  return r.length === 'full' ? Math.max(standard, full) : standard;
}

/** Is the section computed at all (hidden ones run no query; short leaves out recap and coach). */
export function briefShows(r: Pick<ResolvedBrief, 'on' | 'length'>, id: string): boolean {
  if (r.on[id] === false) return false;
  return !(r.length === 'short' && (id === 'recap' || id === 'coach'));
}

/**
 * Should the loop write this member's edition now: one of their days, and from their ready time
 * for the next three hours (org-local minutes of the day; weekday 0 = Sunday).
 */
export function briefDueNow(r: Pick<ResolvedBrief, 'time' | 'days'>, now: { minutes: number; weekday: number }): boolean {
  if (!r.days.includes(BRIEF_DAYS[now.weekday])) return false;
  const [h, m] = r.time.split(':').map(Number);
  const start = h * 60 + m;
  return now.minutes >= start && now.minutes < start + BRIEF_WINDOW_MINUTES;
}

/** Short stable hash of a setup (or a part of it): cache keys change when the setup does. */
export function briefHash(value: unknown): string {
  return createHash('sha1').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 12);
}

/**
 * A member's own change (allowed while memberCanEdit): the order and on/off of built-in sections
 * only. Returns the new `mine` list; owner sections, note, time and the rest are not theirs.
 */
export function memberOwnSections(sent: unknown): NonNullable<MemberBrief['mine']> | null {
  if (!Array.isArray(sent)) return null;
  const mine: NonNullable<MemberBrief['mine']> = [];
  for (const item of sent) {
    if (!plain(item) || typeof item.id !== 'string') return null;
    // Owner sections may be in the list the screen sends back: they stay where the owner put them.
    if (!isBuiltIn(item.id)) continue;
    if (!mine.some((m) => m.id === item.id)) mine.push({ id: item.id, on: item.on !== false });
  }
  return mine;
}
