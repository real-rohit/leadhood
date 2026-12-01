/**
 * Pure helpers that keep the AI Agent contract (CONTRACT §4 / §7) honest on the server:
 * the lead display name, the watch-kind label + icon on every WatchItem, the block
 * empty-state rules and the known-block check. No Nest, no I/O.
 */
import { tr } from '../task-engine/i18n/translate.js';
import {
  ASSISTANT_BLOCK_TYPES,
  CALL_OUTCOMES,
  DIRECTIVE_PRIORITY_INT,
  WATCH_KINDS,
  type AssistantBlock,
  type AssistantBlockType,
  type AssistantLanguage,
  type CallOutcome,
  type DirectivePriorityLevel,
  type WatchIconHint,
  type WatchItem,
  type WatchKind,
  type WatchTier,
} from './assistant.types.js';

/* ---------- Lead display name ---------- */

/** "+91 98765 43210" for Indian numbers, "+971 50 123 4567"-ish grouping for the rest; digits kept. */
export function formatPhoneForDisplay(phone: string | null | undefined): string | null {
  const raw = String(phone ?? '').trim();
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length < 7) return raw;
  if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  if (digits.length === 10) return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  const cc = digits.length > 10 ? digits.slice(0, digits.length - 10) : '';
  const rest = digits.slice(cc.length);
  const grouped = rest.length === 10 ? `${rest.slice(0, 5)} ${rest.slice(5)}` : (rest.match(/.{1,4}/g) ?? [rest]).join(' ');
  return `${cc ? `+${cc} ` : ''}${grouped}`.trim();
}

/**
 * The one name clients print for a lead: name → WhatsApp push name → formatted phone → "New lead".
 * Never empty, trimmed, ≤ 80 chars.
 */
export function leadDisplayName(
  input: { name?: string | null; pushName?: string | null; phone?: string | null },
  lang: AssistantLanguage = 'english',
): string {
  const name = String(input.name ?? '').trim();
  if (name && !looksLikePhone(name)) return name.slice(0, 80);
  const push = String(input.pushName ?? '').trim();
  if (push && !looksLikePhone(push)) return push.slice(0, 80);
  const phone = formatPhoneForDisplay(input.phone) ?? (looksLikePhone(name) ? formatPhoneForDisplay(name) : null);
  if (phone) return phone;
  return tr(lang, 'assistant.lead.newLead');
}

/** A "name" that is really a phone number (digits, +, spaces, dashes, brackets only). */
export function looksLikePhone(text: string): boolean {
  const t = text.trim();
  return t.length >= 7 && /^[+\d][\d\s\-()]*$/.test(t) && t.replace(/\D/g, '').length >= 7;
}

/** Initials for an avatar from the display name; a phone-only name returns null (clients draw a phone glyph). */
export function leadInitials(displayName: string): string | null {
  const t = displayName.trim();
  if (!t || looksLikePhone(t)) return null;
  const words = t.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (!words.length) return null;
  const first = [...words[0]][0] ?? '';
  const second = words.length > 1 ? [...words[words.length - 1]][0] ?? '' : '';
  return (first + second).toUpperCase();
}

/* ---------- Watch kinds ---------- */

export const WATCH_ICON_HINT: Record<WatchKind, WatchIconHint> = {
  directive: 'info',
  task_due: 'alarm',
  task_overdue: 'alarm',
  hot_reply: 'reply',
  followup_due: 'alarm',
  ai_down: 'budget',
  handoff: 'handoff',
  customer_wrote: 'reply',
  promise_due: 'promise',
  quote_waiting: 'quote',
  going_cold: 'cold',
  call_summary_ready: 'info',
  visit_tomorrow: 'alarm',
  buying_signal: 'quote',
  budget_warning: 'budget',
  watch_stalled: 'budget',
  edition_missing: 'info',
};

/** Alerts persist + chime; suggestions are silent and auto-dismiss (rule 7, CONTRACT §14). */
export const WATCH_TIER: Record<WatchKind, WatchTier> = {
  directive: 'alert',
  task_due: 'alert',
  task_overdue: 'alert',
  hot_reply: 'alert',
  followup_due: 'alert',
  ai_down: 'alert',
  handoff: 'alert',
  customer_wrote: 'alert',
  promise_due: 'alert',
  quote_waiting: 'suggestion',
  going_cold: 'suggestion',
  call_summary_ready: 'suggestion',
  visit_tomorrow: 'suggestion',
  buying_signal: 'suggestion',
  budget_warning: 'alert',
  watch_stalled: 'alert',
  edition_missing: 'suggestion',
};

/** Kinds that never push / interject on their own (in-app only, silent). */
export const SILENT_WATCH_KINDS: ReadonlySet<WatchKind> = new Set<WatchKind>(['call_summary_ready', 'edition_missing']);

export function isWatchKind(value: unknown): value is WatchKind {
  return typeof value === 'string' && (WATCH_KINDS as readonly string[]).includes(value);
}

export function watchIconHint(kind: string): WatchIconHint {
  return isWatchKind(kind) ? WATCH_ICON_HINT[kind] : 'info';
}

/** i18n key of a kind's label: assistant.watch.kind.<kind>, or the generic "Attention". */
export function watchKindLabel(kind: string, lang: AssistantLanguage): string {
  if (!isWatchKind(kind)) return tr(lang, 'assistant.watch.attention');
  return tr(lang, `assistant.watch.kind.${kind}` as Parameters<typeof tr>[1]);
}

export function watchKindMeta(kind: string, lang: AssistantLanguage): { kindLabel: string; iconHint: WatchIconHint } {
  return { kindLabel: watchKindLabel(kind, lang), iconHint: watchIconHint(kind) };
}

/** The server sets `kindLabel` + `iconHint` on every item it sends (CONTRACT §7). */
export function decorateWatchItem<T extends Pick<WatchItem, 'kind'>>(item: T, lang: AssistantLanguage): T & { kindLabel: string; iconHint: WatchIconHint } {
  return { ...item, ...watchKindMeta(item.kind, lang) };
}

export function watchTier(kind: string): WatchTier {
  return isWatchKind(kind) ? WATCH_TIER[kind] : 'suggestion';
}

/* ---------- Call outcomes / directive priority ---------- */

export function isCallOutcome(value: unknown): value is CallOutcome {
  return typeof value === 'string' && (CALL_OUTCOMES as readonly string[]).includes(value);
}

/** The two priority encodings stay in step: level ↔ int (unknown int → nearest level). */
export function priorityLevelFromInt(priority: number | null | undefined): DirectivePriorityLevel {
  const n = Number(priority ?? 0);
  if (n >= DIRECTIVE_PRIORITY_INT.urgent) return 'urgent';
  if (n >= DIRECTIVE_PRIORITY_INT.high) return 'high';
  return 'normal';
}

export function priorityIntFromLevel(level: string | null | undefined, fallback = 0): number {
  return level && level in DIRECTIVE_PRIORITY_INT ? DIRECTIVE_PRIORITY_INT[level as DirectivePriorityLevel] : fallback;
}

/* ---------- Blocks ---------- */

export function isKnownBlockType(type: unknown): type is AssistantBlockType {
  return typeof type === 'string' && (ASSISTANT_BLOCK_TYPES as readonly string[]).includes(type);
}

export type BlockEmptyState =
  /** Do not render the block at all. */
  | { hidden: true; reason: string }
  /** Render the block with this one-line empty state (already in the member's language). */
  | { hidden: false; line: string | null };

/**
 * Applies the CONTRACT §4 empty / partial-state table to one block. Clients may render on their own
 * rules too; this is what the server uses before it appends a block (so an empty `coach` never ships).
 */
export function emptyStateOf(block: AssistantBlock, lang: AssistantLanguage): BlockEmptyState {
  switch (block.type) {
    case 'coach':
      return block.say.length ? { hidden: false, line: null } : { hidden: true, reason: 'coach without lines' };
    case 'template':
      if (!block.windowClosed) return { hidden: true, reason: 'window open' };
      if (!block.options.length) return { hidden: false, line: tr(lang, 'assistant.template.none') };
      return { hidden: false, line: null };
    case 'pricing':
      if (!block.rows.length) return { hidden: false, line: tr(lang, 'assistant.price.noProducts') };
      if (block.verdict === 'no_data') return { hidden: false, line: tr(lang, 'assistant.price.noData') };
      return { hidden: false, line: null };
    case 'timeline':
      return { hidden: false, line: block.items.length ? null : tr(lang, 'assistant.timeline.nothingYet') };
    case 'stock':
      return { hidden: false, line: block.items.length ? null : tr(lang, 'assistant.stock.notFound') };
    case 'summary':
      // Under 20 s or without a transcript: outcome chips only (the client shows the chips; no prose).
      if ((block.durationSec ?? 0) < 20 && !block.summary.trim()) return { hidden: false, line: tr(lang, 'assistant.call.logYourCall') };
      return { hidden: false, line: null };
    case 'handoff':
      return { hidden: false, line: block.briefState === 'rule' ? tr(lang, 'assistant.handoff.ruleOnly') : null };
    case 'next':
      return { hidden: false, line: block.primary.kind === 'wait' ? tr(lang, 'assistant.next.nothingUrgent') : null };
    case 'prep':
      return { hidden: false, line: block.facts.length || block.questions.length ? null : tr(lang, 'assistant.prep.goalOnly') };
    default:
      return { hidden: false, line: null };
  }
}

/** Blocks the server should not append (empty-state rule says hidden). */
export function visibleBlocks(blocks: AssistantBlock[], lang: AssistantLanguage): AssistantBlock[] {
  return blocks.filter((b) => !emptyStateOf(b, lang).hidden);
}

/** Does a draft text carry a number that looks like a price / rate (so the editor highlights it)? */
export function draftHasNumber(text: string): boolean {
  if (/(?:₹|\$|\brs\.?|\binr\b|\busd\b|\baed\b)\s*\d/i.test(text)) return true;
  // A bare 3+ digit figure (not a year) reads as a rate / amount; "2 slabs" does not.
  return /\d[\d,]{2,}/.test(text.replace(/\b(?:19|20)\d{2}\b/g, ' '));
}
