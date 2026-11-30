/**
 * Meta 360 C7 — "Ad AI" settings of an org, kept in `meta_ads_connections.metadata.adAi`.
 * Pure read / merge helpers; MetaAdAiService saves them.
 */
import { AD_SCORE_HOT_DEFAULT, AD_SCORE_WARM_DEFAULT, cleanThresholds } from './ad-lead-score.util.js';

export type AdAiSettings = {
  /** The AI is told which ad / form the lead came from, so the first reply continues the ad. */
  adContextInReplies: boolean;
  /** The AI also reads the playbook attached to that campaign / ad set / ad. */
  usePlaybooks: boolean;
  /** Score ad leads hot / warm / cold. */
  scoring: boolean;
  /** Score at or above this = hot. */
  hotThreshold: number;
  /** Score at or above this (and below hot) = warm. */
  warmThreshold: number;
};

export const DEFAULT_AD_AI_SETTINGS: AdAiSettings = {
  adContextInReplies: true,
  usePlaybooks: true,
  scoring: true,
  hotThreshold: AD_SCORE_HOT_DEFAULT,
  warmThreshold: AD_SCORE_WARM_DEFAULT,
};

export function readAdAiSettings(metadata: Record<string, any> | null | undefined): AdAiSettings {
  const s = ((metadata || {}).adAi || {}) as Record<string, any>;
  const t = cleanThresholds(s.hotThreshold, s.warmThreshold);
  return {
    adContextInReplies: s.adContextInReplies !== false,
    usePlaybooks: s.usePlaybooks !== false,
    scoring: s.scoring !== false,
    hotThreshold: t.hot,
    warmThreshold: t.warm,
  };
}

export type AdAiSettingsPatch = Partial<Record<keyof AdAiSettings, unknown>>;

/** Only fields present in the patch change; a bad threshold is an error, never a silent default. */
export function mergeAdAiSettings(saved: AdAiSettings, patch: AdAiSettingsPatch): AdAiSettings {
  const next: AdAiSettings = { ...saved };
  for (const k of ['adContextInReplies', 'usePlaybooks', 'scoring'] as const) {
    if (patch[k] !== undefined && patch[k] !== null) next[k] = patch[k] === true || patch[k] === 'true';
  }
  const num = (v: unknown, label: string) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new Error(`${label} must be a number from 1 to 100`);
    return n;
  };
  if (patch.hotThreshold !== undefined && patch.hotThreshold !== null) {
    next.hotThreshold = num(patch.hotThreshold, 'Hot score');
  }
  if (patch.warmThreshold !== undefined && patch.warmThreshold !== null) {
    next.warmThreshold = num(patch.warmThreshold, 'Warm score');
  }
  if (next.warmThreshold >= next.hotThreshold) {
    throw new Error('Warm score must be lower than the hot score');
  }
  return next;
}
