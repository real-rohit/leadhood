/**
 * Bot review v2 (fix package F3): cards that understand chat brain v3, the card actions
 * (correct / wrong / give to a person), the per-workspace options and the daily v3 summary.
 * Pure helpers; texts come from the group bot messages in the group's language (bt).
 */
import { bt } from '../block-bot/group-bot-lang.js';
import type { BrainV3TurnView } from '../ai/brain-v3/brain-v3-trace-view.util.js';
import { botReviewReasons, clip, type BotReviewActionFormat, type BotReviewReason } from './bot-review.util.js';

export {
  BOT_REVIEW_ACTION_FORMATS,
  DEFAULT_BOT_REVIEW_OPTIONS,
  mergeBotReviewWorkspace,
  resolveBotReviewOptions,
  resolveBotReviewWorkspaces,
  type BotReviewActionFormat,
  type BotReviewOptions,
} from './bot-review.util.js';
import type { BotReviewOptions } from './bot-review.util.js';

// ───────────────────────────── Selection ─────────────────────────────

/** Complaints and gate blocks first; the plain reasons last. */
export const REVIEW_REASON_ORDER: readonly BotReviewReason[] = [
  'complaint',
  'gate_blocked',
  'safe_form',
  'fallback',
  'handover',
  'new_chat',
  'photos',
  'rate',
];

export function sortReviewReasons(reasons: BotReviewReason[]): BotReviewReason[] {
  return [...new Set(reasons)].sort((a, b) => REVIEW_REASON_ORDER.indexOf(a) - REVIEW_REASON_ORDER.indexOf(b));
}

/** Lower = posted first within a feed tick. */
export function reviewPriority(reasons: BotReviewReason[]): number {
  const idx = reasons.map((r) => REVIEW_REASON_ORDER.indexOf(r)).filter((i) => i >= 0);
  return idx.length ? Math.min(...idx) : 99;
}

/**
 * Why a reply gets a card. Old pipeline: today's reasons (+ fallback when the new brain failed on
 * that turn). V3: today's reasons plus gate blocked / safe form / hand-over.
 */
export function botReviewV3Reasons(o: {
  customerText: string | null;
  replyText: string;
  photoCount: number;
  firstAiReply: boolean;
  turn?: BrainV3TurnView | null;
  fallback?: boolean;
}): BotReviewReason[] {
  const out: BotReviewReason[] = botReviewReasons(o);
  if (o.fallback) out.push('fallback');
  if (o.turn) {
    if (o.turn.gate.result === 'blocked') out.push('gate_blocked');
    if (o.turn.gate.result === 'safe_form') out.push('safe_form');
    if (o.turn.handover) out.push('handover');
  }
  return sortReviewReasons(out);
}

// ───────────────────────────── Actions ─────────────────────────────

export type ReviewAction = 'correct' | 'wrong' | 'person';

const DEVANAGARI_DIGITS: Record<string, string> = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
/** End of a word for Latin and Devanagari (JS \b is ASCII only). */
const END = '(?=$|[\\s,.:;!?\\-–—)])';
const SEP = '[\\s,.:;!?\\-–—)]*';

const RIGHT_ANSWER_RE = new RegExp(
  `^(?:(?:sahi|sahee|right|correct|asli)\\s+(?:jawab|jawaab|javab|answer|reply|uttar)|(?:the\\s+)?right\\s+answer\\s+is|सही\\s+(?:जवाब|उत्तर))${END}${SEP}([\\s\\S]*)$`,
  'i',
);
const DIGIT_RE = /^([123])(?:[\s.):\-–—]+([\s\S]*))?$/;
const WRONG_RE = new RegExp(`^(?:wrong|galat|galt|glt|incorrect|not\\s+correct|not\\s+right|sahi\\s+nahi|गलत|ग़लत|सही\\s+नहीं)${END}${SEP}(?:(?:hai|he|h|है)${END}${SEP})?([\\s\\S]*)$`, 'i');
const CORRECT_RE = new RegExp(
  `^(?:correct|right|sahi|sahee|theek|thik|bilkul\\s+sahi|perfect|good\\s+reply|सही|ठीक|बिल्कुल\\s+सही)${END}${SEP}(?:(?:hai|he|h|है)${END}${SEP})?([\\s\\S]*)$`,
  'i',
);
const PERSON_RE = new RegExp(
  `^(?:give\\s+(?:it\\s+)?to\\s+(?:a\\s+)?(?:person|human)|hand\\s+(?:it\\s+)?over|person|human|team\\s+ko\\s+do|insaan\\s+ko\\s+do|insan\\s+ko\\s+do|staff\\s+ko\\s+do|banda\\s+dekhe|इंसान\\s+को\\s+दो|टीम\\s+को\\s+दो|व्यक्ति\\s+को\\s+दो)${END}${SEP}([\\s\\S]*)$`,
  'i',
);

/**
 * A reply to a bot review card read as an action: "1" / "correct" / "sahi" / "सही", "2" / "wrong" /
 * "galat …" / "sahi jawab: …" (the rest is the right answer), "3" / "give to a person" / "team ko do".
 * Poll options ("✅ 1 Correct") read the same way. Anything else is a free-text message (null).
 */
export function parseReviewAction(text: string | null | undefined): { action: ReviewAction; rest: string } | null {
  let t = String(text ?? '')
    .replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d)
    .replace(/^[\s\p{Extended_Pictographic}️‍*#]+/u, '')
    .trim();
  if (!t) return null;
  t = t.replace(/^(?:option|opt|reply|no\.?)\s*(?=[123]\b)/i, '');
  const rest = (s: string | undefined) => String(s ?? '').trim();
  let m = t.match(RIGHT_ANSWER_RE);
  if (m) return { action: 'wrong', rest: rest(m[1]) };
  m = t.match(DIGIT_RE);
  if (m) {
    const action: ReviewAction = m[1] === '1' ? 'correct' : m[1] === '2' ? 'wrong' : 'person';
    // "2 wrong: …" / "1 correct" / "3 give to a person": drop the repeated word.
    const after = rest(m[2]);
    const again = parseReviewAction(after);
    return { action, rest: again && again.action === action ? again.rest : after };
  }
  m = t.match(WRONG_RE);
  if (m) return { action: 'wrong', rest: rest(m[1]) };
  m = t.match(PERSON_RE);
  if (m) return { action: 'person', rest: rest(m[1]) };
  m = t.match(CORRECT_RE);
  if (m) return { action: 'correct', rest: rest(m[1]) };
  return null;
}

/** "yes" / "haan" / "हाँ" → approve; "no" / "nahi" → reject; "undo" / "wapas" → roll back. */
export function parseDecision(text: string | null | undefined): 'approve' | 'reject' | 'undo' | null {
  const t = String(text ?? '')
    .replace(/^[\s\p{Extended_Pictographic}️‍]+/u, '')
    .trim()
    .toLowerCase();
  if (!t) return null;
  if (new RegExp(`^(?:undo|wapas|vapas|revert|roll\\s*back|वापस)${END}`, 'i').test(t)) return 'undo';
  if (new RegExp(`^(?:yes|y|haan|han|ha|haa|ji\\s+haan|approve|approved|ok\\s+karo|kar\\s+do|live\\s+karo|हाँ|हां|जी\\s+हाँ)${END}`, 'i').test(t)) return 'approve';
  if (new RegExp(`^(?:no|n|nahi|nahin|na|mat\\s+karo|reject|drop|नहीं|ना)${END}`, 'i').test(t)) return 'reject';
  return null;
}

// ───────────────────────────── Card text ─────────────────────────────

/** The one-line facts of a v3 turn, in the group's language (move / stage, used, checks, hand-over). */
export function v3CardLines(view: BrainV3TurnView): string[] {
  const lines: string[] = [];
  if (view.move || view.stage) {
    lines.push(
      bt('sd.review.v3.move', {
        move: clip(view.move, 160) || '—',
        stage: view.stage ? bt('sd.review.v3.stage', { stage: view.stage }) : '',
      }),
    );
  }
  const used: string[] = [];
  if (view.handbookTopics.length) used.push(bt('sd.review.v3.topics', { names: view.handbookTopics.slice(0, 4).join(', ') }));
  if (view.productsFound.length) used.push(bt('sd.review.v3.products', { names: view.productsFound.slice(0, 4).join(', ') }));
  if (view.notStocked.length) used.push(bt('sd.review.v3.notStocked', { names: view.notStocked.slice(0, 3).join(', ') }));
  lines.push(bt('sd.review.v3.used', { used: used.length ? used.join('; ') : bt('sd.review.v3.nothingUsed') }));
  const checks = (view.gate.result === 'fixed_by_retry' ? view.gate.firstBlocked : view.gate.finalBlocked).map(checkLabel).join(', ');
  if (view.gate.result === 'passed') lines.push(bt('sd.review.v3.gate.passed'));
  else if (view.gate.result === 'fixed_by_retry') lines.push(bt('sd.review.v3.gate.fixed', { checks }));
  else if (view.gate.result === 'safe_form') lines.push(bt('sd.review.v3.gate.safe', { checks }));
  else if (view.gate.result === 'blocked') lines.push(bt('sd.review.v3.gate.blocked', { checks }));
  if (view.handover) lines.push(bt('sd.review.v3.handover', { reason: clip(view.handover.reason, 200) }));
  return lines.map((l) => l.replace(/^\n/, ''));
}

/** Gate check names as the team reads them (unknown names stay as they are). */
export function checkLabel(check: string): string {
  const key = `sd.review.check.${check}`;
  const known = ['ungrounded_money', 'chat_price_conflict', 'delivery_promise', 'stock_claim', 'private_contact', 'empty_reply', 'leak', 'identity', 'repeat'];
  return known.includes(check) ? bt(key as any) : check;
}

export function v3CardText(o: {
  customer: string;
  why: string;
  chat: string;
  customerText: string;
  replies: string[];
  photos: string[];
  lines: string[];
  actionFormat: BotReviewActionFormat;
  test?: boolean;
}): string {
  const reply = o.replies.length ? clip(o.replies.join('\n'), 700) : bt('sd.review.v3.noReply');
  return (
    (o.test ? `${bt('sd.review.test')}\n` : '') +
    bt('sd.review.cardV3', {
      customer: o.customer,
      why: o.why,
      chat: o.chat,
      customerText: clip(o.customerText, 300) || '—',
      reply,
      photos: o.photos.length ? bt('sd.review.photos', { names: o.photos.join(', ') }) : '',
      lines: o.lines.length ? `\n${o.lines.join('\n')}` : '',
      actions: bt(o.actionFormat === 'poll' ? 'sd.review.actionsPoll' : 'sd.review.actions'),
    })
  );
}

/** The three poll / button choices in the group's language (each carries its number, so a typed reply reads the same). */
export function reviewChoices(): string[] {
  return [bt('sd.review.opt.correct'), bt('sd.review.opt.wrong'), bt('sd.review.opt.person')];
}

// ───────────────────────────── Daily summary ─────────────────────────────

export type BotReviewDailyNumbers = {
  replies: number;
  handovers: number;
  gateBlocks: number;
  safeForms: number;
  fallbacks: number;
  correct: number;
  wrong: number;
  person: number;
  costUsd: number;
  wrongReasons: string[];
};

/** Most frequent reasons first (same text = same reason, case and spacing ignored). */
export function topReasons(reasons: string[], n = 3): Array<{ text: string; count: number }> {
  const by = new Map<string, { text: string; count: number }>();
  for (const r of reasons) {
    const text = clip(r, 90);
    if (!text) continue;
    const key = text.toLowerCase().replace(/\s+/g, ' ');
    const e = by.get(key);
    if (e) e.count++;
    else by.set(key, { text, count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, n);
}

export function dailySummaryText(workspace: string, day: string, n: BotReviewDailyNumbers): string {
  const top = topReasons(n.wrongReasons);
  return bt('sd.review.daily', {
    workspace,
    day,
    replies: n.replies,
    handovers: n.handovers,
    blocks: n.gateBlocks,
    safe: n.safeForms,
    fallbacks: n.fallbacks,
    correct: n.correct,
    wrong: n.wrong,
    person: n.person,
    reasons: top.length ? bt('sd.review.dailyReasons', { list: top.map((t) => (t.count > 1 ? `${t.text} (${t.count})` : t.text)).join('; ') }) : '',
    cost: n.costUsd.toFixed(2),
  });
}

/** Indian calendar day `offset` days from `now` (YYYY-MM-DD). */
export function istDay(now: Date, offsetDays = 0): string {
  return new Date(now.getTime() + 330 * 60_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
}

export function istHour(now: Date): number {
  return new Date(now.getTime() + 330 * 60_000).getUTCHours();
}

/** The summary goes once a day, at or after the chosen Indian hour. */
export function dailySummaryDue(o: { now: Date; options: BotReviewOptions; sentToday: boolean }): boolean {
  return o.options.dailySummary && !o.sentToday && istHour(o.now) >= o.options.dailySummaryHour;
}
