import { historyLineText, type HistoryRow } from '../../utils/history-line.util.js';

/**
 * [EARLIER IN THIS CHAT] — the chat lines that fall between the rolling summary (ai_memory.summary,
 * refreshed 5–15 min after the last message) and the 10 recent messages the reply engine always
 * sends. Without this a busy chat lost those lines entirely: the summary did not have them yet and
 * the recent window had already scrolled past them.
 */
export const MAX_GAP_LINES = 20;
/** Our own lines are context; a customer's requirement list is the question — it keeps more. */
export const MAX_GAP_LINE_CHARS = 160;
export const MAX_GAP_CUSTOMER_LINE_CHARS = 350;
export const MAX_GAP_BLOCK_CHARS = 1200;

export const GAP_BLOCK_HEADER =
  '[EARLIER IN THIS CHAT — older lines not yet in the summary; context only: do not repeat what was answered, do answer anything still open]';
const TRUNCATED_MARKER = '- … earlier lines not shown';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Rows oldest → newest. Drops the OLDEST lines first until the block fits. */
export function buildUnsummarizedGapBlock(
  rows: Array<HistoryRow & { createdAt: Date | string }>,
  opts: { truncatedAtStart?: boolean } = {},
): string {
  const lines = rows
    .map((r) => {
      const text = historyLineText(r);
      const customer = r.senderType === 'customer';
      return text ? `${customer ? 'C' : 'A'}: ${clip(text, customer ? MAX_GAP_CUSTOMER_LINE_CHARS : MAX_GAP_LINE_CHARS)}` : '';
    })
    .filter(Boolean);
  if (!lines.length) return '';
  let dropped = false;
  const total = (ls: string[]) => ls.reduce((n, l) => n + l.length + 1, 0);
  while (lines.length > 1 && (lines.length > MAX_GAP_LINES || total(lines) > MAX_GAP_BLOCK_CHARS)) {
    lines.shift();
    dropped = true;
  }
  const body = opts.truncatedAtStart || dropped ? [TRUNCATED_MARKER, ...lines] : lines;
  return `${GAP_BLOCK_HEADER}\n${body.join('\n')}`;
}
