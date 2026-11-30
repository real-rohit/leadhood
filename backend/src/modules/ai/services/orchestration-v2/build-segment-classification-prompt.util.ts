/**
 * Segmentation rebuild (see ai-orchestration-redesign/02-plan.md §4a).
 *
 * Confirmed root cause of "segment kuch bhi identify kr leta h, accuracy nahi h": the live classifier
 * prompt gives the model nothing per segment but a freeform `description` string — no examples, no
 * distinguishing signals. This builds a richer per-segment prompt block using the new
 * `nurture_segments.classification_criteria` column (see schema/nurture.ts) when an org has filled it
 * in, and degrades gracefully to the current description-only line when it hasn't (so this is safe to
 * plug into the live classifier's prompt-building immediately, without requiring every org to migrate
 * data first — a segment with no criteria yet classifies exactly as it does today).
 *
 * Pure function, zero I/O. Additive — not wired into `NurtureClassifierService` yet.
 */
import type { SegmentClassificationCriteria } from '../../../../core/database/schema/nurture.js';

export interface SegmentForPrompt {
  slug: string;
  label: string;
  description?: string | null;
  classificationCriteria?: SegmentClassificationCriteria | null;
}

export function buildSegmentClassificationPromptBlock(segment: SegmentForPrompt): string {
  const lines = [`- ${segment.slug} (${segment.label}): ${segment.description || 'No description'}`];
  const criteria = segment.classificationCriteria;
  if (!criteria) return lines.join('\n');

  if (criteria.keySignals?.length) {
    lines.push(`    Key signals: ${criteria.keySignals.join('; ')}`);
  }
  if (criteria.exampleQuotes?.length) {
    lines.push(
      `    Example customer phrases: ${criteria.exampleQuotes.map((q) => `"${q}"`).join('; ')}`,
    );
  }
  if (criteria.distinguishesFrom) {
    lines.push(`    Distinguish from other segments: ${criteria.distinguishesFrom}`);
  }
  return lines.join('\n');
}

export function buildSegmentsClassificationPrompt(segments: SegmentForPrompt[]): string {
  return segments.map(buildSegmentClassificationPromptBlock).join('\n');
}
