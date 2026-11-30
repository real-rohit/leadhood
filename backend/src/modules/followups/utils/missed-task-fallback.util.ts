/**
 * Missed task → DoubleTick fallback (PRD 2026-10-25). Pure helpers for MissedTaskFallbackService.
 *
 * Why: when an agent lets a lead task go overdue and the chat is on their personal (Evolution)
 * number, nothing reaches the customer — the org switched Evolution follow-ups off so personal
 * numbers don't get banned. The fallback sends one approved Utility template from the official
 * DoubleTick number instead. Team alerts stay in-app only.
 */
import { isCustomerOptOutMessage } from '../../ai/utils/customer-opt-out.util.js';
import { NOT_ON_WHATSAPP_LABEL } from './not-on-whatsapp.util.js';

/** Labels that always stop a fallback, on top of the org's AI stop labels. */
export const FALLBACK_STOP_LABELS = [
  'Junk',
  'Type: Junk',
  'Do Not Contact',
  'Invalid Number',
  NOT_ON_WHATSAPP_LABEL,
  'Not Interested',
  'Vendor',
  'Type: Vendor',
  'Supplier',
  'Opted Out',
  'Auto-Reply',
];

/** Stages that go first when the daily cap is short (a visit / phone order is close). */
const HOT_STAGE_PATTERN =
  '(photos? (&|and) price|requirement collected|interested|qualified|visit planned|material selection|negotiation|closing)';
const NOT_HOT_PATTERN = '(not interested|disqualified|unqualified)';
const HOT_RE = new RegExp(`\\b${HOT_STAGE_PATTERN}\\b`, 'i');
const NOT_HOT_RE = new RegExp(`\\b${NOT_HOT_PATTERN}\\b`, 'i');

export function isHotStage(stageName: string | null | undefined): boolean {
  const n = stageName || '';
  return HOT_RE.test(n) && !NOT_HOT_RE.test(n);
}

/** Same test for SQL (Postgres word boundaries are \m / \M); `col` is a lower-cased stage name. */
export const HOT_STAGE_SQL_REGEX = `\\m${HOT_STAGE_PATTERN}\\M`;
export const NOT_HOT_STAGE_SQL_REGEX = `\\m${NOT_HOT_PATTERN}\\M`;

/** Lost / Won / Not Interested leads, and leads parked in a Future stage, never get a fallback. */
export function isClosedStage(
  stageKind: string | null | undefined,
  stageName: string | null | undefined,
): boolean {
  const kind = (stageKind || '').toLowerCase();
  if (kind === 'won' || kind === 'lost' || kind === 'future') return true;
  return /\b(lost|won|not interested|junk)\b/i.test(stageName || '');
}

/** STOP / unsubscribe, or the Hindi / Hinglish "don't send" phrases. */
const HINDI_OPT_OUT = [
  /\bmat\s+bhej/i,
  /\bmsg\s+mat\b/i,
  /\bmessage\s+mat\b/i,
  /\bnahi\s+chahiye\b/i,
  /\bnahin\s+chahiye\b/i,
  /\bnhi\s+chahiye\b/i,
  /\bdon'?t\s+(message|msg|text|send)\b/i,
  /मत\s*भेज/,
  /नहीं\s*चाहिए/,
];

export function isFallbackOptOutText(text: string | null | undefined): boolean {
  if (!text) return false;
  if (isCustomerOptOutMessage(text)) return true;
  return HINDI_OPT_OUT.some((re) => re.test(text));
}

/** Words in the lead's category → the prefix of its `<cat>_<colour>_<area>_visit` templates. */
export const DEFAULT_CATEGORY_PREFIXES: Array<[string, string]> = [
  ['alaska', 'al'],
  ['italian', 'it'],
  ['imported', 'it'],
  ['indian', 'im'],
  ['granite', 'gr'],
];

const AREA_ORDER = ['floor', 'kitchen', 'bath'] as const;
const VISIT_TEMPLATE_RE = /^([a-z]+)_([a-z]+)_(floor|kitchen|bath)_visit$/;

export const FALLBACK_DEFAULT_TEMPLATE_NAME = 'fu_requirement_check';
export const FALLBACK_INTL_TEMPLATE_NAME = 'fu_intl_requirement';

export function categoryPrefix(categoryText: string): string | null {
  const t = categoryText.toLowerCase();
  for (const [word, prefix] of DEFAULT_CATEGORY_PREFIXES)
    if (t.includes(word)) return prefix;
  return null;
}

const normaliseColour = (c: string) => (c === 'gray' ? 'grey' : c);

export type FallbackTemplateCandidate = {
  id: string;
  name: string;
  category: string;
  status: string;
};

export type FallbackTemplatePick =
  | { template: FallbackTemplateCandidate; kind: 'visit' | 'default' | 'intl' }
  | { template: null; reason: string };

/**
 * Which template to send:
 * - international number → only `fu_intl_requirement`;
 * - category + colour known → `<cat>_<colour>_floor_visit`, then kitchen, then bath — one this chat
 *   has not had yet;
 * - otherwise the org's default (fu_requirement_check).
 * Only APPROVED + UTILITY templates (one re-categorised to MARKETING is skipped).
 */
export function pickFallbackTemplate(input: {
  templates: FallbackTemplateCandidate[];
  categoryText: string;
  colourText: string;
  sentTemplateNames: Iterable<string>;
  isIndianNumber: boolean;
  defaultTemplateId?: string | null;
}): FallbackTemplatePick {
  const sent = new Set(
    [...input.sentTemplateNames].map((n) => n.toLowerCase()),
  );
  const usable = input.templates.filter(
    (t) =>
      t.status.toUpperCase() === 'APPROVED' &&
      t.category.toUpperCase() === 'UTILITY' &&
      !sent.has(t.name.toLowerCase()),
  );
  const byName = new Map(usable.map((t) => [t.name.toLowerCase(), t]));

  if (!input.isIndianNumber) {
    const intl = byName.get(FALLBACK_INTL_TEMPLATE_NAME);
    return intl
      ? { template: intl, kind: 'intl' }
      : {
          template: null,
          reason: `${FALLBACK_INTL_TEMPLATE_NAME} not approved / already sent`,
        };
  }

  const prefix = categoryPrefix(input.categoryText);
  if (prefix) {
    // Colours that this org actually has visit templates for, found in the lead's words.
    const colours = new Set<string>();
    for (const t of input.templates) {
      const m = VISIT_TEMPLATE_RE.exec(t.name.toLowerCase());
      if (m && m[1] === prefix) colours.add(m[2]);
    }
    const words = input.colourText
      .toLowerCase()
      .split(/[^a-z]+/)
      .map(normaliseColour);
    const colour = words.find((w) => colours.has(w));
    if (colour) {
      for (const area of AREA_ORDER) {
        const t = byName.get(`${prefix}_${colour}_${area}_visit`);
        if (t) return { template: t, kind: 'visit' };
      }
    }
  }

  const fallback =
    (input.defaultTemplateId &&
      usable.find((t) => t.id === input.defaultTemplateId)) ||
    byName.get(FALLBACK_DEFAULT_TEMPLATE_NAME);
  return fallback
    ? { template: fallback, kind: 'default' }
    : {
        template: null,
        reason:
          'no approved Utility template fits (default not approved / already sent)',
      };
}

export function isIndianNumber(phone: string | null | undefined): boolean {
  const d = String(phone || '').replace(/\D/g, '');
  return d.startsWith('91') && d.length === 12;
}

/** Calling-code → timezone for the countries the team gets enquiries from; others: org timezone. */
const COUNTRY_TIMEZONES: Array<[string, string]> = [
  ['971', 'Asia/Dubai'],
  ['966', 'Asia/Riyadh'],
  ['974', 'Asia/Qatar'],
  ['968', 'Asia/Muscat'],
  ['965', 'Asia/Kuwait'],
  ['973', 'Asia/Bahrain'],
  ['977', 'Asia/Kathmandu'],
  ['880', 'Asia/Dhaka'],
  ['94', 'Asia/Colombo'],
  ['92', 'Asia/Karachi'],
  ['65', 'Asia/Singapore'],
  ['61', 'Australia/Sydney'],
  ['44', 'Europe/London'],
  ['49', 'Europe/Berlin'],
  ['33', 'Europe/Paris'],
  ['39', 'Europe/Rome'],
  ['1', 'America/New_York'],
];

export function phoneTimezone(
  phone: string | null | undefined,
  fallbackTz: string,
): string {
  const d = String(phone || '').replace(/\D/g, '');
  for (const [code, tz] of COUNTRY_TIMEZONES) if (d.startsWith(code)) return tz;
  return fallbackTz;
}

/** Local hour (0–23.99) at `now` in `timeZone`. */
export function localHour(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return h + m / 60;
}

/** International customers only get the fallback 10:00–19:00 their time. */
export function withinCustomerHours(
  phone: string,
  now: Date,
  orgTz: string,
): boolean {
  const h = localHour(now, phoneTimezone(phone, orgTz));
  return h >= 10 && h < 19;
}

/**
 * DoubleTick / Meta / Evolution said the number is not on WhatsApp (131026 "message
 * undeliverable", Evolution "does not exist on WhatsApp"). One matcher for the fallback and the
 * Not in WhatsApp auto-tag — see not-on-whatsapp.util.
 */
export { looksLikeNotOnWhatsapp } from './not-on-whatsapp.util.js';

/** Wallet / balance / credit problems need the owner, not a retry. */
export function looksLikeWalletProblem(
  error: string | null | undefined,
): boolean {
  const e = (error || '').toLowerCase();
  return [
    'wallet',
    'balance',
    'insufficient',
    'credit',
    'recharge',
    'payment',
  ].some((w) => e.includes(w));
}
