const OPT_OUT_TOKENS = new Set(['stop', 'unsubscribe', 'optout']);

/**
 * Normalize a line so "opt out" / "opt-out" collapse to `optout`, punctuation dropped.
 */
function normalizeOptOutLine(line: string): string {
  return line
    .toLowerCase()
    .trim()
    .replace(/opt[-\s]?out/gi, 'optout')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when a single line is only opt-out keyword(s), e.g. `stop`, `stop stop`, `opt out`. */
export function isOptOutOnlyLine(line: string): boolean {
  const n = normalizeOptOutLine(line);
  if (!n) return false;
  if (OPT_OUT_TOKENS.has(n)) return true;
  const words = n.split(' ').filter(Boolean);
  return words.length > 0 && words.every((w) => OPT_OUT_TOKENS.has(w));
}

/** Pause was because the customer opted out / sent STOP — do not reopen a task. */
export function isOptOutPause(reason?: string | null): boolean {
  const r = (reason || '').toLowerCase();
  return r.includes('opted out') || r.includes('cancel_request');
}

/**
 * Customer asked to stop / unsubscribe / opt out.
 *
 * Handles:
 * - exact: `STOP`, `unsubscribe`, `opt out`
 * - repeated on one line: `STOP STOP`
 * - aggregated bubbles: `STOP\nSTOP\nSTOP` (exact-equality used to miss these → false ANGRY escalate)
 *
 * Does NOT match mixed content like `please stop messaging me about prices`.
 */
export function isCustomerOptOutMessage(raw?: string | null): boolean {
  if (typeof raw !== 'string') return false;
  const text = raw.trim();
  if (!text) return false;

  const lines = text
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return false;
  return lines.every(isOptOutOnlyLine);
}
