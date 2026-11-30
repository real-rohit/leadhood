/**
 * Automatic signals (package D5), pure parts. These only ever make proposals a person confirms.
 * Generic: everyday "not this / something else" phrases in English and chat Hinglish, no product words.
 */
import { keySimilarity, normaliseText } from './request-key.util.js';

const REJECT = [
  /\bnot (this|these|that|those|it)\b/,
  /\b(something|anything) else\b/,
  /\b(another|other|different) (one|ones|option|options|design|colour|color|type)\b/,
  /\bshow (me )?(some )?(other|more|different)\b/,
  /\bdon ?t (like|want)\b/,
  /\bno+t? (good|nice|matching)\b/,
  /\bnahi+n?\b.*\b(chahiye|pasand|ye|yeh|wo|woh)\b/,
  /\b(ye|yeh|wo|woh) nahi+n?\b/,
  /\b(dusra|doosra|dusri|doosri|alag)\b/,
  /\baur (dikhao|bhejo)\b/,
];

/** The customer turned down what was shown. */
export function looksLikeRejection(text: string): boolean {
  const t = normaliseText(text);
  if (!t || t.length > 300) return false;
  return REJECT.some((r) => r.test(t));
}

/** The same request again soon after (the first answer did not help). */
export function isAskedAgain(keyBefore: string, keyAfter: string): boolean {
  if (!keyBefore || !keyAfter) return false;
  return keySimilarity(keyBefore, keyAfter) >= 0.6;
}

/** Product ids a staff message shared (metadata.productIds), not among the shown ones. */
export function otherProductsSent(
  metadata: unknown,
  shownIds: string[],
): string[] {
  const ids = (metadata as any)?.productIds;
  if (!Array.isArray(ids)) return [];
  const shown = new Set(shownIds);
  return [
    ...new Set(
      ids
        .map(String)
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id) && !shown.has(id)),
    ),
  ];
}

/** A message the AI sent (not a person): senderType ai, or a system-agent / traced reply. */
export function isAiMessage(senderType: string, metadata: unknown): boolean {
  const m = (metadata || {}) as Record<string, unknown>;
  return (
    senderType === 'ai' ||
    (senderType === 'user' &&
      (m.sentBy === 'system_agent' || m.decisionTrace != null))
  );
}
