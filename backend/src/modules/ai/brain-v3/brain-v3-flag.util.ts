import { isModuleOn } from '../../admin/org-modules.registry.js';
import {
  BRAIN_V3_EFFORTS,
  BRAIN_V3_MODES,
  DEFAULT_BRAIN_V3_FLAG,
  type BrainV3Effort,
  type BrainV3FlagSettings,
  type BrainV3Mode,
} from './contracts.js';

/** Org module key (Super Admin → Modules). Off: v3 never runs, whatever the mode says. */
export const BRAIN_V3_MODULE_KEY = 'chatBrainV3';

/** Models the owner may pick for v3 (Sonnet 5.5 is the owner's decision; Opus only to compare). */
export const BRAIN_V3_MODELS = [
  'claude-sonnet-5-5',
  'claude-opus-5-5',
] as const;

const isMode = (v: unknown): v is BrainV3Mode =>
  (BRAIN_V3_MODES as readonly string[]).includes(String(v));
const isEffort = (v: unknown): v is BrainV3Effort =>
  (BRAIN_V3_EFFORTS as readonly string[]).includes(String(v));

/** settings.chatBrainV3 → full flag settings; anything missing or malformed takes the default. */
export function resolveBrainV3Flag(raw: unknown): BrainV3FlagSettings {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pct = Number(r.rolloutPercent);
  return {
    mode: isMode(r.mode) ? r.mode : DEFAULT_BRAIN_V3_FLAG.mode,
    rolloutPercent: Number.isFinite(pct)
      ? Math.max(0, Math.min(100, Math.round(pct)))
      : DEFAULT_BRAIN_V3_FLAG.rolloutPercent,
    model:
      typeof r.model === 'string' &&
      (BRAIN_V3_MODELS as readonly string[]).includes(r.model)
        ? r.model
        : DEFAULT_BRAIN_V3_FLAG.model,
    effort: isEffort(r.effort) ? r.effort : DEFAULT_BRAIN_V3_FLAG.effort,
  };
}

/**
 * Stable bucket 0–99 for a conversation (FNV-1a 32-bit over the id). The same chat always lands in
 * the same bucket, so raising the percent only adds chats; it never moves one out and back.
 */
export function rolloutBucket(conversationId: string): number {
  let h = 0x811c9dc5;
  const s = String(conversationId || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

/** True when this conversation is inside the rollout percent. 0 → none, 100 → all. */
export function inRollout(conversationId: string, percent: number): boolean {
  if (percent <= 0) return false;
  if (percent >= 100) return true;
  return rolloutBucket(conversationId) < percent;
}

export type BrainV3Decision =
  | { run: false; reason: 'module_off' | 'mode_off' | 'not_in_rollout' }
  | { run: true; mode: Exclude<BrainV3Mode, 'off'>; flag: BrainV3FlagSettings };

/** What v3 does for this conversation, from the org settings alone (no I/O). */
export function decideBrainV3(
  orgSettings: Record<string, unknown> | null | undefined,
  conversationId: string,
): BrainV3Decision {
  if (!isModuleOn(orgSettings, BRAIN_V3_MODULE_KEY))
    return { run: false, reason: 'module_off' };
  const flag = resolveBrainV3Flag(orgSettings?.chatBrainV3);
  if (flag.mode === 'off') return { run: false, reason: 'mode_off' };
  if (!inRollout(conversationId, flag.rolloutPercent))
    return { run: false, reason: 'not_in_rollout' };
  return { run: true, mode: flag.mode, flag };
}
