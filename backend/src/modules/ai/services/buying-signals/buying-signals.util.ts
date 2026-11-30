/**
 * Buying-signal score (§10az). The org's Buying Signals (custom_intents: intentName + scoreWeight)
 * are detected per customer message by the pre-extractor (`extractedData.intent`). Each signal
 * counts ONCE per lead; the score is the sum of the distinct signals' weights, capped at 100.
 *
 * Stored in `leads.ai_memory` — `buying_signals` (score) + `buying_signal_hits` (evidence) — so the
 * existing consumers (leads sort/filter, Meta Ads bands, stage progression) read the real score.
 * Before this, `buying_signals` was a number the sales-memory LLM guessed, unrelated to the
 * configured weights, and the weights did nothing.
 */

/** Pre-extractor confidence below this is not counted. */
export const BUYING_SIGNAL_MIN_CONFIDENCE = 0.6;
export const BUYING_SIGNAL_HOT = 60;
export const BUYING_SIGNAL_WARM = 30;
export const BUYING_SIGNAL_MAX = 100;

export interface BuyingSignalHit {
  intent: string;
  weight: number;
  at: string;
}

export type BuyingSignalTier = 'hot' | 'warm' | 'cold';

export function buyingSignalTier(score: number | null | undefined): BuyingSignalTier {
  const s = Number(score) || 0;
  return s >= BUYING_SIGNAL_HOT ? 'hot' : s >= BUYING_SIGNAL_WARM ? 'warm' : 'cold';
}

/** The active buying signal a detected intent corresponds to, or null. Case-insensitive. */
/**
 * A model confidence as 0..1: NaN / non-numbers → undefined; a 0–100 percent scale (1 < v ≤ 100)
 * is divided by 100; the result is clamped to 0..1.
 */
export function normalizeUnitConfidence(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return undefined;
  const unit = n > 1 && n <= 100 ? n / 100 : n;
  return Math.min(1, Math.max(0, unit));
}

export function matchBuyingSignal(
  intent: unknown,
  confidence: unknown,
  signals: Array<{ intentName: string; scoreWeight: number; isActive?: boolean }>,
): { intentName: string; weight: number } | null {
  if (typeof intent !== 'string' || !intent.trim()) return null;
  const conf = Number(confidence);
  if (Number.isFinite(conf) && conf < BUYING_SIGNAL_MIN_CONFIDENCE) return null;
  const key = intent.trim().toUpperCase();
  const match = signals.find(
    (s) => s.isActive !== false && s.intentName?.trim().toUpperCase() === key,
  );
  return match ? { intentName: match.intentName, weight: Math.max(0, Number(match.scoreWeight) || 0) } : null;
}

export function scoreFromHits(hits: BuyingSignalHit[]): number {
  return Math.min(
    BUYING_SIGNAL_MAX,
    hits.reduce((sum, h) => sum + (Number(h.weight) || 0), 0),
  );
}

export function readHits(raw: unknown): BuyingSignalHit[] {
  return Array.isArray(raw)
    ? raw.filter((h): h is BuyingSignalHit => !!h && typeof (h as any).intent === 'string')
    : [];
}

/** Adds the signal unless the lead already has it. Returns null when nothing changes. */
export function applyBuyingSignal(
  existing: unknown,
  signal: { intentName: string; weight: number },
  at: Date = new Date(),
): { hits: BuyingSignalHit[]; score: number } | null {
  const hits = readHits(existing);
  const key = signal.intentName.toUpperCase();
  if (hits.some((h) => h.intent.toUpperCase() === key)) return null;
  const next = [...hits, { intent: signal.intentName, weight: signal.weight, at: at.toISOString() }];
  return { hits: next, score: scoreFromHits(next) };
}
