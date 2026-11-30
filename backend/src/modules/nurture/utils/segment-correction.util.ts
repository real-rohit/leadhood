import { mistakeClusterKey, type AiMistakeInput } from '../../ai/utils/ai-mistakes.util.js';
import { isLowSignalCustomerMessage } from '../../tasks/utils/paused-reply-gate.util.js';

/**
 * Staff corrected a customer type the AI had set (or rejected one): the ai_mistakes row the
 * classifier learns from (few-shot corrections) and the replay picks up. Pure builder.
 */
export interface SegmentCorrectionInput {
  organizationId: string;
  leadId: string;
  conversationId: string | null;
  prevSlug: string | null;
  prevLabel: string | null;
  nextSlug: string | null;
  nextLabel: string | null;
  nextSegmentId: string | null;
  aiConfidence: number | null | undefined;
  aiEvidence: string | null | undefined;
  provider: string | null | undefined;
  model: string | null | undefined;
  /** Newest last — the last ~10 customer lines. */
  customerMessages: string[];
  now: Date;
}

/** Shortest customer line worth teaching the model from. */
export const MIN_EXCERPT_LINE = 25;
export const CORRECTION_MESSAGE_WINDOW = 10;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const yyyymmdd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
/** "label:Type: Vendor" / "phone country code" are system markers, not customer words. */
const isQuote = (s: string | null | undefined) =>
  !!s && !/^label:/i.test(s) && s !== 'phone country code' && oneLine(s).length >= MIN_EXCERPT_LINE;

/**
 * The lines the model is shown as "Customer said" for this correction: the AI's own stored evidence
 * quote when it is a real customer line, else the 1–2 longest substantive customer lines of the
 * last 10 (≥ 25 chars, not a greeting / thanks / media placeholder). Empty when nothing qualifies —
 * the correction is still logged, the classifier just does not quote it.
 */
export function pickCorrectionExcerpt(customerMessages: string[], aiEvidence?: string | null): string {
  const lines = (customerMessages ?? [])
    .slice(-CORRECTION_MESSAGE_WINDOW)
    .map(oneLine)
    .filter((m) => m.length >= MIN_EXCERPT_LINE && !isLowSignalCustomerMessage(m));
  if (isQuote(aiEvidence)) {
    const quote = oneLine(aiEvidence);
    const other = lines.filter((l) => l !== quote && !l.includes(quote)).sort((a, b) => b.length - a.length)[0];
    return [clip(quote, 300), ...(other ? [clip(other, 300)] : [])].join(' | ');
  }
  return lines
    .sort((a, b) => b.length - a.length)
    .slice(0, 2)
    .map((m) => clip(m, 300))
    .join(' | ');
}

export function buildSegmentCorrection(input: SegmentCorrectionInput): AiMistakeInput {
  const msgs = (input.customerMessages ?? []).map(oneLine).filter(Boolean);
  const evidence = msgs.slice(-3).map((m) => clip(m, 200)).join(' | ') || null;
  const excerpt = pickCorrectionExcerpt(input.customerMessages ?? [], input.aiEvidence);
  const prev = input.prevSlug ?? 'none';
  const next = input.nextSlug ?? 'none';
  const confidence = Number.isFinite(Number(input.aiConfidence)) ? Number(input.aiConfidence) : 0;
  return {
    organizationId: input.organizationId,
    conversationId: input.conversationId ?? null,
    kind: 'segment',
    source: 'segment_correction',
    clusterKey: mistakeClusterKey('segment', `${prev}->${next}`),
    description: `Customer type corrected by staff: AI had ${input.prevLabel ?? 'none'} (${confidence.toFixed(2)}), staff set ${input.nextLabel ?? 'none'}`,
    evidence,
    dedupeKey: `segment:${input.leadId}:${input.nextSegmentId ?? 'none'}:${yyyymmdd(input.now)}`,
    status: 'open',
    metadata: {
      leadId: input.leadId,
      aiSlug: input.prevSlug ?? null,
      humanSlug: input.nextSlug ?? 'none',
      aiConfidence: confidence,
      aiEvidence: input.aiEvidence ?? null,
      excerpt,
      provider: input.provider ?? null,
      model: input.model ?? null,
    },
  };
}
