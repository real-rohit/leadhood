import { createHash } from 'node:crypto';
import {
  countryFromPhone,
  externalIdFor,
  hashValue,
  metaPhoneDigits,
  nameParts,
  readPersonAttributionDays,
  saleHold,
  saleMilestone,
  SALE_VALUE_MODES,
  type CapiSaleRow,
  type PersonLinkRule,
  type SaleValueMode,
  type SignalReason,
} from './meta-signals.util.js';

/**
 * Meta Conversions API: tell Meta which ad leads turned into real business, so ads can be optimised
 * for qualified leads / visits / sales instead of any form fill.
 *
 * - Lead form ads → "Conversions API for CRM" (conversion leads): action_source system_generated,
 *   user_data.lead_id = the leadgen id. One event per funnel stage, starting with the raw lead.
 * - Click-to-WhatsApp ads → "Conversions API for Business Messaging": action_source
 *   business_messaging, user_data.ctwa_clid + whatsapp_business_account_id, Meta's standard names.
 *
 * - Messenger / Instagram ad chats → the same Business Messaging API with messaging_channel
 *   messenger (page_id + page_scoped_user_id) or instagram (instagram_business_account_id + ig_sid).
 * - Website leads (site form / catalog link opened from an ad) → action_source website with fbc /
 *   fbp, hashed phone and email.
 *
 * Meta drops events older than 7 days, so only milestones inside that window are sent. Events go
 * out within minutes of the CRM change (meta-capi-realtime.service); the hourly sync is a catch-up.
 */

export type CapiChannel = 'lead_ads' | 'ctwa' | 'messenger' | 'instagram' | 'website';
export const CAPI_CHANNELS: CapiChannel[] = ['lead_ads', 'ctwa', 'messenger', 'instagram', 'website'];
/** What happened. Order events carry the order in the milestone: `purchase:<orderKey>`. */
export type CapiMilestoneKind =
  | 'lead'
  | 'qualified'
  | 'visit'
  | 'purchase'
  | 'checkout'
  | 'payment'
  | 'lost'
  /** Meta 360 C7: the ad lead's score became hot (custom event, lead forms and website only). */
  | 'high_intent';
/**
 * Dedupe key part: a plain kind (once per lead), or `checkout:<orderKey>` / `purchase:<orderKey>` /
 * `payment:<paymentId>` so every order and payment of a repeat buyer is its own event.
 */
export type CapiMilestone = string;

export const milestoneKind = (m: CapiMilestone): CapiMilestoneKind =>
  String(m).split(':')[0] as CapiMilestoneKind;

/** Business Messaging only takes Meta's standard names: no visit, payment info or lost signal. */
const MESSAGING_EVENT_NAMES: Partial<Record<CapiMilestoneKind, string>> = {
  lead: 'LeadSubmitted',
  qualified: 'QualifiedLead',
  checkout: 'InitiateCheckout',
  purchase: 'Purchase',
};
const CRM_EVENT_NAMES: Partial<Record<CapiMilestoneKind, string>> = {
  lead: 'Lead',
  qualified: 'Qualified',
  visit: 'Visit',
  checkout: 'InitiateCheckout',
  payment: 'AddPaymentInfo',
  purchase: 'Purchase',
  lost: 'Disqualified',
  high_intent: 'HighIntent',
};

export const CAPI_EVENT_NAMES: Record<CapiChannel, Partial<Record<CapiMilestoneKind, string>>> = {
  lead_ads: CRM_EVENT_NAMES,
  ctwa: MESSAGING_EVENT_NAMES,
  messenger: MESSAGING_EVENT_NAMES,
  instagram: MESSAGING_EVENT_NAMES,
  website: CRM_EVENT_NAMES,
};

/** What a received payment sends: AddPaymentInfo (default), a Purchase of that amount, or nothing. */
export type CapiPaymentEvent = 'add_payment_info' | 'purchase' | 'off';
export const CAPI_PAYMENT_EVENTS: CapiPaymentEvent[] = ['add_payment_info', 'purchase', 'off'];

export const CAPI_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Keep clear of Meta's 7-day edge (clock skew, a slow batch). */
const AGE_MARGIN_MS = 60 * 60 * 1000;
export const CAPI_PARTNER = 'Leadhood';

export type CapiSettings = {
  enabled: boolean;
  datasetId: string | null;
  testEventCode: string | null;
  wabaId: string | null;
  currency: string;
  /**
   * Dataset of the WhatsApp Business Account (GET {wabaId}/dataset). Click-to-WhatsApp events must
   * go there; empty = they go to datasetId (fine when that one IS the WABA's dataset).
   */
  whatsappDatasetId: string | null;
  /** Dataset of the Page / Instagram account for Messenger and Instagram ad chats; empty = datasetId. */
  messagingDatasetId: string | null;
  /** Send within minutes of the CRM change (the hourly sync still catches what was missed). */
  realtime: boolean;
  /** PI sent → InitiateCheckout with the PI total. */
  sendCheckout: boolean;
  /**
   * add_payment_info: Purchase = accepted PI total, each payment = AddPaymentInfo.
   * purchase: each payment is a Purchase of the amount received (accepted PI sends no Purchase).
   * off: Purchase = accepted PI total, payments send nothing.
   */
  paymentEvent: CapiPaymentEvent;
  /** Lost leads → "Disqualified" so Meta learns which leads are bad. */
  sendDisqualified: boolean;
  /** Test leads send nothing, duplicates no Lead event, spam a Disqualified event. */
  skipLowQuality: boolean;
  /**
   * A hot ad lead (ad lead score) sends the custom event "HighIntent" once, so Meta can optimise
   * for leads that look like buyers before they order. Off by default (M0: code and docs agree;
   * an org that saved it on keeps it on).
   */
  sendHighIntent: boolean;
  /**
   * A form lead we messaged who has not written back after this many days, with no progress
   * (not qualified, no visit, not hot, no order), sends "Disqualified". null = off. 2–5 days:
   * Meta only takes events about leads from the last 7 days.
   */
  noReplyDays: number | null;
  /**
   * M0: every sale in the sales ledger (modules/sales) of an ad lead sends its own Purchase with the
   * sale's value; the won stage and the accepted PI then send no Purchase of their own for that
   * lead (a PI sale keeps the PI's order id, so nothing counts twice). Off = today's behaviour.
   */
  salesLedgerPurchases: boolean;
  /** Which sale values go to Meta: exact and estimated (default) or exact only. Missing never goes. */
  saleValueMode: SaleValueMode;
  /**
   * M0: a lead without its own ad click reports with the click of the same person's other lead
   * (merged lead, earlier deal, same customer, same phone). Off = only the lead's own click.
   */
  personAttribution: boolean;
  /** How much older than the lead that click may be (7–365 days, default 90). */
  personAttributionDays: number;
  /**
   * M0: send more customer details where the channel allows them: hashed email, first / last name,
   * a hashed person id and the country with lead-form and website events. Chat events never carry
   * them (Meta matches those by the click id). Off = phone (forms, website) and email (website) only.
   */
  extraIdentifiers: boolean;
  /**
   * M0: a click-to-WhatsApp chat that came without a click id reports with the hashed phone and the
   * Facebook Page id instead (Meta matches it to an ad interaction of the last 7 days, in some
   * countries only). Off = such chats are counted as "ad chat, click unknown" and not sent.
   */
  ctwaHashedFallback: boolean;
  /** Facebook Page id the WhatsApp ads run from (needed by ctwaHashedFallback). */
  ctwaPageId: string | null;
};

export type CapiEventToggles = Pick<
  CapiSettings,
  | 'sendCheckout'
  | 'paymentEvent'
  | 'sendDisqualified'
  | 'skipLowQuality'
  | 'sendHighIntent'
  | 'noReplyDays'
  | 'salesLedgerPurchases'
  | 'saleValueMode'
  | 'personAttributionDays'
>;
export const CAPI_NO_REPLY_DAYS_DEFAULT = 3;
export const CAPI_NO_REPLY_DAYS_RANGE = [2, 5] as const;
export const CAPI_DEFAULT_TOGGLES: CapiEventToggles = {
  sendCheckout: true,
  paymentEvent: 'add_payment_info',
  sendDisqualified: true,
  skipLowQuality: true,
  sendHighIntent: false,
  noReplyDays: CAPI_NO_REPLY_DAYS_DEFAULT,
  salesLedgerPurchases: false,
  saleValueMode: 'exact_and_estimated',
  personAttributionDays: 90,
};

/** Saved value → 2–5 days, null when switched off (0 / false / null), the default when never set. */
export function readNoReplyDays(v: unknown): number | null {
  if (v === undefined) return CAPI_NO_REPLY_DAYS_DEFAULT;
  if (v === null || v === false || v === 0 || v === '0' || v === '') return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return CAPI_NO_REPLY_DAYS_DEFAULT;
  return Math.min(CAPI_NO_REPLY_DAYS_RANGE[1], Math.max(CAPI_NO_REPLY_DAYS_RANGE[0], n));
}

/** Saved in metadata.capi next to the settings; write-only, never returned by readCapiSettings. */
export const CAPI_WHATSAPP_TOKEN_FIELD = 'whatsappAccessToken';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Public CAPI settings (no secrets): safe to return to the web app and MCP. currency = the saved one, else `fallbackCurrency` (the ad account's), else
 * INR; it is only used for a won lead without a PI — a PI always sends its own currency.
 */
export function readCapiSettings(
  metadata: Record<string, any> | null | undefined,
  fallbackCurrency?: string | null,
): CapiSettings {
  const c = (metadata?.capi || {}) as Record<string, any>;
  return {
    enabled: c.enabled !== false,
    datasetId: str(c.datasetId),
    testEventCode: str(c.testEventCode),
    wabaId: str(c.wabaId),
    currency: str(c.currency) || currencyCode(fallbackCurrency) || 'INR',
    whatsappDatasetId: str(c.whatsappDatasetId),
    messagingDatasetId: str(c.messagingDatasetId),
    realtime: c.realtime !== false,
    sendCheckout: c.sendCheckout !== false,
    paymentEvent: CAPI_PAYMENT_EVENTS.includes(c.paymentEvent) ? c.paymentEvent : 'add_payment_info',
    sendDisqualified: c.sendDisqualified !== false,
    skipLowQuality: c.skipLowQuality !== false,
    // Off unless saved on (an org that saved it on keeps it on).
    sendHighIntent: c.sendHighIntent === true,
    noReplyDays: readNoReplyDays(c.noReplyDays),
    salesLedgerPurchases: c.salesLedgerPurchases === true,
    saleValueMode: SALE_VALUE_MODES.includes(c.saleValueMode) ? c.saleValueMode : 'exact_and_estimated',
    personAttribution: c.personAttribution === true,
    personAttributionDays: readPersonAttributionDays(c.personAttributionDays),
    extraIdentifiers: c.extraIdentifiers === true,
    ctwaHashedFallback: c.ctwaHashedFallback === true,
    ctwaPageId: str(c.ctwaPageId),
  };
}

/** "usd " → "USD"; anything that is not a 3-letter code → null. */
export function currencyCode(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(s) ? s : null;
}

/** The separate WhatsApp token (null = use the main Meta Ads token). Server-side only. */
export function readCapiWhatsappToken(metadata: Record<string, any> | null | undefined): string | null {
  return str((metadata?.capi || {})[CAPI_WHATSAPP_TOKEN_FIELD]);
}

/** "••••x9Kq": enough to recognise a saved token, not to use it (same mask as AI keys). */
export function secretHint(secret: string | null | undefined): string | null {
  const k = (secret || '').trim();
  if (!k) return null;
  return k.length > 12 ? `••••${k.slice(-4)}` : '••••';
}

/**
 * Next value of a write-only secret from a partial update. undefined, or a masked hint sent back
 * ("••••x9Kq"), keeps the saved one; null / empty clears it; anything else replaces it.
 */
export function nextSecret(saved: string | null, input: string | null | undefined): string | null {
  if (input === undefined) return saved;
  if (input === null) return null;
  const v = String(input).trim();
  if (!v) return null;
  if (/[…•*]/.test(v)) return saved;
  return v;
}

export type CapiRoute = {
  datasetId: string | null;
  accessToken: string | null;
  datasetSource: 'whatsapp' | 'main';
  tokenSource: 'whatsapp' | 'main';
};

/**
 * Where a channel's events go. Lead form events: main dataset + Meta Ads token (unchanged).
 * Click-to-WhatsApp: the WhatsApp dataset / token when saved, else the main ones (single-dataset
 * orgs whose dataset is linked to the WABA keep working as before).
 */
export function capiRoute(
  channel: CapiChannel,
  settings: Pick<CapiSettings, 'datasetId' | 'whatsappDatasetId'> & { messagingDatasetId?: string | null },
  mainToken: string | null,
  whatsappToken: string | null,
): CapiRoute {
  if (channel === 'messenger' || channel === 'instagram') {
    // Messenger / Instagram ad chats: the Page's dataset when saved, else the main one.
    return {
      datasetId: settings.messagingDatasetId || settings.datasetId,
      accessToken: mainToken,
      datasetSource: 'main',
      tokenSource: 'main',
    };
  }
  if (channel === 'ctwa') {
    return {
      datasetId: settings.whatsappDatasetId || settings.datasetId,
      accessToken: whatsappToken || mainToken,
      datasetSource: settings.whatsappDatasetId ? 'whatsapp' : 'main',
      tokenSource: whatsappToken ? 'whatsapp' : 'main',
    };
  }
  return { datasetId: settings.datasetId, accessToken: mainToken, datasetSource: 'main', tokenSource: 'main' };
}

/** Meta error details kept on a failed Graph call (see MetaGraphError in meta-ads-graph.client). */
export type MetaErrorInfo = { message?: string; code?: number | null; subcode?: number | null };

/** Click-to-WhatsApp setup problems: retrying can't fix them until the owner changes settings. */
export type CapiSetupIssue = 'wa_dataset_missing' | 'wa_permission';

export const CAPI_SETUP_ISSUE_TEXT: Record<CapiSetupIssue, string> = {
  wa_dataset_missing:
    'WhatsApp dataset not set up: click-to-WhatsApp events must go to the dataset of the WhatsApp Business Account. Use "Find WhatsApp dataset" in Meta Ads settings.',
  wa_permission:
    'WhatsApp dataset permission missing: the token needs whatsapp_business_management and whatsapp_business_manage_events.',
};

/** Meta subcode: "No WhatsApp Business account linked to this dataset". */
export const META_SUBCODE_NO_WABA_ON_DATASET = 2804132;

export function classifyCapiError(channel: CapiChannel, err: MetaErrorInfo | null | undefined): CapiSetupIssue | null {
  if (channel !== 'ctwa' || !err) return null;
  const msg = String(err.message || '');
  if (
    err.subcode === META_SUBCODE_NO_WABA_ON_DATASET ||
    /2804132|no whatsapp business account linked/i.test(msg)
  ) {
    return 'wa_dataset_missing';
  }
  if (err.code === 200 || err.code === 10 || /whatsapp_business_manage|permission/i.test(msg)) {
    return 'wa_permission';
  }
  return null;
}

/** Stored text of a setup failure: what to do first, then Meta's own words. */
export function capiSetupErrorText(issue: CapiSetupIssue, metaMessage: string | null | undefined): string {
  const meta = String(metaMessage || '').trim();
  return (meta ? `${CAPI_SETUP_ISSUE_TEXT[issue]} (Meta: ${meta})` : CAPI_SETUP_ISSUE_TEXT[issue]).slice(0, 1000);
}

/** Reads the issue back from a stored error text (rows written before this change included). */
export function setupIssueOfStoredError(error: string | null | undefined): CapiSetupIssue | null {
  const e = String(error || '');
  if (!e) return null;
  if (e.startsWith('WhatsApp dataset not set up') || /2804132|no whatsapp business account linked/i.test(e)) {
    return 'wa_dataset_missing';
  }
  if (e.startsWith('WhatsApp dataset permission missing')) return 'wa_permission';
  return null;
}

const CHAT_CHANNELS: ReadonlySet<CapiChannel> = new Set(['ctwa', 'messenger', 'instagram']);

/**
 * When a lead counts as bad for Meta ("Disqualified"), or null. Junk signs win: spam (fake name,
 * repeat submits, outside the service areas), no way to reach the person, a fake number or one
 * that is not on WhatsApp; these only while the lead made no progress. Then a lost stage. Last, a
 * lead we messaged who never wrote back within noReplyDays. Nothing is ever sent for a won lead.
 */
export function disqualifyAt(
  row: CapiLeadRow,
  channel: CapiChannel,
  q: CapiLeadQuality,
  hasOrders: boolean,
  noReplyDays: number | null,
  now: Date,
): Date | null {
  if (!row.createdTime || row.wonAt) return null;
  const leadAt = row.createdTime.getTime();
  const progressed = !!(row.qualifiedAt || row.firstVisitAt || row.hotAt || hasOrders);
  if (q.spam) return new Date(leadAt + 1000);
  if (!progressed && (q.noContact || q.invalidPhone || row.notOnWhatsapp)) return new Date(leadAt + 1000);
  if (row.lostAt) return row.lostAt;
  if (noReplyDays && !progressed && row.customerMessages != null && (row.ourMessages ?? 0) > 0) {
    const replies = row.customerMessages - (CHAT_CHANNELS.has(channel) ? 1 : 0);
    const due = leadAt + noReplyDays * 86400_000;
    if (replies <= 0 && due <= now.getTime()) return new Date(due);
  }
  return null;
}

/** Dataset id from GET/POST {wabaId}/dataset ({ data: [{ id }] } or { id }). */
export function datasetIdFromResponse(res: unknown): string | null {
  const r = (res || {}) as Record<string, any>;
  const first = Array.isArray(r.data) ? r.data.find((d: any) => d && d.id) : null;
  const id = first?.id ?? r.id;
  return id != null && /^\d{6,20}$/.test(String(id)) ? String(id) : null;
}

/** One ad lead with its funnel milestones (from funnelCte + meta_ad_attributions). */
export type CapiLeadRow = {
  leadId: string;
  source: string; // meta_ad_attributions.source: lead_ads | referral
  metaLeadId: string | null;
  ctwaClid: string | null;
  phone: string | null;
  createdTime: Date | null; // form fill / first ad message
  qualifiedAt: Date | null;
  firstVisitAt: Date | null;
  wonAt: Date | null;
  saleValue: number | null;
  /** Messenger / Instagram ad chat: who to name in the event. */
  messaging?: { channel: 'messenger' | 'instagram'; pageId: string; userId: string } | null;
  /** Website lead: click ids and browser details captured with the form / catalog visit. */
  web?: CapiWebIdentity | null;
  email?: string | null;
  /** The lead now sits in a lost stage since this time. */
  lostAt?: Date | null;
  /** The ad lead score first became hot at this time (meta_ad_lead_scores.hot_at). */
  hotAt?: Date | null;
  /**
   * Customer messages in the lead's chat since the ad touch (auto-replies left out; for chat ads
   * this includes the opening message). null = the lead has no chat, so no judgement.
   */
  customerMessages?: number | null;
  /** Messages the AI or the team sent in that chat since the ad touch. */
  ourMessages?: number | null;
  /** The number is confirmed not on WhatsApp (chat label, or WhatsApp's own "does not exist"). */
  notOnWhatsapp?: boolean;
  /**
   * Lead-quality flags: meta_ad_attributions.quality_flags (written by the lead form intake),
   * with metadata.quality as the older place. See readAttributionQuality.
   */
  quality?: CapiLeadQuality | null;
  /** The once-per-lead won "Purchase" already went to Meta (before the lead had a PI). */
  legacyPurchaseSent?: boolean;
  /** Lead name, for hashed first / last name (extraIdentifiers). */
  name?: string | null;
  /**
   * M0: this lead reports with another lead's click (same person). createdTime / ids are that click's;
   * the lead's own Lead, Disqualified and HighIntent are never sent (they belong to the origin lead).
   */
  linked?: { originLeadId: string; rule: PersonLinkRule } | null;
  /**
   * M0: click-to-WhatsApp chat without a click id, reported by hashed phone + Page id (ctwaHashedFallback).
   */
  ctwaHashed?: { pageId: string } | null;
};

/**
 * What each flag does to the events (only while "skip low quality" is on):
 * - test, internalPhone: nothing is sent (Meta's test tool, or one of the org's own numbers).
 * - duplicate: no Lead event (the person is already a lead); later stages still go.
 * - spam, noContact, invalidPhone: Lead + Disqualified, so Meta learns the ad brought a bad lead
 *   (noContact and invalidPhone only while the lead has made no progress: not qualified, no visit,
 *   not hot, no order).
 */
export type CapiLeadQuality = {
  test?: boolean;
  duplicate?: boolean;
  /** Set by the lead-form intake: fake name, 3+ submits in 24 hours, or outside the service areas. */
  spam?: boolean;
  invalidPhone?: boolean;
  internalPhone?: boolean;
  noContact?: boolean;
};

export type CapiWebIdentity = {
  fbc: string | null;
  fbp: string | null;
  userAgent: string | null;
  ip: string | null;
  url: string | null;
  /** M5: event id of the browser pixel's Lead for this form fill (same id = Meta counts it once). */
  leadEventId?: string | null;
  /** M5: the visitor's pixel consent on that page; denied = no website event goes to Meta. */
  consent?: 'granted' | 'denied' | null;
};

/** One order = the newest version of a proforma invoice chain (orderKey = the first version's id). */
export type CapiOrderRow = {
  leadId: string;
  orderKey: string;
  currency: string | null;
  grandTotal: number;
  /** First time any version was sent to the buyer. */
  sentAt: Date | null;
  /** Accepted (or fully paid without an accept): the order is real from here. */
  orderAt: Date | null;
  payments: Array<{ id: string; amount: number; at: Date }>;
};

export type CapiCandidate = {
  leadId: string;
  channel: CapiChannel;
  milestone: CapiMilestone;
  eventName: string;
  eventTime: Date;
  metaLeadId: string | null;
  ctwaClid: string | null;
  phone: string | null;
  value: number | null;
  /** Currency of `value`; null = the org's CAPI currency. */
  currency?: string | null;
  messaging?: CapiLeadRow['messaging'];
  web?: CapiWebIdentity | null;
  email?: string | null;
  name?: string | null;
  /** M0: the lead whose click this event uses, when not this lead. Part of the event id. */
  originLeadId?: string | null;
  /** M0: the sales-ledger sale behind a Purchase. */
  saleId?: string | null;
  valueStanding?: 'exact' | 'estimated' | null;
  /** M0: WhatsApp event by hashed customer data + Page id (no click id). */
  ctwaHashed?: { pageId: string } | null;
  /** M0 audit only (buildCapiCandidates with audit): why this one cannot go. */
  notSendable?: SignalReason | null;
};

export function isLeadgenId(id: string | null | undefined): id is string {
  return typeof id === 'string' && /^\d{15,17}$/.test(id);
}

export function channelOf(row: Pick<CapiLeadRow, 'source' | 'metaLeadId' | 'ctwaClid'>): CapiChannel | null {
  if (row.source === 'lead_ads' && isLeadgenId(row.metaLeadId)) return 'lead_ads';
  if (row.ctwaClid) return 'ctwa';
  if ((row as CapiLeadRow).ctwaHashed?.pageId) return 'ctwa';
  const m = (row as CapiLeadRow).messaging;
  if (m && m.pageId && m.userId && (m.channel === 'messenger' || m.channel === 'instagram')) return m.channel;
  const w = (row as CapiLeadRow).web;
  // M5: a visitor who refused (or never allowed) the pixel on that page is not reported to Meta.
  if (row.source === 'website' && w && (w.fbc || w.fbp) && w.consent !== 'denied') return 'website';
  return null;
}

/** Event name of a milestone on a channel (null = this channel has no such event). */
export function capiEventName(
  channel: CapiChannel,
  kind: CapiMilestoneKind,
  paymentEvent: CapiPaymentEvent = 'add_payment_info',
): string | null {
  if (kind === 'payment') {
    if (paymentEvent === 'off') return null;
    if (paymentEvent === 'purchase') return CAPI_EVENT_NAMES[channel].purchase || null;
  }
  return CAPI_EVENT_NAMES[channel][kind] || null;
}

/**
 * Events each lead should have sent by now. Stages never come before the lead itself (Meta discards
 * those), and nothing older than 7 days or in the future is returned.
 *
 * Orders (proforma invoices) add, per order: InitiateCheckout when the PI was sent, Purchase with the
 * PI total when it was accepted, and one event per payment (see CapiPaymentEvent). A lead with a PI
 * gets its Purchase from the PI, not from the won stage, so the value is the real order value and a
 * repeat order counts again.
 */
export function buildCapiCandidates(
  rows: CapiLeadRow[],
  now: Date,
  extra: {
    orders?: CapiOrderRow[];
    /** M0: sales-ledger sales of these leads (used when toggles.salesLedgerPurchases is on). */
    sales?: CapiSaleRow[];
    toggles?: Partial<CapiEventToggles>;
    /**
     * M0 health / dry run: also return what cannot go (too late, held sale, stage the channel has no
     * event for), each with `notSendable` set. Sending never uses this.
     */
    audit?: boolean;
  } = {},
): CapiCandidate[] {
  const out: CapiCandidate[] = [];
  const t = { ...CAPI_DEFAULT_TOGGLES, ...(extra.toggles || {}) };
  const oldest = now.getTime() - CAPI_MAX_AGE_MS + AGE_MARGIN_MS;
  const ordersByLead = new Map<string, CapiOrderRow[]>();
  for (const o of extra.orders || []) {
    const list = ordersByLead.get(o.leadId) || [];
    list.push(o);
    ordersByLead.set(o.leadId, list);
  }
  const salesByLead = new Map<string, CapiSaleRow[]>();
  if (t.salesLedgerPurchases) {
    for (const s of extra.sales || []) {
      const list = salesByLead.get(s.leadId) || [];
      list.push(s);
      salesByLead.set(s.leadId, list);
    }
  }
  for (const row of rows) {
    const channel = channelOf(row);
    if (!channel || !row.createdTime) continue;
    const q: CapiLeadQuality = (t.skipLowQuality && row.quality) || {};
    if (q.test || q.internalPhone) continue;
    const leadAt = row.createdTime.getTime();
    const orders = ordersByLead.get(row.leadId) || [];
    const sales = salesByLead.get(row.leadId) || [];
    const ledger = t.salesLedgerPurchases && sales.length > 0;
    const linked = !!row.linked;
    // A chat without a click id is matched by Meta to an ad interaction of the last 7 days only; a
    // linked click may be at most personAttributionDays older than the outcome.
    const clickLimitMs = row.ctwaHashed ? CAPI_MAX_AGE_MS - AGE_MARGIN_MS : linked ? t.personAttributionDays * 86400_000 : null;
    const push = (
      milestone: CapiMilestone,
      at: Date | null | undefined,
      value: number | null = null,
      currency: string | null = null,
      more: { saleId?: string; valueStanding?: 'exact' | 'estimated' | null; hold?: SignalReason | null } = {},
    ) => {
      const kind = milestoneKind(milestone);
      const eventName = capiEventName(channel, kind, t.paymentEvent);
      if (!at) return;
      if (!eventName) {
        if (extra.audit && (kind === 'visit' || kind === 'lost' || kind === 'high_intent')) {
          out.push(auditOnly(row, channel, milestone, kind, at, 'not_on_channel'));
        }
        return;
      }
      // A lead qualified before it filled the form counts from the form fill.
      const time = Math.min(now.getTime(), kind === 'lead' ? leadAt : Math.max(at.getTime(), leadAt + 1000));
      let notSendable: SignalReason | null = more.hold || null;
      if (!notSendable && time < oldest) notSendable = 'too_late';
      if (!notSendable && clickLimitMs != null && time - leadAt > clickLimitMs) notSendable = 'click_too_old';
      if (notSendable && !extra.audit) return;
      out.push({
        leadId: row.leadId,
        channel,
        milestone,
        eventName,
        eventTime: new Date(time),
        metaLeadId: channel === 'lead_ads' ? row.metaLeadId : null,
        ctwaClid: channel === 'ctwa' ? row.ctwaClid : null,
        phone: row.phone,
        value: value != null && value > 0 ? value : null,
        currency: value != null && value > 0 ? currencyCode(currency) : null,
        messaging: channel === 'messenger' || channel === 'instagram' ? row.messaging : null,
        web: channel === 'website' ? row.web : null,
        email: row.email || null,
        name: row.name || null,
        originLeadId: row.linked?.originLeadId || null,
        saleId: more.saleId || null,
        valueStanding: more.valueStanding ?? null,
        ctwaHashed: channel === 'ctwa' && !row.ctwaClid ? row.ctwaHashed || null : null,
        ...(extra.audit ? { notSendable } : {}),
      });
    };

    // A linked lead reports only its own progress: the Lead, Disqualified and HighIntent belong to the
    // lead that clicked the ad.
    if (!q.duplicate && !linked) push('lead', row.createdTime);
    push('qualified', row.qualifiedAt);
    push('visit', row.firstVisitAt);
    // Won stage: only while the lead has no PI and no ledger sale (those report the real value).
    if (!orders.length && !ledger) push('purchase', row.wonAt, row.saleValue);
    // Hot ad lead: once per lead, never for spam or a lead that is already lost.
    if (t.sendHighIntent && !linked && row.hotAt && !q.spam && !(row.lostAt && !row.wonAt)) push('high_intent', row.hotAt);
    if (t.sendDisqualified && !linked) {
      const disqualifiedAt = disqualifyAt(row, channel, q, orders.length > 0 || ledger, t.noReplyDays, now);
      if (disqualifiedAt) push('lost', disqualifiedAt);
    }

    // Sales ledger: one Purchase per sale with its value. A PI sale keeps the PI order's milestone, so
    // a Purchase already sent for that PI is not sent again. The won-stage Purchase already sent counts
    // as the first sale.
    if (ledger) {
      const byTime = [...sales].sort((a, b) => a.at.getTime() - b.at.getTime());
      let first = true;
      for (const s of byTime) {
        // A sale dated before the ad click (more than a day) was not brought by that ad.
        const beforeClick = s.at.getTime() < leadAt - 86400_000;
        const hold = beforeClick ? 'no_ad_attribution' : saleHold(s, t.saleValueMode);
        if (hold === 'cancelled' && !extra.audit) continue;
        const counts = hold !== 'cancelled' && !beforeClick;
        const covered = first && counts && row.legacyPurchaseSent === true;
        if (counts) first = false;
        if (covered) continue;
        push(saleMilestone(s), s.at, hold ? null : s.value, s.currency, {
          saleId: s.saleId,
          valueStanding: s.standing === 'missing' ? null : s.standing,
          hold,
        });
      }
    }

    const byTime = [...orders].sort(
      (a, b) => (a.orderAt?.getTime() ?? Infinity) - (b.orderAt?.getTime() ?? Infinity),
    );
    byTime.forEach((o, i) => {
      if (t.sendCheckout) push(`checkout:${o.orderKey}`, o.sentAt, o.grandTotal, o.currency);
      if (t.paymentEvent === 'purchase') {
        for (const p of o.payments) push(`payment:${p.id}`, p.at, p.amount, o.currency);
        return;
      }
      // The won-stage Purchase already told Meta about this lead's first order: don't count it twice.
      // With the sales ledger on, the ledger's sales are the Purchases (a PI sale uses this order's id).
      const coveredByLegacy = i === 0 && row.legacyPurchaseSent === true;
      if (!coveredByLegacy && !ledger) push(`purchase:${o.orderKey}`, o.orderAt, o.grandTotal, o.currency);
      if (t.paymentEvent === 'add_payment_info') {
        for (const p of o.payments) push(`payment:${p.id}`, p.at, p.amount, o.currency);
      }
    });
  }
  return out;
}

/** An audit-only entry: a stage the channel has no event for (health panel, never sent). */
function auditOnly(
  row: CapiLeadRow,
  channel: CapiChannel,
  milestone: CapiMilestone,
  kind: CapiMilestoneKind,
  at: Date,
  reason: SignalReason,
): CapiCandidate {
  return {
    leadId: row.leadId,
    channel,
    milestone,
    eventName: CRM_EVENT_NAMES[kind] || kind,
    eventTime: at,
    metaLeadId: null,
    ctwaClid: null,
    phone: null,
    value: null,
    originLeadId: row.linked?.originLeadId || null,
    notSendable: reason,
  };
}

/**
 * Meta wants digits with the country code, no "+" or zeros in front, then SHA-256 (one phone rule:
 * metaPhoneDigits).
 */
export function hashPhone(phone: string | null | undefined): string | null {
  const digits = metaPhoneDigits(phone);
  if (!digits) return null;
  return createHash('sha256').update(digits).digest('hex');
}

/** Meta wants the email trimmed and lower-cased, then SHA-256. */
export function hashEmail(email: string | null | undefined): string | null {
  const e = (email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return null;
  return createHash('sha256').update(e).digest('hex');
}

/**
 * Stable per lead, channel and milestone; an order milestone carries the order key, so the same
 * order is never counted twice and a second order is a new event.
 */
export function capiEventId(
  c: Pick<CapiCandidate, 'leadId' | 'channel' | 'milestone'> & {
    originLeadId?: string | null;
    saleId?: string | null;
    web?: Pick<CapiWebIdentity, 'leadEventId'> | null;
  },
): string {
  // M5: the website Lead uses the browser pixel's event id, so the pixel's Lead and ours count once.
  if (c.channel === 'website' && c.milestone === 'lead' && !c.originLeadId && c.web?.leadEventId) return c.web.leadEventId;
  // A ledger sale: the same id wherever the sale is linked (a re-linked or merged sale stays one event).
  if (c.saleId && c.milestone.startsWith('purchase:sale:')) return `${c.channel}:sale:${c.saleId}`;
  // A linked lead's stage uses the clicking lead's id: Meta drops a repeat of the same stage.
  return `${c.channel}:${c.originLeadId || c.leadId}:${c.milestone}`;
}

/**
 * Extra customer details (M0 extraIdentifiers) for lead-form and website events: hashed email,
 * first / last name, a hashed person id and the country. Never for chat events.
 */
function extraUserData(
  c: CapiCandidate,
  ctx: { organizationId?: string | null; extraIdentifiers?: boolean },
  withExternalId: boolean,
): Record<string, any> {
  if (!ctx.extraIdentifiers) return {};
  const out: Record<string, any> = {};
  const em = hashEmail(c.email);
  if (em) out.em = [em];
  const { fn, ln } = nameParts(c.name);
  if (fn) out.fn = [hashValue(fn)];
  if (ln) out.ln = [hashValue(ln)];
  const country = countryFromPhone(c.phone);
  if (country) out.country = [hashValue(country)];
  if (withExternalId && ctx.organizationId) out.external_id = [externalIdFor(ctx.organizationId, c.originLeadId || c.leadId)];
  return out;
}

/** One Meta event object. Returns null when the channel can't be sent (no WABA id for WhatsApp). */
export function buildCapiEvent(
  c: CapiCandidate,
  settings: Pick<CapiSettings, 'wabaId' | 'currency'> & { extraIdentifiers?: boolean },
  ctx: { organizationId?: string | null } = {},
): Record<string, any> | null {
  const more = { organizationId: ctx.organizationId, extraIdentifiers: settings.extraIdentifiers === true };
  const eventTime = Math.floor(c.eventTime.getTime() / 1000);
  const custom: Record<string, any> = {};
  if (c.value != null) {
    custom.value = c.value;
    custom.currency = currencyCode(c.currency) || settings.currency;
  }
  const kind = milestoneKind(c.milestone);
  if (c.saleId && c.milestone.startsWith('purchase:sale:')) custom.order_id = c.saleId;
  else if (kind !== c.milestone) custom.order_id = c.milestone.slice(kind.length + 1);
  if (c.channel === 'lead_ads') {
    const ph = hashPhone(c.phone);
    return {
      event_name: c.eventName,
      event_time: eventTime,
      event_id: capiEventId(c),
      action_source: 'system_generated',
      user_data: { lead_id: c.metaLeadId, ...(ph ? { ph: [ph] } : {}), ...extraUserData(c, more, true) },
      custom_data: { event_source: 'crm', lead_event_source: CAPI_PARTNER, ...custom },
    };
  }
  if (c.channel === 'website') {
    const w = c.web;
    // Meta refuses website events without the browser's user agent.
    if (!w || !w.userAgent || (!w.fbc && !w.fbp)) return null;
    const ph = hashPhone(c.phone);
    const em = hashEmail(c.email);
    return {
      event_name: c.eventName,
      event_time: eventTime,
      event_id: capiEventId(c),
      action_source: 'website',
      ...(w.url ? { event_source_url: w.url } : {}),
      user_data: {
        ...(w.fbc ? { fbc: w.fbc } : {}),
        ...(w.fbp ? { fbp: w.fbp } : {}),
        ...(ph ? { ph: [ph] } : {}),
        ...(em ? { em: [em] } : {}),
        ...extraUserData(c, more, true),
        client_user_agent: w.userAgent,
        ...(w.ip ? { client_ip_address: w.ip } : {}),
      },
      custom_data: { lead_event_source: CAPI_PARTNER, ...custom },
    };
  }
  if (c.channel === 'messenger' || c.channel === 'instagram') {
    const m = c.messaging;
    if (!m || !m.pageId || !m.userId) return null;
    return {
      event_name: c.eventName,
      event_time: eventTime,
      event_id: capiEventId(c),
      action_source: 'business_messaging',
      messaging_channel: c.channel,
      user_data:
        c.channel === 'messenger'
          ? { page_id: m.pageId, page_scoped_user_id: m.userId }
          : { instagram_business_account_id: m.pageId, ig_sid: m.userId },
      ...(Object.keys(custom).length ? { custom_data: custom } : {}),
    };
  }
  if (!settings.wabaId) return null;
  if (!c.ctwaClid) {
    // No click id: hashed customer data + the Page id (Business Messaging docs); never external_id.
    const ph = hashPhone(c.phone);
    if (!c.ctwaHashed?.pageId || !ph) return null;
    const em = hashEmail(c.email);
    const { fn, ln } = nameParts(c.name);
    const country = countryFromPhone(c.phone);
    return {
      event_name: c.eventName,
      event_time: eventTime,
      event_id: capiEventId(c),
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: {
        whatsapp_business_account_id: settings.wabaId,
        page_id: c.ctwaHashed.pageId,
        ph: [ph],
        ...(em ? { em: [em] } : {}),
        ...(fn ? { fn: [hashValue(fn)] } : {}),
        ...(ln ? { ln: [hashValue(ln)] } : {}),
        ...(country ? { country: [hashValue(country)] } : {}),
      },
      ...(Object.keys(custom).length ? { custom_data: custom } : {}),
    };
  }
  return {
    event_name: c.eventName,
    event_time: eventTime,
    event_id: capiEventId(c),
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: { whatsapp_business_account_id: settings.wabaId, ctwa_clid: c.ctwaClid },
    ...(Object.keys(custom).length ? { custom_data: custom } : {}),
  };
}

/**
 * Request body as JSON text. lead_id goes out as a bare number (Meta's spec), written from the
 * digits so 17-digit ids don't lose precision in a JS number.
 */
export function capiRequestBody(events: Record<string, any>[], testEventCode?: string | null): string {
  const body: Record<string, any> = { data: events, partner_agent: CAPI_PARTNER };
  if (testEventCode) body.test_event_code = testEventCode;
  return JSON.stringify(body).replace(/"lead_id":"(\d{15,17})"/g, '"lead_id":$1');
}

/**
 * Brain History undo (WS-M): a lead whose LATEST stage write is an `undo` timeline row had its
 * stage reverted after the funnel saw the move. Its milestones are not sent to Meta until a person
 * moves it again (then the latest row is a `stage_change` and the lead is back in the queue).
 * `latestTypeByLead` = `lead_activities.type` of the newest `stage_change` / `undo` row per lead.
 */
export function dropUndoneStageLeads<T extends { leadId: string }>(
  candidates: T[],
  latestTypeByLead: ReadonlyMap<string, string>,
): T[] {
  return candidates.filter((c) => latestTypeByLead.get(c.leadId) !== 'undo');
}

/** Click ids and UTM tags a public page sends with a lead form or a catalog visit. */
export type MetaWebClick = {
  fbclid: string | null;
  fbc: string | null;
  fbp: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  adId: string | null;
  adsetId: string | null;
  campaignId: string | null;
  url: string | null;
  /** M5: the browser pixel's Lead event id for this form fill. */
  leadEventId?: string | null;
  /** M5: pixel consent on the page (absent when the business has no pixel on it). */
  consent?: 'granted' | 'denied' | null;
};

const clipStr = (v: unknown, max: number) => {
  const x = typeof v === 'string' ? v.trim() : '';
  return x ? x.slice(0, max) : null;
};
const metaId = (v: unknown) => {
  const x = clipStr(v, 40);
  return x && /^\d{6,25}$/.test(x) ? x : null;
};

/**
 * Cleans what the browser sent (never trusted). fbc is built from fbclid when the _fbc cookie is
 * missing (Meta's format: fb.1.<click time ms>.<fbclid>). Ad ids come from ad_id / adset_id /
 * campaign_id URL tags, or from utm_content / utm_term / utm_campaign when those hold Meta ids
 * ({{ad.id}}, {{adset.id}}, {{campaign.id}} in the ad's URL parameters). Null = nothing useful.
 */
export function cleanMetaWebClick(input: unknown, now: Date = new Date()): MetaWebClick | null {
  if (!input || typeof input !== 'object') return null;
  const b = input as Record<string, unknown>;
  const fbclid = clipStr(b.fbclid, 500);
  const cookieFbc = clipStr(b.fbc, 600);
  const fbc = cookieFbc && /^fb\.\d\.\d+\..+/.test(cookieFbc) ? cookieFbc : fbclid ? `fb.1.${now.getTime()}.${fbclid}` : null;
  const rawFbp = clipStr(b.fbp, 120);
  const fbp = rawFbp && /^fb\.\d\.\d+\.\d+$/.test(rawFbp) ? rawFbp : null;
  const url = clipStr(b.url, 1000);
  const click: MetaWebClick = {
    fbclid,
    fbc,
    fbp,
    utmSource: clipStr(b.utmSource ?? b.utm_source, 120),
    utmMedium: clipStr(b.utmMedium ?? b.utm_medium, 120),
    utmCampaign: clipStr(b.utmCampaign ?? b.utm_campaign, 200),
    utmContent: clipStr(b.utmContent ?? b.utm_content, 200),
    utmTerm: clipStr(b.utmTerm ?? b.utm_term, 200),
    adId: metaId(b.adId ?? b.ad_id) || metaId(b.utmContent ?? b.utm_content),
    adsetId: metaId(b.adsetId ?? b.adset_id) || metaId(b.utmTerm ?? b.utm_term),
    campaignId: metaId(b.campaignId ?? b.campaign_id) || metaId(b.utmCampaign ?? b.utm_campaign),
    url: url && /^https?:\/\//i.test(url) ? url : null,
    leadEventId: typeof b.leadEventId === 'string' && /^px\.[A-Za-z0-9_-]{12,60}$/.test(b.leadEventId) ? b.leadEventId : null,
    consent: b.consent === 'granted' || b.consent === 'denied' ? b.consent : null,
  };
  const useful = click.fbc || click.fbp || click.utmSource || click.utmCampaign || click.adId || click.campaignId;
  return useful ? click : null;
}

/** The visit came from a Meta ad: a click id, Meta ad ids in the URL, or a Meta utm_source. */
export function isMetaAdClick(click: MetaWebClick | null | undefined): boolean {
  if (!click) return false;
  if (click.fbclid || click.fbc || click.adId || click.adsetId || click.campaignId) return true;
  return /^(facebook|fb|instagram|ig|meta|messenger|audience[_ ]?network)$/i.test(click.utmSource || '');
}

const CAPI_QUALITY_KEYS = ['test', 'duplicate', 'spam', 'invalidPhone', 'internalPhone', 'noContact'] as const;

/**
 * Lead-quality flags of one attribution row: the quality_flags column (lead form intake) first,
 * metadata.quality / metadata.isTest… as the older place. A flag set in either one counts.
 * Null when no flag is set.
 */
export function readAttributionQuality(
  metadata: Record<string, any> | null | undefined,
  qualityFlags?: Record<string, any> | null,
): CapiLeadQuality | null {
  const m = metadata && typeof metadata === 'object' ? metadata : {};
  const col = qualityFlags && typeof qualityFlags === 'object' ? qualityFlags : {};
  const q = (m.quality && typeof m.quality === 'object' ? m.quality : {}) as Record<string, any>;
  const out: CapiLeadQuality = {};
  for (const k of CAPI_QUALITY_KEYS) {
    if (col[k] === true || q[k] === true || m[k] === true || m[`is${k[0].toUpperCase()}${k.slice(1)}`] === true) {
      out[k] = true;
    }
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Lead quality for one ad lead: `meta_ad_attributions.quality_flags` (written by the lead-form
 * intake: test, duplicate, internalPhone, ...) together with `metadata.quality`. One of the
 * org's own numbers counts like a test lead (nothing is sent). `hasFirstForm` = the lead has
 * another form submission that was not a repeat, so it is not a duplicate as a whole.
 */
export function capiLeadQuality(
  metadata: Record<string, any> | null | undefined,
  qualityFlags: Record<string, any> | null | undefined,
  hasFirstForm = false,
): CapiLeadRow['quality'] {
  // All flags (column first, metadata as the older place); a "duplicate" form does not block the
  // Lead when this lead also has a first, non-repeat form submission (that one carries the Lead).
  const q = readAttributionQuality(metadata, qualityFlags);
  if (!q) return null;
  if (q.duplicate && hasFirstForm) {
    const { duplicate: _dup, ...rest } = q;
    return Object.values(rest).some(Boolean) ? rest : null;
  }
  return q;
}

/** Wait a little so the attribution row, stage write and PI update of one action are all saved. */
export const CAPI_REALTIME_DELAY_MS = 45_000;
const CAPI_REALTIME_WINDOW_MS = 60_000;

/**
 * One queued send per org and minute: every signal inside the window maps to the same job id, so
 * a burst (import, bulk stage move) becomes a single batched send.
 */
export function capiRealtimeJobId(organizationId: string, nowMs: number): string {
  return `meta-capi-${organizationId}-${Math.floor(nowMs / CAPI_REALTIME_WINDOW_MS)}`;
}
