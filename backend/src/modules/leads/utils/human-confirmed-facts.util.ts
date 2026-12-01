/**
 * Human-corrected qualification facts stored on lead_states.extractedData.
 * AI extraction / update_lead_info must not overwrite these keys.
 */

export const HUMAN_CONFIRMED_FACTS_KEY = 'human_confirmed_facts';

export const CORRECTABLE_AI_FACT_KEYS = [
  'contact_name',
  'budget',
  'location',
  'timeline',
  'property_type',
  'quantity_sqft',
] as const;

export type CorrectableAiFactKey = (typeof CORRECTABLE_AI_FACT_KEYS)[number];

/** Process / tool aliases that map to the same canonical fact. */
const FACT_ALIASES: Record<CorrectableAiFactKey, string[]> = {
  contact_name: [
    'contact_name',
    'customer_name',
    'customerName',
    'fullName',
    'full_name',
  ],
  budget: ['budget', 'estimated_value', 'deal_value'],
  location: ['location', 'city'],
  timeline: ['timeline', 'when', 'delivery_timeline'],
  quantity_sqft: [
    'quantity_sqft',
    'requiredSqft',
    'requirementSqft',
    'required_sqft',
    'requirement_sqft',
    'approx_quantity_sqft',
    'totalAreaSqft',
    'sqft',
  ],
  property_type: [
    'property_type',
    'product_type',
    'productType',
    'materialType',
    'material_type',
    'marbleType',
    'marble_type',
  ],
};

function canonicalForKey(key: string): CorrectableAiFactKey | null {
  for (const canonical of CORRECTABLE_AI_FACT_KEYS) {
    if (FACT_ALIASES[canonical].includes(key)) return canonical;
  }
  return null;
}

export function getHumanConfirmedFacts(
  extracted: Record<string, unknown> | null | undefined,
): Set<string> {
  const raw = extracted?.[HUMAN_CONFIRMED_FACTS_KEY];
  if (!Array.isArray(raw)) return new Set();
  return new Set(
    raw.filter((x): x is string => typeof x === 'string' && x.length > 0),
  );
}

export function isFactHumanConfirmed(
  extracted: Record<string, unknown> | null | undefined,
  fieldKey: string,
): boolean {
  const confirmed = getHumanConfirmedFacts(extracted);
  if (confirmed.has(fieldKey)) return true;
  const canonical = canonicalForKey(fieldKey);
  return canonical ? confirmed.has(canonical) : false;
}

/**
 * Drop AI-proposed keys that a human already locked.
 * Keeps human_confirmed_facts and other metadata intact on the source row.
 */
export function stripAiPayloadOfHumanConfirmed<T extends Record<string, unknown>>(
  extracted: Record<string, unknown> | null | undefined,
  payload: T,
): T {
  const confirmed = getHumanConfirmedFacts(extracted);
  if (confirmed.size === 0) return payload;

  const next = { ...payload };
  for (const key of Object.keys(next)) {
    if (key === HUMAN_CONFIRMED_FACTS_KEY) continue;
    if (isFactHumanConfirmed(extracted, key)) {
      delete next[key];
      const confKey = `${key}_confidence`;
      if (confKey in next) delete next[confKey];
    }
  }
  return next;
}

/** After an AI merge, restore locked fact values from the prior extractedData. */
export function restoreHumanConfirmedFacts(
  previous: Record<string, unknown> | null | undefined,
  merged: Record<string, unknown>,
): Record<string, unknown> {
  const confirmed = getHumanConfirmedFacts(previous);
  if (confirmed.size === 0) {
    // Still preserve the confirmed list key if present on previous
    if (previous?.[HUMAN_CONFIRMED_FACTS_KEY]) {
      return {
        ...merged,
        [HUMAN_CONFIRMED_FACTS_KEY]: previous[HUMAN_CONFIRMED_FACTS_KEY],
      };
    }
    return merged;
  }

  const out = { ...merged };
  out[HUMAN_CONFIRMED_FACTS_KEY] = Array.from(confirmed);

  for (const field of confirmed) {
    if (field in (previous || {})) {
      out[field] = previous![field];
    }
    const confKey = `${field}_confidence`;
    if (confKey in (previous || {})) {
      out[confKey] = previous![confKey];
    }
    // Also lock known aliases present on previous
    const canonical = canonicalForKey(field) || (field as CorrectableAiFactKey);
    if (CORRECTABLE_AI_FACT_KEYS.includes(canonical as CorrectableAiFactKey)) {
      for (const alias of FACT_ALIASES[canonical as CorrectableAiFactKey]) {
        if (alias === field) continue;
        if (alias in (previous || {})) {
          out[alias] = previous![alias];
        }
      }
    }
  }

  return out;
}

export function buildHumanConfirmedFactsPatch(
  currentExtracted: Record<string, unknown> | null | undefined,
  facts: Partial<Record<CorrectableAiFactKey, string | null>>,
  confirmedByUserId?: string | null,
): Record<string, unknown> {
  const confirmed = getHumanConfirmedFacts(currentExtracted);
  const patch: Record<string, unknown> = {};
  const now = new Date().toISOString();

  for (const key of CORRECTABLE_AI_FACT_KEYS) {
    if (!(key in facts)) continue;
    const raw = facts[key];
    if (raw === undefined) continue;

    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      patch[key] = null;
      patch[`${key}_confidence`] = 0;
      confirmed.delete(key);
      continue;
    }

    const value =
      key === 'budget'
        ? String(raw).trim()
        : String(raw).trim();
    patch[key] = value;
    patch[`${key}_confidence`] = 1;
    confirmed.add(key);
  }

  patch[HUMAN_CONFIRMED_FACTS_KEY] = Array.from(confirmed);
  patch.last_updated = now;
  if (confirmedByUserId) {
    patch.human_confirmed_by = confirmedByUserId;
    patch.human_confirmed_at = now;
  }

  return patch;
}
