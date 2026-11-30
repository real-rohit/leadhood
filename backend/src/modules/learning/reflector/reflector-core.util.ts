import { createHash } from 'node:crypto';
import {
  BEHAVIOURS,
  REQUESTS,
  conversationBehaviours,
  conversationRequests,
  customerProductTerms,
} from './reflector-features.util.js';
import {
  correlationStatement,
  segmentLabel,
} from './reflector-wording.util.js';
import type {
  BehaviourDef,
  Comparison,
  ConversationRecord,
  Hypothesis,
  OwnerReport,
  ReflectorSettings,
  RequestCount,
  Segment,
  SegmentLevel,
  SideCounts,
} from './reflector.types.js';
import type { OpenConversation } from './reflector-data.source.js';
import {
  EMPTY_BUSINESS_VOCABULARY,
  type BusinessVocabulary,
} from '../../products/business-vocabulary/business-vocabulary.util.js';

// ───────────────────────────── Statistics (correlation only) ─────────────────────────────

/** Smallest gap between the won and lost rates that counts as a finding, in percentage points. */
export const MIN_GAP_PP = 10;
/** Two-proportion z needed for a finding. */
export const MIN_Z = 2;
/** Evidence links kept per side. */
const EVIDENCE_CAP = 20;

export function rate(c: SideCounts): number | null {
  return c.total ? (100 * c.withBehaviour) / c.total : null;
}

export function twoProportionZ(a: SideCounts, b: SideCounts): number {
  if (!a.total || !b.total) return 0;
  const p1 = a.withBehaviour / a.total;
  const p2 = b.withBehaviour / b.total;
  const p = (a.withBehaviour + b.withBehaviour) / (a.total + b.total);
  const se = Math.sqrt(p * (1 - p) * (1 / a.total + 1 / b.total));
  return se ? Math.round(((p1 - p2) / se) * 100) / 100 : 0;
}

export function difference(won: SideCounts, lost: SideCounts): number | null {
  const a = rate(won);
  const b = rate(lost);
  return a == null || b == null ? null : Math.round((a - b) * 10) / 10;
}

/** Behaviour sets per conversation, computed once per run. */
export type BehaviourIndex = Map<string, Set<string>>;

export function indexBehaviours(
  convs: ConversationRecord[],
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): BehaviourIndex {
  return new Map(convs.map((c) => [c.id, conversationBehaviours(c, vocab)]));
}

export function compare(
  convs: ConversationRecord[],
  behaviour: string,
  index: BehaviourIndex,
): Comparison {
  const won = { withBehaviour: 0, total: 0 };
  const lost = { withBehaviour: 0, total: 0 };
  for (const c of convs) {
    const side = c.outcome === 'won' ? won : lost;
    side.total++;
    if (index.get(c.id)?.has(behaviour)) side.withBehaviour++;
  }
  const z = twoProportionZ(won, lost);
  const gap = difference(won, lost) ?? 0;
  const direction =
    Math.abs(z) >= MIN_Z && Math.abs(gap) >= MIN_GAP_PP
      ? gap > 0
        ? 'more_in_won'
        : 'more_in_lost'
      : 'none';
  const r = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);
  return {
    behaviour,
    won,
    lost,
    wonRate: r(rate(won)),
    lostRate: r(rate(lost)),
    z,
    direction,
  };
}

// ───────────────────────────── Minimum sample rule ─────────────────────────────

/**
 * A segment is compared only with at least `minSample` decided conversations and both outcomes present
 * (at least `minPerOutcome` of each). Below that the reflector says "too small" and proposes nothing.
 */
export function meetsMinSample(
  won: number,
  lost: number,
  s: Pick<ReflectorSettings, 'minSample' | 'minPerOutcome'>,
): boolean {
  return (
    won + lost >= s.minSample &&
    won >= Math.max(1, s.minPerOutcome) &&
    lost >= Math.max(1, s.minPerOutcome)
  );
}

// ───────────────────────────── Segments ─────────────────────────────

const UNKNOWN = new Set(['Unknown type', 'Unknown family', 'Unknown source']);

export function segmentKey(s: Segment): string {
  return [
    s.customerType ?? '*',
    s.productFamily ?? '*',
    s.sourceGroup ?? '*',
  ].join(' | ');
}

export function inSegment(c: ConversationRecord, s: Segment): boolean {
  return (
    (s.customerType == null || c.customerType === s.customerType) &&
    (s.productFamily == null || c.productFamily === s.productFamily) &&
    (s.sourceGroup == null || c.sourceGroup === s.sourceGroup)
  );
}

export function levelOf(s: Segment): SegmentLevel {
  if (s.sourceGroup != null) return 3;
  if (s.productFamily != null) return 2;
  if (s.customerType != null) return 1;
  return 0;
}

export interface SegmentSample {
  segment: Segment;
  level: SegmentLevel;
  convs: ConversationRecord[];
  won: number;
  lost: number;
  enough: boolean;
}

/**
 * Every segment the data has: all customers; customer type; type × product family; type × family ×
 * source. Unknown values are never a segment of their own (they only count in "all customers").
 */
export function enumerateSegments(
  convs: ConversationRecord[],
  s: Pick<ReflectorSettings, 'minSample' | 'minPerOutcome'>,
  only?: Partial<Segment> | null,
): SegmentSample[] {
  const map = new Map<string, Segment>();
  const add = (seg: Segment) => map.set(segmentKey(seg), seg);
  add({ customerType: null, productFamily: null, sourceGroup: null });
  for (const c of convs) {
    if (UNKNOWN.has(c.customerType)) continue;
    add({
      customerType: c.customerType,
      productFamily: null,
      sourceGroup: null,
    });
    if (UNKNOWN.has(c.productFamily)) continue;
    add({
      customerType: c.customerType,
      productFamily: c.productFamily,
      sourceGroup: null,
    });
    if (UNKNOWN.has(c.sourceGroup)) continue;
    add({
      customerType: c.customerType,
      productFamily: c.productFamily,
      sourceGroup: c.sourceGroup,
    });
  }
  const out: SegmentSample[] = [];
  for (const seg of map.values()) {
    if (only && !matchesFilter(seg, only)) continue;
    const members = convs.filter((c) => inSegment(c, seg));
    const won = members.filter((c) => c.outcome === 'won').length;
    const lost = members.length - won;
    out.push({
      segment: seg,
      level: levelOf(seg),
      convs: members,
      won,
      lost,
      enough: meetsMinSample(won, lost, s),
    });
  }
  return out.sort(
    (a, b) => a.level - b.level || b.convs.length - a.convs.length,
  );
}

/** A dry run "for a segment": that segment and the narrower ones inside it. */
function matchesFilter(seg: Segment, f: Partial<Segment>): boolean {
  for (const k of ['customerType', 'productFamily', 'sourceGroup'] as const) {
    if (f[k] && seg[k] !== f[k]) return false;
  }
  return true;
}

export function parentOf(s: Segment): Segment | null {
  if (s.sourceGroup != null) return { ...s, sourceGroup: null };
  if (s.productFamily != null) return { ...s, productFamily: null };
  if (s.customerType != null) return { ...s, customerType: null };
  return null;
}

// ───────────────────────────── Hypotheses ─────────────────────────────

export interface ReflectResult {
  hypotheses: Hypothesis[];
  /** Clear differences the AI cannot act on (or outcome-adjacent): shown to the owner, never proposed. */
  observations: Hypothesis[];
  segments: Array<{
    segment: Segment;
    label: string;
    level: SegmentLevel;
    won: number;
    lost: number;
    enough: boolean;
  }>;
}

/**
 * The weekly comparison: per segment with enough data, each behaviour's rate in won vs lost chats. A
 * clear difference becomes a hypothesis (when there is a move the AI could make) or an observation.
 * A narrower segment showing the same thing as its parent is dropped: the parent already says it.
 */
export function reflect(
  convs: ConversationRecord[],
  settings: Pick<
    ReflectorSettings,
    'minSample' | 'minPerOutcome' | 'lookbackDays'
  >,
  opts: { segment?: Partial<Segment> | null; index?: BehaviourIndex } = {},
): ReflectResult {
  const index = opts.index ?? indexBehaviours(convs);
  const samples = enumerateSegments(convs, settings, opts.segment);
  const found = new Map<string, Hypothesis>();
  const hypotheses: Hypothesis[] = [];
  const observations: Hypothesis[] = [];
  for (const smp of samples) {
    if (!smp.enough) continue;
    for (const b of BEHAVIOURS) {
      const cmp = compare(smp.convs, b.key, index);
      if (cmp.direction === 'none') continue;
      const polarity =
        cmp.direction === 'more_in_won' ? 'positive' : 'negative';
      // Same finding already made in a broader segment: skip.
      let p = parentOf(smp.segment);
      let covered = false;
      while (p) {
        if (found.has(`${segmentKey(p)}#${b.key}#${polarity}`)) covered = true;
        p = parentOf(p);
      }
      if (covered) continue;
      const h = makeHypothesis(
        b,
        smp,
        cmp,
        polarity,
        index,
        settings.lookbackDays,
      );
      found.set(`${segmentKey(smp.segment)}#${b.key}#${polarity}`, h);
      if (h.move && !b.outcomeAdjacent) hypotheses.push(h);
      else observations.push(h);
    }
  }
  return {
    hypotheses,
    observations,
    segments: samples.map((s) => ({
      segment: s.segment,
      label: segmentLabel(s.segment),
      level: s.level,
      won: s.won,
      lost: s.lost,
      enough: s.enough,
    })),
  };
}

function makeHypothesis(
  b: BehaviourDef,
  smp: SegmentSample,
  cmp: Comparison,
  polarity: 'positive' | 'negative',
  index: BehaviourIndex,
  windowDays: number,
): Hypothesis {
  const withB = smp.convs.filter((c) => index.get(c.id)?.has(b.key));
  return {
    behaviour: b,
    segment: smp.segment,
    level: smp.level,
    comparison: cmp,
    polarity,
    move: polarity === 'positive' ? b.action : b.inverseAction,
    statement: correlationStatement({
      segment: smp.segment,
      label: b.label,
      comparison: cmp,
      windowDays,
    }),
    sampleSize: smp.convs.length,
    evidence: {
      won: withB
        .filter((c) => c.outcome === 'won')
        .slice(0, EVIDENCE_CAP)
        .map((c) => c.id),
      lost: withB
        .filter((c) => c.outcome === 'lost')
        .slice(0, EVIDENCE_CAP)
        .map((c) => c.id),
    },
    months: [...new Set(smp.convs.map((c) => c.month))].sort(),
  };
}

/** Stable signature of a hypothesis (segment + behaviour + polarity), for the run history. */
export function hypothesisSignature(
  h: Pick<Hypothesis, 'segment' | 'polarity'> & { behaviour: { key: string } },
): string {
  return createHash('sha256')
    .update(`${segmentKey(h.segment)}#${h.behaviour.key}#${h.polarity}`)
    .digest('hex')
    .slice(0, 40);
}

// ───────────────────────────── Owner report (requests) ─────────────────────────────

/**
 * What customers asked for, counted. The result is a report for the owner and nothing else: the type
 * has no move, no action and no text a candidate could take. `assertNoRequestCandidates` is the guard
 * the service calls before writing candidates.
 */
export function requestReport(
  all: Array<ConversationRecord | OpenConversation>,
  notStocked: string[],
  windowDays: number,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): OwnerReport {
  const total = all.length;
  const decided = all.filter((c) => c.outcome !== 'open');
  const won = decided.filter((c) => c.outcome === 'won').length;
  const counts = new Map<string, { n: number; seg: Map<string, number> }>();
  const bump = (kind: string, seg: string) => {
    if (!counts.has(kind)) counts.set(kind, { n: 0, seg: new Map() });
    const e = counts.get(kind)!;
    e.n++;
    e.seg.set(seg, (e.seg.get(seg) ?? 0) + 1);
  };
  const terms = new Map<string, number>();
  const notStockedSet = new Set(notStocked.map((n) => n.toLowerCase().trim()));
  const notStockedAsks = new Map<string, number>();
  for (const c of all) {
    const asConv = c as ConversationRecord;
    for (const k of conversationRequests(asConv)) bump(k, c.customerType);
    for (const t of customerProductTerms(asConv, vocab)) {
      terms.set(t, (terms.get(t) ?? 0) + 1);
      if (notStockedSet.has(t) || notStockedSet.has(`${t}s`)) {
        notStockedAsks.set(t, (notStockedAsks.get(t) ?? 0) + 1);
        bump('not_stocked_ask', c.customerType);
      }
    }
  }
  const requests: RequestCount[] = [];
  const toSeg = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([customerType, conversations]) => ({
        customerType,
        conversations,
      }));
  for (const r of REQUESTS) {
    const e = counts.get(r.kind);
    if (!e) continue;
    requests.push({
      kind: r.kind,
      label: r.label,
      conversations: e.n,
      share: total ? Math.round((1000 * e.n) / total) / 10 : 0,
      examples: [],
      bySegment: toSeg(e.seg),
    });
  }
  const ns = counts.get('not_stocked_ask');
  if (ns)
    requests.push({
      kind: 'not_stocked_ask',
      label: 'asked for something the business does not stock',
      conversations: ns.n,
      share: total ? Math.round((1000 * ns.n) / total) / 10 : 0,
      examples: [...notStockedAsks.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([t]) => t)
        .slice(0, 8),
      notStocked: true,
      bySegment: toSeg(ns.seg),
    });
  const topTerms = [...terms.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  if (topTerms.length)
    requests.push({
      kind: 'product_mentions',
      label: 'named a product kind',
      conversations: topTerms.reduce((n, [, v]) => Math.max(n, v), 0),
      share: 0,
      examples: topTerms.map(([t, n]) => `${t} (${n})`),
      bySegment: [],
    });
  requests.sort((a, b) => b.conversations - a.conversations);
  const lines = requests
    .filter((r) => r.kind !== 'product_mentions')
    .map(
      (r) =>
        `${r.conversations} customers ${r.label} in the last ${windowDays} days` +
        (r.examples.length ? ` (${r.examples.join(', ')})` : '') +
        '. This is for you to decide on; the AI does not change how it sells or what it offers because of it.',
    );
  return {
    windowDays,
    conversations: total,
    won,
    lost: decided.length - won,
    requests,
    lines,
  };
}

/** Where a candidate may come from: a won/lost comparison or a tested briefing edit. Never a request. */
export const CANDIDATE_ORIGINS = new Set([
  'won_lost_comparison',
  'briefing_tuner',
]);

/** The requests-never-become-rules guard: a candidate draft may never come from a request count. */
export function assertNoRequestCandidates(
  drafts: Array<{ origin: string }>,
): void {
  const bad = drafts.filter((d) => !CANDIDATE_ORIGINS.has(d.origin));
  if (bad.length)
    throw new Error(
      'Customer requests go into the owner report only; they never become a behaviour or policy change.',
    );
}
