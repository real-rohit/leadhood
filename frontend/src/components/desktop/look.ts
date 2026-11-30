'use client';

/**
 * Desktop look (per member, this browser): wallpaper and appearance (the minimise effect is window-fx's
 * own setting).
 * Saved with the other Desktop preferences on the server (prefs/sync.ts, section `look`).
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { useAuthStore } from '@/store/auth.store';
import { setPrefs, usePrefsStore } from './prefs/sync';
import type { Accent } from './prefs/types';

export type WallpaperId = 'fluid' | 'dusk' | 'makrana' | 'jade' | 'sandstone' | 'galaxy';
export type Appearance = 'auto' | 'light' | 'dark';

export const WALLPAPERS: Array<{ id: WallpaperId; appearance: 'light' | 'dark'; accent: 'accent' | 'primary' | 'success' | 'warning' }> = [
  // Fluid first: the default (live colour waves, see wallpaper/fluid).
  { id: 'fluid', appearance: 'light', accent: 'primary' },
  { id: 'dusk', appearance: 'dark', accent: 'accent' },
  { id: 'makrana', appearance: 'light', accent: 'primary' },
  { id: 'jade', appearance: 'dark', accent: 'success' },
  { id: 'sandstone', appearance: 'dark', accent: 'warning' },
  { id: 'galaxy', appearance: 'dark', accent: 'accent' },
];

type Look = { wallpaper: WallpaperId; appearance: Appearance };
// Owner 2026-11-13: light by default (Ivory Crest: stone base, navy ink, gold accents); dark and Auto are options.
const DEFAULT_LOOK: Look = { wallpaper: 'fluid', appearance: 'light' };

type LookState = Look & {
  userId: string | null;
  hydrate: (userId: string) => void;
  set: (patch: Partial<Look>) => void;
};

export const useDesktopLook = create<LookState>((set, get) => ({
  ...DEFAULT_LOOK,
  userId: null,
  hydrate: (userId) => {
    if (get().userId === userId) return;
    set({ userId, ...lookOf(usePrefsStore.getState().effective.look) });
  },
  set: (patch) => {
    set(patch);
    const { userId, wallpaper, appearance } = get();
    if (!userId) return;
    setPrefs({ look: { wallpaper, appearance } });
  },
}));

function lookOf(saved: { wallpaper?: string; appearance?: string } | undefined): Look {
  const wallpaper = WALLPAPERS.some((w) => w.id === saved?.wallpaper) ? (saved!.wallpaper as WallpaperId) : DEFAULT_LOOK.wallpaper;
  const appearance = saved?.appearance === 'auto' || saved?.appearance === 'dark' || saved?.appearance === 'light' ? saved.appearance : DEFAULT_LOOK.appearance;
  return { wallpaper, appearance };
}

// Another device / the AI changed the look: follow it.
if (typeof window !== 'undefined') {
  usePrefsStore.subscribe((s, prev) => {
    if (s.effective.look === prev.effective.look) return;
    const cur = useDesktopLook.getState();
    if (!cur.userId) return;
    const next = lookOf(s.effective.look);
    if (next.wallpaper !== cur.wallpaper || next.appearance !== cur.appearance) useDesktopLook.setState(next);
  });
}

/** The member's accent: 'auto' (from the wallpaper) or a named one. */
export function useAccentChoice(): Accent {
  return usePrefsStore((s) => s.effective.look?.accent ?? 'auto');
}

export function useHydrateLook() {
  const userId = useAuthStore((s) => s.userProfile?.id);
  const hydrate = useDesktopLook((s) => s.hydrate);
  useEffect(() => {
    if (userId) hydrate(userId);
  }, [userId, hydrate]);
}

/** The appearance actually in use (Auto follows the wallpaper). */
export function resolvedAppearance(look: Pick<Look, 'wallpaper' | 'appearance'>): 'light' | 'dark' {
  if (look.appearance !== 'auto') return look.appearance;
  return WALLPAPERS.find((w) => w.id === look.wallpaper)?.appearance ?? 'dark';
}

export function accentOf(id: WallpaperId) {
  return WALLPAPERS.find((w) => w.id === id)?.accent ?? 'accent';
}
