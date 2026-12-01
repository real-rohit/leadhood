/**
 * Which policy applies to one context (product, family, customer type). Pure.
 *
 * Order per kind: the narrowest matching active policy (product > family > customer type > business),
 * else today's legacy tables (`negotiation_rules.max_discount_percent`, active `pricing_rules` floors), else
 * the defaults. Lists (promises not allowed, data not shared) add up across every matching scope.
 */
import {
  POLICY_DEFAULTS,
  POLICY_KINDS,
  normalizeScope,
  readPolicyValue,
  scopeRank,
  type PolicyKind,
  type PolicyScope,
  type PolicyValues,
} from './policy-values.util.js';

export interface ActivePolicyRow {
  policyId: string;
  versionId: string;
  version: number;
  kind: PolicyKind;
  productId: string | null;
  productFamily: string | null;
  customerType: string | null;
  value: unknown;
  authorId?: string | null;
  authorKind?: string | null;
  updatedAt?: string | Date | null;
}

export interface LegacyPolicyValues {
  /** negotiation_rules.max_discount_percent (null = no row). */
  maxDiscountPercent: number | null;
  /** Active pricing_rules floors: productId null = every product. */
  floors: Array<{ productId: string | null; minPrice: number }>;
}

export type PolicySourceKind = 'policy' | 'legacy' | 'default';

export interface PolicySource {
  from: PolicySourceKind;
  policyId?: string;
  versionId?: string;
  version?: number;
  scope?: Required<PolicyScope>;
}

export interface EffectivePolicy {
  scope: Required<PolicyScope>;
  values: PolicyValues;
  sources: Record<PolicyKind, PolicySource>;
}

const LIST_KINDS: PolicyKind[] = ['promises_not_allowed', 'data_not_shared'];

export function resolveEffectivePolicy(
  rows: ActivePolicyRow[],
  legacy: LegacyPolicyValues | null,
  ctxScope: PolicyScope | null | undefined,
): EffectivePolicy {
  const ctx = normalizeScope(ctxScope);
  const values = structuredClone(POLICY_DEFAULTS);
  const sources = {} as Record<PolicyKind, PolicySource>;

  for (const kind of POLICY_KINDS) {
    const matching = rows
      .filter((r) => r.kind === kind)
      .map((r) => ({ r, rank: scopeRank(normalizeScope(r), ctx) }))
      .filter((x) => x.rank >= 0)
      .sort((a, b) => b.rank - a.rank);

    if (LIST_KINDS.includes(kind) && matching.length) {
      const items: string[] = [];
      const seen = new Set<string>();
      for (const { r } of matching) {
        for (const it of (readPolicyValue(kind, r.value) as { items: string[] })
          .items) {
          const k = it.toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            items.push(it);
          }
        }
      }
      (values as any)[kind] = { items };
      const top = matching[0].r;
      sources[kind] = {
        from: 'policy',
        policyId: top.policyId,
        versionId: top.versionId,
        version: top.version,
        scope: normalizeScope(top),
      };
      continue;
    }

    if (matching.length) {
      const top = matching[0].r;
      (values as any)[kind] = readPolicyValue(kind, top.value);
      sources[kind] = {
        from: 'policy',
        policyId: top.policyId,
        versionId: top.versionId,
        version: top.version,
        scope: normalizeScope(top),
      };
      continue;
    }

    // Legacy fallback: today's values keep working until the owner saves or imports.
    if (
      kind === 'discount_limit' &&
      legacy?.maxDiscountPercent != null &&
      Number.isFinite(legacy.maxDiscountPercent)
    ) {
      values.discount_limit = readPolicyValue('discount_limit', {
        maxPercent: legacy.maxDiscountPercent,
      });
      sources[kind] = { from: 'legacy' };
      continue;
    }
    if (kind === 'price_floor' && legacy?.floors?.length) {
      const own = legacy.floors.filter(
        (f) => f.productId && f.productId === ctx.productId,
      );
      const global = legacy.floors.filter((f) => !f.productId);
      const pick = own.length ? own : global;
      if (pick.length) {
        values.price_floor = {
          minPrice: Math.max(...pick.map((f) => f.minPrice)),
          maxPercentBelowList: null,
          unit: null,
        };
        sources[kind] = { from: 'legacy' };
        continue;
      }
    }
    sources[kind] = { from: 'default' };
  }

  return { scope: ctx, values, sources };
}

/** Absolute floor for one list price: the higher of minPrice and list × (1 − maxPercentBelowList). */
export function floorPriceFor(
  values: PolicyValues,
  listPrice: number,
): number | null {
  const f = values.price_floor;
  const parts: number[] = [];
  if (f.minPrice != null && f.minPrice > 0) parts.push(f.minPrice);
  if (f.maxPercentBelowList != null && listPrice > 0)
    parts.push(listPrice * (1 - f.maxPercentBelowList / 100));
  return parts.length ? Math.max(...parts) : null;
}

/** Short English summary for the model (it behaves sensibly; the gate decides). */
export function policyPromptSummary(p: EffectivePolicy): string {
  const v = p.values;
  const lines: string[] = [];
  lines.push(
    v.discount_limit.maxPercent > 0
      ? `Discount: the system computes every offer, up to ${v.discount_limit.maxPercent}% off list in measured steps. Never name a price or percent the system did not give you.`
      : 'Discount: none allowed. Keep the list price, sell the value and show options near the budget.',
  );
  const floorBits: string[] = [];
  if (v.price_floor.minPrice)
    floorBits.push(
      `never below ${v.price_floor.minPrice}${v.price_floor.unit ? ` per ${v.price_floor.unit}` : ''}`,
    );
  if (v.price_floor.maxPercentBelowList != null)
    floorBits.push(
      `never more than ${v.price_floor.maxPercentBelowList}% below list`,
    );
  if (floorBits.length) lines.push(`Price floor: ${floorBits.join('; ')}.`);
  lines.push(
    `Hand over to a person, with no promise, when the customer asks past the limit ${v.handover_conditions.pushesPastLimit} time${v.handover_conditions.pushesPastLimit === 1 ? '' : 's'}${v.handover_conditions.belowFloorAsk ? ' or names a price below the floor' : ''}.`,
  );
  if (v.promises_not_allowed.items.length)
    lines.push(`Never promise: ${v.promises_not_allowed.items.join('; ')}.`);
  if (v.data_not_shared.items.length)
    lines.push(`Never share: ${v.data_not_shared.items.join('; ')}.`);
  return lines.join('\n');
}
