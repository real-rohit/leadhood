import { normalizeSubjectKey } from '../task-engine/utils/subjects.util.js';

/** At most this many items are moved by one message. */
export const MAX_ITEMS_PER_MESSAGE = 5;

/**
 * Words in a message that may be an item number: anything with a digit ("12", "ORD-12",
 * "PI/24/7"), plus what the chain's own pattern finds. Normalised like item numbers are.
 */
export function candidateRefs(
  text: string,
  patterns: (string | null | undefined)[] = [],
): string[] {
  const out = new Set<string>();
  const add = (v: string) => {
    const key = normalizeSubjectKey(
      v.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''),
    );
    if (key && /\d/.test(key)) out.add(key);
  };
  for (const word of String(text || '').split(/[\s,;:()[\]{}"'!?]+/))
    if (word) add(word);
  for (const p of patterns) {
    if (!p) continue;
    let re: RegExp;
    try {
      re = new RegExp(p, 'giu');
    } catch {
      continue; // a broken owner pattern never stops word matching
    }
    for (const m of String(text || '').matchAll(re)) add(m[1] ?? m[0]);
  }
  return [...out];
}

export type MatchableItem = {
  id: string;
  templateId: string;
  subjectKey: string | null;
  /** The start submission's answers (for the chain's other key fields). */
  startPayload: Record<string, unknown> | null;
};

/** Open items named by the message: exact match on the item number or one of the chain's other key fields. */
export function matchItems<T extends MatchableItem>(
  refs: string[],
  items: T[],
  altKeyFieldsOf: (templateId: string) => string[],
): { item: T; ref: string }[] {
  if (!refs.length) return [];
  const wanted = new Set(refs);
  const out: { item: T; ref: string }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const keys = [
      normalizeSubjectKey(item.subjectKey),
      ...altKeyFieldsOf(item.templateId).map((k) =>
        normalizeSubjectKey(item.startPayload?.[k]),
      ),
    ].filter((k): k is string => !!k);
    const hit = keys.find((k) => wanted.has(k));
    if (hit && !seen.has(item.id)) {
      seen.add(item.id);
      out.push({ item, ref: hit });
    }
  }
  return out.slice(0, MAX_ITEMS_PER_MESSAGE);
}

/** "Atka hai", "stuck", "help …": raise a help slip instead of closing the step. */
export function isHoldText(text: string): boolean {
  return /(^|\s)(help|madad|मदद)(\s|$)|\b(atka|atki|atke|ruka|stuck|blocked|on hold)\b|अटक|रुका/i.test(
    String(text || ''),
  );
}
