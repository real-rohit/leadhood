/**
 * Browser hands org settings (`organizations.settings.browserHands`, WS8 plan §11). Pure: no Nest, no
 * database, no imports from the mcp module, so the device web controller, the MCP tools and the
 * policy gate share one normalize / clamp / patch. The web control and the MCP tool use the same clamps.
 *
 * Rules:
 * - Everything is off by default (enabled, lookup.enabled, employees.enabled).
 * - A partial patch never wipes saved fields (definedOnly: undefined = not sent).
 * - Lists change per key: `{add, remove}`, or a plain list that only adds; the web page may replace a
 *   whole list (`replaceLists`). Origins are kept as `scheme://host[:port]`.
 * - Org site lists can only make a site stricter (blockedOrigins, approveEveryStepOrigins); the
 *   built-in lists live in site-rules.data.ts and are never edited here.
 * - allowedOrigins (sites browser steps may act on without a hold) is T7 and changed only by a person
 *   on the web page (`web: true`).
 * - employees.enabled stays false until the P4 change (BROWSER_EMPLOYEES_READY): the caller passes
 *   `employeesReady`.
 */

export type BrowserHandsWho = 'owner_admin' | 'managers' | 'all';
export const BROWSER_HANDS_WHO: readonly BrowserHandsWho[] = [
  'owner_admin',
  'managers',
  'all',
];
export type BrowserHandsScreenshots = 'steps' | 'holds_only';
export type BrowserLookupSource = 'google' | 'justdial' | 'indiamart';
const SOURCES: readonly BrowserLookupSource[] = ['google', 'justdial', 'indiamart'];

export interface BrowserHandsSettings {
  enabled: boolean;
  who: BrowserHandsWho;
  /** scheme + host (+ port), e.g. https://seller.indiamart.com. Web-only (T7, a person). */
  allowedOrigins: string[];
  /** Org additions; developers.facebook.com is built in. */
  approveEveryStepOrigins: string[];
  /** Org additions to never-touch. */
  blockedOrigins: string[];
  debuggerAllowed: boolean;
  screenshots: BrowserHandsScreenshots;
  visionPerDay: number;
  lookup: {
    enabled: boolean;
    perDay: number;
    minGapSec: number;
    sources: BrowserLookupSource[];
    quietHours: { from: string; to: string };
    aiFallback: boolean;
  };
  employees: { enabled: boolean };
}

export const BROWSER_HANDS_LIMITS = {
  allowedOrigins: 50,
  approveEveryStepOrigins: 50,
  blockedOrigins: 100,
  visionPerDay: { min: 0, max: 500 },
  lookupPerDay: { min: 10, max: 300 },
  lookupMinGapSec: { min: 45, max: 600 },
} as const;

export const DEFAULT_BROWSER_HANDS_SETTINGS: Readonly<BrowserHandsSettings> =
  Object.freeze({
    enabled: false,
    who: 'owner_admin',
    allowedOrigins: [],
    approveEveryStepOrigins: [],
    blockedOrigins: [],
    debuggerAllowed: true,
    screenshots: 'steps',
    visionPerDay: 100,
    lookup: {
      enabled: false,
      perDay: 150,
      minGapSec: 75,
      sources: ['google', 'justdial', 'indiamart'],
      quietHours: { from: '21:00', to: '08:00' },
      aiFallback: false,
    },
    employees: { enabled: false },
  }) as BrowserHandsSettings;

const LIST_KEYS = ['allowedOrigins', 'approveEveryStepOrigins', 'blockedOrigins'] as const;
type ListKey = (typeof LIST_KEYS)[number];

export class BrowserHandsSettingsError extends Error {
  constructor(
    readonly code: 'allowed_origins_web_only' | 'employees_locked' | 'bad_value',
    message: string,
  ) {
    super(message);
    this.name = 'BrowserHandsSettingsError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const defined = (o: unknown): Record<string, unknown> =>
  isObj(o) ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) : {};

function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = (v: unknown, dflt: string) =>
  typeof v === 'string' && HHMM.test(v.trim()) ? v.trim() : dflt;

/**
 * `scheme://host[:port]`, lower case, no path. Only http(s) and a real domain name (no IP literal,
 * no localhost). A bare host means https. null when it cannot be read.
 */
export function normalizeOrigin(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) return null;
  if (host.endsWith('.localhost') || host.endsWith('.local')) return null;
  return `${url.protocol}//${host}${url.port ? `:${url.port}` : ''}`;
}

function originList(raw: unknown, max: number): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    const o = normalizeOrigin(v);
    if (o && !out.includes(o)) out.push(o);
    if (out.length >= max) break;
  }
  return out;
}

/** The saved value (or anything) as full, clamped settings. Unknown keys are dropped. */
export function normalizeBrowserHandsSettings(raw: unknown): BrowserHandsSettings {
  const d = DEFAULT_BROWSER_HANDS_SETTINGS;
  const L = BROWSER_HANDS_LIMITS;
  const r = isObj(raw) ? raw : {};
  const l = isObj(r.lookup) ? r.lookup : {};
  const q = isObj(l.quietHours) ? l.quietHours : {};
  const e = isObj(r.employees) ? r.employees : {};
  const srcRaw = Array.isArray(l.sources) ? l.sources.map((s) => String(s).trim().toLowerCase()) : null;
  const src = srcRaw ? SOURCES.filter((s) => srcRaw.includes(s)) : [...d.lookup.sources];
  return {
    enabled: r.enabled === true,
    who: BROWSER_HANDS_WHO.includes(r.who as BrowserHandsWho) ? (r.who as BrowserHandsWho) : d.who,
    allowedOrigins: originList(r.allowedOrigins, L.allowedOrigins),
    approveEveryStepOrigins: originList(r.approveEveryStepOrigins, L.approveEveryStepOrigins),
    blockedOrigins: originList(r.blockedOrigins, L.blockedOrigins),
    debuggerAllowed: typeof r.debuggerAllowed === 'boolean' ? r.debuggerAllowed : d.debuggerAllowed,
    screenshots: r.screenshots === 'holds_only' ? 'holds_only' : 'steps',
    visionPerDay: clampInt(r.visionPerDay, L.visionPerDay.min, L.visionPerDay.max, d.visionPerDay),
    lookup: {
      enabled: l.enabled === true,
      perDay: clampInt(l.perDay, L.lookupPerDay.min, L.lookupPerDay.max, d.lookup.perDay),
      minGapSec: clampInt(l.minGapSec, L.lookupMinGapSec.min, L.lookupMinGapSec.max, d.lookup.minGapSec),
      sources: src.length ? src : [...d.lookup.sources],
      quietHours: { from: hhmm(q.from, d.lookup.quietHours.from), to: hhmm(q.to, d.lookup.quietHours.to) },
      aiFallback: l.aiFallback === true,
    },
    employees: { enabled: e.enabled === true },
  };
}

/** A list change: a plain list (adds; replaces only with web + replaceLists) or `{add, remove}`. */
export type BrowserHandsListPatch = string[] | { add?: string[]; remove?: string[] };

export type BrowserHandsPatch = {
  enabled?: boolean;
  who?: BrowserHandsWho;
  allowedOrigins?: BrowserHandsListPatch;
  approveEveryStepOrigins?: BrowserHandsListPatch;
  blockedOrigins?: BrowserHandsListPatch;
  debuggerAllowed?: boolean;
  screenshots?: BrowserHandsScreenshots;
  visionPerDay?: number;
  lookup?: Partial<Omit<BrowserHandsSettings['lookup'], 'quietHours'>> & {
    quietHours?: Partial<BrowserHandsSettings['lookup']['quietHours']>;
  };
  employees?: Partial<BrowserHandsSettings['employees']>;
};

export interface BrowserHandsPatchOptions {
  /** A person on the Browser hands web page (may change allowedOrigins). */
  web: boolean;
  /** The web page sends whole lists: a plain list replaces the saved one. */
  replaceLists?: boolean;
  /** BROWSER_EMPLOYEES_READY (P4): only then may employees.enabled turn on. */
  employeesReady?: boolean;
}

function patchList(
  key: ListKey,
  saved: string[],
  change: unknown,
  opts: BrowserHandsPatchOptions,
): string[] {
  const max = BROWSER_HANDS_LIMITS[key];
  if (Array.isArray(change)) {
    return opts.web && opts.replaceLists
      ? originList(change, max)
      : originList([...saved, ...change], max);
  }
  if (!isObj(change))
    throw new BrowserHandsSettingsError('bad_value', `${key}: give a list, or {add, remove}`);
  const add = change.add === undefined ? [] : change.add;
  const remove = change.remove === undefined ? [] : change.remove;
  if (!Array.isArray(add) || !Array.isArray(remove))
    throw new BrowserHandsSettingsError('bad_value', `${key}: add and remove must be lists`);
  const gone = new Set(remove.map(normalizeOrigin).filter((o): o is string => !!o));
  return originList([...saved, ...add], max + gone.size).filter((o) => !gone.has(o)).slice(0, max);
}

/**
 * Saved settings + a patch → the new settings (normalized). Only the keys that were sent change.
 * Throws BrowserHandsSettingsError for allowedOrigins off the web page, employees before P4 and
 * malformed lists or enums.
 */
export function applyBrowserHandsPatch(
  saved: unknown,
  patch: BrowserHandsPatch | Record<string, unknown>,
  opts: BrowserHandsPatchOptions,
): BrowserHandsSettings {
  const cur = normalizeBrowserHandsSettings(saved);
  const p = defined(patch);
  if (p.allowedOrigins !== undefined && !opts.web)
    throw new BrowserHandsSettingsError(
      'allowed_origins_web_only',
      'Change the allowed sites on the Browser hands page.',
    );
  const emp = defined(p.employees);
  if (emp.enabled === true && !opts.employeesReady)
    throw new BrowserHandsSettingsError(
      'employees_locked',
      'AI employees cannot use the browser yet. Available after the P4 release.',
    );
  if (p.who !== undefined && !BROWSER_HANDS_WHO.includes(p.who as BrowserHandsWho))
    throw new BrowserHandsSettingsError('bad_value', 'who must be owner_admin, managers or all');
  if (p.screenshots !== undefined && p.screenshots !== 'steps' && p.screenshots !== 'holds_only')
    throw new BrowserHandsSettingsError('bad_value', 'screenshots must be steps or holds_only');
  for (const k of ['enabled', 'debuggerAllowed'] as const)
    if (p[k] !== undefined && typeof p[k] !== 'boolean')
      throw new BrowserHandsSettingsError('bad_value', `${k} must be true or false`);

  const lists: Partial<Record<ListKey, string[]>> = {};
  for (const k of LIST_KEYS)
    if (p[k] !== undefined) lists[k] = patchList(k, cur[k], p[k], opts);
  const lk = defined(p.lookup);
  const qh = defined(lk.quietHours);
  return normalizeBrowserHandsSettings({
    ...cur,
    ...p,
    ...lists,
    lookup: { ...cur.lookup, ...lk, quietHours: { ...cur.lookup.quietHours, ...qh } },
    employees: { ...cur.employees, ...emp },
  });
}

/** May a member with this role use (or be asked to use) the browser helper? */
export function roleMayUseBrowserHands(
  who: BrowserHandsWho,
  role: string | null | undefined,
): boolean {
  const r = String(role || '').trim().toLowerCase();
  if (!r) return false;
  if (r === 'owner' || r === 'admin' || r === 'super_admin') return true;
  if (who === 'all') return true;
  return who === 'managers' && r === 'manager';
}

/** Minutes since midnight of `date` in `timeZone`. */
export function minutesInZone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const h = Number(parts.find((x) => x.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((x) => x.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

const toMin = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
};

/** The quiet window as minutes since midnight (the same defaults as inQuietHours); from = to means none. */
export function quietWindow(quiet: { from: string; to: string }): { from: number; to: number; minutes: number } {
  const from = toMin(hhmm(quiet.from, '21:00'));
  const to = toMin(hhmm(quiet.to, '08:00'));
  return { from, to, minutes: from === to ? 0 : (to - from + 1440) % 1440 };
}

/** Is `date` inside the quiet hours (org time zone, default IST)? Wraps midnight; from = to means none. */
export function inQuietHours(
  date: Date,
  quiet: { from: string; to: string },
  timeZone = 'Asia/Kolkata',
): boolean {
  const from = toMin(hhmm(quiet.from, '21:00'));
  const to = toMin(hhmm(quiet.to, '08:00'));
  if (from === to) return false;
  const now = minutesInZone(date, timeZone);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** `YYYY-MM-DD` of `date` in `timeZone` (daily caps count the org day). */
export function dayInZone(date: Date, timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
