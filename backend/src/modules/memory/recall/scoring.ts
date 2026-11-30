import { RECENCY_HALF_LIFE_DAYS, type MemoryFact } from '../contracts.js';
import { dedupeKey } from '../memory-text.util.js';

/** Reciprocal rank fusion constant (the usual 60). */
export const RRF_K = 60;

/** Merge ranked id lists: score(id) = Σ 1 / (k + rank). */
export function reciprocalRankFusion(lists: string[][], k = RRF_K): Map<string, number> {
  const out = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, i) => out.set(id, (out.get(id) ?? 0) + 1 / (k + i + 1)));
  }
  return out;
}

/** 1 at age 0, 0.5 at the half-life of the fact's type. */
export function recencyWeight(fact: Pick<MemoryFact, 'memType' | 'validFrom' | 'lastUsedAt'>, now = Date.now()): number {
  const half = RECENCY_HALF_LIFE_DAYS[fact.memType] ?? 120;
  const ref = Math.max(Date.parse(fact.validFrom) || 0, Date.parse(fact.lastUsedAt || '') || 0);
  const ageDays = Math.max(0, (now - ref) / 86_400_000);
  return Math.pow(0.5, ageDays / half);
}

/**
 * Final score: fused relevance × (0.5 + 0.5 recency) × (0.5 + importance) × trust factor.
 * Recency and importance only re-order relevant facts; they never pull in an unrelated one.
 */
export function finalScore(relevance: number, fact: MemoryFact, now = Date.now()): number {
  const trust = fact.trusted ? 1 : 0.8;
  const pin = fact.pinned ? 1.2 : 1;
  return relevance * (0.5 + 0.5 * recencyWeight(fact, now)) * (0.5 + fact.importance) * trust * pin;
}

/** Drop facts whose normalised text repeats an earlier (higher-scored) one. */
export function dropNearDuplicates<T extends Pick<MemoryFact, 'text'>>(facts: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const f of facts) {
    const k = dedupeKey(f.text);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

/** Keep facts in order until the char budget (4 chars ≈ 1 token) is used. */
export function cutToBudget<T extends Pick<MemoryFact, 'text'>>(facts: T[], tokenBudget: number): T[] {
  const budget = Math.max(200, tokenBudget * 4);
  let used = 0;
  const out: T[] = [];
  for (const f of facts) {
    const cost = f.text.length + 8;
    if (used + cost > budget) break;
    used += cost;
    out.push(f);
  }
  return out;
}

/** Cosine distance (0..2) → similarity 0..1. */
export const similarity = (distance: number) => Math.max(0, 1 - distance / 2);
