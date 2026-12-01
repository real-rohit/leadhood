import type { NurtureSegmentReplayCase } from '../../../core/database/schema/ai_training.js';

export const SEGMENT_REPLAY_MAX_CASES = 30;
export const SEGMENT_REPLAY_INLINE_MAX_CASES = 5;
/** ai_usage_logs operation of every replay classifier call (routes to the decisions model). */
export const SEGMENT_REPLAY_OPERATION = 'segment_replay_classify';

export interface ReplayLeadRow {
  leadId: string;
  leadName: string | null;
  humanSlug: string;
  /** ISO of the staff decision (nurture_meta.segment.humanSetAt), null for untracked ones. */
  humanSetAt: string | null;
  /** The lead has a staff correction logged (ai_mistakes kind 'segment'). */
  hasCorrection: boolean;
}

/**
 * Which staff-confirmed leads to replay: leads with a logged correction first (the AI was wrong
 * there once — the interesting cases), then newest staff decisions, capped.
 */
export function pickReplayLeads<T extends ReplayLeadRow>(rows: T[], maxCases = SEGMENT_REPLAY_MAX_CASES): T[] {
  const ts = (r: T) => (r.humanSetAt ? Date.parse(r.humanSetAt) || 0 : 0);
  return [...rows]
    .sort((a, b) => {
      if (a.hasCorrection !== b.hasCorrection) return a.hasCorrection ? -1 : 1;
      return ts(b) - ts(a);
    })
    .slice(0, Math.max(1, Math.min(maxCases, SEGMENT_REPLAY_MAX_CASES)));
}

export interface ReplayCaseInput {
  leadId: string;
  leadName: string | null;
  humanSlug: string;
  predictedSlug: string | null;
  confidence: number;
  evidence: string | null;
  evidenceFound: boolean;
  error?: string | null;
}

/** One case's outcome against the staff type. */
export function replayCaseOutcome(c: ReplayCaseInput, autoApply: number): NurtureSegmentReplayCase {
  const confidence = Number.isFinite(c.confidence) ? Math.max(0, Math.min(1, c.confidence)) : 0;
  const wouldAutoApply = !!c.predictedSlug && confidence >= autoApply;
  const outcome: NurtureSegmentReplayCase['outcome'] = !c.predictedSlug
    ? 'none'
    : c.predictedSlug !== c.humanSlug
      ? 'wrong'
      : wouldAutoApply
        ? 'correct'
        : 'provisional';
  return {
    leadId: c.leadId,
    leadName: c.leadName,
    humanSlug: c.humanSlug,
    predictedSlug: c.predictedSlug,
    confidence,
    evidence: c.evidence,
    evidenceFound: c.evidenceFound,
    outcome,
    wouldAutoApply,
    ...(c.error ? { error: c.error } : {}),
  };
}

export interface ReplaySummary {
  total: number;
  correct: number;
  provisional: number;
  wrong: number;
  none: number;
  wouldAutoApplyWrong: number;
  errors: number;
}

export function summarizeReplay(cases: NurtureSegmentReplayCase[]): ReplaySummary {
  const s: ReplaySummary = { total: cases.length, correct: 0, provisional: 0, wrong: 0, none: 0, wouldAutoApplyWrong: 0, errors: 0 };
  for (const c of cases) {
    s[c.outcome]++;
    if (c.outcome === 'wrong' && c.wouldAutoApply) s.wouldAutoApplyWrong++;
    if (c.error) s.errors++;
  }
  return s;
}
