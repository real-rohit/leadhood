/**
 * Desktop mode preferences, saved per member + org on the server (GET/PATCH /desktop-prefs).
 * Mirror of backend/src/modules/desktop-prefs/desktop-prefs.util.ts — keep both in step.
 */
import type { MotionLevel } from '@/components/assistant/motion';

export const WALLPAPER_IDS = ['fluid', 'dusk', 'makrana', 'jade', 'sandstone', 'galaxy'] as const;
export const ACCENTS = ['auto', 'gold', 'navy', 'jade', 'saffron', 'ruby', 'teal', 'rose'] as const;
export const DENSITIES = ['compact', 'comfortable', 'spacious'] as const;
export const DOCK_POSITIONS = ['bottom', 'left', 'right'] as const;
export const DOCK_SIZES = ['small', 'medium', 'large'] as const;
export const MENUBAR_ITEMS = ['agent', 'credits', 'whatsapp', 'language', 'search', 'clock', 'bell'] as const;
export const SHORTCUT_ACTIONS = ['desks', 'launchpad', 'missionControl', 'closeWindow', 'agent', 'customize'] as const;

export type Accent = (typeof ACCENTS)[number];
export type Density = (typeof DENSITIES)[number];
export type DockPosition = (typeof DOCK_POSITIONS)[number];
export type DockSize = (typeof DOCK_SIZES)[number];
export type MenubarItem = (typeof MENUBAR_ITEMS)[number];
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export interface StoredWidgets {
  v: 1;
  items: Array<{ i: string; kind: string; size: string; settings?: Record<string, string> }>;
  layouts: Record<'lg' | 'md' | 'sm', Array<{ i: string; x: number; y: number; w: number; h: number }>>;
}

export interface DesktopPrefs {
  enabled?: boolean;
  look?: { wallpaper?: (typeof WALLPAPER_IDS)[number]; appearance?: 'auto' | 'light' | 'dark'; accent?: Accent };
  display?: { density?: Density; textSize?: number; motion?: MotionLevel; windowFx?: 'genie' | 'scale' };
  dock?: { pins?: string[]; position?: DockPosition; size?: DockSize; autoHide?: boolean; magnify?: boolean };
  apps?: { hidden?: string[]; order?: string[] };
  menubar?: { hidden?: MenubarItem[] };
  widgets?: StoredWidgets;
  quick?: { aiMyChats?: boolean; dnd?: boolean; sounds?: boolean; speakReplies?: boolean };
  notifications?: { badges?: boolean; banners?: boolean; centerToday?: boolean; centerAgent?: boolean; agentNudges?: boolean };
  shortcuts?: Partial<Record<ShortcutAction, string[]>>;
  /** zoomed: apps that open full size; normal: apps the member un-zoomed (laptop screens open full size by default). */
  windows?: { zoomed?: string[]; normal?: string[] };
  desks?: { order?: string[]; lastId?: string | null; openOnStart?: boolean };
  onboarding?: { done?: boolean; skipped?: boolean; step?: number; version?: number };
}

export type Section = keyof DesktopPrefs;
export const SECTIONS: Section[] = ['enabled', 'look', 'display', 'dock', 'apps', 'menubar', 'widgets', 'quick', 'notifications', 'shortcuts', 'windows', 'desks', 'onboarding'];
export type PrefsPatch = { [K in Section]?: DesktopPrefs[K] | null };

export interface PrefsResponse {
  userId: string;
  prefs: DesktopPrefs;
  orgDefault: DesktopPrefs;
  effective: DesktopPrefs;
  updatedAt: string | null;
  canManageOrg: boolean;
  changed?: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Same merge as the server: object sections one level deep (lists replace), null removes. */
export function mergePatch(current: DesktopPrefs, patch: PrefsPatch): DesktopPrefs {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) {
      delete next[key];
      continue;
    }
    const prev = next[key];
    next[key] = key !== 'widgets' && isObj(prev) && isObj(value) ? { ...prev, ...value } : value;
  }
  return next as DesktopPrefs;
}

/** The org default with the member's own choices on top (section by section). */
export function effectiveOf(orgDefault: DesktopPrefs, mine: DesktopPrefs): DesktopPrefs {
  return mergePatch(orgDefault, mine as PrefsPatch);
}
