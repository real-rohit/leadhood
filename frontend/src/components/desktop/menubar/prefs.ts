'use client';

/**
 * Control Center switches, saved with the member's Desktop preferences (prefs/sync.ts: sections
 * `quick` and `display`) so they follow the member to every device. Animations and Text size are
 * applied by the shell (prefs/useApplyPrefs.ts); AI replies / Do not disturb / Sounds are sent to
 * the shell as `prefs` events as before.
 */
import { useCallback, useMemo } from 'react';
import { applyMotionSetting, type MotionLevel } from '@/components/assistant/motion';
import { setPrefs, usePrefsStore } from '../prefs/sync';
import { emitDesktop } from './bus';

export interface MenubarPrefs {
  aiMyChats: boolean;
  dnd: boolean;
  sounds: boolean;
  motion: MotionLevel;
  /** Root font size in percent (90–140). */
  textSize: number;
}

export const DEFAULT_PREFS: MenubarPrefs = { aiMyChats: true, dnd: false, sounds: false, motion: 'full', textSize: 100 };
export const TEXT_SIZE_MIN = 90;
export const TEXT_SIZE_MAX = 140;

export function applyTextSize(pct: number) {
  if (typeof document === 'undefined') return;
  const clamped = Math.min(TEXT_SIZE_MAX, Math.max(TEXT_SIZE_MIN, Math.round(pct)));
  document.documentElement.style.fontSize = clamped === 100 ? '' : `${clamped}%`;
}

export function useMenubarPrefs(initial?: Partial<MenubarPrefs>) {
  const quick = usePrefsStore((s) => s.effective.quick);
  const display = usePrefsStore((s) => s.effective.display);
  const prefs = useMemo<MenubarPrefs>(
    () => ({
      ...DEFAULT_PREFS,
      ...initial,
      ...(quick?.aiMyChats !== undefined ? { aiMyChats: quick.aiMyChats } : {}),
      ...(quick?.dnd !== undefined ? { dnd: quick.dnd } : {}),
      ...(quick?.sounds !== undefined ? { sounds: quick.sounds } : {}),
      ...(display?.motion ? { motion: display.motion } : {}),
      ...(typeof display?.textSize === 'number' ? { textSize: display.textSize } : {}),
    }),
    // `initial` is a mount-time default only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quick, display],
  );

  const set = useCallback(<K extends keyof MenubarPrefs>(key: K, value: MenubarPrefs[K]) => {
    if (key === 'motion' || key === 'textSize') setPrefs({ display: { [key]: value } });
    else setPrefs({ quick: { [key]: value } });
    // Applied at once here too: the menu bar also runs without the Desktop shell around it.
    if (key === 'motion') applyMotionSetting(value as MotionLevel);
    if (key === 'textSize') applyTextSize(value as number);
    emitDesktop({ type: 'prefs', key, value });
  }, []);

  return { prefs, set };
}
