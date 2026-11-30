/**
 * Photo and words together (package D4). Pure functions.
 *
 * The photo is one more input to the conversation's requirement. It never erases what the customer
 * said: a value the customer stated (or confirmed) stays as it is, the budget is never touched, and
 * a photo value only fills a key nobody stated, or refines a guess (`inferred`) when it is confident.
 * Lots matched by the photo that break a stated must-have are left out of the photo candidates.
 */
import type {
  RequirementFragment,
  StatedRequirement,
  StatedRequirementValue,
} from './contracts.js';
import type { LotFact } from './media-verdict.util.js';

/** A photo value replaces an inferred guess only at this confidence or above. */
export const REFINE_INFERRED_MIN = 0.8;

export function mergeMediaFragment(
  stated: StatedRequirement | null | undefined,
  fragment: RequirementFragment | null | undefined,
): StatedRequirement {
  const base: StatedRequirement = {
    values: [...(stated?.values ?? [])].map((v) => ({ ...v })),
    priceMax: stated?.priceMax ?? null,
    priceMin: stated?.priceMin ?? null,
  };
  const byKey = new Map<string, StatedRequirementValue>(
    base.values.map((v) => [v.key, v]),
  );
  for (const a of fragment?.attrs ?? []) {
    const have = byKey.get(a.key);
    if (!have) {
      const v: StatedRequirementValue = {
        key: a.key,
        value: a.value,
        standing: 'inferred',
      };
      base.values.push(v);
      byKey.set(a.key, v);
      continue;
    }
    if (have.standing === 'inferred' && a.confidence >= REFINE_INFERRED_MIN)
      have.value = a.value;
    // said / confirmed: the customer's words win, always.
  }
  return base;
}

/** A scalar as lower-case text (objects as JSON, never "[object Object]"). */
const scalarText = (v: unknown): string => {
  if (typeof v === 'string') return v.toLowerCase();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v ?? '').toLowerCase();
};

const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map((x) => String(x).toLowerCase())
    : v === null || v === undefined || v === ''
      ? []
      : [scalarText(v)];

/**
 * Why a lot breaks a must-have the customer stated in words (null = it does not). Only facts the
 * lot really has count (an unknown value is not a violation; D3's hard filters decide those).
 */
export function statedViolation(
  stated: StatedRequirement | null | undefined,
  lot: { facts: LotFact[]; price: number | null; priceOnRequest?: boolean },
): string | null {
  if (!stated) return null;
  if (stated.priceMax && lot.price !== null && lot.price > stated.priceMax)
    return `price ${lot.price} is above the stated budget ${stated.priceMax}`;
  if (stated.priceMin && lot.price !== null && lot.price < stated.priceMin)
    return `price ${lot.price} is below the stated range ${stated.priceMin}`;
  const facts = new Map(lot.facts.map((f) => [f.key, f]));
  for (const v of stated.values) {
    if (v.standing === 'inferred') continue;
    const f = facts.get(v.key);
    if (!f || f.value === null) continue;
    const want = list(v.value);
    const have = list(f.value);
    if (!want.length || !have.length) continue;
    if (!want.some((w) => have.includes(w)))
      return `${f.label.toLowerCase()} is ${have.join(', ')}, the customer asked for ${want.join(', ')}`;
  }
  return null;
}
