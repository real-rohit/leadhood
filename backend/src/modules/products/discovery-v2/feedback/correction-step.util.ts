/**
 * The correction step (package D5): a small, bounded, explainable change to an engine v2 result,
 * made from approved request ↔ lot pairs. No model, no fine-tuning.
 *
 * - An exact or near-exact repeat of a corrected request puts the corrected lot first, with the
 *   reason "corrected by <role> on <date>". At most MAX_POSITIVE lots.
 * - A lot marked wrong for that request moves to the end of the list (never removed). At most
 *   MAX_NEGATIVE lots. Only for that request pattern: other requests are untouched.
 * - When pairs disagree for the same lot, the newest decision wins.
 */
import type {
  AnswerType,
  DiscoveryV2Result,
  ResultLot,
} from '../discovery-v2.types.js';
import { keyMatches, keySimilarity } from './request-key.util.js';

export const MAX_POSITIVE = 2;
export const MAX_NEGATIVE = 5;

export interface StepPair {
  id: string;
  productId: string;
  polarity: 'positive' | 'negative';
  requestKey: string;
  requestText: string;
  /** Role of the person whose decision made it active (approver, else giver). */
  role: string | null;
  /** When it became active. */
  at: Date | string;
}

export interface StepPlan {
  positives: Array<StepPair & { similarity: number }>;
  negatives: Array<StepPair & { similarity: number }>;
}

export interface StepOutcome {
  changed: boolean;
  requestKey: string;
  pairIds: string[];
  promoted: string[];
  inserted: string[];
  demoted: string[];
  /** Corrected lots that could not be shown (no longer live). */
  missing: string[];
  answerTypeBefore: AnswerType;
  answerTypeAfter: AnswerType;
  /** Plain English, for the owner's "test a request" box and the trace. */
  lines: string[];
}

const time = (d: Date | string) => new Date(d).getTime() || 0;

export function planStep(
  key: string,
  pairs: StepPair[],
  minSimilarity = 0.8,
): StepPlan {
  const hits = pairs
    .filter((p) => keyMatches(key, p.requestKey, minSimilarity))
    .map((p) => ({ ...p, similarity: keySimilarity(key, p.requestKey) }))
    // Closest request first, then newest.
    .sort((a, b) => b.similarity - a.similarity || time(b.at) - time(a.at));
  // Newest decision per lot wins (among the closest pattern).
  const byLot = new Map<string, (typeof hits)[number]>();
  for (const h of hits) {
    const cur = byLot.get(h.productId);
    if (
      !cur ||
      (h.similarity === cur.similarity && time(h.at) > time(cur.at)) ||
      h.similarity > cur.similarity
    )
      byLot.set(h.productId, h);
  }
  const chosen = [...byLot.values()].sort(
    (a, b) => b.similarity - a.similarity || time(b.at) - time(a.at),
  );
  return {
    positives: chosen
      .filter((p) => p.polarity === 'positive')
      .slice(0, MAX_POSITIVE),
    negatives: chosen
      .filter((p) => p.polarity === 'negative')
      .slice(0, MAX_NEGATIVE),
  };
}

export const dateLabel = (d: Date | string) =>
  new Date(d).toISOString().slice(0, 10);

const ROLE_WORD: Record<string, string> = {
  owner: 'the owner',
  admin: 'an admin',
  manager: 'a manager',
  agent: 'a team member',
};
export const roleWord = (r: string | null) => (r && ROLE_WORD[r]) || 'a person';

/**
 * Apply a plan to a result. `extraLots` are corrected lots fetched because the engine did not
 * return them. `guidance` rebuilds the reply-model guidance when the answer type changes.
 */
export function applyStep(
  result: DiscoveryV2Result,
  key: string,
  plan: StepPlan,
  extraLots: ResultLot[],
  guidance: (answerType: AnswerType, lots: ResultLot[]) => string,
  /**
   * Corrected lots whose card breaks a must-have the customer stated in THIS request (productId →
   * plain difference). Honest order wins over a correction: such a lot keeps its difference and goes
   * right after the lots that meet every must-have, never above them.
   */
  unmet: Map<string, string> = new Map(),
): { result: DiscoveryV2Result; outcome: StepOutcome } {
  const outcome: StepOutcome = {
    changed: false,
    requestKey: key,
    pairIds: [],
    promoted: [],
    inserted: [],
    demoted: [],
    missing: [],
    answerTypeBefore: result.answerType,
    answerTypeAfter: result.answerType,
    lines: [],
  };
  if (!plan.positives.length && !plan.negatives.length)
    return { result, outcome };

  const lots = [...result.lots];
  const byId = new Map(lots.map((l) => [l.productId, l]));
  const top: ResultLot[] = [];
  for (const p of plan.positives) {
    let lot = byId.get(p.productId);
    const wasShown = !!lot;
    if (!lot) lot = extraLots.find((l) => l.productId === p.productId);
    if (!lot) {
      outcome.missing.push(p.productId);
      outcome.lines.push(
        `A lot corrected by ${roleWord(p.role)} on ${dateLabel(p.at)} for "${p.requestText}" is no longer available, so nothing changed for it.`,
      );
      continue;
    }
    const miss = unmet.get(p.productId) ?? null;
    const fixed: ResultLot = miss
      ? {
          ...lot,
          verdict: 'fits_except',
          difference: miss,
          confidence: Math.max(lot.confidence, 0.8),
        }
      : {
          ...lot,
          verdict: 'fits',
          difference: null,
          confidence: Math.max(lot.confidence, 0.95),
        };
    top.push(fixed);
    outcome.pairIds.push(p.id);
    (wasShown ? outcome.promoted : outcome.inserted).push(p.productId);
    outcome.lines.push(
      miss
        ? `${lot.name} moved up: corrected by ${roleWord(p.role)} on ${dateLabel(p.at)} for "${p.requestText}", but it does not meet this request (${miss}), so lots that meet every must-have stay above it.`
        : `${lot.name} shown first: corrected by ${roleWord(p.role)} on ${dateLabel(p.at)} for "${p.requestText}".`,
    );
  }
  const topIds = new Set(top.map((l) => l.productId));
  const negIds = new Set(
    plan.negatives.map((n) => n.productId).filter((id) => !topIds.has(id)),
  );
  const rest = lots.filter(
    (l) => !topIds.has(l.productId) && !negIds.has(l.productId),
  );
  const down = lots.filter((l) => negIds.has(l.productId));
  for (const n of plan.negatives) {
    if (!negIds.has(n.productId)) continue;
    const lot = byId.get(n.productId);
    if (!lot) continue;
    outcome.pairIds.push(n.id);
    outcome.demoted.push(n.productId);
    outcome.lines.push(
      `${lot.name} moved down: marked wrong by ${roleWord(n.role)} on ${dateLabel(n.at)} for "${n.requestText}".`,
    );
  }
  const maxLots = Math.max(result.lots.length, top.length);
  const missTop = top.filter((l) => l.verdict !== 'fits');
  const ordered = (
    missTop.length
      ? [
          ...top.filter((l) => l.verdict === 'fits'),
          ...rest.filter((l) => l.verdict === 'fits'),
          ...missTop,
          ...rest.filter((l) => l.verdict !== 'fits'),
          ...down,
        ]
      : [...top, ...rest, ...down]
  ).slice(0, Math.max(maxLots, 1));
  const sameOrder =
    ordered.length === result.lots.length &&
    ordered.every((l, i) => l.productId === result.lots[i].productId) &&
    !top.length;
  if (sameOrder && !outcome.lines.length) return { result, outcome };

  let answerType = result.answerType;
  // A person said which lot is right for this request: present it as what was asked, unless the
  // first lot still differs from what the customer said (then it is a stated difference).
  if (top.length)
    answerType =
      ordered[0]?.verdict === 'fits' ? 'exact_match' : 'fits_with_difference';
  outcome.answerTypeAfter = answerType;
  outcome.changed = !!(top.length || outcome.demoted.length);
  if (!outcome.changed) return { result: { ...result }, outcome };
  const next: DiscoveryV2Result = {
    ...result,
    answerType,
    lots: ordered,
    ...(answerType !== result.answerType
      ? { blockedBy: [], relaxations: [], question: null, notStocked: [] }
      : {}),
  };
  next.guidance = guidance(answerType, ordered);
  return { result: next, outcome };
}
