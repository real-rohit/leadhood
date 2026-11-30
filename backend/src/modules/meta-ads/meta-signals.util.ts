import { createHash } from 'node:crypto';

/**
 * Meta signals complete (package M0): the pure rules. No database, no Graph calls.
 *
 * Facts from Meta's developer docs (checked 2026-11-24, see README-signals.md in this folder):
 * - `event_time` may be at most 7 days before the send, for every action source; one older event
 *   makes Meta refuse the whole request. So late outcomes are never sent: they are counted.
 * - Conversion leads (instant forms, `system_generated`): an event must come after the lead was
 *   generated; hashed ph / em / fn / ln may go with the `lead_id`.
 * - Business Messaging (WhatsApp, Messenger, Instagram): `ctwa_clid`, page and scoped ids are never
 *   hashed. A WhatsApp event without `ctwa_clid` may instead carry hashed customer data plus `page_id`;
 *   Meta then matches it to an ad interaction of the past 7 days (only in some countries), and
 *   `external_id` is not used on that path.
 * - Meta drops a second event with the same `event_id` + `event_name` inside 48 hours. There is no way
 *   to update or retract an event that was sent, so a later value change is not re-sent (it would
 *   count twice): it is shown as "value changed after it was sent".
 */

// ───────────────────────────── Person attribution ─────────────────────────────

/** How another lead's ad click was found for this lead, strongest first. */
export type PersonLinkRule =
  'merged' | 'previous_deal' | 'same_customer' | 'same_phone';
export const PERSON_LINK_RULES: PersonLinkRule[] = [
  'merged',
  'previous_deal',
  'same_customer',
  'same_phone',
];

export const PERSON_ATTRIBUTION_DAYS_DEFAULT = 90;
export const PERSON_ATTRIBUTION_DAYS_RANGE = [7, 365] as const;
/** A phone on more leads than this (with different customers) is a shared number: never linked by phone. */
export const SHARED_PHONE_MAX_LEADS = 5;

/** One ad click another lead of the same person has (from meta_ad_attributions). */
export type PersonClick = {
  attributionId: string;
  leadId: string;
  clickAt: Date;
  rule: PersonLinkRule;
  adId: string | null;
  /** The click's attribution row is flagged as one of the org's own numbers or a test lead. */
  internal?: boolean;
};

export type PersonLink = {
  originLeadId: string;
  originAttributionId: string;
  rule: PersonLinkRule;
  clickAt: Date;
  adId: string | null;
};

/**
 * The click a lead without its own ad attribution reports with, or null. Rule (README-signals.md):
 * 1. only clicks of the same person: a lead merged into this one, an earlier deal in this deal's
 *    chain (previous_lead_id), a lead of the same customer, or a lead on the same phone (10+ digits,
 *    not a shared number, not the org's own);
 * 2. the click may be at most `maxAgeDays` older than this lead, and not after now;
 * 3. the strongest rule wins (merged, previous deal, same customer, same phone); within a rule the
 *    newest click wins (the last ad that brought the person back).
 */
export function pickPersonLink(
  lead: { leadId: string; createdAt: Date },
  clicks: PersonClick[],
  now: Date,
  maxAgeDays = PERSON_ATTRIBUTION_DAYS_DEFAULT,
): PersonLink | null {
  const oldest = lead.createdAt.getTime() - maxAgeDays * 86400_000;
  const usable = clicks.filter(
    (c) =>
      c.leadId !== lead.leadId &&
      !c.internal &&
      c.clickAt.getTime() >= oldest &&
      c.clickAt.getTime() <= now.getTime(),
  );
  if (!usable.length) return null;
  usable.sort(
    (a, b) =>
      PERSON_LINK_RULES.indexOf(a.rule) - PERSON_LINK_RULES.indexOf(b.rule) ||
      b.clickAt.getTime() - a.clickAt.getTime(),
  );
  const best = usable[0];
  return {
    originLeadId: best.leadId,
    originAttributionId: best.attributionId,
    rule: best.rule,
    clickAt: best.clickAt,
    adId: best.adId,
  };
}

export function readPersonAttributionDays(v: unknown): number {
  const n = Math.round(Number(v));
  if (v === undefined || v === null || !Number.isFinite(n))
    return PERSON_ATTRIBUTION_DAYS_DEFAULT;
  return Math.min(
    PERSON_ATTRIBUTION_DAYS_RANGE[1],
    Math.max(PERSON_ATTRIBUTION_DAYS_RANGE[0], n),
  );
}

// ───────────────────────────── Sales ledger → Purchase ─────────────────────────────

/** exact_and_estimated (default): exact and estimated values go; exact_only: estimated sales wait. */
export type SaleValueMode = 'exact_and_estimated' | 'exact_only';
export const SALE_VALUE_MODES: SaleValueMode[] = [
  'exact_and_estimated',
  'exact_only',
];

/** One sale of the sales ledger (modules/sales, S1) on a lead. */
export type CapiSaleRow = {
  saleId: string;
  leadId: string;
  /** A sale from a proforma invoice: the PI chain's first id, so it is the same order as the PI events. */
  orderKey: string | null;
  value: number | null;
  currency: string | null;
  standing: 'exact' | 'estimated' | 'missing';
  status: 'booked' | 'dispatched' | 'paid' | 'cancelled';
  /** When the sale happened (see saleEventTime). */
  at: Date;
};

/**
 * When a sale happened, for event_time. `sale_date` is a calendar date: a sale recorded on its own
 * date uses the moment it was recorded; a back-dated sale uses noon of its date (India-first orgs:
 * 06:30 UTC is noon IST), never in the future.
 */
export function saleEventTime(
  saleDate: string | Date,
  createdAt: Date,
  now: Date = new Date(),
): Date {
  const day =
    typeof saleDate === 'string'
      ? saleDate.slice(0, 10)
      : saleDate.toISOString().slice(0, 10);
  const createdDayIst = new Date(createdAt.getTime() + 330 * 60_000)
    .toISOString()
    .slice(0, 10);
  const at =
    day === createdDayIst ? createdAt : new Date(`${day}T06:30:00.000Z`);
  return at.getTime() > now.getTime() ? now : at;
}

/** Milestone of a ledger sale: the PI order's milestone when it came from a PI, else its own. */
export function saleMilestone(
  s: Pick<CapiSaleRow, 'saleId' | 'orderKey'>,
): string {
  return s.orderKey ? `purchase:${s.orderKey}` : `purchase:sale:${s.saleId}`;
}

/** Why a sale's Purchase is not sent (yet). null = it can go with its value. */
export type SaleHold = 'cancelled' | 'no_value' | 'estimated_off';
export function saleHold(
  s: Pick<CapiSaleRow, 'status' | 'standing' | 'value'>,
  mode: SaleValueMode,
): SaleHold | null {
  if (s.status === 'cancelled') return 'cancelled';
  if (s.standing === 'missing' || !(Number(s.value) > 0)) return 'no_value';
  if (s.standing === 'estimated' && mode === 'exact_only')
    return 'estimated_off';
  return null;
}

// ───────────────────────────── Identifiers ─────────────────────────────

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * One phone rule for every Meta event: digits only, leading zeros dropped, a bare 10-digit number is
 * Indian (+91); a number saved with "+" keeps its own country code. null = not a usable phone.
 */
export function metaPhoneDigits(
  phone: string | null | undefined,
): string | null {
  const raw = (phone || '').trim();
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits.length === 10 && !raw.startsWith('+') ? `91${digits}` : digits;
}

/** Lower-case ISO country from the phone, only where the code is unambiguous (India today). */
export function countryFromPhone(
  phone: string | null | undefined,
): string | null {
  const d = metaPhoneDigits(phone);
  return d && d.length === 12 && d.startsWith('91') ? 'in' : null;
}

const NOT_A_NAME =
  /^(unknown|customer|client|sir|madam|mam|ji|test|user|lead|null|undefined|n\/a|na)$/i;

/**
 * First and last name in Meta's form: lower case, letters only (any script), no punctuation or
 * digits. A name that is a phone number, one word that is not a name, or empty gives nothing.
 */
export function nameParts(name: string | null | undefined): {
  fn: string | null;
  ln: string | null;
} {
  const raw = (name || '').normalize('NFKC').trim();
  if (!raw || /\d{4,}/.test(raw)) return { fn: null, ln: null };
  const words = raw
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{M}]/gu, ''))
    .filter((w) => w.length >= 2 && !NOT_A_NAME.test(w));
  if (!words.length) return { fn: null, ln: null };
  return {
    fn: words[0],
    ln: words.length > 1 ? words[words.length - 1] : null,
  };
}

export const hashValue = (v: string | null | undefined): string | null =>
  v ? sha(v) : null;

/**
 * external_id: the same person gets the same id on every event, never readable. The org is part of
 * it so two orgs' ids for one person differ.
 */
export function externalIdFor(
  organizationId: string,
  personKey: string,
): string {
  return sha(`${organizationId}:${personKey}`);
}

/** Identifier kinds in one event's user_data (stored with the event; never the values). */
export function matchKeysOf(
  event: Record<string, any> | null | undefined,
): string[] {
  const u = (event?.user_data || {}) as Record<string, unknown>;
  return Object.keys(u)
    .filter(
      (k) =>
        u[k] != null &&
        u[k] !== '' &&
        !(Array.isArray(u[k]) && !(u[k] as unknown[]).length),
    )
    .sort();
}

export type MatchStrength = 'strong' | 'good' | 'fair' | 'weak';

/**
 * Our estimate of how well Meta can tie an event to the ad click, from the identifiers sent. Meta's
 * own Event Match Quality is shown in Events Manager for web events only; this is not that score.
 */
export function matchStrength(channel: string, keys: string[]): MatchStrength {
  const has = (k: string) => keys.includes(k);
  if (channel === 'lead_ads')
    return has('lead_id') ? 'strong' : has('ph') || has('em') ? 'fair' : 'weak';
  if (channel === 'ctwa') {
    if (has('ctwa_clid')) return 'strong';
    if (has('ph') && (has('em') || has('fn'))) return 'good';
    return has('ph') ? 'fair' : 'weak';
  }
  if (channel === 'messenger')
    return has('page_scoped_user_id') ? 'strong' : 'weak';
  if (channel === 'instagram') return has('ig_sid') ? 'strong' : 'weak';
  // website
  const click = has('fbc');
  const contact = has('ph') || has('em');
  if (click && contact && has('client_ip_address')) return 'strong';
  if (click && contact) return 'good';
  if (click || has('fbp')) return 'fair';
  return 'weak';
}

// ───────────────────────────── Health ─────────────────────────────

/** Funnel stage of an event, for the health panel (one row per channel and stage). */
export type SignalStage =
  | 'lead'
  | 'qualified'
  | 'visit'
  | 'purchase'
  | 'checkout'
  | 'payment'
  | 'lost'
  | 'high_intent';

/** Why an eligible outcome did not, or will not, reach Meta. Plain words in SIGNAL_REASON_TEXT. */
export type SignalReason =
  | 'too_late'
  | 'click_too_old'
  | 'no_click_id'
  | 'no_value'
  | 'estimated_off'
  | 'cancelled'
  | 'not_on_channel'
  | 'no_waba'
  | 'setup_blocked'
  | 'failed'
  | 'switched_off'
  | 'value_changed_after_send'
  | 'no_ad_attribution';

export const SIGNAL_REASON_TEXT: Record<SignalReason, string> = {
  too_late:
    'Recorded more than 7 days after it happened. Meta only takes events from the last 7 days.',
  click_too_old:
    'The ad click is older than the time allowed (7 days for chats without a click id, or the person-link limit).',
  no_click_id:
    'Ad chat arrived without a click id. Meta cannot match it to the ad unless "Report ad chats without a click id" is on.',
  no_value:
    'The sale has no amount yet. It goes to Meta once the amount is entered (within 7 days).',
  estimated_off:
    'The sale amount is estimated and only exact amounts are sent.',
  cancelled: 'The sale was cancelled before it was sent.',
  not_on_channel:
    'Meta has no event for this stage on this channel (chat ads take lead, qualified, checkout and purchase only).',
  no_waba:
    'WhatsApp Business Account ID is missing in the Conversions API settings.',
  setup_blocked:
    'Meta refused the setup (dataset or permission). Fix the setting, then resend.',
  failed: 'Meta refused the event three times.',
  switched_off: 'This event is switched off in the Conversions API settings.',
  value_changed_after_send:
    'The sale amount changed after it was sent. Meta has no way to update a sent event.',
  no_ad_attribution: 'No ad click is known for this person.',
};

export type SignalStatus = 'sent' | 'pending' | 'blocked' | 'not_sendable';

export type SignalCell = {
  channel: string;
  stage: SignalStage;
  eligible: number;
  sent: number;
  pending: number;
  blocked: number;
  notSendable: number;
  reasons: Partial<Record<SignalReason, number>>;
  valueSent: Record<string, number>;
};

export type SignalOutcome = {
  channel: string;
  stage: SignalStage;
  status: SignalStatus;
  reason?: SignalReason | null;
  value?: number | null;
  currency?: string | null;
};

/** Folds classified outcomes into the health grid (one cell per channel and stage). */
export function signalGrid(outcomes: SignalOutcome[]): SignalCell[] {
  const cells = new Map<string, SignalCell>();
  for (const o of outcomes) {
    const key = `${o.channel}|${o.stage}`;
    const cell: SignalCell = cells.get(key) || {
      channel: o.channel,
      stage: o.stage,
      eligible: 0,
      sent: 0,
      pending: 0,
      blocked: 0,
      notSendable: 0,
      reasons: {},
      valueSent: {},
    };
    cell.eligible += 1;
    if (o.status === 'sent') {
      cell.sent += 1;
      if (o.value != null && o.value > 0) {
        const cur = o.currency || '—';
        cell.valueSent[cur] =
          Math.round(((cell.valueSent[cur] || 0) + o.value) * 100) / 100;
      }
    } else if (o.status === 'pending') cell.pending += 1;
    else if (o.status === 'blocked') cell.blocked += 1;
    else cell.notSendable += 1;
    if (o.reason && o.status !== 'sent')
      cell.reasons[o.reason] = (cell.reasons[o.reason] || 0) + 1;
    cells.set(key, cell);
  }
  const order: SignalStage[] = [
    'lead',
    'qualified',
    'visit',
    'checkout',
    'purchase',
    'payment',
    'lost',
    'high_intent',
  ];
  return [...cells.values()].sort(
    (a, b) =>
      a.channel.localeCompare(b.channel) ||
      order.indexOf(a.stage) - order.indexOf(b.stage),
  );
}

/** Catch-up caps: an owner-started send of what is still inside Meta's window. */
export const CATCH_UP_MAX_EVENTS = 1000;
