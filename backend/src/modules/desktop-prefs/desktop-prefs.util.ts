/**
 * Desktop mode preferences of one member in one org (organization_memberships.settings.desktopPrefs)
 * and the org default an owner / admin sets for everyone (organizations.settings.desktopDefaults).
 *
 * Shape is split into sections; a write replaces whole sections after they are merged here, so
 * two tabs editing different sections never overwrite each other. Everything is sanitised: unknown
 * keys are dropped, enums fall back to "not set", lists are capped. The frontend mirror lives in
 * frontend/src/components/desktop/prefs/types.ts — keep both in step.
 */

export const WALLPAPERS = ['fluid', 'dusk', 'makrana', 'jade', 'sandstone', 'galaxy'] as const;
export const APPEARANCES = ['auto', 'light', 'dark'] as const;
export const ACCENTS = ['auto', 'gold', 'navy', 'jade', 'saffron', 'ruby', 'teal', 'rose'] as const;
export const DENSITIES = ['compact', 'comfortable', 'spacious'] as const;
export const MOTIONS = ['full', 'less', 'off'] as const;
export const WINDOW_FX = ['genie', 'scale'] as const;
export const DOCK_POSITIONS = ['bottom', 'left', 'right'] as const;
export const DOCK_SIZES = ['small', 'medium', 'large'] as const;
export const MENUBAR_ITEMS = ['agent', 'credits', 'whatsapp', 'language', 'search', 'clock', 'bell'] as const;
export const SHORTCUT_ACTIONS = [
  'desks',
  'launchpad',
  'missionControl',
  'closeWindow',
  'agent',
  'customize',
] as const;
export const TEXT_SIZE_MIN = 90;
export const TEXT_SIZE_MAX = 140;

export const SECTIONS = [
  'enabled',
  'look',
  'display',
  'dock',
  'apps',
  'menubar',
  'widgets',
  'quick',
  'notifications',
  'shortcuts',
  'windows',
  'desks',
  'onboarding',
] as const;
export type Section = (typeof SECTIONS)[number];

type OneOf<T extends readonly string[]> = T[number];

export interface DesktopPrefs {
  enabled?: boolean;
  look?: { wallpaper?: OneOf<typeof WALLPAPERS>; appearance?: OneOf<typeof APPEARANCES>; accent?: OneOf<typeof ACCENTS> };
  display?: { density?: OneOf<typeof DENSITIES>; textSize?: number; motion?: OneOf<typeof MOTIONS>; windowFx?: OneOf<typeof WINDOW_FX> };
  dock?: { pins?: string[]; position?: OneOf<typeof DOCK_POSITIONS>; size?: OneOf<typeof DOCK_SIZES>; autoHide?: boolean; magnify?: boolean };
  /** Launchpad: apps hidden from it and the member's own order (app ids). */
  apps?: { hidden?: string[]; order?: string[] };
  menubar?: { hidden?: OneOf<typeof MENUBAR_ITEMS>[] };
  /** Widget layout, per screen size (lg / md / sm), as the desktop widget grid keeps it. */
  widgets?: { v: 1; items: WidgetItem[]; layouts: Record<'lg' | 'md' | 'sm', LayoutCell[]> };
  /** speakReplies: the agent reads its answers aloud. */
  quick?: { aiMyChats?: boolean; dnd?: boolean; sounds?: boolean; speakReplies?: boolean };
  /** agentNudges: false = the agent stays quiet (no proactive nudge card). */
  notifications?: { badges?: boolean; banners?: boolean; centerToday?: boolean; centerAgent?: boolean; agentNudges?: boolean };
  /** Action → keys, e.g. launchpad: ['mod', 'K']. */
  shortcuts?: Partial<Record<OneOf<typeof SHORTCUT_ACTIONS>, string[]>>;
  /** zoomed: apps whose window opens full size; normal: apps the member un-zoomed (laptop screens open full size by default). */
  windows?: { zoomed?: string[]; normal?: string[] };
  desks?: { order?: string[]; lastId?: string | null; openOnStart?: boolean };
  onboarding?: { done?: boolean; skipped?: boolean; step?: number; version?: number };
}

export interface WidgetItem {
  i: string;
  kind: string;
  size: string;
  settings?: Record<string, string>;
}
export interface LayoutCell {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PrefsPatch = { [K in Section]?: DesktopPrefs[K] | null };

const ID = /^[a-zA-Z0-9:_./-]{1,80}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends readonly string[]>(list: T, v: unknown): T[number] | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T[number]) : undefined;
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const ids = (v: unknown, max = 60) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && ID.test(x)))].slice(0, max) : undefined;
const int = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined;

/** Drops undefined keys; an empty object becomes undefined. */
function compact<T extends Record<string, unknown>>(o: T): T | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return Object.keys(out).length ? (out as T) : undefined;
}

const KEY_TOKEN = /^(mod|alt|shift|up|down|left|right|esc|enter|F([1-9]|1[0-2])|[A-Z0-9]|[,./;'[\]\\=-])$/;

function cleanShortcut(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || v.length > 4) return undefined;
  const keys = v.map((k) => (typeof k === 'string' && k.length === 1 ? k.toUpperCase() : k));
  if (!keys.every((k) => typeof k === 'string' && KEY_TOKEN.test(k))) return undefined;
  // One main key, the rest modifiers.
  const main = keys.filter((k) => !['mod', 'alt', 'shift'].includes(k as string));
  return main.length === 1 ? (keys as string[]) : undefined;
}

function cleanWidgets(v: unknown): DesktopPrefs['widgets'] {
  if (!isObj(v) || !Array.isArray(v.items) || !isObj(v.layouts)) return undefined;
  const items: WidgetItem[] = [];
  for (const raw of v.items.slice(0, 40)) {
    if (!isObj(raw) || typeof raw.i !== 'string' || !ID.test(raw.i) || typeof raw.kind !== 'string' || !ID.test(raw.kind)) continue;
    const size = typeof raw.size === 'string' && /^[a-z]{1,12}$/.test(raw.size) ? raw.size : 'small';
    const item: WidgetItem = { i: raw.i, kind: raw.kind, size };
    if (isObj(raw.settings)) {
      const settings: Record<string, string> = {};
      for (const [k, s] of Object.entries(raw.settings).slice(0, 12)) {
        if (typeof s === 'string' && /^[a-zA-Z0-9_]{1,40}$/.test(k)) settings[k] = s.slice(0, 2000);
      }
      item.settings = settings;
    }
    items.push(item);
  }
  const known = new Set(items.map((it) => it.i));
  const layouts = { lg: [], md: [], sm: [] } as Record<'lg' | 'md' | 'sm', LayoutCell[]>;
  for (const bp of ['lg', 'md', 'sm'] as const) {
    const list = v.layouts[bp];
    if (!Array.isArray(list)) continue;
    for (const c of list.slice(0, 41)) {
      if (!isObj(c) || typeof c.i !== 'string' || !known.has(c.i)) continue;
      const n = (k: string) => int(c[k], 0, 200) ?? 0;
      layouts[bp].push({ i: c.i, x: n('x'), y: n('y'), w: Math.max(1, n('w')), h: Math.max(1, n('h')) });
    }
  }
  return { v: 1, items, layouts };
}

/** One section, sanitised. undefined = nothing valid in it. */
export function cleanSection<K extends Section>(key: K, v: unknown): DesktopPrefs[K] | undefined {
  const o = isObj(v) ? v : {};
  switch (key) {
    case 'enabled':
      return bool(v) as DesktopPrefs[K];
    case 'look':
      return compact({ wallpaper: oneOf(WALLPAPERS, o.wallpaper), appearance: oneOf(APPEARANCES, o.appearance), accent: oneOf(ACCENTS, o.accent) }) as DesktopPrefs[K];
    case 'display':
      return compact({
        density: oneOf(DENSITIES, o.density),
        textSize: int(o.textSize, TEXT_SIZE_MIN, TEXT_SIZE_MAX),
        motion: oneOf(MOTIONS, o.motion),
        windowFx: oneOf(WINDOW_FX, o.windowFx),
      }) as DesktopPrefs[K];
    case 'dock':
      return compact({
        pins: ids(o.pins, 24),
        position: oneOf(DOCK_POSITIONS, o.position),
        size: oneOf(DOCK_SIZES, o.size),
        autoHide: bool(o.autoHide),
        magnify: bool(o.magnify),
      }) as DesktopPrefs[K];
    case 'apps':
      return compact({ hidden: ids(o.hidden, 200), order: ids(o.order, 200) }) as DesktopPrefs[K];
    case 'menubar': {
      const hidden = Array.isArray(o.hidden) ? [...new Set(o.hidden.map((x) => oneOf(MENUBAR_ITEMS, x)).filter(Boolean))] : undefined;
      return compact({ hidden }) as DesktopPrefs[K];
    }
    case 'widgets':
      return cleanWidgets(v) as DesktopPrefs[K];
    case 'quick':
      return compact({ aiMyChats: bool(o.aiMyChats), dnd: bool(o.dnd), sounds: bool(o.sounds), speakReplies: bool(o.speakReplies) }) as DesktopPrefs[K];
    case 'notifications':
      return compact({ badges: bool(o.badges), banners: bool(o.banners), centerToday: bool(o.centerToday), centerAgent: bool(o.centerAgent), agentNudges: bool(o.agentNudges) }) as DesktopPrefs[K];
    case 'shortcuts': {
      const out: Record<string, string[]> = {};
      for (const a of SHORTCUT_ACTIONS) {
        const keys = cleanShortcut(o[a]);
        if (keys) out[a] = keys;
      }
      return compact(out) as DesktopPrefs[K];
    }
    case 'windows':
      return compact({ zoomed: ids(o.zoomed, 200), normal: ids(o.normal, 200) }) as DesktopPrefs[K];
    case 'desks': {
      const lastId = o.lastId === null ? null : typeof o.lastId === 'string' && ID.test(o.lastId) ? o.lastId : undefined;
      return compact({ order: ids(o.order, 40), lastId, openOnStart: bool(o.openOnStart) }) as DesktopPrefs[K];
    }
    case 'onboarding':
      return compact({ done: bool(o.done), skipped: bool(o.skipped), step: int(o.step, 0, 50), version: int(o.version, 1, 100) }) as DesktopPrefs[K];
    default:
      return undefined;
  }
}

/** A whole stored prefs object, sanitised (unknown sections dropped). */
export function parseDesktopPrefs(raw: unknown): DesktopPrefs {
  if (!isObj(raw)) return {};
  const out: DesktopPrefs = {};
  for (const key of SECTIONS) {
    const v = cleanSection(key, raw[key]);
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

/**
 * Applies a patch to `current`: an object section merges one level deep into the stored one
 * (lists replace), `null` removes the section, invalid values are dropped. Returns the next prefs
 * and the sections that changed.
 */
export function applyPatch(current: DesktopPrefs, patch: unknown): { next: DesktopPrefs; changed: Section[]; removed: Section[] } {
  const next: DesktopPrefs = { ...current };
  const changed: Section[] = [];
  const removed: Section[] = [];
  if (!isObj(patch)) return { next, changed, removed };
  for (const key of SECTIONS) {
    if (!(key in patch)) continue;
    const raw = patch[key];
    if (raw === null) {
      if (key in next) {
        delete (next as Record<string, unknown>)[key];
        removed.push(key);
      }
      continue;
    }
    // Widgets replace whole (a layout is one unit); other object sections merge one level.
    const prev = (current as Record<string, unknown>)[key];
    const merged = key !== 'widgets' && isObj(prev) && isObj(raw) ? { ...prev, ...raw } : raw;
    const clean = cleanSection(key, merged);
    if (clean === undefined) continue;
    if (JSON.stringify(clean) === JSON.stringify(prev)) continue;
    (next as Record<string, unknown>)[key] = clean;
    changed.push(key);
  }
  return { next, changed, removed };
}

/** What the member sees: the org default, then their own choices on top (section by section). */
export function effectivePrefs(orgDefault: DesktopPrefs, member: DesktopPrefs): DesktopPrefs {
  const out: DesktopPrefs = { ...orgDefault };
  for (const key of SECTIONS) {
    const mine = (member as Record<string, unknown>)[key];
    if (mine === undefined) continue;
    const base = (orgDefault as Record<string, unknown>)[key];
    (out as Record<string, unknown>)[key] = key !== 'widgets' && isObj(base) && isObj(mine) ? { ...base, ...mine } : mine;
  }
  return out;
}

/** Sections an org default may carry (onboarding progress is the member's own). */
export const ORG_DEFAULT_SECTIONS: Section[] = SECTIONS.filter((s) => s !== 'onboarding');

export function forOrgDefault(prefs: DesktopPrefs): DesktopPrefs {
  const out: DesktopPrefs = {};
  for (const key of ORG_DEFAULT_SECTIONS) {
    const v = (prefs as Record<string, unknown>)[key];
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

/** Stored size guard (a widget layout with notes can be large; jsonb rows stay small). */
export const MAX_PREFS_BYTES = 64 * 1024;
