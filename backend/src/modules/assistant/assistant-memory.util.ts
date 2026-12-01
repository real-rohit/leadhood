/**
 * Pure helpers for the AI Brain memory items (addendum B1): contact scrubbing, kind inference,
 * caps and eviction order. No database, no model — everything here runs in the spec.
 */
import type { AssistantLanguage, MemoryKind, MemorySource } from './assistant.types.js';
import { tr } from '../task-engine/i18n/translate.js';
import { languageLocale } from '../../shared/i18n/app-languages.js';

export const MEMORY_KINDS: readonly MemoryKind[] = ['rule', 'preference', 'customer', 'promise', 'habit', 'other'];
export const MEMORY_SOURCES: readonly MemorySource[] = ['member_said', 'copilot_inferred', 'owner_added', 'manager_added', 'fold'];

export const MEMORY_TEXT_MAX = 240;
export const MEMORY_EXCERPT_MAX = 160;

/** Caps per kind group (B1): rules never evicted; customers 100; everything else 40; pins 10 outside rules. */
export const MEMORY_CAPS = { rules: 15, customers: 100, others: 40, pinsOutsideRules: 10 } as const;

export type MemoryGroup = 'rules' | 'customers' | 'others';

export function memoryGroup(kind: MemoryKind | string): MemoryGroup {
  if (kind === 'rule') return 'rules';
  if (kind === 'customer') return 'customers';
  return 'others';
}

export function isMemoryKind(v: unknown): v is MemoryKind {
  return typeof v === 'string' && (MEMORY_KINDS as readonly string[]).includes(v);
}

/** `kind` given → kind; leadId given → customer; else other. */
export function inferMemoryKind(kind: unknown, leadId?: string | null): MemoryKind {
  if (isMemoryKind(kind)) return kind;
  return leadId ? 'customer' : 'other';
}

/** One line, trimmed, ≤ max chars. Empty when nothing is left. */
export function normalizeMemoryText(raw: unknown, max = MEMORY_TEXT_MAX): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Phone: an optional +, then 8+ digits allowing spaces, dashes, dots and brackets between them.
const PHONE_RE = /(?<![\w@.])\+?(?:[\s().-]*\d){8,}(?![\w@])/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/**
 * Scrub phone numbers and e-mail addresses out of memory text (B1 "scrub on write").
 * Placeholders are English app text; the viewer's language only matters for the "why" line.
 */
export function scrubContact(text: string, lang: AssistantLanguage = 'english'): string {
  if (!text) return text;
  const email = tr(lang, 'assistant.memory.scrubbedEmail');
  const number = tr(lang, 'assistant.memory.scrubbedNumber');
  return text.replace(EMAIL_RE, email).replace(PHONE_RE, (m) => {
    // Keep plain years / quantities: only runs with 8+ digits are numbers we drop.
    const digits = m.replace(/\D/g, '');
    return digits.length >= 8 ? number : m;
  });
}

export type EvictionCandidate = {
  id: string;
  kind: MemoryKind | string;
  pinned: boolean;
  confidence: number;
  updatedAt: Date | string;
};

/**
 * Which items to evict so a group stays under its cap after `adding` new rows: oldest unpinned,
 * lowest confidence first (B1). Rules are never evicted; pinned items never are either.
 */
export function evictionsFor(group: MemoryGroup, live: EvictionCandidate[], adding = 1): string[] {
  if (group === 'rules') return [];
  const cap = group === 'customers' ? MEMORY_CAPS.customers : MEMORY_CAPS.others;
  const inGroup = live.filter((i) => memoryGroup(i.kind) === group);
  const over = inGroup.length + adding - cap;
  if (over <= 0) return [];
  const ts = (v: Date | string) => (v instanceof Date ? v.getTime() : new Date(v).getTime());
  return inGroup
    .filter((i) => !i.pinned)
    .sort((a, b) => a.confidence - b.confidence || ts(a.updatedAt) - ts(b.updatedAt))
    .slice(0, over)
    .map((i) => i.id);
}

/** Pins allowed outside rules (rules are always pinned and do not count). */
export function canPin(kind: MemoryKind | string, pinnedOutsideRules: number): boolean {
  if (kind === 'rule') return true;
  return pinnedOutsideRules < MEMORY_CAPS.pinsOutsideRules;
}

const dateLabel = (at: Date | string, lang: AssistantLanguage): string => {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(languageLocale(lang), { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
};

/**
 * "Why do you remember this" (B1). `self` = the viewer is the member (the excerpt may be shown);
 * everyone else gets source type + date only.
 */
export function whyLine(
  item: {
    source: MemorySource | string;
    kind: MemoryKind | string;
    createdAt: Date | string;
    createdByName?: string | null;
    sourceRef?: { excerpt?: string | null; leadName?: string | null; leadId?: string | null } | null;
  },
  opts: { self: boolean; lang: AssistantLanguage; leadVisible?: boolean },
): string {
  const date = dateLabel(item.createdAt, opts.lang);
  const lang = opts.lang;
  if (item.kind === 'customer' && item.sourceRef?.leadId) {
    const lead = item.sourceRef.leadName || '';
    return opts.leadVisible === false
      ? tr(lang, 'assistant.brain.why.customerMoved', { name: lead })
      : tr(lang, 'assistant.brain.why.customer', { name: lead });
  }
  switch (item.source) {
    case 'member_said':
      return opts.self && item.sourceRef?.excerpt
        ? tr(lang, 'assistant.brain.why.memberSaid', { date, excerpt: item.sourceRef.excerpt })
        : tr(lang, opts.self ? 'assistant.brain.why.inferred' : 'assistant.brain.why.memberSaidOther', { date });
    case 'owner_added':
    case 'manager_added':
      return tr(lang, 'assistant.brain.why.ownerAdded', { name: item.createdByName || '', date });
    case 'fold':
      return tr(lang, 'assistant.brain.why.fold');
    default:
      return tr(lang, 'assistant.brain.why.inferred', { date });
  }
}

/**
 * Parses the model's `[used: M2,M5]` marker against the per-turn Mn → id map. Returns the ids
 * and the text with every marker removed (never reaches tidyReply, so no chip).
 */
export function takeUsedMarkers(text: string, map: Record<string, string>): { text: string; ids: string[] } {
  const ids = new Set<string>();
  const clean = text.replace(/\[used:([^\]]*)\]/gi, (_, body: string) => {
    for (const token of body.split(/[,\s]+/)) {
      const key = token.trim().toUpperCase();
      if (key && map[key]) ids.add(map[key]);
    }
    return '';
  });
  return { text: clean.replace(/[ \t]{2,}/g, ' ').trim(), ids: [...ids] };
}
