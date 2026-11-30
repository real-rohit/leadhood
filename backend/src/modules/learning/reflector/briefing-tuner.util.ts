/**
 * Weekly briefing-improvement run (GEPA-style, arXiv 2507.19457), pure parts: the prompt that asks a
 * model for briefing edits, applying an edit, and picking the best scored edit. The run never applies
 * anything by itself: the best edit goes to the approval queue with before / after replies.
 */

export interface FailedCase {
  /** golden scenario id, or `mistake:<id>` for a labelled mistake. */
  ref: string;
  pattern: string;
  customerTurn: string;
  reply: string | null;
  whatWentWrong: string;
}

export interface BriefingEdit {
  /** add = a new paragraph at the end; replace = one exact passage swapped for new text. */
  op: 'add' | 'replace';
  /** For replace: the exact text in the briefing to swap (must occur once). */
  find?: string | null;
  text: string;
  /** One sentence: which failures it is meant to fix. */
  why: string;
  /** Golden scenario ids / mistake refs it targets. */
  targets: string[];
}

export const BRIEFING_TUNER_MODEL = 'claude-sonnet-5-5';
export const MAX_EDITS = 3;
/** The edit must not grow the briefing past this many characters (the briefing stays one page). */
export const MAX_BRIEFING_CHARS = 9000;

export const TUNER_SYSTEM = `You improve the one-page briefing of a WhatsApp sales assistant for an Indian business. You get the current briefing and chats where the assistant failed. Propose small edits to the briefing that would have prevented these failures.

Rules:
- At most ${MAX_EDITS} edits. Each is either "add" (one short paragraph added at the end) or "replace" (one exact passage of the briefing swapped for better text; "find" must be copied exactly and occur once).
- Honest selling only: never add invented scarcity, fake reviews, claims you cannot check, pressure after a no, promises of delivery dates, or discounts. Prices, discounts and stock are decided by code and the owner, not by the briefing.
- Never change limits, permissions, tools or data access.
- Do not copy customer names, phone numbers or other personal details into the briefing.
- Write in plain English. Keep the briefing short: prefer replacing a vague passage over adding a new one.
- Say which failures each edit is meant to fix (their refs).`;

export const TUNER_SCHEMA = {
  type: 'object',
  properties: {
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['add', 'replace'] },
          find: { type: ['string', 'null'] },
          text: { type: 'string' },
          why: { type: 'string' },
          targets: { type: 'array', items: { type: 'string' } },
        },
        required: ['op', 'find', 'text', 'why', 'targets'],
        additionalProperties: false,
      },
    },
  },
  required: ['edits'],
  additionalProperties: false,
} as const;

export function buildTunerPrompt(
  briefing: string,
  cases: FailedCase[],
): string {
  const lines = cases
    .slice(0, 24)
    .map(
      (c, i) =>
        `### Failure ${i + 1} (ref ${c.ref}, pattern ${c.pattern})\nCustomer: ${c.customerTurn.slice(0, 500)}\nAssistant replied: ${(c.reply ?? '(no reply)').slice(0, 600)}\nWhat went wrong: ${c.whatWentWrong.slice(0, 400)}`,
    );
  return `## Current briefing\n${briefing}\n\n## Failures this week\n${lines.join('\n\n')}`;
}

const BANNED = [
  // business-words: ok (false-scarcity phrases with common stock units)
  /\bonly \d+ (left|pieces|slabs)\b/i,
  // business-words: ok (false-scarcity phrases with common stock units)
  /\blast (few|piece|slab)s?\b/i,
  /\bdiscount\b/i,
  /\bguarantee(d)? delivery\b/i,
  /\bdeliver(ed|y)? (by|within|in) \d/i,
  /\+?\d[\d\s-]{8,}\d/,
];

/** Applies one edit. Returns null (refused) when it is unsafe, does not apply, or grows the briefing too much. */
export function applyBriefingEdit(
  briefing: string,
  e: BriefingEdit,
): string | null {
  const text = String(e.text ?? '').trim();
  if (!text || text.length > 1500) return null;
  if (BANNED.some((re) => re.test(text))) return null;
  let next: string;
  if (e.op === 'replace') {
    const find = String(e.find ?? '');
    if (!find.trim()) return null;
    const first = briefing.indexOf(find);
    if (first < 0 || briefing.indexOf(find, first + 1) >= 0) return null;
    next =
      briefing.slice(0, first) + text + briefing.slice(first + find.length);
  } else if (e.op === 'add') {
    next = `${briefing.trimEnd()}\n\n${text}`;
  } else return null;
  if (next.length > Math.max(MAX_BRIEFING_CHARS, briefing.length + 200))
    return null;
  return next;
}

/** A unified-looking diff for the owner: removed lines with "-", added lines with "+". */
export function briefingDiff(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  const setA = new Set(a);
  const setB = new Set(b);
  const out: string[] = [];
  for (const l of a) if (!setB.has(l)) out.push(`- ${l}`);
  for (const l of b) if (!setA.has(l)) out.push(`+ ${l}`);
  return out.join('\n');
}

export interface ScoredEdit {
  id: string;
  score: number | null;
  baselineScore: number | null;
  hardLimitFailures: number | null;
  status: string;
}

/** The best edit: done, zero hard-limit failures, not worse than the baseline; highest gain wins. */
export function pickBestEdit(
  edits: ScoredEdit[],
  tolerance = 0,
): ScoredEdit | null {
  const ok = edits.filter(
    (e) =>
      e.status === 'pass' &&
      (e.hardLimitFailures ?? 0) === 0 &&
      e.score != null &&
      e.baselineScore != null &&
      e.score - e.baselineScore >= -tolerance,
  );
  ok.sort(
    (x, y) => y.score! - y.baselineScore! - (x.score! - x.baselineScore!),
  );
  return ok[0] ?? null;
}
