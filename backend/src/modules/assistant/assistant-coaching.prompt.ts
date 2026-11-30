/**
 * Weekly coaching digest (op staff_assistant_coaching, 1 per member per week; P4 runs it from
 * WS-E's edition loop). Private to the member (opt-in share), kind and specific, from numbers
 * only — never another member's data or chat text. Pure — tested in assistant-coaching.prompt.spec.ts.
 */
import type { AssistantLanguage } from './assistant.types.js';
import { LANGUAGE_NAME } from './assistant-coach.prompt.js';
import { parseJsonObject, strList } from './assistant-llm-json.util.js';

export type CoachingWeekStats = {
  memberName: string;
  /** "27 Oct – 2 Nov" */
  period: string;
  calls: number;
  talkMinutes: number;
  connectedPct?: number | null;
  repliesSent: number;
  medianReplyMinutes?: number | null;
  draftsSent?: number | null;
  draftsEdited?: number | null;
  suggestionsActedPct?: number | null;
  handoffsActedIn10MinPct?: number | null;
  won: number;
  lost: number;
  /** Top objections heard on calls this week (from call summaries). */
  objections?: string[];
  /** Same numbers last week, for "up / down" lines. */
  previous?: Partial<Omit<CoachingWeekStats, 'memberName' | 'period' | 'previous' | 'objections'>>;
};

export const COACHING_MAX_LINES = 4;

export function buildCoachingPrompt(memberLanguage: AssistantLanguage, s: CoachingWeekStats): { system: string; user: string } {
  const system = [
    'You are a kind, sharp sales coach for one salesperson of an Indian natural stone business. This digest is private to them.',
    `Write up to ${COACHING_MAX_LINES} short lines in ${LANGUAGE_NAME[memberLanguage]}: one thing that went well, one pattern to fix with a concrete action for next week, and (if the numbers show it) one objection to practise.`,
    '- Under 25 words each. Use only the numbers given; never invent a number, a customer or a colleague. No blame, no comparison with other people.',
    'Return only JSON: {"lines":["…"]}',
  ].join('\n');
  const prev = s.previous ?? {};
  const row = (label: string, now: number | null | undefined, before?: number | null) =>
    now === null || now === undefined ? '' : `${label}: ${now}${before !== undefined && before !== null ? ` (last week ${before})` : ''}`;
  const user = [
    `Member: ${s.memberName}`,
    `Week: ${s.period}`,
    row('Calls', s.calls, prev.calls),
    row('Talk minutes', s.talkMinutes, prev.talkMinutes),
    row('Connected %', s.connectedPct, prev.connectedPct),
    row('WhatsApp replies sent', s.repliesSent, prev.repliesSent),
    row('Median reply time (min)', s.medianReplyMinutes, prev.medianReplyMinutes),
    row('AI drafts sent', s.draftsSent, prev.draftsSent),
    row('AI drafts edited before sending', s.draftsEdited, prev.draftsEdited),
    row('AI suggestions acted on %', s.suggestionsActedPct, prev.suggestionsActedPct),
    row('Handoffs answered within 10 min %', s.handoffsActedIn10MinPct, prev.handoffsActedIn10MinPct),
    row('Won', s.won, prev.won),
    row('Lost', s.lost, prev.lost),
    s.objections?.length ? `Objections heard: ${s.objections.slice(0, 5).join(' | ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return { system, user };
}

export function parseCoachingOutput(text: string): string[] {
  const obj = parseJsonObject(text);
  return obj ? strList(obj.lines, COACHING_MAX_LINES, 200) : [];
}
