/**
 * Group bot: a form's "lookup" question (e.g. Block Number, picked from the Blocks form). People write
 * the number ("JSR-10/2514"); the saved form needs the picked entry's id. These helpers match the
 * written text to the referenced form's entries.
 */

/**
 * A form's questions with the follow-up questions that sit under an answer (a select's own
 * `fields`, shown by their showIf) brought up next to it. Their answers are saved at the top level of
 * the payload like any other; repeating groups and sub-forms keep their own rows.
 */
export function withFollowUps<T extends { type: string; key: string; fields?: T[] }>(fields: T[]): T[] {
  const out: T[] = [];
  for (const f of fields || []) {
    if (!f) continue;
    out.push(f);
    if (f.type !== 'group' && f.type !== 'subform' && Array.isArray(f.fields) && f.fields.length) {
      out.push(...withFollowUps(f.fields.filter((c) => c && c.key)));
    }
  }
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSubmissionId(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v.trim());
}

/** "JSR - 10/2514 " → "JSR-10/2514": upper case, no spaces. */
export function normLookupText(v: unknown): string {
  return String(v ?? '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .trim();
}

export type LookupCandidate = { id: string; text: string };

/**
 * Entries whose value matches what was written. Exact match wins; else a value the writing ends with
 * after a prefix ("JSR-10/2514" holds "10/2514"); else values that only add a suffix to the writing
 * ("10/2523" → "10/2523-A", "10/2523-B"; several = ambiguous, the caller asks).
 */
export function matchLookup(written: unknown, candidates: LookupCandidate[]): LookupCandidate[] {
  const w = normLookupText(written);
  if (!w) return [];
  const rows = candidates
    .map((c) => ({ c, n: normLookupText(c.text) }))
    .filter((r) => r.n);
  const exact = rows.filter((r) => r.n === w);
  if (exact.length) return exact.map((r) => r.c);
  const prefixed = rows.filter((r) => r.n.length >= 4 && w.endsWith(r.n) && /[^0-9]/.test(w.charAt(w.length - r.n.length - 1) || '-'));
  if (prefixed.length) {
    const longest = Math.max(...prefixed.map((r) => r.n.length));
    return prefixed.filter((r) => r.n.length === longest).map((r) => r.c);
  }
  // The written number without its prefix ("JSR-10/2523" → "10/2523") may still need a suffix.
  const core = w.replace(/^[A-Z]+[-.]?(?=\d)/, '');
  return rows
    .filter((r) => core.length >= 4 && (r.n.startsWith(`${w}-`) || r.n.startsWith(`${core}-`)))
    .map((r) => r.c);
}
