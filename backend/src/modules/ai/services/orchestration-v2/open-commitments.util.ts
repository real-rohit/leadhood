/**
 * [OPEN COMMITMENTS] — what is already promised, planned or in progress on a lead, so the reply
 * engine (and the brief, the assistant, the follow-up polish) refers to it instead of offering it
 * as new or creating it again: the latest proforma / quote, our team's open tasks, planned
 * follow-ups, and the commitments / objections / decision makers / competitors the summariser
 * already stores in ai_memory but nothing read.
 */

export interface OpenCommitmentsInput {
  openTasks: Array<{
    title: string;
    dueAt?: Date | string | null;
    status: string;
    remarks?: string | null;
    /** When the remark was written (metadata.remarksUpdatedAt) — printed so the model can date it. */
    remarksAt?: Date | string | null;
    assigneeName?: string | null;
  }>;
  followups: Array<{ subject: string; dueAt: Date | string; status: string; type?: string | null }>;
  latestProforma?: {
    number?: string | null;
    status: string;
    grandTotal?: string | number | null;
    currency?: string | null;
    validUntil?: string | null;
    updatedAt?: Date | string | null;
  } | null;
  memory: {
    commitments?: unknown;
    objections?: unknown;
    decision_makers?: unknown;
    competitors?: unknown;
  };
}

export const MAX_COMMITMENTS_BLOCK_CHARS = 800;
export const MAX_COMMITMENT_LINE_CHARS = 200;
const MAX_MEMORY_ITEMS = 4;
const MAX_MEMORY_ITEM_CHARS = 80;

export const OPEN_COMMITMENTS_HEADER =
  '[OPEN COMMITMENTS — already promised, planned or in progress: refer to these, never offer them as new, never create them again. A team task to send photos, rates or the catalog never stops you: share them now via search_products (9b/9c), you may add that the team is also on it. The "Earlier notes" line is background, not open work]';
/** Memory commitments are undated and may be stale: background, never a reason to withhold a rate. */
export const EARLIER_NOTES_LABEL = 'Earlier notes (may be outdated, either side)';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const toDate = (v: Date | string | null | undefined): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function shortDate(v: Date | string | null | undefined, timeZone?: string): string {
  const d = toDate(v);
  if (!d) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(d);
  }
}

function money(amount: string | number | null | undefined, currency?: string | null): string {
  const n = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cur = (currency || 'INR').toUpperCase();
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${cur} ${Math.round(n).toLocaleString('en-IN')}`;
  }
}

const strings = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
        .map((x) => clip(x.trim().replace(/\s+/g, ' '), MAX_MEMORY_ITEM_CHARS))
        .slice(0, MAX_MEMORY_ITEMS)
    : [];

function objectionItems(v: unknown): string[] {
  if (Array.isArray(v)) return strings(v);
  if (v && typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => typeof x === 'string' && x.trim() !== '')
      .map(([k, x]) => clip(`${k} — "${String(x).trim().replace(/\s+/g, ' ')}"`, MAX_MEMORY_ITEM_CHARS))
      .slice(0, MAX_MEMORY_ITEMS);
  }
  return [];
}

/**
 * The reply engine reads "quote" two ways — a product rate (rule 9b: search_products, always) and
 * a proforma / proposal document (rule 9 / 10: never create a second one). Every document line
 * says which it is, and in the reply prompt ends with the rate note so an old PI never blocks a
 * rate ask.
 */
const RATE_NOTE = '; rates still via search_products (9b)';
const TERMINAL_PROFORMA_STATUSES = new Set(['rejected', 'expired', 'cancelled', 'revised']);

function proformaLine(
  p: NonNullable<OpenCommitmentsInput['latestProforma']>,
  timeZone: string | undefined,
  forReply: boolean,
): string {
  const name = p.number ? `Proforma ${p.number}` : 'A proforma';
  const amt = money(p.grandTotal, p.currency);
  const head = `${name} (${amt ? `${amt}, ` : ''}a quotation document)`;
  const tail = forReply ? RATE_NOTE : '';
  const status = String(p.status || '').toLowerCase();
  const on = shortDate(p.updatedAt, timeZone);
  switch (status) {
    case 'draft':
      return `${head} is being prepared by the team — say so; never create another${tail}.`;
    case 'pending_approval':
    case 'approved':
      return `${head} is with the team for approval — never create another${tail}.`;
    case 'sent':
    case 'viewed': {
      const valid = shortDate(p.validUntil, timeZone);
      return `${head} was sent${on ? ` on ${on}` : ''}${valid ? `, valid till ${valid}` : ''} — answer questions on it; changes via the team; never create another${tail}.`;
    }
    case 'accepted':
      return `${head} was accepted${on ? ` on ${on}` : ''} — order in progress; refer to it; never create another${tail}.`;
    default: {
      if (!TERMINAL_PROFORMA_STATUSES.has(status)) return `${head} is ${status} — never create another${tail}.`;
      // History, not open work: no "do not quote" — the customer may well want a fresh rate.
      const when = status === 'expired' ? shortDate(p.validUntil, timeZone) || on : on;
      return `Earlier ${head.charAt(0).toLowerCase()}${head.slice(1)} ${status}${when ? ` on ${when}` : ''} — not open; mention only if asked${tail}.`;
    }
  }
}

/**
 * Fixed order: proforma → tasks → follow-ups → commitments → objections / decision makers /
 * competitors. Every line ≤ MAX_COMMITMENT_LINE_CHARS; past MAX_COMMITMENTS_BLOCK_CHARS lines are dropped from the END.
 * `withHeader:false` returns only the "- " lines (for the brief / assistant / follow-up background).
 */
export function buildOpenCommitmentsBlock(
  input: OpenCommitmentsInput,
  opts: {
    now?: Date;
    timeZone?: string;
    withHeader?: boolean;
    /** Texts a memory commitment must not duplicate (e.g. the follow-up being polished right now). */
    knownTexts?: string[];
  } = {},
): string {
  const now = opts.now ?? new Date();
  const tz = opts.timeZone;
  const forReply = opts.withHeader !== false;
  const lines: string[] = [];

  if (input.latestProforma) lines.push(proformaLine(input.latestProforma, tz, forReply));

  for (const t of input.openTasks || []) {
    const title = String(t.title || '').trim();
    if (!title) continue;
    const due = toDate(t.dueAt);
    const who = (t.assigneeName || '').trim();
    const parts: string[] = [];
    if (due) parts.push(due.getTime() < now.getTime() ? `overdue since ${shortDate(due, tz)}` : `due ${shortDate(due, tz)}`);
    if (who) parts.push(who);
    const remark = (t.remarks || '').trim().replace(/\s+/g, ' ');
    const remarkOn = remark ? shortDate(t.remarksAt, tz) : '';
    lines.push(
      `Our team's open task${parts.length ? ` (${parts.join(', ')})` : ''}: "${title}"${
        remark ? ` — remark${remarkOn ? ` (${remarkOn})` : ''}: "${remark}"` : ''
      }`,
    );
  }

  for (const f of input.followups || []) {
    const subject = String(f.subject || '').trim();
    if (!subject && String(f.type || '').toLowerCase() !== 'ai_initiated') continue;
    const when = shortDate(f.dueAt, tz);
    const label = String(f.status).toLowerCase() === 'snoozed' ? 'snoozed till' : '';
    const whenPart = when ? ` (${label ? `${label} ` : ''}${when})` : '';
    if (String(f.type || '').toLowerCase() === 'ai_initiated') {
      // Its subject is the summariser's internal next_action ("Share contact number. Reason: …"):
      // never shown — only that an automated nudge is already due.
      lines.push(`An automated check-in message is already scheduled${whenPart} — do not promise another follow-up.`);
      continue;
    }
    lines.push(
      `Follow-up already planned${whenPart}: "${subject}" — do not promise another call or follow-up.`,
    );
  }

  const known = new Set(
    [
      ...(input.openTasks || []).map((t) => t.title),
      ...(input.followups || []).map((f) => f.subject),
      ...(opts.knownTexts || []),
    ]
      .filter((s) => typeof s === 'string' && s.trim() !== '')
      .map((s) => s.toLowerCase().slice(0, 40)),
  );
  const commitments = strings(input.memory?.commitments).filter((c) => {
    const key = c.toLowerCase().slice(0, 40);
    return ![...known].some((k) => k.includes(key) || key.includes(k));
  });
  // ai_memory.commitments carries no dates or fulfilled state, and memories written before the new
  // schema description hold the customer's demands too: background only, never "open work" the
  // reply must honour (rule 10's never-contradict covers proforma / task / follow-up lines only).
  if (commitments.length) lines.push(`${EARLIER_NOTES_LABEL}: ${commitments.join('; ')}`);

  const tail: string[] = [];
  const objections = objectionItems(input.memory?.objections);
  if (objections.length) tail.push(`Objections: ${objections.join('; ')}`);
  const dms = strings(input.memory?.decision_makers);
  if (dms.length) tail.push(`Decision makers: ${dms.join(', ')}`);
  const comps = strings(input.memory?.competitors);
  if (comps.length) tail.push(`Competitors: ${comps.join(', ')}`);
  if (tail.length) lines.push(tail.join(' | '));

  if (!lines.length) return '';

  const rendered = lines.map((l) => `- ${clip(l.replace(/\s+/g, ' ').trim(), MAX_COMMITMENT_LINE_CHARS)}`);
  const header = opts.withHeader === false ? '' : OPEN_COMMITMENTS_HEADER;
  const join = (ls: string[]) => (header ? [header, ...ls] : ls).join('\n');
  let out = join(rendered);
  while (out.length > MAX_COMMITMENTS_BLOCK_CHARS && rendered.length > 1) {
    rendered.pop();
    out = join(rendered);
  }
  return out;
}
