'use client';

/**
 * The per-browser keys Desktop mode used before preferences moved to the server. Read once on a
 * member's first load (sync.ts → migrateOnce) and sent up, so their old setup is kept. The keys
 * stay readable here only; nothing writes them any more except the first-paint and the
 * Desktop switch caches (desktopStore.ts).
 */
import type { DesktopPrefs, StoredWidgets } from './types';

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function readStr(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function collectLegacyPrefs(userId: string, orgId: string): DesktopPrefs {
  const out: DesktopPrefs = {};
  if (typeof window === 'undefined') return out;
  if (readStr(`vq.desktop.enabled.${userId}`) === '1') out.enabled = true;

  const dock = readJson<{ pins?: string[] }>(`vq.desktop.v1.${userId}.${orgId}`);
  if (Array.isArray(dock?.pins)) out.dock = { pins: dock.pins.filter((p) => typeof p === 'string') };

  const look = readJson<{ wallpaper?: string; appearance?: string }>(`vq.desktop.look.${userId}`);
  if (look && (look.wallpaper || look.appearance)) out.look = { wallpaper: look.wallpaper, appearance: look.appearance } as DesktopPrefs['look'];

  const menubar = readJson<{ aiMyChats?: boolean; dnd?: boolean; sounds?: boolean; motion?: string; textSize?: number }>('vq.desktop.menubar.prefs');
  const fx = readStr('vq.desktop.fx.minimize');
  if (menubar) out.quick = { aiMyChats: menubar.aiMyChats, dnd: menubar.dnd, sounds: menubar.sounds };
  if (menubar?.motion || menubar?.textSize || fx === 'scale') {
    out.display = {
      ...(menubar?.motion ? { motion: menubar.motion as never } : {}),
      ...(typeof menubar?.textSize === 'number' ? { textSize: menubar.textSize } : {}),
      ...(fx === 'scale' ? { windowFx: 'scale' as const } : {}),
    };
  }

  const zoomPrefix = `vq.desktop.zoom.${userId}.`;
  const zoomed: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(zoomPrefix) && window.localStorage.getItem(k) === '1') zoomed.push(k.slice(zoomPrefix.length));
    }
  } catch {
    /* storage blocked */
  }
  if (zoomed.length) out.windows = { zoomed };

  if (readStr(`vq.desktop.coach.${userId}`) === '1') out.onboarding = { done: true, version: 1 };

  const widgets = readJson<StoredWidgets>(`vq.desktop.widgets.v2:${orgId || 'none'}:${userId}`);
  if (widgets?.v === 1 && Array.isArray(widgets.items)) out.widgets = widgets;

  return out;
}
