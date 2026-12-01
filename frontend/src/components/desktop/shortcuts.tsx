'use client';

/**
 * Keyboard shortcuts shown on Desktop buttons: one place that names the keys per platform
 * (⌘ ⌥ ⇧ on a Mac, Ctrl Alt Shift elsewhere) and draws them as small key caps next to a label.
 * Only buttons people use often carry one (desks, Launchpad, Mission Control, close, save).
 * The member can change the main ones in Customize desktop (prefs: `shortcuts`); SHORTCUTS always
 * returns the keys in use, so a button and its handler still agree.
 */
import { useEffect, useState } from 'react';
import { usePrefsStore } from './prefs/sync';
import type { ShortcutAction } from './prefs/types';

export type Key = 'mod' | 'alt' | 'shift' | 'up' | 'down' | 'left' | 'right' | 'esc' | 'enter' | string;

/** Factory keys of the shortcuts a member can change. */
export const DEFAULT_SHORTCUTS: Record<ShortcutAction, Key[]> = {
  desks: ['mod', 'down'],
  launchpad: ['mod', 'K'],
  missionControl: ['F3'],
  closeWindow: ['mod', 'W'],
  agent: ['mod', '/'],
  customize: ['mod', ','],
};

let custom: Partial<Record<ShortcutAction, Key[]>> = {};
if (typeof window !== 'undefined') {
  custom = usePrefsStore.getState().effective.shortcuts ?? {};
  usePrefsStore.subscribe((s) => {
    custom = s.effective.shortcuts ?? {};
  });
}

/** The keys in use for an action (the member's own, else the factory keys). */
export const keysFor = (action: ShortcutAction): Key[] => custom[action] ?? DEFAULT_SHORTCUTS[action];

/** The shortcuts of the Desktop, so a button and its handler can never disagree. */
export const SHORTCUTS = {
  get desks() {
    return keysFor('desks');
  },
  deskN: (n: number) => ['alt', String(n)] as Key[],
  closeDrawer: ['esc'] as Key[],
  get launchpad() {
    return keysFor('launchpad');
  },
  get missionControl() {
    return keysFor('missionControl');
  },
  get closeWindow() {
    return keysFor('closeWindow');
  },
  get agent() {
    return keysFor('agent');
  },
  get customize() {
    return keysFor('customize');
  },
  save: ['mod', 'S'] as Key[],
};

/** Keys from a keydown, as a shortcut (null for a lone modifier). Used to record a new shortcut. */
export function keysFromEvent(e: KeyboardEvent, mac = isMacPlatform()): Key[] | null {
  if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return null;
  const arrows: Record<string, Key> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter' };
  let main: string | null = arrows[e.key] ?? null;
  if (!main && /^F([1-9]|1[0-2])$/.test(e.key)) main = e.key;
  if (!main && /^Digit\d$/.test(e.code)) main = e.code.slice(5);
  if (!main && /^Key[A-Z]$/.test(e.code)) main = e.code.slice(3);
  if (!main && e.key.length === 1 && /^[,./;'[\]\\=-]$/.test(e.key)) main = e.key;
  if (!main) return null;
  const keys: Key[] = [];
  if (mac ? e.metaKey : e.ctrlKey) keys.push('mod');
  if (e.altKey) keys.push('alt');
  if (e.shiftKey) keys.push('shift');
  // A bare letter or digit would fire while typing: a modifier (or a function key) is required.
  if (!keys.length && !/^F\d+$/.test(main)) return null;
  keys.push(main);
  return keys;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const p = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '';
  return /mac|iphone|ipad/i.test(p);
}

/** Mac or not, read after mount (server render and first paint use the non-Mac names). */
export function useIsMac() {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(isMacPlatform()), []);
  return mac;
}

export function keyName(k: Key, mac: boolean): string {
  switch (k) {
    case 'mod':
      return mac ? '⌘' : 'Ctrl';
    case 'alt':
      return mac ? '⌥' : 'Alt';
    case 'shift':
      return mac ? '⇧' : 'Shift';
    case 'up':
      return '↑';
    case 'down':
      return '↓';
    case 'left':
      return '←';
    case 'right':
      return '→';
    case 'esc':
      return 'Esc';
    case 'enter':
      return '↵';
    default:
      return k;
  }
}

/** The shortcut as plain text, e.g. "Ctrl+↓" or "⌘↓" (for aria-keyshortcuts-like titles). */
export function shortcutText(keys: Key[], mac: boolean): string {
  return keys.map((k) => keyName(k, mac)).join(mac ? '' : '+');
}

/** True when a keydown matches `keys` (mod = ⌘ on a Mac, Ctrl elsewhere). */
export function matches(e: KeyboardEvent, keys: Key[], mac = isMacPlatform()): boolean {
  const want = { mod: false, alt: false, shift: false };
  let main = '';
  for (const k of keys) {
    if (k === 'mod' || k === 'alt' || k === 'shift') want[k] = true;
    else main = k;
  }
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (mod !== want.mod || e.altKey !== want.alt || e.shiftKey !== want.shift) return false;
  const arrows: Record<string, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', esc: 'Escape', enter: 'Enter' };
  if (arrows[main]) return e.key === arrows[main];
  // Alt + digit types a symbol on a Mac keyboard: compare the physical key too.
  if (/^\d$/.test(main)) return e.key === main || e.code === `Digit${main}`;
  return e.key.toLowerCase() === main.toLowerCase();
}

/** Key caps for a shortcut, next to a button label or inside a tooltip. */
export function Shortcut({ keys, className }: { keys: Key[]; className?: string }) {
  const mac = useIsMac();
  return (
    <span className={`vq-kbd ${className ?? ''}`} aria-hidden>
      {keys.map((k, i) => (
        <kbd key={i}>{keyName(k, mac)}</kbd>
      ))}
    </span>
  );
}
