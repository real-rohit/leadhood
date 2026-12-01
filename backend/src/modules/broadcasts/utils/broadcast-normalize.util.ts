import { randomInt } from 'crypto';
import {
  instanceDailySendCapacity,
  parseFollowupHhmm,
} from '../../followups/utils/followup-send-window.util.js';

export function normalizeBroadcastGap(min?: number, max?: number): {
  gapMinSeconds: number;
  gapMaxSeconds: number;
} {
  const rawMin = Number(min);
  const rawMax = Number(max);
  let gapMinSeconds = Number.isFinite(rawMin) ? Math.round(rawMin) : 20;
  let gapMaxSeconds = Number.isFinite(rawMax) ? Math.round(rawMax) : 30;
  gapMinSeconds = Math.min(300, Math.max(15, gapMinSeconds));
  gapMaxSeconds = Math.min(300, Math.max(15, gapMaxSeconds));
  if (gapMaxSeconds < gapMinSeconds) {
    gapMaxSeconds = gapMinSeconds;
  }
  return { gapMinSeconds, gapMaxSeconds };
}

/** Inclusive random gap in ms. Safe when min === max or the inputs are inverted. */
export function randomBroadcastGapMs(min?: number, max?: number): number {
  const { gapMinSeconds, gapMaxSeconds } = normalizeBroadcastGap(min, max);
  return randomInt(gapMinSeconds, gapMaxSeconds + 1) * 1000;
}

export function normalizeBroadcastMaxPerDay(
  value?: number | null,
): number | null {
  if (value == null) return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(50_000, Math.max(1, n));
}

/** This broadcast's own throttle — window + gap, not follow-up 100/day. */
export function broadcastChannelLimits(opts: {
  startTime?: string | null;
  endTime?: string | null;
  gapMinSeconds?: number;
  gapMaxSeconds?: number;
  maxPerDay?: number | null;
}): { minGapSeconds: number; maxPerHour: number; maxPerDay: number } {
  const { gapMinSeconds } = normalizeBroadcastGap(
    opts.gapMinSeconds,
    opts.gapMaxSeconds,
  );
  const windowCap =
    instanceDailySendCapacity({
      maxPerHour: 0,
      maxPerDay: 0,
      minGapSeconds: gapMinSeconds,
      startTime: opts.startTime,
      endTime: opts.endTime,
    }) ?? 0;
  const userCap = normalizeBroadcastMaxPerDay(opts.maxPerDay);
  const maxPerDay = userCap ?? windowCap;
  return { minGapSeconds: gapMinSeconds, maxPerHour: 0, maxPerDay };
}

export function normalizeBroadcastWindow(
  startTime?: string | null,
  endTime?: string | null,
): { startTime: string | null; endTime: string | null } {
  return {
    startTime: parseFollowupHhmm(startTime),
    endTime: parseFollowupHhmm(endTime),
  };
}

export const MAX_BROADCAST_VARIANTS = 30;

export type BroadcastVariantCopy = {
  body: string;
  productId: string | null;
};

export function normalizeBroadcastVariant(raw: unknown): BroadcastVariantCopy | null {
  if (typeof raw === 'string') {
    const body = raw.trim();
    return body ? { body, productId: null } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const body = String(rec.body ?? rec.text ?? rec.message ?? '').trim();
  if (!body) return null;
  const productId =
    typeof rec.productId === 'string' && rec.productId.trim()
      ? rec.productId.trim()
      : null;
  return { body, productId };
}

export function normalizeBroadcastVariants(
  raw: unknown,
  fallbackBody?: string,
): BroadcastVariantCopy[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: BroadcastVariantCopy[] = [];
  for (const item of list) {
    const parsed = normalizeBroadcastVariant(item);
    if (parsed) out.push(parsed);
    if (out.length >= MAX_BROADCAST_VARIANTS) break;
  }
  if (out.length === 0) {
    const fallback = (fallbackBody || '').trim();
    if (fallback) out.push({ body: fallback, productId: null });
  }
  return out;
}

/** Balanced random indexes so every variant is used, in shuffled order. */
export function assignShuffledVariantIndexes(
  count: number,
  poolSize: number,
): number[] {
  const n = Math.max(0, Math.floor(count));
  const size = Math.max(1, Math.floor(poolSize));
  const indexes = Array.from({ length: n }, (_, i) => i % size);
  for (let i = indexes.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const tmp = indexes[i];
    indexes[i] = indexes[j]!;
    indexes[j] = tmp!;
  }
  return indexes;
}

export function firstProductImageUrl(images: unknown): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const first = images[0];
  if (typeof first === 'string' && first.trim()) return first.trim();
  if (first && typeof first === 'object') {
    const rec = first as Record<string, unknown>;
    for (const key of ['url', 'src', 'key']) {
      const val = rec[key];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
  }
  return null;
}
