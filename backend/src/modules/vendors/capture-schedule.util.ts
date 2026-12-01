/**
 * Capture schedules (docs/extension/build-plan.md Phase 4): pure rules, no DB and no Nest
 * (capture-schedule.util.spec.ts). Times are India time (UTC+5:30, no daylight saving).
 */

export const SCHEDULE_KINDS = ['list', 'detail', 'lookup'] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
export const SCHEDULE_EVERY = ['daily', 'weekdays', 'hours'] as const;
export type ScheduleEvery = (typeof SCHEDULE_EVERY)[number];
export const SCHEDULE_VIA = ['browser', 'server'] as const;
export type ScheduleVia = (typeof SCHEDULE_VIA)[number];

export const MAX_SCHEDULE_URLS = 20;
export const MAX_SCHEDULES_PER_ORG = 30;
export const MAX_PAGES_PER_URL = 20;
/** A run nobody's Chrome picked up within this is missed. */
export const RUN_EXPIRY_MS = 6 * 3600_000;
/** Detail pages one server run opens at most (the per-site cap still applies). */
export const SERVER_DETAIL_PER_RUN = 50;

const IST_OFFSET_MS = 330 * 60_000;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const KEY_RE = /^[a-z0-9-]{2,40}$/;

export interface ScheduleSettings {
  /** The org switch: nothing runs while off (default off). */
  scheduleOn: boolean;
  /** No run starts inside these hours (India time); a due run moves to the end of them. */
  quietHours: { from: string; to: string };
  /** Pages one site may be read on per day across all schedules (list + detail pages). */
  pagesPerSitePerDay: number;
}

export const DEFAULT_SCHEDULE_SETTINGS: ScheduleSettings = {
  scheduleOn: false,
  quietHours: { from: '21:00', to: '08:00' },
  pagesPerSitePerDay: 60,
};

export const PAGES_PER_SITE_MIN = 1;
export const PAGES_PER_SITE_MAX = 500;

const clampInt = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

export const validTime = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v);

/** Saved settings with defaults and clamps applied. */
export function resolveScheduleSettings(raw: unknown): ScheduleSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const q = (r.quietHours && typeof r.quietHours === 'object' ? r.quietHours : {}) as Record<string, unknown>;
  return {
    scheduleOn: r.scheduleOn === true,
    quietHours: {
      from: validTime(q.from) ? q.from : DEFAULT_SCHEDULE_SETTINGS.quietHours.from,
      to: validTime(q.to) ? q.to : DEFAULT_SCHEDULE_SETTINGS.quietHours.to,
    },
    pagesPerSitePerDay: clampInt(r.pagesPerSitePerDay, PAGES_PER_SITE_MIN, PAGES_PER_SITE_MAX, DEFAULT_SCHEDULE_SETTINGS.pagesPerSitePerDay),
  };
}

/**
 * A settings change: only the fields sent change (undefined never wipes a saved value). Returns the
 * new stored value, or an error text for a bad field.
 */
export function mergeScheduleSettings(saved: unknown, patch: Record<string, unknown>): { next?: ScheduleSettings; error?: string } {
  const cur = resolveScheduleSettings(saved);
  const next: ScheduleSettings = { ...cur, quietHours: { ...cur.quietHours } };
  if (patch.scheduleOn !== undefined) {
    if (typeof patch.scheduleOn !== 'boolean') return { error: 'scheduleOn: true or false' };
    next.scheduleOn = patch.scheduleOn;
  }
  if (patch.quietHours !== undefined && patch.quietHours !== null) {
    const q = patch.quietHours as Record<string, unknown>;
    if (typeof q !== 'object') return { error: 'quietHours: { from: "HH:MM", to: "HH:MM" }' };
    if (q.from !== undefined) {
      if (!validTime(q.from)) return { error: 'quietHours.from: HH:MM' };
      next.quietHours.from = q.from;
    }
    if (q.to !== undefined) {
      if (!validTime(q.to)) return { error: 'quietHours.to: HH:MM' };
      next.quietHours.to = q.to;
    }
  }
  if (patch.pagesPerSitePerDay !== undefined) {
    const n = Number(patch.pagesPerSitePerDay);
    if (!Number.isFinite(n)) return { error: 'pagesPerSitePerDay: a number' };
    next.pagesPerSitePerDay = clampInt(n, PAGES_PER_SITE_MIN, PAGES_PER_SITE_MAX, cur.pagesPerSitePerDay);
  }
  return { next };
}

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** India-time parts of an instant. weekday 0 = Sunday. */
export function istParts(at: Date): { day: string; minutes: number; weekday: number } {
  const d = new Date(at.getTime() + IST_OFFSET_MS);
  return {
    day: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

/** The instant of India-time `day` (YYYY-MM-DD) at `minutes` past midnight. */
function istInstant(day: string, minutes: number): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS + minutes * 60_000);
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Inside the quiet hours (India time)? A window may cross midnight (21:00–08:00). Equal ends = none. */
export function inQuietHours(at: Date, quiet: { from: string; to: string }): boolean {
  const f = minutesOf(quiet.from);
  const t = minutesOf(quiet.to);
  if (f === t) return false;
  const m = istParts(at).minutes;
  return f < t ? m >= f && m < t : m >= f || m < t;
}

/** The first instant at or after `at` outside the quiet hours. */
export function afterQuietHours(at: Date, quiet: { from: string; to: string }): Date {
  if (!inQuietHours(at, quiet)) return at;
  const { day, minutes } = istParts(at);
  const to = minutesOf(quiet.to);
  // Before the end today (the early-morning part), or the end tomorrow (the evening part).
  return minutes < to ? istInstant(day, to) : istInstant(addDays(day, 1), to);
}

export interface ScheduleTiming {
  /** daily | weekdays | hours (anything else counts as daily). */
  every: string;
  atTime: string;
  everyHours?: number | null;
}

/**
 * The next run strictly after `from`: daily at atTime, Monday to Saturday at atTime, or every N hours
 * (1–24). A time inside the quiet hours moves to their end; weekdays never lands on a Sunday.
 */
export function nextRun(s: ScheduleTiming, from: Date, quiet: { from: string; to: string } = DEFAULT_SCHEDULE_SETTINGS.quietHours): Date {
  if (s.every === 'hours') {
    const h = clampInt(s.everyHours, 1, 24, 24);
    return afterQuietHours(new Date(from.getTime() + h * 3600_000), quiet);
  }
  const at = minutesOf(validTime(s.atTime) ? s.atTime : '06:00');
  const { day } = istParts(from);
  for (let i = 0; i < 9; i++) {
    const cand = afterQuietHours(istInstant(addDays(day, i), at), quiet);
    if (cand.getTime() <= from.getTime()) continue;
    if (s.every === 'weekdays' && istParts(cand).weekday === 0) continue;
    return cand;
  }
  return istInstant(addDays(day, 1), at);
}

/** The site a page is on (no www.), or null for a bad address. */
export function siteOfUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Does the page belong to one of the recipe's hosts (www. or not)? */
export function urlOnHosts(url: string, hosts: readonly string[]): boolean {
  const site = siteOfUrl(url);
  if (!site) return false;
  return hosts.some((h) => h.toLowerCase().replace(/^www\./, '') === site);
}

export interface ScheduleInput {
  name?: unknown;
  kind?: unknown;
  recipeKey?: unknown;
  datasetKey?: unknown;
  urls?: unknown;
  maxPages?: unknown;
  via?: unknown;
  every?: unknown;
  atTime?: unknown;
  everyHours?: unknown;
  active?: unknown;
}

export interface ScheduleFields {
  name: string;
  kind: ScheduleKind;
  recipeKey: string | null;
  datasetKey: string | null;
  urls: string[];
  maxPages: number;
  via: ScheduleVia;
  every: ScheduleEvery;
  atTime: string;
  everyHours: number | null;
  active: boolean;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * A new schedule or a change to one: the fields sent replace the saved ones (undefined keeps them),
 * then the whole schedule is checked. Hosts = the recipe's hosts (URLs must be on them); null = no
 * recipe needed (lookup) or not known.
 */
export function mergeScheduleFields(
  saved: ScheduleFields | null,
  input: ScheduleInput,
  hosts: readonly string[] | null,
): { fields?: ScheduleFields; error?: string } {
  const base: ScheduleFields = saved ?? {
    name: '',
    kind: 'list',
    recipeKey: null,
    datasetKey: null,
    urls: [],
    maxPages: 5,
    via: 'browser',
    every: 'daily',
    atTime: '06:00',
    everyHours: null,
    active: true,
  };
  const f: ScheduleFields = { ...base, urls: [...base.urls] };
  if (input.name !== undefined) f.name = str(input.name, 80);
  if (input.kind !== undefined) {
    if (!SCHEDULE_KINDS.includes(input.kind as ScheduleKind)) return { error: 'kind: list, detail or lookup' };
    f.kind = input.kind as ScheduleKind;
  }
  if (input.recipeKey !== undefined) f.recipeKey = str(input.recipeKey, 40).toLowerCase() || null;
  if (input.datasetKey !== undefined) f.datasetKey = str(input.datasetKey, 40).toLowerCase() || null;
  if (input.urls !== undefined) {
    if (!Array.isArray(input.urls)) return { error: 'urls: a list of page addresses' };
    f.urls = [...new Set(input.urls.map((u) => str(u, 2000)).filter(Boolean))];
  }
  if (input.maxPages !== undefined) f.maxPages = clampInt(input.maxPages, 1, MAX_PAGES_PER_URL, f.maxPages);
  if (input.via !== undefined) {
    if (!SCHEDULE_VIA.includes(input.via as ScheduleVia)) return { error: 'via: browser or server' };
    f.via = input.via as ScheduleVia;
  }
  if (input.every !== undefined) {
    if (!SCHEDULE_EVERY.includes(input.every as ScheduleEvery)) return { error: 'every: daily, weekdays or hours' };
    f.every = input.every as ScheduleEvery;
  }
  if (input.atTime !== undefined) {
    if (!validTime(input.atTime)) return { error: 'atTime: HH:MM (India time)' };
    f.atTime = input.atTime;
  }
  if (input.everyHours !== undefined) f.everyHours = input.everyHours === null ? null : clampInt(input.everyHours, 1, 24, 24);
  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') return { error: 'active: true or false' };
    f.active = input.active;
  }

  if (!f.name) return { error: 'name is required' };
  if (f.every === 'hours' && !f.everyHours) return { error: 'everyHours: 1 to 24 when every is hours' };
  if (f.every !== 'hours') f.everyHours = null;
  if (f.datasetKey && !KEY_RE.test(f.datasetKey)) return { error: 'datasetKey: 2 to 40 letters, numbers or dashes' };
  if (f.kind === 'list') {
    if (!f.recipeKey) return { error: 'recipeKey: the capture site whose list recipe this replays' };
    if (!f.urls.length) return { error: 'urls: give at least one list page' };
    if (f.urls.length > MAX_SCHEDULE_URLS) return { error: `urls: at most ${MAX_SCHEDULE_URLS}` };
    for (const u of f.urls) {
      if (!siteOfUrl(u)) return { error: `urls: "${u.slice(0, 80)}" is not a web page address` };
      if (hosts && !urlOnHosts(u, hosts)) return { error: `urls: "${u.slice(0, 80)}" is not on the recipe's sites (${hosts.join(', ')})` };
    }
    if (!f.datasetKey) f.datasetKey = f.recipeKey;
  } else {
    if (!f.datasetKey) return { error: `datasetKey: the data set this ${f.kind} job works on` };
    if (f.kind === 'detail' && !f.recipeKey) return { error: 'recipeKey: the capture site whose detail recipe reads the pages' };
    if (f.kind === 'lookup') {
      f.recipeKey = null;
      if (f.via === 'server') return { error: 'via: a phone lookup runs only in the browser' };
    }
    f.urls = [];
  }
  return { fields: f };
}

export interface RunCheck {
  /** Rows read on the first page of each address. */
  firstPageRows: number[];
  /** Columns that found nothing on any page of the run. */
  emptyColumns: string[];
  /** The recipe's list columns. */
  columns: string[];
  /** The recipe's key columns (default: every column). */
  keyColumns: string[];
  /** A page showed the recipe's anti-bot text. */
  challenge?: boolean;
}

/**
 * The row-count and column check (v2 plan "Stuck and broken"): a reader is broken when a first page
 * reads no row, every key column came back empty, or more than half of the columns found nothing.
 * Returns why, or null when the run looks right. A challenge page is not broken: it is a hand-over.
 */
export function brokenReason(c: RunCheck): string | null {
  if (c.challenge) return null;
  if (c.firstPageRows.some((n) => n === 0)) return 'no_rows';
  const keys = c.keyColumns.length ? c.keyColumns : c.columns;
  if (keys.length && keys.every((k) => c.emptyColumns.includes(k))) return 'key_columns_empty';
  if (c.columns.length >= 2 && c.emptyColumns.filter((e) => c.columns.includes(e)).length * 2 > c.columns.length) return 'columns_empty';
  return null;
}

const PHONE_COL = /^(phone|mobile|mob|contact|contactno|contactnumber|phoneno|phonenumber|mobileno|mobilenumber|whatsapp|tel|telephone|cell)(\d|_|$)/i;
const NAME_COL = /^(name|contractor|contractorname|firm|firmname|company|companyname|business|businessname|vendor|supplier|agency)(\d|_|$)/i;

/**
 * Lead fields a data set's columns most likely fill, from the column names (the brief's one-tap
 * import offer). phone is required; null when no column looks like a phone.
 */
export function guessImportMapping(columns: readonly string[]): Record<string, string> | null {
  const norm = (c: string) => c.replace(/[^a-zA-Z0-9]/g, '');
  const find = (re: RegExp) => columns.find((c) => re.test(norm(c)));
  const phone = find(PHONE_COL);
  if (!phone) return null;
  const out: Record<string, string> = { phone };
  const name = find(NAME_COL);
  if (name) out.name = name;
  const company = columns.find((c) => /^(company|firm|business)/i.test(norm(c)) && c !== name);
  if (company) out.company = company;
  const email = find(/^e?mail/i);
  if (email) out.email = email;
  const city = find(/^(city|town|district|location)/i);
  if (city) out.city = city;
  const state = find(/^state/i);
  if (state) out.state = state;
  return out;
}

/** Digits of a phone value that count as a phone (same rule as the data set import: 7+ digits). */
export const looksLikePhone = (v: string | undefined) => (v ?? '').replace(/\D/g, '').length >= 7;
