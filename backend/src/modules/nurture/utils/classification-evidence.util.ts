/**
 * Evidence gate: the classifier must quote a real customer line. A quote that is not in the chat
 * (paraphrase, invention) caps the confidence below the provisional threshold, so the guess can only
 * become a candidate, never a type on the lead. Phone matches are never gated (the caller skips).
 */

/** NFKC, lowercase, punctuation / emoji / quotes stripped, whitespace collapsed. */
export function normalizeForQuoteMatch(s: string): string {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\p{Extended_Pictographic}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MIN_EVIDENCE_CHARS = 6;
const WINDOW_CHARS = 200;

/**
 * True when the normalized evidence is a substring of the normalized haystack, or when every
 * 4+-character word of it appears in order within a 200-character window (a dropped comma / emoji
 * between words is fine; a paraphrase is not).
 */
export function evidenceQuoteFound(evidence: string | null | undefined, haystack: string): boolean {
  const needle = normalizeForQuoteMatch(evidence ?? '');
  if (needle.length < MIN_EVIDENCE_CHARS) return false;
  const hay = normalizeForQuoteMatch(haystack ?? '');
  if (!hay) return false;
  if (hay.includes(needle)) return true;
  const words = needle.split(' ').filter((w) => w.length >= 4);
  if (words.length < 2) return false;
  // Every start position of the first word; walk the rest in order within the window.
  let from = 0;
  for (;;) {
    const start = hay.indexOf(words[0], from);
    if (start < 0) return false;
    let pos = start + words[0].length;
    let ok = true;
    for (let i = 1; i < words.length; i++) {
      const next = hay.indexOf(words[i], pos);
      if (next < 0 || next - start > WINDOW_CHARS) {
        ok = false;
        break;
      }
      pos = next + words[i].length;
    }
    if (ok) return true;
    from = start + 1;
  }
}

export function applyEvidenceGate(p: {
  confidence: number;
  evidence: string | null;
  haystack: string;
  provisionalThreshold: number;
  requireEvidence: boolean;
}): { confidence: number; evidenceFound: boolean } {
  const evidenceFound = evidenceQuoteFound(p.evidence, p.haystack);
  if (evidenceFound || !p.requireEvidence) return { confidence: p.confidence, evidenceFound };
  const capped = Math.round((p.provisionalThreshold - 0.01) * 100) / 100;
  return { confidence: Math.min(p.confidence, capped), evidenceFound: false };
}
