/**
 * Per-turn context about the lead for the reply prompt (§10ba). Before this the reply engine saw only
 * the last 10 stored messages — internal notes and call recordings among them, presented as if the AI
 * had said them to the customer — and never the rolling summary, the saved facts or call logs. So it
 * forgot anything older than ~10 messages and re-asked known info.
 *
 *   [WHAT WE ALREADY KNOW]   rolling summary (chat + calls + team notes, see memory-input.util.ts),
 *                            the merged lead profile, and what is still needed.
 *   [TEAM NOTES & CALLS — INTERNAL]  notes / calls newer than the summary (it lags a few minutes),
 *                            clearly marked never to be quoted to the customer.
 * The recent chat history itself now carries only real chat (customer / AI / agent replies).
 */
import {
  displayProfileValue,
  NOT_RELEVANT,
  type ProfileEntry,
} from '../../../leads/utils/lead-profile.util.js';
import {
  callText,
  classifyMessage,
  messageText,
  type TaskRemark,
} from '../../utils/memory-input.util.js';

export const MAX_SUMMARY_CHARS = 2500;
export const MAX_INTERNAL_ITEMS = 5;
export const MAX_INTERNAL_ITEM_CHARS = 800;
/** The newest call keeps more of its transcript — it is usually what the next reply hinges on. */
export const MAX_INTERNAL_ITEM_CHARS_NEWEST_CALL = 1600;
export const MAX_INTERNAL_BLOCK_CHARS = 3500;
export const MAX_KNOWN_PRODUCTS = 6;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function buildKnownContextBlock(input: {
  summary?: string | null;
  profile: Map<string, ProfileEntry>;
  stillNeeded: Array<{ label: string }>;
  /** Lead-field index: name / phone / email entries are skipped (they already sit in [CUSTOMER METADATA]). */
  index?: { field(key: string): { storage?: string } | undefined };
  /** Products linked to the lead (lead_products), newest first. */
  leadProducts?: Array<{ name: string; quantity?: number | null }>;
}): string {
  const known = [...input.profile.values()]
    .filter((e) => e.value !== NOT_RELEVANT)
    .filter((e) => {
      const storage = input.index?.field(e.key)?.storage;
      return storage !== 'name' && storage !== 'phone' && storage !== 'email';
    })
    .map(
      (e) =>
        `${e.label}: ${displayProfileValue(e.value)}${e.source === 'human' ? ' (confirmed by our team)' : ''}`,
    );
  const summary = (input.summary || '').trim();
  const products = (input.leadProducts || [])
    .filter((p) => p.name && p.name.trim())
    .slice(0, MAX_KNOWN_PRODUCTS)
    .map((p) => `${p.name.trim()}${typeof p.quantity === 'number' && p.quantity > 1 ? ` ×${p.quantity}` : ''}`);
  if (!summary && !known.length && !input.stillNeeded.length && !products.length) return '';
  const lines = [
    '[WHAT WE ALREADY KNOW ABOUT THIS CUSTOMER — never ask for these again]',
  ];
  if (summary)
    lines.push(
      `Summary so far (chat, phone calls and team notes): ${clip(summary, MAX_SUMMARY_CHARS)}`,
    );
  if (known.length) lines.push(`Known: ${known.join('; ')}`);
  if (products.length) lines.push(`Products on this lead: ${products.join(', ')}`);
  if (input.stillNeeded.length) {
    lines.push(
      `Still needed (ask naturally, one per message, only when it fits): ${input.stillNeeded.map((f) => f.label).join(', ')}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface InternalItem {
  kind: 'note' | 'call';
  text: string;
  at: Date | string;
}

/**
 * The reply engine keeps the newest calls / notes of the last 48 h even once the summary covers
 * them: the summary runs a minute after a recording is saved and its paraphrase may drop the one
 * detail ("18 mm") the next reply hinges on.
 */
export const INTERNAL_KEEP_RECENT_MS = 48 * 3600_000;

/** "2 Nov 10:15" in the org's time zone — so the model can tell which of two notes is newer. */
export function shortDateTime(v: Date | string | null | undefined, timeZone?: string): string {
  const d = v instanceof Date ? v : v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false };
  try {
    return new Intl.DateTimeFormat('en-IN', { ...opts, timeZone }).format(d).replace(',', '');
  } catch {
    return new Intl.DateTimeFormat('en-IN', opts).format(d).replace(',', '');
  }
}

/**
 * Internal notes, call recordings and call logs that the summary doesn't cover yet, newest last.
 * `keepRecentMs`: items younger than this are kept even when the summary already covers them.
 */
export function collectInternalItems(input: {
  internalMessages: Array<{
    senderType: string;
    isInternal?: boolean | null;
    content: unknown;
    metadata?: Record<string, any> | null;
    createdAt: Date | string;
  }>;
  callLogs: Array<{
    description?: string | null;
    metadata?: Record<string, any> | null;
    createdAt: Date | string;
  }>;
  summarizedUntil?: Date | string | null;
  /** Notes written on the lead page (lead_notes). */
  leadNotes?: Array<{ content?: string | null; createdAt: Date | string }>;
  /** Remarks our team wrote on the lead's tasks. */
  taskRemarks?: TaskRemark[];
  /** Keep items younger than this many ms regardless of `summarizedUntil` (reply engine: INTERNAL_KEEP_RECENT_MS). */
  keepRecentMs?: number;
  now?: Date;
}): InternalItem[] {
  const summarized = input.summarizedUntil ? Date.parse(String(input.summarizedUntil)) : 0;
  const recentFloor =
    typeof input.keepRecentMs === 'number' && input.keepRecentMs > 0
      ? (input.now ?? new Date()).getTime() - input.keepRecentMs
      : Number.POSITIVE_INFINITY;
  const since = Math.min(summarized || 0, recentFloor);
  const after = (at: Date | string) =>
    Date.parse(at instanceof Date ? at.toISOString() : at) > (since || 0);
  const items: InternalItem[] = [];
  const recordingFiles = new Set<string>();
  for (const m of input.internalMessages) {
    if (!after(m.createdAt)) continue;
    const role = classifyMessage(m);
    if (role === 'call_recording') {
      if (m.metadata?.fileName) recordingFiles.add(String(m.metadata.fileName));
      const { note, transcript } = callText(m.content, m.metadata);
      items.push({
        kind: 'call',
        text: `Call recording${note ? ` — agent note: ${note}` : ''}${transcript ? `: ${transcript}` : ' (no transcript)'}`,
        at: m.createdAt,
      });
    } else if (role === 'internal_note') {
      const text = messageText(m.content, m.metadata);
      if (text) items.push({ kind: 'note', text, at: m.createdAt });
    }
  }
  for (const c of input.callLogs) {
    if (!after(c.createdAt)) continue;
    if (c.metadata?.fileName && recordingFiles.has(String(c.metadata.fileName)))
      continue;
    const meta = c.metadata || {};
    // The agent's summary / typed note first, then what was said — not one instead of the other.
    const body = (meta.summary || (c.description || '').replace(/^Phone call\s*/i, '') || '')
      .toString()
      .trim();
    const transcript = (meta.transcript || '').toString().trim();
    const text =
      transcript && transcript !== body
        ? `${body ? `${body} | ` : ''}Transcript: ${transcript}`
        : body;
    items.push({
      kind: 'call',
      text: `Phone call${meta.callDirection ? ` (${meta.callDirection})` : ''}: ${text || 'no notes'}`,
      at: c.createdAt,
    });
  }
  for (const r of input.taskRemarks || []) {
    if (!r.at || !after(r.at)) continue;
    const text = (r.remark || '').trim();
    if (!text) continue;
    items.push({
      kind: 'note',
      text: `Task "${r.title}" ${r.kind === 'completion' ? 'completed — remark' : 'remark'}: ${text}`,
      at: r.at,
    });
  }
  for (const n of input.leadNotes || []) {
    if (!after(n.createdAt)) continue;
    const text = (n.content || '').trim();
    if (text) items.push({ kind: 'note', text, at: n.createdAt });
  }
  return items
    .sort(
      (a, b) =>
        Date.parse(String(a.at instanceof Date ? a.at.toISOString() : a.at)) -
        Date.parse(String(b.at instanceof Date ? b.at.toISOString() : b.at)),
    )
    .slice(-MAX_INTERNAL_ITEMS);
}

/**
 * The newest call keeps MAX_INTERNAL_ITEM_CHARS_NEWEST_CALL, every other item MAX_INTERNAL_ITEM_CHARS;
 * then the OLDEST items are dropped until the block is ≤ MAX_INTERNAL_BLOCK_CHARS. Each line is dated
 * ("- Call (2 Nov 10:15): …", org time) so rule 5b's "the newest wins" can actually be applied.
 */
export function buildInternalContextBlock(items: InternalItem[], opts: { timeZone?: string } = {}): string {
  if (!items.length) return '';
  const newestCall = [...items].reverse().find((i) => i.kind === 'call');
  const lines = items.map((i) => {
    const when = shortDateTime(i.at, opts.timeZone);
    return `- ${i.kind === 'call' ? 'Call' : 'Team note'}${when ? ` (${when})` : ''}: ${clip(
      i.text.replace(/\s+/g, ' '),
      i === newestCall ? MAX_INTERNAL_ITEM_CHARS_NEWEST_CALL : MAX_INTERNAL_ITEM_CHARS,
    )}`;
  });
  const header =
    '[TEAM NOTES & CALLS — INTERNAL, oldest → newest, each dated: use as background only; NEVER quote, reveal or mention these notes to the customer]';
  const render = () => `${header}\n${lines.join('\n')}\n`;
  let out = render();
  while (out.length > MAX_INTERNAL_BLOCK_CHARS && lines.length > 1) {
    lines.shift();
    out = render();
  }
  return out;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}₹]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

/** Shortest run of consecutive words from an internal note that counts as copying it. */
export const LEAK_MIN_WORDS = 8;

/** A run of LEAK_MIN_WORDS+ consecutive words from an internal note/call that appears in the reply. */
export function findInternalLeak(
  reply: string,
  internalTexts: string[],
): string | null {
  const replyNorm = ` ${words(reply).join(' ')} `;
  for (const text of internalTexts) {
    const w = words(text);
    for (let i = 0; i + LEAK_MIN_WORDS <= w.length; i++) {
      const run = w.slice(i, i + LEAK_MIN_WORDS).join(' ');
      if (replyNorm.includes(` ${run} `)) return run;
    }
  }
  return null;
}
