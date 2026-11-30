/**
 * F4: "rate on request" without stopping the AI. Pure rules, no Nest, no DB.
 *
 * A lot whose price is on request is not a reason to hand the whole chat over: the AI sends the
 * photos and facts it has, says the team shares this lot's rate, asks what a quote still needs,
 * and raises a rate request (a task for the team, optionally a group ping) that does NOT pause
 * the AI. A rate the team then writes (in the chat, or on the task) is a source for that chat.
 * Real hand-overs (a person asked for, discount past the limit, an order or payment) are untouched.
 */
import {
  normaliseThicknessInText,
  type ProductUnitSettings,
} from '../../products/units/length-units.util.js';

export const RATE_REQUEST_TOOL = 'request_rate';
export const RATE_REQUEST_TASK_TYPE = 'rate_request';
export const PRICE_ON_REQUEST = 'Price on Request';

/** organizations.settings.chatBrainV3Rates */
export interface RateRequestSettings {
  /** Rate requests instead of a hand-over for a price on request (default on). */
  enabled: boolean;
  /** The AI may say the business's own range (category / family range, priced lots of the same family). */
  showRanges: boolean;
  /** WhatsApp group (whatsapp_groups.id) that also gets a short line per request; null = none. */
  groupId: string | null;
}

export const DEFAULT_RATE_SETTINGS: RateRequestSettings = {
  enabled: true,
  showRanges: false,
  groupId: null,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveRateSettings(raw: unknown): RateRequestSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    showRanges: r.showRanges === true,
    groupId: typeof r.groupId === 'string' && UUID.test(r.groupId) ? r.groupId : null,
  };
}

export const isOnRequest = (p: { basePrice?: unknown } | null | undefined) =>
  !!p && (p.basePrice === PRICE_ON_REQUEST || p.basePrice === null || Number(p.basePrice) === 0);

function familyRange(products: any[], categoryName: string | null | undefined): string | null {
  if (!categoryName) return null;
  const priced = products
    .filter((p) => p?.categoryName === categoryName && !isOnRequest(p))
    .map((p) => ({ n: Number(p.basePrice), unit: String(p.unit || ''), cur: String(p.currency || '') }))
    .filter((p) => Number.isFinite(p.n) && p.n > 0);
  if (priced.length < 2) return null;
  const units = new Set(priced.map((p) => `${p.cur}|${p.unit}`));
  if (units.size !== 1) return null;
  const lo = Math.min(...priced.map((p) => p.n));
  const hi = Math.max(...priced.map((p) => p.n));
  if (lo === hi) return null;
  const [cur, unit] = [...units][0].split('|');
  return `${cur ? `${cur} ` : ''}${lo} to ${hi}${unit ? ` per ${unit}` : ''}`;
}

/**
 * search_products result as the v3 model sees it: thickness with its unit (the business's rule),
 * and for a price-on-request lot the plain instruction plus (when the business allows) its
 * family range. With ranges off, a category range never sits next to an on-request lot.
 */
export function shapeSearchResult(
  content: Record<string, any>,
  opts: { rates: RateRequestSettings; units: ProductUnitSettings },
): { content: Record<string, any>; onRequestIds: string[] } {
  const products: any[] = Array.isArray(content?.products) ? content.products : [];
  const rule = opts.units.thickness;
  const onRequestIds: string[] = [];
  const shaped = products.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const q: Record<string, any> = { ...p };
    if (typeof q.description === 'string') q.description = normaliseThicknessInText(q.description, rule);
    if (isOnRequest(q) && typeof q.id === 'string') {
      onRequestIds.push(q.id);
      if (opts.rates.showRanges) {
        const cat = Array.isArray(content.categories)
          ? content.categories.find((c: any) => c?.name === q.categoryName)
          : null;
        const range = familyRange(products, q.categoryName) || (cat?.priceRange ? String(cat.priceRange) : null);
        if (range) q.familyRateRange = `${range} (other lots of this family; this lot's own rate comes from the team)`;
      }
    }
    return q;
  });
  const out: Record<string, any> = { ...content, products: shaped };
  if (onRequestIds.length) {
    if (!opts.rates.showRanges && Array.isArray(content.categories)) {
      const onReqCats = new Set(shaped.filter(isOnRequest).map((p: any) => p.categoryName));
      out.categories = content.categories.map((c: any) => {
        if (!c || !onReqCats.has(c.name) || !c.priceRange) return c;
        const { priceRange: _drop, ...rest } = c;
        return rest;
      });
    }
    out.priceOnRequestNote = opts.rates.enabled
      ? `"${PRICE_ON_REQUEST}" lots: send their photos and the facts you have (size, thickness, finish, how many pieces), say plainly that the team shares the rate for this lot (never the words "${PRICE_ON_REQUEST}" or "system"), ask for what a quote still needs (quantity, city, use) only if the chat has not told you, and call ${RATE_REQUEST_TOOL}. This is not a hand-over: keep answering the customer's other questions.${opts.rates.showRanges ? ' You may give familyRateRange as a range, marked as the range of other lots, never as this lot\'s rate.' : ' Never give a figure or a range for such a lot.'}`
      : `"${PRICE_ON_REQUEST}" = no number: never give a figure for such a lot.`;
  }
  return { content: out, onRequestIds };
}

export interface RateRequestDraft {
  productIds: string[];
  productNames: string[];
  quantity: string;
  city: string;
  use: string;
  note: string;
}

const clean = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** request_rate arguments → a clean request (unknown ids dropped; names from this turn's searches). */
export function rateRequestFromInput(
  input: Record<string, any> | null | undefined,
  productsById: Map<string, { name: string }>,
): RateRequestDraft | null {
  const ids = (Array.isArray(input?.productIds) ? input!.productIds : [])
    .filter((x: unknown): x is string => typeof x === 'string' && productsById.has(x))
    .slice(0, 5);
  if (!ids.length) return null;
  return {
    productIds: ids,
    productNames: ids.map((id: string) => productsById.get(id)!.name).filter(Boolean),
    quantity: clean(input?.quantity, 60),
    city: clean(input?.city, 60),
    use: clean(input?.use, 60),
    note: clean(input?.note, 300),
  };
}

/** Task title, English (the app translates its own words): "Rate needed: <product>, <qty>, <city>". */
export function rateTaskTitle(r: Pick<RateRequestDraft, 'productNames' | 'quantity' | 'city'>): string {
  const parts = [r.productNames.slice(0, 3).join(' / ') || 'product', r.quantity, r.city].filter(Boolean);
  return `Rate needed: ${parts.join(', ')}`.slice(0, 200);
}

export function rateTaskDescription(r: RateRequestDraft, leadName: string | null): string {
  return [
    `${leadName || 'The customer'} asked the rate. The AI keeps the chat; write the rate in the chat or in this task's remarks and the AI will use it.`,
    r.use ? `Use: ${r.use}` : '',
    r.note ? `Note: ${r.note}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Only checks that a rate request can stand in for (an amount the AI may not say). */
const RATE_SAFE_CHECKS = new Set(['ungrounded_money']);

/**
 * Does this turn really need a person, or only a rate? A hand-over turns into a rate request
 * (the AI keeps the chat) when the business has rate requests on, the turn raised one (or the
 * only blocked checks were amounts and an on-request lot was in play), nobody asked for a person
 * (escalate_to_human) and the price engine did not hand over.
 */
export function decideHandover(input: {
  settingsEnabled: boolean;
  draftHandover: boolean;
  escalation: boolean;
  offerHandOver: boolean;
  rateRequested: boolean;
  /** The checks that blocked the last draft (safe form), if any. */
  safeBlockedChecks: string[];
  onRequestInPlay: boolean;
}): { handover: boolean; rateRequest: boolean; reason: string | null } {
  const realPerson = input.escalation || input.offerHandOver;
  if (realPerson) return { handover: true, rateRequest: input.rateRequested, reason: null };
  if (!input.settingsEnabled)
    return { handover: input.draftHandover || input.safeBlockedChecks.length > 0, rateRequest: false, reason: null };
  const safeOnlyMoney =
    input.safeBlockedChecks.length > 0 && input.safeBlockedChecks.every((c) => RATE_SAFE_CHECKS.has(c));
  if (input.safeBlockedChecks.length && !(safeOnlyMoney && input.onRequestInPlay))
    return { handover: true, rateRequest: input.rateRequested, reason: null };
  if (input.rateRequested || (safeOnlyMoney && input.onRequestInPlay)) {
    return {
      handover: false,
      rateRequest: true,
      reason: input.draftHandover || safeOnlyMoney ? 'rate on request: rate request instead of a hand-over' : null,
    };
  }
  return { handover: input.draftHandover, rateRequest: false, reason: null };
}

/** Rates the team wrote on this chat's rate requests (remarks / done note) → a prompt block (a source). */
export function teamRatesBlock(
  rows: Array<{ title: string; remarks?: string | null; completedReason?: string | null; at: Date | string }>,
): string {
  const lines = rows
    .map((r) => {
      const said = [r.remarks, r.completedReason].map((x) => clean(x, 300)).filter(Boolean).join(' / ');
      if (!said || !/\d/.test(said)) return '';
      const day = new Date(r.at).toISOString().slice(0, 10);
      return `- ${r.title.replace(/^Rate needed:\s*/i, '')}: ${said} (team, ${day})`;
    })
    .filter(Boolean);
  return lines.length
    ? `[RATES FROM OUR TEAM FOR THIS CUSTOMER: quote them exactly as written]\n${lines.join('\n')}`
    : '';
}

/** The parts of a finished v3 turn the hand-over decision reads. */
export interface TurnForHandover {
  outcome: string;
  draft: { handover: boolean };
  safeFallback?: { checks: string[] } | null;
}
export interface EffectsForHandover {
  escalation: { reason: string } | null;
  offers: Array<{ action: string }>;
  rateRequests: RateRequestDraft[];
  onRequestIds: string[];
  productsById: Map<string, { name: string }>;
}

/** decideHandover for a finished turn (blocked turns always go to a person). */
export function decideTurnHandover(
  result: TurnForHandover,
  effects: EffectsForHandover,
  rates: RateRequestSettings,
): { handover: boolean; rateRequest: boolean; reason: string | null } {
  if (result.outcome !== 'reply') return { handover: true, rateRequest: false, reason: null };
  return decideHandover({
    settingsEnabled: rates.enabled,
    draftHandover: result.draft.handover,
    escalation: !!effects.escalation,
    offerHandOver: effects.offers.some((o) => o.action === 'hand_over'),
    rateRequested: effects.rateRequests.length > 0,
    safeBlockedChecks: result.safeFallback?.checks ?? [],
    onRequestInPlay: effects.onRequestIds.length > 0,
  });
}

/** The requests to raise: the model's own, else one for the on-request lots of this turn. */
export function rateRequestsOf(effects: EffectsForHandover): RateRequestDraft[] {
  if (effects.rateRequests.length) return effects.rateRequests;
  const ids = effects.onRequestIds.filter((id) => effects.productsById.has(id)).slice(0, 5);
  if (!ids.length) return [];
  return [
    {
      productIds: ids,
      productNames: ids.map((id) => effects.productsById.get(id)!.name),
      quantity: '',
      city: '',
      use: '',
      note: '',
    },
  ];
}
