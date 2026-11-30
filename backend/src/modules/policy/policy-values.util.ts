/**
 * Value shape of every policy kind, with validation and defaults. Pure: no DB, no Nest.
 * A value that fails validation throws a fixed English sentence (web and app translate it).
 */
import { BadRequestException } from '@nestjs/common';
import {
  POLICY_KINDS,
  type PolicyKind,
} from '../../core/database/schema/policies.js';

export { POLICY_KINDS, type PolicyKind };

/** Floor = the higher of a fixed minimum and list price minus a percent. Both empty = no extra floor. */
export interface PriceFloorValue {
  /** Absolute lowest price per unit (null = none). */
  minPrice: number | null;
  /** Never more than this % below list price, whatever the discount limit says (null = none). */
  maxPercentBelowList: number | null;
  /** Unit the minimum is in, for the summary ("sq ft"); display only. */
  unit: string | null;
}

/** The most the AI may give by itself, as % off list price. */
export interface DiscountLimitValue {
  maxPercent: number;
}

/**
 * How the room (0 .. limit) is given away, ask by ask. `steps[n]` = share of the limit (0-100) the AI may
 * reach on the customer's (n+1)th ask; the last step repeats. Never the full limit without something in
 * return when `fullLimitNeedsTrade`.
 */
export interface ConcessionScheduleValue {
  steps: number[];
  fullLimitNeedsTrade: boolean;
}

export interface PhraseListValue {
  items: string[];
}

export interface HandoverConditionsValue {
  /** Hand over when the customer asks past the limit this many times (owner decision: 2). */
  pushesPastLimit: number;
  /** Hand over at once when the customer names a price below the floor. */
  belowFloorAsk: boolean;
}

export interface PolicyValues {
  price_floor: PriceFloorValue;
  discount_limit: DiscountLimitValue;
  concession_schedule: ConcessionScheduleValue;
  promises_not_allowed: PhraseListValue;
  data_not_shared: PhraseListValue;
  handover_conditions: HandoverConditionsValue;
}

/**
 * Defaults when nothing is set and no legacy row exists. Discount 0 % (safe: today the AI may not discount
 * unless the owner says so); schedule from the deep dive §4.3: nothing on the first ask, a third of the room
 * on the second, two thirds on the third, the full limit only for something in return.
 */
export const POLICY_DEFAULTS: PolicyValues = {
  price_floor: { minPrice: null, maxPercentBelowList: null, unit: null },
  discount_limit: { maxPercent: 0 },
  concession_schedule: { steps: [0, 35, 65, 100], fullLimitNeedsTrade: true },
  promises_not_allowed: { items: [] },
  data_not_shared: { items: [] },
  handover_conditions: { pushesPastLimit: 2, belowFloorAsk: true },
};

export const MAX_DISCOUNT_PERCENT = 90;
const MAX_STEPS = 8;
const MAX_ITEMS = 100;
const MAX_ITEM_CHARS = 200;

export function isPolicyKind(v: unknown): v is PolicyKind {
  return (POLICY_KINDS as readonly string[]).includes(String(v));
}

const bad = (msg: string) => new BadRequestException(msg);

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string'
        ? Number(v.replace(/,/g, ''))
        : NaN;
  return Number.isFinite(n) ? n : NaN;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function phraseList(raw: unknown): PhraseListValue {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const list = Array.isArray(o.items) ? o.items : [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const it of list) {
    const s = String(it ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) continue;
    if (s.length > MAX_ITEM_CHARS)
      throw bad('Each line must be 200 characters or fewer');
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    items.push(s);
  }
  if (items.length > MAX_ITEMS) throw bad('A list can hold at most 100 lines');
  return { items };
}

/** Validate and normalise one kind's value. Throws BadRequestException on bad input. */
export function normalizePolicyValue<K extends PolicyKind>(
  kind: K,
  raw: unknown,
): PolicyValues[K] {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  switch (kind) {
    case 'discount_limit': {
      const p = num(o.maxPercent);
      if (p === null || Number.isNaN(p) || p < 0 || p > MAX_DISCOUNT_PERCENT)
        throw bad('The discount limit must be a number from 0 to 90');
      return { maxPercent: round2(p) } as PolicyValues[K];
    }
    case 'price_floor': {
      const min = num(o.minPrice);
      const pct = num(o.maxPercentBelowList);
      if (min !== null && (Number.isNaN(min) || min < 0))
        throw bad('The lowest price must be zero or more');
      if (pct !== null && (Number.isNaN(pct) || pct < 0 || pct > 100))
        throw bad('The floor percent must be a number from 0 to 100');
      const unit =
        typeof o.unit === 'string' && o.unit.trim()
          ? o.unit.trim().slice(0, 32)
          : null;
      return {
        minPrice: min === null ? null : round2(min),
        maxPercentBelowList: pct === null ? null : round2(pct),
        unit,
      } as PolicyValues[K];
    }
    case 'concession_schedule': {
      const raw = Array.isArray(o.steps) ? o.steps : null;
      if (!raw || !raw.length || raw.length > MAX_STEPS)
        throw bad('Give from 1 to 8 concession steps');
      const steps = raw.map((s) => num(s));
      let prev = -1;
      for (const s of steps) {
        if (s === null || Number.isNaN(s) || s < 0 || s > 100)
          throw bad('Each concession step must be a share from 0 to 100');
        if (s < prev)
          throw bad(
            'Concession steps must never go down from one ask to the next',
          );
        prev = s;
      }
      return {
        steps: steps.map((s) => round2(s as number)),
        fullLimitNeedsTrade: o.fullLimitNeedsTrade !== false,
      } as PolicyValues[K];
    }
    case 'handover_conditions': {
      const n = num(
        o.pushesPastLimit ??
          POLICY_DEFAULTS.handover_conditions.pushesPastLimit,
      );
      if (
        n === null ||
        Number.isNaN(n) ||
        !Number.isInteger(n) ||
        n < 1 ||
        n > 5
      )
        throw bad('Hand-over after pushes must be a whole number from 1 to 5');
      return {
        pushesPastLimit: n,
        belowFloorAsk: o.belowFloorAsk !== false,
      } as PolicyValues[K];
    }
    case 'promises_not_allowed':
    case 'data_not_shared':
      return phraseList(o) as PolicyValues[K];
    default:
      throw bad('Unknown policy kind');
  }
}

/** Lenient read of a stored value (never throws): bad stored data falls back to the default. */
export function readPolicyValue<K extends PolicyKind>(
  kind: K,
  raw: unknown,
): PolicyValues[K] {
  try {
    return normalizePolicyValue(kind, raw);
  } catch {
    return POLICY_DEFAULTS[kind];
  }
}

/** Scope of a policy row. All empty = the whole business. */
export interface PolicyScope {
  productId?: string | null;
  productFamily?: string | null;
  customerType?: string | null;
}

export const scopeKey = (s: string | null | undefined) => {
  const v = String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  return v ? v.slice(0, 255) : null;
};

export function normalizeScope(
  s: PolicyScope | null | undefined,
): Required<PolicyScope> {
  return {
    productId: s?.productId ? String(s.productId) : null,
    productFamily: scopeKey(s?.productFamily),
    customerType: scopeKey(s?.customerType),
  };
}

/**
 * How specific a row's scope is for a given context; -1 = does not apply. Order (owner doc §4: narrower
 * scope wins): product (8) > family (4) > customer type (2) > whole business (0); a row with two scope
 * parts adds them, so "Italian marble for builders" beats "Italian marble".
 */
export function scopeRank(
  row: Required<PolicyScope>,
  ctx: Required<PolicyScope>,
): number {
  let r = 0;
  if (row.productId) {
    if (row.productId !== ctx.productId) return -1;
    r += 8;
  }
  if (row.productFamily) {
    if (row.productFamily !== ctx.productFamily) return -1;
    r += 4;
  }
  if (row.customerType) {
    if (row.customerType !== ctx.customerType) return -1;
    r += 2;
  }
  return r;
}
