'use client';

/**
 * Which window effect runs on this device, and the member's Genie / Scale choice.
 *
 * - `full`: the member's choice (Genie or Scale).
 * - `lite`: Scale only. The member's Animations = Less, or a low-end device
 *   (`navigator.hardwareConcurrency` under `desktopMotion.genie.lowEndCores`).
 * - `off`: a 150 ms fade only. OS "reduce motion" or Animations = Off.
 *
 * The choice is saved with the member's Desktop preferences (prefs/sync.ts, display.windowFx);
 * localStorage keeps this device's copy so the effect is known before the server answers.
 */
import { useSyncExternalStore } from 'react';
import { motionLevel, type MotionLevel } from '@/components/assistant/motion';
import { desktopMotion } from '@/theme/tokens.generated';
import { setPrefs } from '../prefs/sync';

export type MinimizeEffect = 'genie' | 'scale';
export type FxProfile = 'full' | 'lite' | 'off';

const KEY = 'vq.desktop.fx.minimize';
const EVENT = 'vq-desktop-fx-setting';

export function readMinimizeEffect(): MinimizeEffect {
  if (typeof window === 'undefined') return 'genie';
  try {
    return window.localStorage.getItem(KEY) === 'scale' ? 'scale' : 'genie';
  } catch {
    return 'genie';
  }
}

export function setMinimizeEffect(effect: MinimizeEffect) {
  setMinimizeEffectLocal(effect);
  setPrefs({ display: { windowFx: effect } });
}

/** This device's copy only (the saved choice arriving from the server). */
export function setMinimizeEffectLocal(effect: MinimizeEffect) {
  if (current() === effect) return;
  try {
    if (effect === 'genie') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, effect);
  } catch {
    /* private window: the choice lasts for this page only */
    memo = effect;
  }
  window.dispatchEvent(new Event(EVENT));
}

let memo: MinimizeEffect | null = null;
const current = () => memo ?? readMinimizeEffect();

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The member's minimise effect (Genie by default) and a setter. */
export function useWindowFxSetting(): [MinimizeEffect, (e: MinimizeEffect) => void] {
  const value = useSyncExternalStore(subscribe, current, () => 'genie' as MinimizeEffect);
  return [value, setMinimizeEffect];
}

export function isLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const cores = navigator.hardwareConcurrency;
  // Fewer than `genie.lowEndCores` (4): most 4-core laptops still play the genie at 60 fps.
  return typeof cores === 'number' && cores > 0 && cores < desktopMotion.genie.lowEndCores;
}

/** Test / demo hook: force a profile (null = detect). */
let forced: FxProfile | null = null;
export function forceFxProfile(p: FxProfile | null) {
  forced = p;
}

export function fxProfile(level: MotionLevel = motionLevel()): FxProfile {
  if (forced) return forced;
  if (level === 'off') return 'off';
  if (level === 'less' || isLowEndDevice()) return 'lite';
  return 'full';
}

/** The effect a minimise / restore will really use right now. */
export function resolvedMinimizeEffect(): MinimizeEffect | 'fade' {
  const p = fxProfile();
  if (p === 'off') return 'fade';
  if (p === 'lite') return 'scale';
  return current();
}
