import {
  historyLineText,
  isTeamSentRow,
  TEAM_REPLY_MARKER,
} from '../utils/history-line.util.js';
import { estimateTokens } from './brain-v3-prompt.util.js';

export interface ConversationRow {
  id: string;
  senderType: string;
  createdAt: Date | string;
  content: string;
  metadata?: unknown;
  isInternal?: boolean | null;
}

export interface BuiltConversation {
  /** Claude messages: user / assistant text turns, first is user, last is user. */
  messages: Array<{
    role: 'user' | 'assistant';
    content: Array<Record<string, any>>;
  }>;
  /** The customer's messages since our last reply, joined. */
  customerBurst: string;
  /** Newest customer message id (the one this turn answers). */
  lastCustomerMessageId: string | null;
  /** Every earlier message we (AI or team) sent, as text. */
  previousOutbound: string[];
  /** The whole chat as plain text (for grounding checks). */
  conversationText: string;
  stats: {
    total: number;
    included: number;
    omitted: number;
    estTokens: number;
    summarized: boolean;
  };
}

const MAX_LINE_CHARS = 4000;

function stamp(at: Date | string, timeZone?: string | null): string {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone || 'UTC',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** One chat row as the line the model reads, or null for rows it must not see. */
export function rowLine(
  m: ConversationRow,
  timeZone?: string | null,
): { role: 'user' | 'assistant'; text: string } | null {
  if (m.isInternal) return null;
  if (
    m.senderType !== 'customer' &&
    m.senderType !== 'user' &&
    m.senderType !== 'ai'
  )
    return null;
  const text = historyLineText(m as any, { maxChars: MAX_LINE_CHARS });
  if (!text) return null;
  const at = stamp(m.createdAt, timeZone);
  if (m.senderType === 'customer')
    return { role: 'user', text: at ? `[${at}] ${text}` : text };
  const team = isTeamSentRow(m);
  return {
    role: 'assistant',
    text: `${team ? `${TEAM_REPLY_MARKER} ` : ''}${text}`,
  };
}

/**
 * The FULL conversation as Claude turns (no 10-message cut). Only when the chat is longer than
 * `maxTokens` are the oldest lines dropped, and then the saved summary of the chat (if any) stands
 * in for them at the top. Same-role lines are merged into one turn; the list always starts and
 * ends with a user turn (a system resume with no new customer line gets a short note), so there is
 * never an assistant prefill.
 */
export function buildConversation(
  rowsOldestFirst: ConversationRow[],
  opts: {
    maxTokens: number;
    timeZone?: string | null;
    olderSummary?: string | null;
    resumeNote?: string | null;
  },
): BuiltConversation {
  const lines: Array<{ role: 'user' | 'assistant'; text: string; id: string }> =
    [];
  for (const r of rowsOldestFirst) {
    const l = rowLine(r, opts.timeZone);
    if (l) lines.push({ ...l, id: r.id });
  }

  // Customer burst = customer lines after our last outbound line.
  let lastOutIdx = -1;
  lines.forEach((l, i) => {
    if (l.role === 'assistant') lastOutIdx = i;
  });
  const burstLines = lines
    .slice(lastOutIdx + 1)
    .filter((l) => l.role === 'user');
  const customerBurst = burstLines
    .map((l) => l.text.replace(/^\[[^\]]+\]\s*/, ''))
    .join('\n');
  const lastCustomer = [...lines].reverse().find((l) => l.role === 'user');
  const previousOutbound = lines
    .filter((l) => l.role === 'assistant')
    .map((l) => l.text.replace(`${TEAM_REPLY_MARKER} `, ''));
  const conversationText = lines
    .map((l) => `${l.role === 'user' ? 'Customer' : 'Us'}: ${l.text}`)
    .join('\n');

  // Budget: keep the newest lines that fit.
  let budget = Math.max(1000, opts.maxTokens);
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const cost = estimateTokens(lines[i].text) + 4;
    if (cost > budget && start < lines.length) break;
    budget -= cost;
    start = i;
  }
  const kept = lines.slice(start);
  const omitted = start;

  const turns: BuiltConversation['messages'] = [];
  const push = (role: 'user' | 'assistant', text: string) => {
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push({ type: 'text', text });
    else turns.push({ role, content: [{ type: 'text', text }] });
  };
  if (omitted > 0) {
    const summary = (opts.olderSummary || '').trim();
    push(
      'user',
      `[Earlier part of this chat: ${omitted} older message(s) not shown${summary ? `. Summary of the chat so far: ${summary}` : ''}]`,
    );
  }
  for (const l of kept) push(l.role, l.text);
  if (!turns.length || turns[0].role !== 'user') {
    turns.unshift({
      role: 'user',
      content: [{ type: 'text', text: '[Start of the chat]' }],
    });
  }
  if (turns[turns.length - 1].role !== 'user') {
    push(
      'user',
      `[No new customer message. ${opts.resumeNote || 'Continue the chat only if there is something useful to say; otherwise call send_reply with no messages.'}]`,
    );
  }

  return {
    messages: turns,
    customerBurst,
    lastCustomerMessageId: lastCustomer?.id ?? null,
    previousOutbound,
    conversationText,
    stats: {
      total: lines.length,
      included: kept.length,
      omitted,
      estTokens: kept.reduce((n, l) => n + estimateTokens(l.text) + 4, 0),
      summarized: omitted > 0,
    },
  };
}
