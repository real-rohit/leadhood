/**
 * Variety profiles and the product text vector (product-discovery items 5 and 6). Pure functions.
 */
import { mediaMatchKey } from './product-share.util.js';

export type VarietyProfile = {
  varietyKey: string;
  varietyName: string;
  description: string;
  tags: string[];
  /** 'ai' = generated; 'edited' = a person changed it — never overwritten automatically. */
  source: 'ai' | 'edited';
  sourceProductId?: string | null;
  sourceImageUrl?: string | null;
};

const MAX_TAGS = 15;
const MAX_TAG_LENGTH = 40;
export const MAX_PROFILE_DESCRIPTION = 400;

/** Lower-case, trimmed, no duplicates or empties, at most 15 tags of 40 chars. */
export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const t of tags) {
    if (typeof t !== 'string') continue;
    const tag = t
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TAG_LENGTH);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

export function normalizeProfileDescription(text: unknown): string {
  return typeof text === 'string'
    ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_PROFILE_DESCRIPTION)
    : '';
}

/**
 * AI profile should be (re)written for this product's variety when there is none, or when it was
 * written from THIS product's photo and that photo changed. Edited profiles are left alone.
 */
export function profileNeedsGenerating(
  profile: Pick<
    VarietyProfile,
    'source' | 'sourceProductId' | 'sourceImageUrl'
  > | null,
  productId: string,
  primaryImage: string | null,
): boolean {
  if (!primaryImage) return false;
  if (!profile) return true;
  if (profile.source === 'edited') return false;
  // Same file on another media host (media.ventaiq.in → .si) is not a new photo.
  return (
    profile.sourceProductId === productId &&
    mediaMatchKey(profile.sourceImageUrl || '') !== mediaMatchKey(primaryImage)
  );
}

type ProductForText = {
  name: string;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Facts of the product's truth card (D1, modules/products/truth-card) for the text vector: only
 * confirmed, feed or confident AI values of attributes marked "use in search text"; no price,
 * stock or photo kinds. Load with TruthCardService.searchFactsFor(org, productId).
 */
export type TruthCardSearchFacts = {
  lines: Array<{ label: string; value: string }>;
};

/** Fewer facts than this and the card is too thin to replace the old text. */
export const MIN_TRUTH_FACTS_FOR_SEARCH = 3;

/**
 * Text embedded as the product's "text" vector.
 *
 * With a truth card of at least MIN_TRUTH_FACTS_FOR_SEARCH facts: name, category and the card's
 * structured facts ("Base colour: white", "Vein style: linear"…) plus the product's own notes.
 * The variety marketing paragraph and its tags are left out: they read the same for every lot and
 * blur the match (they stay for customer-facing copy).
 *
 * Without one (no truth cards in the org, a thin card, or truth cards off): the old text — what
 * it is + how it looks + what it suits (name, category, colour, profile, tags, description).
 */
export function buildProductSearchText(
  product: ProductForText,
  profile: Pick<VarietyProfile, 'description' | 'tags'> | null,
  categoryName?: string | null,
  categoryDefinition?: string | null,
  truthCard?: TruthCardSearchFacts | null,
): string {
  const meta = product.metadata || {};
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const category = categoryName || str(meta.category_name);
  const categoryLine = category
    ? `Category: ${category}${categoryDefinition ? ` — ${categoryDefinition.slice(0, 300)}` : ''}`
    : '';
  const facts = (truthCard?.lines || []).filter(
    (l) => l && str(l.label) && str(l.value),
  );
  if (facts.length >= MIN_TRUTH_FACTS_FOR_SEARCH) {
    return [
      product.name,
      categoryLine,
      ...facts.map((l) => `${str(l.label)}: ${str(l.value)}`),
      (product.description || '').trim(),
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 2000);
  }
  return [
    product.name,
    categoryLine,
    str(meta.color) ? `Colour: ${str(meta.color)}` : '',
    profile?.description || '',
    profile?.tags?.length ? `Tags: ${profile.tags.join(', ')}` : '',
    (product.description || '').trim(),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2000);
}

/** Short spec line handed to the photo describer, so it does not contradict known facts. */
export function buildProfileSpecs(
  product: ProductForText,
  categoryName?: string | null,
): string {
  const meta = product.metadata || {};
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return [
    `Name: ${product.name}`,
    categoryName || str(meta.category_name)
      ? `Category: ${categoryName || str(meta.category_name)}`
      : '',
    str(meta.color) ? `Colour: ${str(meta.color)}` : '',
    (product.description || '').trim()
      ? `Notes: ${(product.description || '').trim().slice(0, 200)}`
      : '',
  ]
    .filter(Boolean)
    .join('; ');
}
