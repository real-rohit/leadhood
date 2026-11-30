/**
 * next_move ranking (spec §3.4 #2), the today line (§3.7) and the queue scorer shared with the
 * one-by-one queue. Rules only, no model. Labels come from the backend i18n (`assistant.*`).
 */
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import type { AssistantBlock, AssistantLanguage, LeadCard, LeadPack, NextAction, Signal, SourceChip, TodayLine } from './assistant.types.js';
import { chip, clip } from './assistant-pack.util.js';

const DAY = 24 * 3600_000;
const timeHHMM = (iso: string, tz: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
const daysAgo = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / DAY));

export type NextMoveOptions = { now?: Date; tz?: string };

/** Human-owned = the bot is not active and the chat is not soft-paused (reply suggestions only then). */
export function humanOwned(card: Pick<LeadCard, 'aiStatus' | 'aiAutoResumeAt'>): boolean {
  return card.aiStatus !== 'active' && !card.aiAutoResumeAt;
}

const L = (lang: AssistantLanguage, key: string, params: Record<string, string> = {}) => tr(lang, `assistant.move.${key}` as MessageKey, params);

/**
 * Rule-ranked: reply_waiting (human-owned, not soft-paused) > promise_open > quote_waiting (24 h) >
 * followup_due > call_back_due > silent_3d > nurture. A soft-paused chat gets the `botAnswersAt`
 * line first; an AI-active chat never gets `reply`.
 */
export function rankNextMove(pack: LeadPack, lang: AssistantLanguage, opts: NextMoveOptions = {}): Extract<AssistantBlock, { type: 'next' }> {
  const now = (opts.now ?? new Date()).getTime();
  const tz = opts.tz ?? 'Asia/Kolkata';
  const c = pack.card;
  const actions: NextAction[] = [];
  const lastCustomer = [...pack.lastMessages].reverse().find((m) => m.from === 'customer');
  const lastOurs = [...pack.lastMessages].reverse().find((m) => m.from !== 'customer');
  const customerLast = !!lastCustomer && (!lastOurs || lastCustomer.at > lastOurs.at);
  const softPaused = c.aiStatus !== 'active' && !!c.aiAutoResumeAt && new Date(c.aiAutoResumeAt).getTime() > now;
  const owned = humanOwned(c) || (c.aiStatus !== 'active' && !softPaused);
  const open = (target: 'chat' | 'lead' | 'task' | 'proforma', id: string | null | undefined) => (id ? { target, id } : undefined);

  if (softPaused && c.aiAutoResumeAt) {
    actions.push({
      id: 'reply_now',
      kind: 'reply',
      label: tr(lang, 'assistant.next.replyNow'),
      why: tr(lang, 'assistant.next.botAnswersAt', { time: timeHHMM(c.aiAutoResumeAt, tz) }),
      sources: lastCustomer ? [chip('message', lastCustomer.id, lastCustomer.at, lastCustomer.text)] : [],
      open: open('chat', c.conversationId),
    });
    actions.push({ id: 'let_bot', kind: 'let_bot', label: tr(lang, 'assistant.next.letBot'), why: L(lang, 'letBotWhy'), sources: [] });
  } else if (customerLast && owned && lastCustomer) {
    actions.push({
      id: 'reply_waiting',
      kind: 'reply',
      label: L(lang, 'replyLabel'),
      why: L(lang, 'replyWhy', { ago: String(daysAgo(lastCustomer.at, now) === 0 ? L(lang, 'today') : `${daysAgo(lastCustomer.at, now)} d`) }),
      sources: [chip('message', lastCustomer.id, lastCustomer.at, lastCustomer.text)],
      open: open('chat', c.conversationId),
    });
  }

  const promise = pack.commitments.find((x) => x.by === 'us') ?? null;
  const promiseTask = pack.openTasks.find((t) => t.kind === 'promise') ?? null;
  if (promise || promiseTask) {
    const text = promise?.text ?? promiseTask?.title ?? '';
    const due = promise?.dueAt ?? promiseTask?.dueAt ?? null;
    actions.push({
      id: 'promise_open',
      kind: promise && /call|phone|baat/i.test(text) ? 'call' : 'reply',
      label: L(lang, 'promiseLabel'),
      why: L(lang, 'promiseWhy', { text: clip(text, 80) }),
      sources: [promiseTask ? chip('task', promiseTask.id, promiseTask.dueAt, promiseTask.title) : chip(promise!.source === 'call' ? 'call' : promise!.source === 'note' ? 'note' : 'message', null, promise!.at, promise!.text)],
      due,
      open: promiseTask ? open('task', promiseTask.id) : open('chat', c.conversationId),
    });
  }

  const quote = pack.quotes.find((q) => q.sentAt && ['sent', 'viewed'].includes(q.status));
  if (quote && pack.signals.includes('quote_waiting') && now - new Date(quote.sentAt!).getTime() >= DAY) {
    actions.push({
      id: 'quote_waiting',
      kind: 'call',
      label: L(lang, 'quoteLabel'),
      why: L(lang, 'quoteWhy', { number: quote.number || '', days: String(daysAgo(quote.sentAt!, now)) }),
      sources: [chip('quote', quote.id, quote.sentAt, quote.number)],
      open: open('proforma', quote.id),
    });
  }

  const followup = pack.followups.find((f) => new Date(f.dueAt).getTime() <= now + 2 * 3600_000) ?? null;
  if (followup) {
    actions.push({
      id: 'followup_due',
      kind: 'follow_up',
      label: L(lang, 'followupLabel'),
      why: L(lang, 'followupWhy', { subject: clip(followup.subject || '', 80) }),
      sources: [chip('task', followup.id, followup.dueAt, followup.subject)],
      due: followup.dueAt,
      open: open('lead', c.id),
    });
  }

  const callBack = pack.calls.find((k) => k.outcome === 'call_back' || k.outcome === 'no_answer' || k.outcome === 'busy') ?? null;
  if (callBack && pack.calls[0]?.id === callBack.id) {
    actions.push({
      id: 'call_back_due',
      kind: 'call',
      label: L(lang, 'callBackLabel'),
      why: L(lang, 'callBackWhy', { outcome: String(callBack.outcome).replace(/_/g, ' '), ago: `${daysAgo(callBack.at, now)} d` }),
      sources: [chip('call', callBack.id, callBack.at, callBack.summary)],
      open: open('lead', c.id),
    });
  }

  if (pack.signals.includes('silent_3d') && !softPaused) {
    const days = lastCustomer ? daysAgo(lastCustomer.at, now) : 3;
    actions.push({
      id: 'silent_3d',
      kind: c.aiStatus === 'active' ? 'call' : 'reply',
      label: L(lang, 'silentLabel'),
      why: L(lang, 'silentWhy', { days: String(days) }),
      sources: lastCustomer ? [chip('message', lastCustomer.id, lastCustomer.at, lastCustomer.text)] : [],
      open: open('chat', c.conversationId),
    });
  }

  if (!actions.length) {
    actions.push({ id: 'nurture', kind: 'wait', label: tr(lang, 'assistant.next.nothingUrgent'), why: L(lang, 'nurtureWhy'), sources: [] });
  }

  const [primary, ...alternatives] = actions;
  return {
    type: 'next',
    lead: c,
    primary,
    alternatives: alternatives.slice(0, 3),
    botAnswersAt: softPaused ? c.aiAutoResumeAt ?? null : null,
    chips: composerChips(pack.signals, lang, { templateCapable: false, windowClosed: false, aiActive: c.aiStatus === 'active' }),
  };
}

export type ChipOptions = { templateCapable: boolean; windowClosed: boolean; aiActive?: boolean };

/**
 * Composer chips (CONTRACT §13): 4 visible context-ranked + overflow. Objection promoted on a rule
 * match; Template only on a template-capable number with a closed window; Stock on stock_ask.
 */
export function composerChips(signals: Signal[], lang: AssistantLanguage, opts: ChipOptions): string[] {
  const C = (k: string) => tr(lang, `assistant.chip.${k}` as MessageKey);
  const out: string[] = [];
  if (signals.includes('objection') || signals.includes('competitor')) out.push(C('objection'));
  if (signals.includes('price_ask')) out.push(C('rate'));
  if (signals.includes('stock_ask')) out.push(C('stock'));
  if (signals.includes('buying_signal')) out.push(C('quote'));
  if (signals.includes('visit_ask')) out.push(C('visit'));
  if (!opts.aiActive) out.push(C('kyaBolu'));
  out.push(C('rate'), C('photos'), C('next'));
  if (opts.templateCapable && opts.windowClosed) out.push(C('template'));
  out.push(C('prep'), C('timeline'));
  return [...new Set(out)];
}

/* ---------- Queue scorer (shared by the one-by-one queue and the today line) ---------- */

export type QueueEntry = { leadId: string; reason: string; score: number; signal?: Signal | null };

/** Watch kinds → queue score (same table as the agent's buildQueue). */
export const KIND_SCORE: Record<string, number> = {
  handoff: 95,
  hot_reply: 90,
  customer_wrote: 88,
  promise_due: 85,
  task_overdue: 80,
  quote_waiting: 75,
  followup_due: 70,
  task_due: 60,
  buying_signal: 58,
  going_cold: 35,
};

const KIND_SIGNAL: Partial<Record<string, Signal>> = { promise_due: 'promise_open', quote_waiting: 'quote_waiting', buying_signal: 'buying_signal', going_cold: 'silent_3d' };

export type QueueSource = {
  directives: Array<{ fromName: string; text: string; priority: number; leadIds: string[]; touchedLeadIds: string[]; done: boolean }>;
  watch: Array<{ leadId?: string | null; kind: string; title: string }>;
  picks: Array<{ leadId: string; why: 'nfd_passed' | 'new_uncalled' | 'gone_quiet'; days: number }>;
};

/** Merge every source into one score per lead, best first (≤ limit). */
export function scoreQueue(src: QueueSource, lang: AssistantLanguage, limit = 60): QueueEntry[] {
  const entries = new Map<string, QueueEntry>();
  const add = (leadId: string | null | undefined, reason: string, score: number, signal: Signal | null = null) => {
    if (!leadId) return;
    const prev = entries.get(leadId);
    if (!prev || prev.score < score) entries.set(leadId, { leadId, reason, score, signal });
  };
  for (const d of src.directives.filter((x) => !x.done)) {
    for (const id of d.leadIds) {
      if (d.touchedLeadIds.includes(id)) continue;
      add(id, `${d.fromName}: ${d.text.slice(0, 80)}`, 100 + d.priority);
    }
  }
  for (const it of src.watch) add(it.leadId, it.title, KIND_SCORE[it.kind] ?? 50, KIND_SIGNAL[it.kind] ?? null);
  if (entries.size < 10) {
    const scores = { nfd_passed: 45, new_uncalled: 40, gone_quiet: 30 } as const;
    for (const p of src.picks) add(p.leadId, tr(lang, `assistant.pick.${p.why}` as MessageKey, { days: p.days }), scores[p.why], p.why === 'gone_quiet' ? 'silent_3d' : null);
  }
  return [...entries.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

/** "First: Sharma ji (quote waiting 2 d) · Verma (promised today) · +1" from the top 3. */
export function todayLine(
  entries: QueueEntry[],
  cards: Map<string, Pick<LeadCard, 'displayName'>>,
  lang: AssistantLanguage,
  directive?: { id: string; text: string; fromName: string } | null,
): TodayLine {
  const items = entries
    .filter((e) => cards.has(e.leadId))
    .slice(0, 3)
    .map((e) => ({ leadId: e.leadId, displayName: cards.get(e.leadId)!.displayName, reason: clip(e.reason, 60), signal: e.signal ?? null }));
  const rest = Math.max(0, entries.filter((e) => cards.has(e.leadId)).length - items.length);
  let line: string;
  if (!items.length) line = directive ? tr(lang, 'assistant.todayLine.instruction', { name: directive.fromName, text: clip(directive.text, 80) }) : tr(lang, 'assistant.todayLine.empty');
  else {
    const parts = items.map((i, idx) => (idx === 0 ? `${i.displayName} (${i.reason})` : i.displayName));
    if (rest) parts.push(tr(lang, 'assistant.todayLine.more', { n: rest }));
    line = tr(lang, 'assistant.todayLine.first', { items: parts.join(' · ') });
  }
  return { line, items, directive: directive ? { id: directive.id, text: directive.text } : null };
}

/** Sources for a `prep` card from the pack. */
export function prepSources(pack: LeadPack): SourceChip[] {
  const out: SourceChip[] = [];
  const lastCustomer = [...pack.lastMessages].reverse().find((m) => m.from === 'customer');
  if (lastCustomer) out.push(chip('message', lastCustomer.id, lastCustomer.at, lastCustomer.text));
  if (pack.quotes[0]) out.push(chip('quote', pack.quotes[0].id, pack.quotes[0].sentAt, pack.quotes[0].number));
  if (pack.calls[0]) out.push(chip('call', pack.calls[0].id, pack.calls[0].at, pack.calls[0].summary));
  for (const t of pack.openTasks.slice(0, 2)) out.push(chip('task', t.id, t.dueAt, t.title));
  return out;
}
