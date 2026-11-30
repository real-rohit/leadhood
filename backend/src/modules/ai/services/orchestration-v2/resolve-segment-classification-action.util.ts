/**
 * Segmentation rebuild (see ai-orchestration-redesign/02-plan.md §4 and §4a, and
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md §6b).
 *
 * Implements the plan's 3-tier confidence gate for writing a classified segment, replacing the live
 * `NurtureClassifierService`'s single binary threshold (`shouldWriteSegment` — write if confidence >=
 * 0.75, otherwise silently keep the old segment with no distinction between "slightly unsure" and
 * "no idea"). Per plan §4:
 *   - >= 0.8  -> auto-apply
 *   - 0.5–0.8 -> apply as *provisional*, flagged for owner review (still written — a provisional
 *                guess beats leaving a lead completely unsegmented, but it is visibly uncertain)
 *   - < 0.5   -> do NOT guess; keep the previous segment and signal that a clarifying question is
 *                warranted instead
 *
 * Pure function, zero I/O. Additive — not wired into `NurtureClassifierService` yet.
 */

export type SegmentClassificationAction =
  | 'auto_apply'
  | 'provisional'
  | 'ask_clarifying'
  | 'no_change';

export interface ResolvedSegmentClassification {
  action: SegmentClassificationAction;
  /** The segment slug to write, or null when nothing should be written. */
  segmentSlug: string | null;
  /** True when the write (if any) should be flagged for owner review in the dashboard. */
  needsReview: boolean;
  reason: string;
}

export function resolveSegmentClassificationAction(params: {
  currentSlug: string | null | undefined;
  nextSlug: string | null | undefined;
  confidence: number;
  autoApplyThreshold?: number;
  provisionalThreshold?: number;
}): ResolvedSegmentClassification {
  const autoApplyThreshold = params.autoApplyThreshold ?? 0.8;
  const provisionalThreshold = params.provisionalThreshold ?? 0.5;
  const currentSlug = params.currentSlug ?? null;
  const nextSlug = params.nextSlug ?? null;
  const confidence = Number.isFinite(params.confidence) ? params.confidence : 0;

  if (!nextSlug) {
    return currentSlug
      ? {
          action: 'no_change',
          segmentSlug: currentSlug,
          needsReview: false,
          reason: 'Classifier returned no segment; keeping the existing one.',
        }
      : {
          action: 'ask_clarifying',
          segmentSlug: null,
          needsReview: false,
          reason: 'No current segment and classifier returned none — ask instead of guessing.',
        };
  }

  if (nextSlug === currentSlug) {
    return {
      action: 'no_change',
      segmentSlug: currentSlug,
      needsReview: false,
      reason: 'Classified segment matches the current one; nothing to write.',
    };
  }

  if (confidence >= autoApplyThreshold) {
    return {
      action: 'auto_apply',
      segmentSlug: nextSlug,
      needsReview: false,
      reason: `Confidence ${confidence.toFixed(2)} >= ${autoApplyThreshold} — auto-applying.`,
    };
  }

  if (confidence >= provisionalThreshold) {
    return {
      action: 'provisional',
      segmentSlug: nextSlug,
      needsReview: true,
      reason: `Confidence ${confidence.toFixed(2)} is between ${provisionalThreshold} and ${autoApplyThreshold} — applying provisionally, flagged for review.`,
    };
  }

  return currentSlug
    ? {
        action: 'ask_clarifying',
        segmentSlug: currentSlug,
        needsReview: false,
        reason: `Confidence ${confidence.toFixed(2)} < ${provisionalThreshold} — keeping the existing segment and asking a clarifying question instead of guessing.`,
      }
    : {
        action: 'ask_clarifying',
        segmentSlug: null,
        needsReview: false,
        reason: `Confidence ${confidence.toFixed(2)} < ${provisionalThreshold} and no existing segment — asking a clarifying question instead of guessing.`,
      };
}
