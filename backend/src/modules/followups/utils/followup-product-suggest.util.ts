/**
 * Helpers for follow-up product suggestions (similar first, catalog fallback).
 */
import {
  profileIndex,
  profileValue,
  profileValueForRole,
  type LeadProfile,
} from '../../leads/utils/lead-profile.util.js';

export type FollowupInterestHints = {
  query: string;
  categoryName?: string;
  color?: string;
  memoryHints: string[];
};

/**
 * Product-ish keys read on top of the org's material field. Each is looked up through the lead
 * profile, so an alias of the material field resolves to it; keys the org keeps as their own field
 * (or unknown keys such as marbleOrigin) add their own hint.
 */
const CATEGORY_KEYS = ['productTypeInterest', 'product_type', 'productType'] as const;
const EXTRA_MATERIAL_KEYS = ['marbleOrigin', 'currentMaterialType'] as const;
const COLOUR_KEYS = ['colour', 'colourPreference', 'colorPreference'] as const;

function asNonEmptyString(value: unknown): string | null {
  if (Array.isArray(value)) {
    const parts = value.map(asNonEmptyString).filter(Boolean) as string[];
    return parts.length ? parts.join(', ') : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('__')) return null;
  return trimmed;
}

/**
 * Build a catalog search query from the lead profile (facts > extracted_data > customer_data >
 * ai_memory, in the org's Lead Fields) plus the ai_memory summary.
 */
export function buildFollowupInterestHints(
  profile: LeadProfile,
  aiMemory?: Record<string, unknown> | null,
): FollowupInterestHints {
  const index = profileIndex(profile);
  const materialField = index.forRole('material');
  const memory = aiMemory || {};

  const material = asNonEmptyString(profileValueForRole(profile, 'material'));
  /** First value among keys that resolve to a field other than material. */
  const firstOther = (keys: readonly string[]) => {
    for (const key of keys) {
      if (materialField && index.canonical(key) === materialField.key) continue;
      const v = asNonEmptyString(profileValue(profile, key));
      if (v) return v;
    }
    return null;
  };
  const categoryName = firstOther(CATEGORY_KEYS) || undefined;
  const extraMaterial = EXTRA_MATERIAL_KEYS.map((k) =>
    firstOther([k]),
  ).filter(Boolean) as string[];
  const color = firstOther(COLOUR_KEYS) || undefined;

  const memoryHints: string[] = [];
  if (material) memoryHints.push(material);
  if (categoryName) memoryHints.push(categoryName);
  memoryHints.push(...extraMaterial);
  if (color) memoryHints.push(color);
  const summary = asNonEmptyString(memory.summary);
  if (summary) memoryHints.push(summary);

  const uniqueHints = [...new Set(memoryHints.map((h) => h.trim()).filter(Boolean))];
  const primary = material || extraMaterial[0] || uniqueHints[0] || '';

  const queryParts = [...new Set([primary, categoryName, color].filter(Boolean))];
  const query = queryParts.join(' ').trim() || uniqueHints.slice(0, 3).join(' ');

  return {
    query,
    categoryName,
    color,
    memoryHints: uniqueHints,
  };
}

/**
 * Ensure the outbound follow-up text mentions the suggested products.
 * Does not replace a good custom message — only appends when names are missing.
 * Prefer a single product name (one suggestion per follow-up).
 */
export function enrichFollowupMessageWithProducts(
  message: string,
  productNames: string[],
  /** 'discussed' = the stone the customer was already talking about; 'new' = a new option we share. */
  kind: 'discussed' | 'new' = 'new',
): string {
  const base = (message || '').trim();
  const names = [...new Set(productNames.map((n) => n.trim()).filter(Boolean))];
  if (names.length === 0) {
    return base || 'Hi! Just checking in — any questions I can help with?';
  }

  const lower = base.toLowerCase();
  const alreadyMentions = names.some((n) => lower.includes(n.toLowerCase()));
  if (alreadyMentions && base) return base;

  // Follow-ups send one product at a time — use the first name only.
  const name = names[0];

  if (kind === 'discussed') {
    if (!base) return `Hi! Just checking in about ${name} — happy to share the latest rate or more photos.`;
    return `${base}\n\nHappy to share the latest rate or more photos of ${name}.`;
  }

  if (!base) {
    return `Sharing one option you might like — ${name}. Happy to share more details or photos if you want.`;
  }

  return `${base}\n\nAlso sharing one option from our stock: ${name}.`;
}

/**
 * Rotate catalog picks so repeated follow-ups don't always send the same SKUs.
 */
export function pickRotatedProducts<T>(items: T[], take: number, rotateBy: number): T[] {
  if (!items.length || take <= 0) return [];
  const start = Math.abs(rotateBy) % items.length;
  const out: T[] = [];
  for (let i = 0; i < Math.min(take, items.length); i++) {
    out.push(items[(start + i) % items.length]);
  }
  return out;
}

/** Stable 0..n-1 offset so different leads start on different campaign SKUs. */
export function stableSeedOffset(seed: string, modulo: number): number {
  if (modulo <= 0) return 0;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (Math.imul(hash, 31) + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % modulo;
}

/**
 * One product per follow-up: each lead has its own start SKU, then skip
 * already-shared ids until the campaign set is exhausted (then cycle).
 */
export function pickNextUnsharedProduct<T extends { id?: unknown }>(
  items: T[],
  alreadySharedIds: string[],
  seed: string,
): { items: T[]; resetShared: boolean } {
  if (!items.length) return { items: [], resetShared: false };
  const ordered = pickRotatedProducts(
    items,
    items.length,
    stableSeedOffset(seed, items.length),
  );
  const excluded = excludeAlreadySharedProducts(ordered, alreadySharedIds);
  if (excluded.items.length > 0) {
    return { items: excluded.items.slice(0, 1), resetShared: false };
  }
  return {
    items: ordered.slice(0, 1),
    resetShared: ordered.length > 0,
  };
}

/**
 * Drop products already shared on prior follow-ups.
 * Returns empty `items` + `resetShared: true` when every candidate was already
 * shared — caller should widen the pool or cycle the exclusion list.
 */
export function excludeAlreadySharedProducts<T extends { id?: unknown }>(
  items: T[],
  alreadySharedIds: string[],
): { items: T[]; resetShared: boolean } {
  if (!items.length) return { items: [], resetShared: false };
  const shared = new Set(
    alreadySharedIds.map((id) => String(id).trim()).filter(Boolean),
  );
  if (shared.size === 0) return { items, resetShared: false };

  const fresh = items.filter((p) => !shared.has(String(p.id ?? '').trim()));
  if (fresh.length > 0) return { items: fresh, resetShared: false };
  return { items: [], resetShared: true };
}

/**
 * Append newly shared product ids, deduped, capped to avoid unbounded memory growth.
 */
export function mergeFollowupSharedProductIds(
  previous: string[] | null | undefined,
  newlyShared: string[],
  reset = false,
  maxKeep = 40,
): string[] {
  const nextIds = newlyShared.map((id) => String(id).trim()).filter(Boolean);
  if (reset) return nextIds.slice(0, maxKeep);
  const merged = [
    ...new Set([
      ...(previous || []).map((id) => String(id).trim()).filter(Boolean),
      ...nextIds,
    ]),
  ];
  return merged.slice(-maxKeep);
}
