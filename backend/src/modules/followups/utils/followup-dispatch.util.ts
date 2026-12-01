import { randomInt } from 'crypto';

interface JitterBucket {
  weight: number;
  minSec: number;
  maxSec: number;
}

/**
 * Phase 3N P0.3: reasons where context-eval skip must NOT auto-chain another FU.
 * Keep this allowlist narrow — silence chase continues for soft "out of context" skips.
 */
export function isTerminalSkipReason(reason: string | null | undefined): boolean {
  if (!reason) return false;
  const r = reason.toLowerCase();
  return (
    /\bwon\b/.test(r) ||
    /\blost\b/.test(r) ||
    r.includes('not interested') ||
    r.includes('do not contact') ||
    r.includes('don\'t contact') ||
    r.includes('unsubscribe') ||
    r.includes('stop messaging') ||
    r.includes('stop contacting') ||
    r.includes('deal closed') ||
    r.includes('already resolved') ||
    r.includes('customer asked for human') ||
    r.includes('opted out')
  );
}

/**
 * Small delay when re-enqueueing an overdue scheduled FU (Phase 3N P0.1).
 * Keeps WhatsApp-safe spacing without parking the chase for hours.
 */
export function jitteredRequeueDueAt(slotIndex = 0): Date {
  const baseSec = randomInt(30, 301); // 30s – 5min
  const slotDelaySec = slotIndex * randomInt(15, 46);
  return new Date(Date.now() + (baseSec + slotDelaySec) * 1000);
}

/**
 * Weighted random selector helper.
 */
export function pickWeightedRandomSeconds(buckets: JitterBucket[]): number {
  const totalWeight = buckets.reduce((sum, b) => sum + b.weight, 0);
  let r = Math.random() * totalWeight;
  for (const bucket of buckets) {
    if (r < bucket.weight) {
      return randomInt(bucket.minSec, bucket.maxSec + 1);
    }
    r -= bucket.weight;
  }
  return randomInt(buckets[0].minSec, buckets[0].maxSec + 1);
}

/**
 * Spreads follow-ups scheduled soon to avoid simultaneous spikes.
 */
export function jitteredDueAtImmediate(slotIndex = 0): Date {
  const buckets: JitterBucket[] = [
    { weight: 15, minSec: 30, maxSec: 90 }, // 30s – 1.5min
    { weight: 25, minSec: 90, maxSec: 900 }, // 1.5min – 15min
    { weight: 35, minSec: 900, maxSec: 3600 }, // 15min – 1h
    { weight: 20, minSec: 3600, maxSec: 14400 }, // 1h – 4h
    { weight: 5, minSec: 14400, maxSec: 43200 }, // 4h – 12h
  ];
  const sec = pickWeightedRandomSeconds(buckets);
  const slotDelaySec = slotIndex * randomInt(45, 121);
  return new Date(Date.now() + (sec + slotDelaySec) * 1000);
}

/**
 * Backfill / safety-net schedule: wider slots so batch creates don't pile into one minute.
 * slotIndex adds ~3–8 min each — 5 leads ≈ 15–40 min spread minimum.
 */
export function jitteredDueAtBackfill(slotIndex = 0): Date {
  const buckets: JitterBucket[] = [
    { weight: 20, minSec: 15 * 60, maxSec: 45 * 60 }, // 15–45 min
    { weight: 40, minSec: 45 * 60, maxSec: 3 * 3600 }, // 45 min – 3h
    { weight: 30, minSec: 3 * 3600, maxSec: 8 * 3600 }, // 3–8h
    { weight: 10, minSec: 8 * 3600, maxSec: 18 * 3600 }, // 8–18h
  ];
  const sec = pickWeightedRandomSeconds(buckets);
  const slotDelaySec = slotIndex * randomInt(180, 481); // 3–8 min per slot
  return new Date(Date.now() + (sec + slotDelaySec) * 1000);
}

/**
 * Evolution bridge nurture: never "soon" — personal WA needs slow drip.
 */
export function jitteredDueAtEvolutionBridge(slotIndex = 0): Date {
  const buckets: JitterBucket[] = [
    { weight: 25, minSec: 2 * 3600, maxSec: 4 * 3600 }, // 2–4h
    { weight: 45, minSec: 4 * 3600, maxSec: 10 * 3600 }, // 4–10h
    { weight: 25, minSec: 10 * 3600, maxSec: 18 * 3600 }, // 10–18h
    { weight: 5, minSec: 18 * 3600, maxSec: 30 * 3600 }, // 18–30h
  ];
  const sec = pickWeightedRandomSeconds(buckets);
  const slotDelaySec = slotIndex * randomInt(300, 901); // 5–15 min per slot
  return new Date(Date.now() + (sec + slotDelaySec) * 1000);
}

/**
 * Returns a due Date for auto-chain follow-ups using a base backoff schedule + jitter.
 */
export function jitteredBackoffDueAt(
  followupCount: number,
  baseHoursConfig: number[] = [24, 48, 72, 120, 168],
): Date {
  // If count is 0 or 1, we use first config element (24h).
  // If count is >= config length, clamp to the last element.
  const index = Math.max(
    0,
    Math.min(followupCount - 1, baseHoursConfig.length - 1),
  );
  const baseHours = baseHoursConfig[index];

  // Jitter definitions based on index:
  // 1 -> 2: 24h base, +0 to 4h random jitter
  // 2 -> 3: 48h base, +0 to 6h random jitter
  // 3 -> 4: 72h base, +0 to 8h random jitter
  // 4 -> 5: 120h base, +0 to 12h random jitter
  const jitterMaxHours = [4, 6, 8, 12][Math.min(index, 3)];

  const baseMs = baseHours * 60 * 60 * 1000;
  const jitterMs = randomInt(0, jitterMaxHours * 60 * 60 * 1000 + 1);

  return new Date(Date.now() + baseMs + jitterMs);
}

/**
 * Flat interval between consecutive auto-chain follow-up attempts, per org policy
 * (resolveFollowupPolicy().intervalMinutes) — replaces the old fixed backoff schedule for the
 * normal (non session-keeper) auto-chain path. Small jitter avoids simultaneous fires.
 */
export function jitteredIntervalDueAt(intervalMinutes: number): Date {
  const baseMs = Math.max(1, intervalMinutes) * 60 * 1000;
  const jitterMs = randomInt(0, Math.min(baseMs * 0.08, 10 * 60 * 1000) + 1);
  return new Date(Date.now() + baseMs + jitterMs);
}

/** Official messaging window length (DoubleTick / Messenger). */
export const SESSION_KEEPER_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Phase 1 §6.3 — fire one last-chance CTA when this much time remains in the window.
 */
export const SESSION_KEEPER_LAST_CHANCE_REMAINING_MS = 2 * 60 * 60 * 1000;

export const SESSION_KEEPER_LAST_CHANCE_SUBJECT = 'Session Keeper Last Chance';

export function getSessionWindowEnd(lastCustomerAt: Date): Date {
  return new Date(lastCustomerAt.getTime() + SESSION_KEEPER_WINDOW_MS);
}

export function getSessionLastChanceAt(lastCustomerAt: Date): Date {
  return new Date(
    lastCustomerAt.getTime() +
      SESSION_KEEPER_WINDOW_MS -
      SESSION_KEEPER_LAST_CHANCE_REMAINING_MS,
  );
}

export function msRemainingInSessionWindow(
  lastCustomerAt: Date,
  now = Date.now(),
): number {
  return getSessionWindowEnd(lastCustomerAt).getTime() - now;
}

/** True when window still open and ≤ ~2h remaining. */
export function isInSessionLastChanceWindow(
  lastCustomerAt: Date,
  now = Date.now(),
): boolean {
  const remaining = msRemainingInSessionWindow(lastCustomerAt, now);
  return remaining > 0 && remaining <= SESSION_KEEPER_LAST_CHANCE_REMAINING_MS;
}

export function isSessionKeeperLastChanceFollowup(followup: {
  subject?: string | null;
  aiRationale?: string | null;
}): boolean {
  const subject = (followup.subject || '').toLowerCase();
  const rationale = (followup.aiRationale || '').toLowerCase();
  return (
    subject.includes('last chance') ||
    rationale.includes('last-chance') ||
    rationale.includes('last chance')
  );
}

/**
 * Decide next Session Keeper due time.
 * - Normal gap when plenty of window left
 * - Snap to last-chance moment (~2h before close) when gap would miss it
 * - Immediate (small jitter) when already inside last-chance window
 * - skip when last-chance already sent or window closed
 */
export function resolveSessionKeeperNextDue(params: {
  lastCustomerAt: Date;
  gapMinutes: number;
  lastChanceAlreadySent: boolean;
  now?: number;
}): {
  dueAt: Date;
  isLastChance: boolean;
  skip: boolean;
  reason: string;
} {
  const now = params.now ?? Date.now();
  const remaining = msRemainingInSessionWindow(params.lastCustomerAt, now);

  if (remaining <= 0) {
    return {
      dueAt: new Date(now),
      isLastChance: false,
      skip: true,
      reason: 'window_closed',
    };
  }

  if (params.lastChanceAlreadySent) {
    return {
      dueAt: new Date(now),
      isLastChance: false,
      skip: true,
      reason: 'last_chance_already_sent',
    };
  }

  const lastChanceAt = getSessionLastChanceAt(params.lastCustomerAt);
  const gapMs = Math.max(1, params.gapMinutes) * 60 * 1000;
  const gapDueAt = new Date(now + gapMs);

  if (remaining <= SESSION_KEEPER_LAST_CHANCE_REMAINING_MS) {
    // Already in last-chance band — send soon (WhatsApp-safe small jitter)
    const jitterSec = randomInt(20, 91);
    return {
      dueAt: new Date(now + jitterSec * 1000),
      isLastChance: true,
      skip: false,
      reason: 'in_last_chance_window',
    };
  }

  if (gapDueAt.getTime() >= lastChanceAt.getTime()) {
    // Normal gap would land at/after last-chance moment — schedule last-chance instead
    return {
      dueAt: lastChanceAt,
      isLastChance: true,
      skip: false,
      reason: 'snap_to_last_chance',
    };
  }

  return {
    dueAt: gapDueAt,
    isLastChance: false,
    skip: false,
    reason: 'normal_gap',
  };
}

/** Clear fast-lane state when customer replies (or window resets). */
export function resetSessionKeeperMemory(
  aiMemory: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const mem = { ...(aiMemory || {}) };
  mem.session_keeper_touch_count = 0;
  delete mem.session_keeper_last_chance_sent;
  return mem;
}
