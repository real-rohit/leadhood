import type { LeadNurtureMeta } from '../../../core/database/schema/leads.js';

/** The customer type as the lead list, the lead page and the AI panel show it. */
export interface SegmentView {
  id: string;
  slug: string | null;
  label: string | null;
  description: string | null;
  /** human | ai | import | phone | null (unknown, treated as AI-set). */
  source: string | null;
  confidence: number | null;
  evidence: string | null;
  /** provisional = AI guess below auto-apply; conflict = AI disagrees with a staff label. */
  review: 'provisional' | 'conflict' | null;
  needsReview: boolean;
  aiSuggestion: {
    slug: string;
    segmentId: string;
    label: string | null;
    confidence: number;
    evidence: string | null;
    at: string;
  } | null;
  candidate: { slug: string; confidence: number; at: string; runs: number } | null;
  lastCheckFailedAt: string | null;
  /** A staff-set type whose phone rule the lead's number contradicts (the AI leaves it alone). */
  phoneMismatchAt: string | null;
}

export interface SegmentViewInput {
  id: string | null | undefined;
  slug?: string | null;
  label?: string | null;
  description?: string | null;
  status: string | null | undefined;
  source: string | null | undefined;
  meta: LeadNurtureMeta | null | undefined;
  /** Label of the type the AI suggests in a conflict (resolved by the caller). */
  aiSuggestionLabel?: string | null;
}

export function buildSegmentView(i: SegmentViewInput): SegmentView | null {
  if (!i.id) return null;
  const seg = i.meta && typeof i.meta === 'object' ? (i.meta.segment ?? {}) : {};
  const conflict = seg.conflict && typeof seg.conflict === 'object' ? seg.conflict : null;
  const review: SegmentView['review'] =
    i.status === 'provisional' ? 'provisional' : conflict ? 'conflict' : null;
  return {
    id: i.id,
    slug: i.slug ?? null,
    label: i.label ?? null,
    description: i.description ?? null,
    source: i.source ?? null,
    confidence: typeof seg.confidence === 'number' ? seg.confidence : null,
    evidence: typeof seg.evidence === 'string' ? seg.evidence : null,
    review,
    needsReview: review !== null,
    aiSuggestion: conflict
      ? {
          slug: conflict.aiSlug,
          segmentId: conflict.aiSegmentId,
          label: i.aiSuggestionLabel ?? null,
          confidence: conflict.aiConfidence,
          evidence: conflict.evidence ?? null,
          at: conflict.at,
        }
      : null,
    candidate: seg.candidate && typeof seg.candidate === 'object' ? seg.candidate : null,
    lastCheckFailedAt: seg.lastError?.at ?? null,
    phoneMismatchAt: typeof seg.phoneMismatchAt === 'string' ? seg.phoneMismatchAt : null,
  };
}
