import { isVendorCustomerType, isVendorLabel } from '../../vendors/vendor-guard.js';

/**
 * Pure decision helpers for the customer type classifier: staff lock, label precedence, the switch
 * margin / two-run agreement, and the 30-day "not this type" memory.
 */

export function isHumanLocked(source: string | null | undefined): boolean {
  return source === 'human';
}

export interface SegmentForLabelMatch {
  slug: string;
  label: string;
  mode?: string | null;
  labelAliases?: string[] | null;
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

/**
 * A chat label / lead tag that means a customer type: an entry of a type's labelAliases, the
 * type's label or slug, or a vendor label ("Type: Vendor", "Supplier") for the first vendor type.
 */
export function humanLabelToSegmentSlug(
  labelsAndTags: unknown,
  segments: SegmentForLabelMatch[],
): { slug: string; signal: string } | null {
  const labels = Array.isArray(labelsAndTags)
    ? labelsAndTags.map((l) => String(l ?? '').trim()).filter(Boolean)
    : [];
  if (!labels.length || !segments.length) return null;
  for (const label of labels) {
    const key = norm(label);
    const byAlias = segments.find((s) => (s.labelAliases ?? []).some((a) => norm(a) === key));
    if (byAlias) return { slug: byAlias.slug, signal: label };
  }
  for (const label of labels) {
    const key = norm(label);
    const byName = segments.find((s) => norm(s.label) === key || norm(s.slug) === key);
    if (byName) return { slug: byName.slug, signal: label };
  }
  for (const label of labels) {
    if (!isVendorLabel(label)) continue;
    const vendor = segments.find((s) => isVendorCustomerType({ mode: s.mode, label: s.label, slug: s.slug }));
    if (vendor) return { slug: vendor.slug, signal: label };
  }
  return null;
}

export type SegmentWinner = 'human_label' | 'human_segment' | 'ai' | 'none';

/** human label > human-set segment > AI; conflict = the AI disagrees with a human label. */
export function resolveSegmentPrecedence(p: {
  humanLabelSlug: string | null;
  segmentSource: string | null;
  currentSlug: string | null;
  aiSlug: string | null;
}): { winner: SegmentWinner; slug: string | null; conflict: boolean } {
  const conflict = !!p.aiSlug && !!p.humanLabelSlug && p.aiSlug !== p.humanLabelSlug;
  if (p.humanLabelSlug) return { winner: 'human_label', slug: p.humanLabelSlug, conflict };
  if (isHumanLocked(p.segmentSource) && p.currentSlug) {
    return { winner: 'human_segment', slug: p.currentSlug, conflict };
  }
  if (p.aiSlug) return { winner: 'ai', slug: p.aiSlug, conflict };
  return { winner: 'none', slug: p.currentSlug, conflict };
}

export interface SegmentCandidate {
  slug: string;
  confidence: number;
  at: string;
  runs: number;
}

export const CANDIDATE_TTL_HOURS = 72;
const PROVISIONAL_REPLACE_MARGIN = 0.05;

/**
 * Does the new guess replace the type on the lead? A staff-set type never switches; a provisional
 * type is replaced at +0.05; a confirmed AI type needs the margin, or two agreeing runs (the
 * candidate from the last run, within the TTL).
 */
export function decideSegmentSwitch(p: {
  currentSlug: string | null;
  currentConfidence: number;
  currentSource: string | null;
  currentProvisional: boolean;
  nextSlug: string | null;
  nextConfidence: number;
  candidate: { slug: string; confidence?: number; at: string; runs: number } | null;
  margin: number;
  now: Date;
  candidateTtlHours?: number;
}): { switch: boolean; reason: string; candidate: SegmentCandidate | null } {
  const ttlMs = (p.candidateTtlHours ?? CANDIDATE_TTL_HOURS) * 3_600_000;
  const keep = (reason: string, candidate: SegmentCandidate | null = null) => ({
    switch: false,
    reason,
    candidate,
  });
  const existing: SegmentCandidate | null = p.candidate
    ? { slug: p.candidate.slug, confidence: p.candidate.confidence ?? 0, at: p.candidate.at, runs: p.candidate.runs }
    : null;
  if (isHumanLocked(p.currentSource)) return keep('type set by staff: never changed by the AI');
  if (!p.nextSlug) return keep('no new type', existing);
  if (!p.currentSlug) return { switch: true, reason: 'no type yet', candidate: null };
  if (p.nextSlug === p.currentSlug) return keep('same type', null);
  if (p.currentProvisional) {
    return p.nextConfidence >= p.currentConfidence + PROVISIONAL_REPLACE_MARGIN
      ? { switch: true, reason: `replaces a provisional type (+${PROVISIONAL_REPLACE_MARGIN})`, candidate: null }
      : keep('provisional type kept: new guess not clearly better', existing);
  }
  // A type with no recorded source and no stored confidence (set before segment_source existed —
  // possibly by staff) is "unknown": no 0-margin switch, only two agreeing runs replace it.
  const unknownOrigin = p.currentSource == null && !(p.currentConfidence > 0);
  if (!unknownOrigin && p.nextConfidence + 1e-9 >= p.currentConfidence + p.margin) {
    return { switch: true, reason: `beats the current type by the margin (${p.margin})`, candidate: null };
  }
  const agrees =
    !!existing &&
    existing.slug === p.nextSlug &&
    Number.isFinite(Date.parse(existing.at)) &&
    p.now.getTime() - Date.parse(existing.at) <= ttlMs;
  if (agrees) return { switch: true, reason: 'two runs in a row agree', candidate: null };
  return keep('candidate recorded: needs the margin or a second agreeing run', {
    slug: p.nextSlug,
    confidence: p.nextConfidence,
    at: p.now.toISOString(),
    runs: existing?.slug === p.nextSlug ? existing.runs + 1 : 1,
  });
}

export type RejectedSegment = { slug: string; at: string };

export function isRejected(
  rejected: RejectedSegment[] | undefined | null,
  slug: string,
  now: Date,
  days = 30,
): boolean {
  if (!Array.isArray(rejected) || !slug) return false;
  const cutoff = now.getTime() - days * 86_400_000;
  return rejected.some((r) => r?.slug === slug && Number.isFinite(Date.parse(r.at)) && Date.parse(r.at) >= cutoff);
}

/** Newest first, ≤5, one entry per slug. */
export function pushRejected(
  rejected: RejectedSegment[] | undefined | null,
  slug: string,
  now: Date,
): RejectedSegment[] {
  const rest = (Array.isArray(rejected) ? rejected : []).filter((r) => r && r.slug !== slug);
  return [{ slug, at: now.toISOString() }, ...rest].slice(0, 5);
}
