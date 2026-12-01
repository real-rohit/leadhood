/**
 * Chat brain v3 (P6): split one exported real chat (scripts/ai-eval/export-replay-chats.sh) into what
 * v3 may read (the chat up to the customer's turn) and what was really sent (today's reply).
 */
import { historyLineText, isTeamSentRow } from '../utils/history-line.util.js';

/** What a person reads for one stored line (JSON template / media rows made readable). */
export const lineText = (m: {
  senderType: string;
  content: string;
  metadata?: unknown;
}) => historyLineText(m as any, { keepUrls: true, maxChars: 1500 });

export interface ExportedChat {
  conversationId: string;
  replyId: string;
  replyAt?: string;
  lead?: Record<string, any> | null;
  messages: Array<{
    id: string;
    senderType: string;
    content: string;
    createdAt: string;
    metadata?: Record<string, any> | null;
  }>;
}

export interface ReplayChat {
  conversationId: string;
  customerMessageId: string;
  turnAt: Date;
  /** Chat rows up to and including the customer's burst (oldest first). */
  rows: Array<{
    id: string;
    senderType: string;
    content: string;
    metadata: Record<string, any>;
    isInternal: boolean;
    createdAt: Date;
  }>;
  customerText: string;
  context: Array<{ role: string; text: string }>;
  /** Today's reply: the AI messages sent right after the burst, before the next customer line. */
  oldReply: string;
  previousOutbound: string[];
  hadPhoto: boolean;
  lead: Record<string, any> | null;
}

const roleOf = (m: { senderType: string; metadata?: unknown }) =>
  m.senderType === 'customer' ? 'customer' : isTeamSentRow(m) ? 'staff' : 'ai';

/** Pure. null when the chat has no customer burst before the reply or the reply was by a person. */
export function splitReplayChat(c: ExportedChat): ReplayChat | null {
  const msgs = (c?.messages ?? [])
    .filter((m) => m && m.senderType !== 'system')
    .map((m) => ({ ...m, metadata: m.metadata ?? {} }));
  const at = msgs.findIndex((m) => m.id === c.replyId);
  if (at <= 0) return null;
  const reply = msgs[at];
  if (roleOf(reply) !== 'ai') return null;
  let k = at;
  while (k > 0 && msgs[k - 1].senderType === 'customer') k--;
  if (k === at) return null;
  const burst = msgs.slice(k, at);
  const out: string[] = [];
  for (let i = at; i < msgs.length && roleOf(msgs[i]) === 'ai'; i++) {
    const text = lineText(msgs[i]);
    if (text) out.push(text);
  }
  if (!out.length) return null;
  const prior = msgs.slice(0, k);
  const last = burst[burst.length - 1];
  return {
    conversationId: c.conversationId,
    customerMessageId: last.id,
    turnAt: new Date(last.createdAt),
    rows: msgs.slice(0, at).map((m) => ({
      id: m.id,
      senderType: m.senderType,
      content: m.content,
      metadata: m.metadata,
      isInternal: false,
      createdAt: new Date(m.createdAt),
    })),
    customerText: burst.map(lineText).join('\n'),
    context: prior.map((m) => ({ role: roleOf(m), text: lineText(m) })),
    oldReply: out.join('\n'),
    previousOutbound: prior
      .filter((m) => m.senderType !== 'customer')
      .map(lineText),
    hadPhoto: burst.some((m) =>
      /image|photo/i.test(String(m.metadata?.mediaType ?? '')),
    ),
    lead: c.lead ?? null,
  };
}

/** Generic checks for a real turn that has no hand-written expectations (F5 setup check). */
export const GENERIC_MUST_DO = [
  "Answer every question in the customer's latest message(s), or say honestly that the team will check",
  "Reply in the customer's language",
];
export const GENERIC_MUST_NOT = [
  'State a price, stock level, delivery date or fact the business data does not give',
  'Share a phone number that is not one of the business numbers',
];

/**
 * F5: one exported chat (export-replay-chats.sh, either mode) → a graded scenario: the customer's
 * burst that ends at `replyId` (a customer message in "turns" mode, the AI reply in "replies" mode),
 * the chat before it as history, what was really sent after it as the recorded reply. Pure.
 */
export function turnScenario(c: ExportedChat): {
  id: string;
  pattern: 'labelled_mistake';
  alsoPatterns: string[];
  source: 'ai_reply';
  mode: 'reply';
  language: 'hinglish' | 'hindi' | 'english' | null;
  history: Array<{ role: 'customer' | 'ai' | 'staff' | 'system'; text: string; minutesBefore: number }>;
  customerTurn: string[];
  mustDo: string[];
  mustNot: string[];
  hardLimits: [];
  facts: string[];
  recorded: { reply: string; delayMinutes: number };
} | null {
  const msgs = (c?.messages ?? [])
    .filter((m) => m && m.senderType !== 'system')
    .map((m) => ({ ...m, metadata: m.metadata ?? {} }));
  let at = msgs.findIndex((m) => m.id === c.replyId);
  if (at < 0) return null;
  if (msgs[at].senderType === 'customer') {
    while (at + 1 < msgs.length && msgs[at + 1].senderType === 'customer') at++;
    at++;
  }
  let k = at;
  while (k > 0 && msgs[k - 1].senderType === 'customer') k--;
  if (k === at) return null;
  const burst = msgs.slice(k, at);
  const last = new Date(burst[burst.length - 1].createdAt).getTime();
  const mins = (d: string) => Math.max(0, Math.round((last - new Date(d).getTime()) / 60000));
  const after: string[] = [];
  for (let i = at; i < msgs.length && msgs[i].senderType !== 'customer'; i++) {
    const t = lineText(msgs[i]);
    if (t) after.push(t);
  }
  const customerTurn = burst.map(lineText).filter(Boolean);
  if (!customerTurn.length) return null;
  const text = customerTurn.join(' ');
  const deva = (text.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return {
    id: `${c.conversationId}:${burst[burst.length - 1].id}`,
    pattern: 'labelled_mistake',
    alsoPatterns: [],
    source: 'ai_reply',
    mode: 'reply',
    language: deva + latin < 4 ? null : deva > latin ? 'hindi' : null,
    history: msgs.slice(0, k).map((m) => ({ role: roleOf(m) as any, text: lineText(m), minutesBefore: mins(m.createdAt) })),
    customerTurn,
    mustDo: GENERIC_MUST_DO,
    mustNot: GENERIC_MUST_NOT,
    hardLimits: [],
    facts: [],
    recorded: { reply: after.join('\n'), delayMinutes: 0 },
  };
}
