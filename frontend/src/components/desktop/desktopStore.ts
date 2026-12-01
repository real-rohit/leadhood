'use client';

/**
 * Desktop mode (beta) state.
 *
 * - The "Desktop mode" switch is per member (My Preferences); the dock pins
 *   are per member and per organization (widgets/ keeps its own layout).
 * - Saved on the server with the other Desktop preferences (prefs/sync.ts, MCP
 *   update_desktop_prefs), so they follow the member to every browser and the AI can change them.
 *   The switch keeps a localStorage copy: the root layout reads it before React to pick the shell.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { useAuthStore } from '@/store/auth.store';
import { setPrefs, usePrefsStore } from './prefs/sync';

/* ---------------- the Desktop mode switch ---------------- */

const ENABLED_EVENT = 'vq-desktop-mode';
const enabledKey = (userId: string) => `vq.desktop.enabled.${userId}`;

function readEnabled(userId: string | undefined): boolean {
  if (!userId || typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(enabledKey(userId)) === '1';
  } catch {
    return false;
  }
}

export const isDesktopModeStored = (userId: string) => readEnabled(userId);

export function setDesktopModeEnabled(userId: string, on: boolean) {
  writeEnabledCache(userId, on);
  if (usePrefsStore.getState().userId === userId) setPrefs({ enabled: on });
}

function writeEnabledCache(userId: string, on: boolean) {
  if (readEnabled(userId) === on) return;
  try {
    if (on) window.localStorage.setItem(enabledKey(userId), '1');
    else window.localStorage.removeItem(enabledKey(userId));
  } catch {
    /* private window: the switch lasts for this page only */
  }
  window.dispatchEvent(new Event(ENABLED_EVENT));
}

/** First paint: the root layout's inline script reads this before React runs, so a Desktop-mode
 * reload paints the wallpaper's base colour instead of a white page. */
export const FIRST_PAINT_KEY = 'vq.desktop.paint';
const PAINT_TOKEN: Record<string, string> = {
  fluid: 'fluid-base', dusk: 'dusk', makrana: 'makrana-base', jade: 'jade-base', sandstone: 'sand-base', galaxy: 'galaxy-base',
};
export function rememberFirstPaint(wallpaper: string | null, appearance: 'light' | 'dark' = 'dark') {
  try {
    const root = document.documentElement;
    if (wallpaper) {
      const token = wallpaper === 'fluid' && appearance === 'light' ? 'fluid-light-base' : (PAINT_TOKEN[wallpaper] ?? 'dusk');
      const value = `var(--color-desk-${token})`;
      window.localStorage.setItem(FIRST_PAINT_KEY, value);
      root.style.setProperty('--vq-first-paint', value);
      // light / dark: the loading screen's ink reads it (a dark wallpaper hid "Venta" in navy)
      root.dataset.vqDeskPaint = /makrana|light/.test(token) ? 'light' : 'dark';
    } else {
      window.localStorage.removeItem(FIRST_PAINT_KEY);
      root.style.removeProperty('--vq-first-paint');
      delete root.dataset.vqDeskPaint;
    }
  } catch {
    /* storage blocked: the page just paints the default once */
  }
}

function subscribeEnabled(onChange: () => void) {
  window.addEventListener(ENABLED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(ENABLED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** True when this member switched Desktop mode on (default off: the sidebar stays). */
export function useDesktopModeEnabled(): boolean {
  const userId = useAuthStore((s) => s.userProfile?.id);
  return useSyncExternalStore(
    subscribeEnabled,
    () => readEnabled(userId),
    () => false,
  );
}

/* ---------------- per member + org dock ---------------- */

// Ordered so no two neighbours in the dock share a colour family (navy, gold, green, orange, blue, red, teal).
export const DEFAULT_PINS = ['dashboard', 'leads', 'inbox', 'tasks', 'followups', 'calendar', 'products'];
/** The Leadhood Super Admin's own desktop: run the platform (Platform Control apps, then usage and requests). */
export const SUPER_ADMIN_PINS = ['platform-control', 'platform-tenants', 'platform-templates', 'platform-ai', 'tenants-usage', 'tenants'];

type Saved = { pins: string[] };

const pinsKey = (userId: string, orgId: string) => `vq.desktop.v1.${userId}.${orgId}`;

/** Where an app window opens from (the icon that was clicked), in viewport pixels. */
export type OriginRect = { x: number; y: number; width: number; height: number };

type DesktopState = Saved & {
  scope: string | null;
  launchpadOpen: boolean;
  /** The open app window (one at a time in the prototype). */
  window: { appId: string; href: string; origin: OriginRect | null; open: boolean; key: number; minimized?: boolean } | null;
  dockChatOpen: boolean;
  /** An app just launched from the dock bounces once. */
  bouncing: string | null;
  hydrate: (userId: string, orgId: string, defaults?: string[]) => void;
  setPins: (pins: string[]) => void;
  pin: (appId: string) => void;
  unpin: (appId: string) => void;
  setLaunchpad: (open: boolean) => void;
  openWindow: (appId: string, href: string, origin: OriginRect | null) => void;
  closeWindow: () => void;
  /** Minimise into the dock (the page stays alive) / bring it back. */
  minimizeWindow: () => void;
  restoreWindow: () => void;
  clearWindow: () => void;
  setDockChat: (open: boolean) => void;
  bounce: (appId: string | null) => void;
};

function persist(get: () => DesktopState) {
  const { scope, pins } = get();
  if (!scope) return;
  setPrefs({ dock: { pins } });
}

/** The dock when nothing is saved yet: the member default, or the platform dock for the Super Admin (set by hydrate). */
let fallbackPins: string[] = DEFAULT_PINS;
const pinsOf = (p: { dock?: { pins?: string[] } }) => (Array.isArray(p.dock?.pins) && p.dock.pins.length ? p.dock.pins : fallbackPins);

export const useDesktopStore = create<DesktopState>((set, get) => ({
  pins: DEFAULT_PINS,
  scope: null,
  launchpadOpen: false,
  window: null,
  dockChatOpen: false,
  bouncing: null,
  hydrate: (userId, orgId, defaults = DEFAULT_PINS) => {
    const scope = pinsKey(userId, orgId);
    fallbackPins = defaults;
    if (get().scope === scope) return;
    set({ scope, pins: pinsOf(usePrefsStore.getState().effective) });
  },
  setPins: (pins) => {
    set({ pins });
    persist(get);
  },
  pin: (appId) => {
    if (get().pins.includes(appId) || appId === 'settings' || appId === 'agent') return;
    set({ pins: [...get().pins, appId] });
    persist(get);
  },
  unpin: (appId) => {
    set({ pins: get().pins.filter((p) => p !== appId) });
    persist(get);
  },
  setLaunchpad: (open) => set({ launchpadOpen: open, dockChatOpen: open ? false : get().dockChatOpen }),
  openWindow: (appId, href, origin) => {
    // One window: picking another app while one is open swaps its content in place.
    const cur = get().window;
    const key = cur?.open ? cur.key : Date.now();
    set({ window: { appId, href, origin: cur?.open ? cur.origin : origin, open: true, key, minimized: false }, launchpadOpen: false });
  },
  closeWindow: () => {
    const w = get().window;
    if (w) set({ window: { ...w, open: false } });
  },
  minimizeWindow: () => {
    const w = get().window;
    if (w?.open && !w.minimized) set({ window: { ...w, minimized: true } });
  },
  restoreWindow: () => {
    const w = get().window;
    if (w?.open && w.minimized) set({ window: { ...w, minimized: false } });
  },
  clearWindow: () => set({ window: null }),
  setDockChat: (open) => set({ dockChatOpen: open }),
  bounce: (appId) => set({ bouncing: appId }),
}));

/* The server copy (or another device, or the AI) changed: the dock and the switch follow. */
if (typeof window !== 'undefined') {
  usePrefsStore.subscribe((s, prev) => {
    if (s.effective === prev.effective && s.synced === prev.synced) return;
    const pins = pinsOf(s.effective);
    const cur = useDesktopStore.getState();
    if (cur.scope && pins.join() !== cur.pins.join()) useDesktopStore.setState({ pins });
    // The switch follows only the server's answer (never a still-empty cache).
    if (s.synced && s.userId) writeEnabledCache(s.userId, s.effective.enabled === true);
  });
}

/** Load this member's dock for the active organization. */
export function useHydrateDesktop() {
  const userId = useAuthStore((s) => s.userProfile?.id);
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const platformAdmin = useAuthStore((s) => Boolean(s.userProfile?.isSuperAdmin && !s.userProfile?.viaSuperAdmin));
  const hydrate = useDesktopStore((s) => s.hydrate);
  useEffect(() => {
    if (userId) hydrate(userId, orgId ?? 'none', platformAdmin ? SUPER_ADMIN_PINS : DEFAULT_PINS);
  }, [userId, orgId, platformAdmin, hydrate]);
}

/** A DOM element's rect as an OriginRect. */
export function rectOf(el: Element | null | undefined): OriginRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}
