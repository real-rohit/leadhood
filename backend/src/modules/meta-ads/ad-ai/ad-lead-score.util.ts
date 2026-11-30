/**
 * Meta 360 C7 — hot / warm / cold score of an ad lead, with reasons.
 *
 * Pure: the service loads the signals (form answers, facts the AI extracted, chat activity, buying
 * signals, stage, orders) and this turns them into 0–100 points, a band and the reasons a person
 * can read. The same number feeds the Meta Ads page, routing rules ("ad lead became hot") and the
 * optional Conversions API "HighIntent" event.
 */
import type { MetaAdLeadBand, MetaAdLeadScoreReason } from '../../../core/database/schema/meta_ads.js';

export const AD_SCORE_HOT_DEFAULT = 60;
export const AD_SCORE_WARM_DEFAULT = 30;
export const AD_SCORE_MAX = 100;

export type AdLeadSignals = {
  /** When the person tapped the ad / filled the form. */
  leadAt: Date | null;
  /** Lead form answers besides name / phone / email. */
  formAnswers: number;
  /** Known from the form or the chat. */
  hasQuantity: boolean;
  hasCity: boolean;
  hasBudget: boolean;
  hasTimeline: boolean;
  hasPhone: boolean;
  /** Real customer messages (auto-replies and ad prefill-only chats are not counted by the loader). */
  customerMessages: number;
  /** Median seconds the customer took to answer our messages; null = no such pair. */
  medianCustomerReplySeconds: number | null;
  lastCustomerMessageAt: Date | null;
  /** 0–100 from the org's Buying Signals (leads.ai_memory.buying_signals). */
  buyingSignals: number | null;
  /** The customer asked for a rate / quote / price. */
  askedPrice: boolean;
  qualified: boolean;
  visited: boolean;
  hasProforma: boolean;
  won: boolean;
  lost: boolean;
  quality: { test?: boolean; spam?: boolean; duplicate?: boolean; invalidPhone?: boolean };
};

export type AdLeadScore = {
  score: number;
  band: MetaAdLeadBand;
  reasons: MetaAdLeadScoreReason[];
};

export type AdScoreThresholds = { hot: number; warm: number };

/** Hot must sit above warm; both inside 1–100. Bad input falls back to the defaults. */
export function cleanThresholds(hot: unknown, warm: unknown): AdScoreThresholds {
  const n = (v: unknown, d: number) => {
    const x = Math.round(Number(v));
    return Number.isFinite(x) && x >= 1 && x <= AD_SCORE_MAX ? x : d;
  };
  const h = n(hot, AD_SCORE_HOT_DEFAULT);
  let w = n(warm, AD_SCORE_WARM_DEFAULT);
  if (w >= h) w = Math.max(1, Math.min(AD_SCORE_WARM_DEFAULT, h - 1));
  return { hot: h, warm: w };
}

export function adScoreBand(score: number, t: AdScoreThresholds): MetaAdLeadBand {
  return score >= t.hot ? 'hot' : score >= t.warm ? 'warm' : 'cold';
}

const DAY = 86400000;

export function scoreAdLead(
  s: AdLeadSignals,
  thresholds: AdScoreThresholds = { hot: AD_SCORE_HOT_DEFAULT, warm: AD_SCORE_WARM_DEFAULT },
  now: Date = new Date(),
): AdLeadScore {
  const reasons: MetaAdLeadScoreReason[] = [];
  const add = (key: string, points: number, text: string) => {
    if (points !== 0) reasons.push({ key, points, text });
  };
  const result = (score: number): AdLeadScore => ({
    score,
    band: adScoreBand(score, thresholds),
    reasons: [...reasons].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)),
  });

  // Hard stops: these are never worth a salesperson's time, whatever else they did.
  if (s.quality.test) {
    reasons.push({ key: 'test', points: 0, text: 'Test lead from Meta' });
    return { score: 0, band: 'cold', reasons };
  }
  if (s.quality.spam) {
    reasons.push({ key: 'spam', points: 0, text: 'Marked as spam' });
    return { score: 0, band: 'cold', reasons };
  }
  if (s.lost) {
    reasons.push({ key: 'lost', points: 0, text: 'Lead is in a lost stage' });
    return { score: 0, band: 'cold', reasons };
  }

  // What they told us (form or chat).
  if (s.hasQuantity) add('quantity', 12, 'Gave a quantity');
  if (s.hasBudget) add('budget', 10, 'Gave a budget');
  if (s.hasTimeline) add('timeline', 6, 'Said when they need it');
  if (s.hasCity) add('city', 5, 'Gave a city');
  if (s.formAnswers >= 3 && !s.hasQuantity && !s.hasBudget) add('form_answers', 4, 'Filled the form questions');

  // How they behave in the chat.
  if (s.customerMessages >= 1) add('replied', 10, 'Replied in the chat');
  if (s.customerMessages >= 6) add('engaged', 10, `Sent ${s.customerMessages} messages`);
  else if (s.customerMessages >= 3) add('engaged', 5, `Sent ${s.customerMessages} messages`);
  if (s.medianCustomerReplySeconds != null) {
    if (s.medianCustomerReplySeconds <= 300) add('fast_replies', 10, 'Answers within 5 minutes');
    else if (s.medianCustomerReplySeconds <= 3600) add('fast_replies', 5, 'Answers within an hour');
  }
  if (s.askedPrice) add('asked_price', 10, 'Asked for a price or quote');
  const bs = Math.max(0, Math.min(100, Number(s.buyingSignals) || 0));
  if (bs > 0) add('buying_signals', Math.round(bs * 0.25), `Buying signals ${bs}/100`);

  // How far they got.
  if (s.won) add('won', 40, 'Order won');
  else if (s.hasProforma) add('proforma', 25, 'Has a proforma invoice');
  if (s.visited) add('visited', 20, 'Visited');
  if (s.qualified) add('qualified', 15, 'Reached a qualified stage');

  // What pulls it down.
  if (s.quality.duplicate) add('duplicate', -10, 'Filled the form again (duplicate)');
  if (!s.hasPhone || s.quality.invalidPhone) add('no_phone', -5, 'No usable phone number');
  const lastTouch = s.lastCustomerMessageAt || null;
  if (!s.won) {
    if (!lastTouch && s.leadAt && now.getTime() - s.leadAt.getTime() > 2 * DAY) {
      add('never_replied', -10, 'No reply in 2 days');
    } else if (lastTouch && now.getTime() - lastTouch.getTime() > 7 * DAY) {
      add('silent', -15, 'Silent for over 7 days');
    }
  }

  const total = reasons.reduce((n, r) => n + r.points, 0);
  return result(Math.max(0, Math.min(AD_SCORE_MAX, total)));
}

// ───────────────────────── signal helpers (pure) ─────────────────────────

const QUANTITY_KEY = /quantit|qty|sq\.?\s?ft|sqft|sqm|area|size|volume|how much|how many|requirement|pieces|units|slabs|tons?\b|container/i;
const BUDGET_KEY = /budget|price range|spend|investment/i;
const TIMELINE_KEY = /timeline|when|delivery|deadline|urgen|how soon|start date|purchase time|buy(ing)? time/i;
const CITY_KEY = /city|location|town|district|pincode|pin code|zip|state|delivery place|site address/i;

/** A saved fact may be a plain value or `{ value }`; sentinels and blanks do not count. */
export function factText(v: unknown): string {
  const raw = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>).value : v;
  if (raw == null || typeof raw === 'object') return '';
  const s = String(raw).trim();
  if (!s || /^(__|n\/?a$|none$|null$|unknown$|not relevant|declined)/i.test(s)) return '';
  return s;
}

/** Which buying facts are known, from any bag of key → value (form answers, lead facts, customer data). */
export function knownBuyingFacts(bags: Array<Record<string, unknown> | null | undefined>): {
  hasQuantity: boolean;
  hasBudget: boolean;
  hasTimeline: boolean;
  hasCity: boolean;
} {
  const out = { hasQuantity: false, hasBudget: false, hasTimeline: false, hasCity: false };
  for (const bag of bags) {
    for (const [k, v] of Object.entries(bag || {})) {
      if (!factText(v)) continue;
      const key = k.replace(/_/g, ' ');
      if (QUANTITY_KEY.test(key)) out.hasQuantity = true;
      if (BUDGET_KEY.test(key)) out.hasBudget = true;
      if (TIMELINE_KEY.test(key)) out.hasTimeline = true;
      if (CITY_KEY.test(key)) out.hasCity = true;
    }
  }
  return out;
}

const PRICE_ASK = /\b(price|prices|pricing|rate|rates|quote|quotation|cost|kitna|kitne|kya rate|bhav|daam|how much)\b|₹|\bper\s?(sq\.?\s?ft|sqft|sqm)\b/i;

export function looksLikePriceAsk(text: string | null | undefined): boolean {
  return !!text && PRICE_ASK.test(text);
}

/**
 * Median seconds the customer took to answer us. `msgs` oldest first; a pair = one of our
 * messages followed by the customer's next message.
 */
export function medianCustomerReplySeconds(
  msgs: Array<{ fromCustomer: boolean; at: Date }>,
): number | null {
  const gaps: number[] = [];
  let ours: Date | null = null;
  for (const m of msgs) {
    if (!m.fromCustomer) {
      ours = m.at;
    } else if (ours) {
      gaps.push(Math.max(0, (m.at.getTime() - ours.getTime()) / 1000));
      ours = null;
    }
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return Math.round(gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2);
}
