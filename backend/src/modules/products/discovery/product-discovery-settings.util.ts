/**
 * How the AI finds products for a customer. Stored in `organizations.settings.productDiscovery`,
 * edited in AI Orchestration → Product Discovery. Every number and policy of the search engine lives
 * here, so a business tunes it from the screen instead of a code change.
 */
export type DiscoveryEngine = 'smart' | 'classic';
/** strict = only what the customer named; prefer = what they named first, others may follow. */
export type ChoicePolicy = 'strict' | 'prefer';
export type ColorPolicy = ChoicePolicy | 'ignore';
/** What to show when nothing in the customer's material fits the budget. */
export type BudgetFallback = 'nearest_in_category' | 'cheaper_category' | 'none';
/** Order when the customer named only a material or colour (no name, no budget). */
export type BrowseOrder = 'balanced' | 'cheapest' | 'premium';
export type MatchStrictness = 'strict' | 'balanced' | 'loose';
/** What the AI does for a product name the catalog does not have. */
export type NoMatchAction = 'closest_labelled' | 'say_not_available';

export type DiscoverySynonym = { term: string; means: string };
/** Items with no photo: services only, every item, or none (a photo is required). */
export type WithoutPhotos = 'services' | 'all' | 'none';
/** Items with no price: shown as usual, never shown, or shown as "Price on request". */
export type UnpricedItems = 'show' | 'hide' | 'price_on_request';

/**
 * A merchant rule for one query term: pin = this product comes first whenever the term is asked;
 * hide = this product never comes back for the term. expiresAt (ISO) = the rule stops by itself.
 */
export type DiscoveryPinRule = {
  term: string;
  productId: string;
  action: 'pin' | 'hide';
  expiresAt: string | null;
};

/** Per-category overrides; a missing field uses the main setting. */
export type DiscoveryCategoryOverride = {
  category: string;
  photoStrictness?: MatchStrictness;
  browseOrder?: BrowseOrder;
  budgetFallback?: BudgetFallback;
};

export type ProductDiscoverySettings = {
  engine: DiscoveryEngine;
  categoryPolicy: ChoicePolicy;
  colorPolicy: ColorPolicy;
  budgetFallback: BudgetFallback;
  browseOrder: BrowseOrder;
  /** Ranking weights, 0–100: how much each signal counts when text is searched. */
  nameWeight: number;
  keywordWeight: number;
  meaningWeight: number;
  /** How much what we already know about the lead lifts a product, 0–100. */
  memoryWeight: number;
  textStrictness: MatchStrictness;
  noMatchAction: NoMatchAction;
  /** Categories always ranked first among equal matches. */
  promotedCategories: string[];
  /** Categories the AI never offers. */
  hiddenCategories: string[];
  /** Business words: what customers say → what the catalog calls it. */
  synonyms: DiscoverySynonym[];
  photoStrictness: MatchStrictness;
  /** How many photos of each product are indexed for photo search. */
  photosPerProduct: number;
  /** After the vector match, the AI looks at the customer's photo and the closest products. */
  photoAiCheck: boolean;
  photoAiCandidates: number;
  /** Lowest AI verdict still sent: same 10, very similar 8, similar 6, different 2. */
  photoAiMinScore: number;
  /** Keep a log of every search for the Recent searches list. */
  logSearches: boolean;
  itemsWithoutPhotos: WithoutPhotos;
  /** A word the catalog does not know goes to a small AI call that reads it against the item names. */
  aiSpellingHelp: boolean;
  /** Pin / hide rules per query term, with expiry. */
  pinRules: DiscoveryPinRule[];
  unpricedItems: UnpricedItems;
  /** Only items whose metadata.stock_status says in stock (items without the field stay). */
  inStockOnly: boolean;
  /** Product detail keys (metadata) a customer can filter by in words, e.g. slab_thickness, finish, brand. */
  searchableFields: string[];
  categoryOverrides: DiscoveryCategoryOverride[];
  /** Gemini model for the AI photo check; empty = the org's photo-reading model. */
  photoCheckModel: string;
  /** Gemini model for spelling help; empty = the org's normal AI route. */
  spellingModel: string;
  /** Before the photo search, one AI call finds the product in the customer photo; the crop is searched too. */
  photoCrop: boolean;
  /** About 5 close-up crops of each product's photos are indexed too (matches close-up customer photos). */
  patchEmbeddings: boolean;
  /** Tell owners and admins when weekly accuracy or found-something rate drops. */
  alertOnDrop: boolean;
  /** Drop in percentage points that sends the alert. */
  alertDropPoints: number;
};

export const DEFAULT_PRODUCT_DISCOVERY: ProductDiscoverySettings = {
  engine: 'smart',
  categoryPolicy: 'strict',
  colorPolicy: 'strict',
  budgetFallback: 'nearest_in_category',
  browseOrder: 'balanced',
  nameWeight: 100,
  keywordWeight: 60,
  meaningWeight: 40,
  memoryWeight: 15,
  textStrictness: 'balanced',
  noMatchAction: 'closest_labelled',
  promotedCategories: [],
  hiddenCategories: [],
  synonyms: [],
  photoStrictness: 'balanced',
  photosPerProduct: 15,
  photoAiCheck: true,
  photoAiCandidates: 8,
  photoAiMinScore: 5,
  logSearches: true,
  itemsWithoutPhotos: 'services',
  aiSpellingHelp: true,
  pinRules: [],
  unpricedItems: 'show',
  inStockOnly: false,
  searchableFields: [],
  categoryOverrides: [],
  photoCheckModel: '',
  spellingModel: '',
  photoCrop: false,
  patchEmbeddings: false,
  alertOnDrop: true,
  alertDropPoints: 10,
};

/** The knobs "Suggest better settings" and the replay may change; everything else is merchant policy. */
export const TUNABLE_KEYS = [
  'photoStrictness',
  'photoAiMinScore',
  'photoAiCandidates',
  'textStrictness',
  'nameWeight',
  'keywordWeight',
  'meaningWeight',
] as const;

/** Cosine distance a photo may be from a product photo, by strictness. */
export const PHOTO_MAX_DISTANCE: Record<MatchStrictness, number> = {
  strict: 0.42,
  balanced: 0.52,
  loose: 0.62,
};

/** Meaning similarity (0–1) a product needs when the words themselves did not match. */
export const TEXT_MIN_MEANING: Record<MatchStrictness, number> = {
  strict: 0.4,
  balanced: 0.22,
  loose: 0.08,
};

const MAX_SYNONYMS = 200;
const MAX_CATEGORY_LIST = 50;
const MAX_PIN_RULES = 200;
const MAX_FIELDS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODEL_NAME = /^[a-z0-9][a-z0-9._:/-]{0,63}$/i;
const STRICTNESS = ['strict', 'balanced', 'loose'] as const;
const BROWSE = ['balanced', 'cheapest', 'premium'] as const;
const FALLBACK = ['nearest_in_category', 'cheaper_category', 'none'] as const;

function oneOf<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(raw as T) ? (raw as T) : fallback;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s.slice(0, 120));
    if (out.length >= MAX_CATEGORY_LIST) break;
  }
  return out;
}

function synonymList(raw: unknown): DiscoverySynonym[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DiscoverySynonym[] = [];
  for (const v of raw) {
    const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const term = typeof r.term === 'string' ? r.term.trim().toLowerCase() : '';
    const means = typeof r.means === 'string' ? r.means.trim() : '';
    if (!term || !means || term === means.toLowerCase() || seen.has(term)) continue;
    seen.add(term);
    out.push({ term: term.slice(0, 80), means: means.slice(0, 120) });
    if (out.length >= MAX_SYNONYMS) break;
  }
  return out;
}

function pinRuleList(raw: unknown): DiscoveryPinRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DiscoveryPinRule[] = [];
  for (const v of raw) {
    const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const term = typeof r.term === 'string' ? r.term.trim().toLowerCase().slice(0, 80) : '';
    const productId = typeof r.productId === 'string' ? r.productId.trim() : '';
    const action = r.action === 'hide' ? 'hide' : r.action === 'pin' ? 'pin' : null;
    if (!term || !UUID.test(productId) || !action) continue;
    const exp = typeof r.expiresAt === 'string' && r.expiresAt ? new Date(r.expiresAt) : null;
    const expiresAt = exp && !Number.isNaN(exp.getTime()) ? exp.toISOString() : null;
    const key = `${term}|${productId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ term, productId, action, expiresAt });
    if (out.length >= MAX_PIN_RULES) break;
  }
  return out;
}

function fieldList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const v of raw) {
    const k = typeof v === 'string' ? v.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 60) : '';
    if (k && !/^_+$/.test(k)) out.add(k);
    if (out.size >= MAX_FIELDS) break;
  }
  return [...out];
}

function overrideList(raw: unknown): DiscoveryCategoryOverride[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DiscoveryCategoryOverride[] = [];
  for (const v of raw) {
    const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const category = typeof r.category === 'string' ? r.category.trim().slice(0, 120) : '';
    if (!category || seen.has(category.toLowerCase())) continue;
    const o: DiscoveryCategoryOverride = { category };
    if (STRICTNESS.includes(r.photoStrictness as MatchStrictness)) o.photoStrictness = r.photoStrictness as MatchStrictness;
    if (BROWSE.includes(r.browseOrder as BrowseOrder)) o.browseOrder = r.browseOrder as BrowseOrder;
    if (FALLBACK.includes(r.budgetFallback as BudgetFallback)) o.budgetFallback = r.budgetFallback as BudgetFallback;
    if (!o.photoStrictness && !o.browseOrder && !o.budgetFallback) continue;
    seen.add(category.toLowerCase());
    out.push(o);
    if (out.length >= MAX_CATEGORY_LIST) break;
  }
  return out;
}

function modelName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return MODEL_NAME.test(s) ? s : '';
}

/** Rules still in force at `now` (expired ones are kept in settings but do nothing). */
export function activePinRules(rules: DiscoveryPinRule[], now = new Date()): DiscoveryPinRule[] {
  return rules.filter((r) => !r.expiresAt || new Date(r.expiresAt).getTime() > now.getTime());
}

/**
 * The settings that apply inside one category: a per-category override replaces photo strictness,
 * browse order and budget fallback when the customer named exactly that one category.
 */
export function settingsForCategories(
  s: ProductDiscoverySettings,
  categories: string[],
): ProductDiscoverySettings {
  if (categories.length !== 1 || s.categoryOverrides.length === 0) return s;
  const o = s.categoryOverrides.find((x) => x.category.toLowerCase() === categories[0].toLowerCase());
  if (!o) return s;
  return {
    ...s,
    ...(o.photoStrictness ? { photoStrictness: o.photoStrictness } : {}),
    ...(o.browseOrder ? { browseOrder: o.browseOrder } : {}),
    ...(o.budgetFallback ? { budgetFallback: o.budgetFallback } : {}),
  };
}

/** Settings with defaults filled in and every value kept in a safe range. */
export function resolveProductDiscoverySettings(raw: unknown): ProductDiscoverySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_PRODUCT_DISCOVERY;
  const strictness = ['strict', 'balanced', 'loose'] as const;
  return {
    engine: oneOf(r.engine, ['smart', 'classic'] as const, d.engine),
    categoryPolicy: oneOf(r.categoryPolicy, ['strict', 'prefer'] as const, d.categoryPolicy),
    colorPolicy: oneOf(r.colorPolicy, ['strict', 'prefer', 'ignore'] as const, d.colorPolicy),
    budgetFallback: oneOf(
      r.budgetFallback,
      ['nearest_in_category', 'cheaper_category', 'none'] as const,
      d.budgetFallback,
    ),
    browseOrder: oneOf(r.browseOrder, ['balanced', 'cheapest', 'premium'] as const, d.browseOrder),
    nameWeight: clampInt(r.nameWeight, 0, 100, d.nameWeight),
    keywordWeight: clampInt(r.keywordWeight, 0, 100, d.keywordWeight),
    meaningWeight: clampInt(r.meaningWeight, 0, 100, d.meaningWeight),
    memoryWeight: clampInt(r.memoryWeight, 0, 100, d.memoryWeight),
    textStrictness: oneOf(r.textStrictness, strictness, d.textStrictness),
    noMatchAction: oneOf(
      r.noMatchAction,
      ['closest_labelled', 'say_not_available'] as const,
      d.noMatchAction,
    ),
    promotedCategories: stringList(r.promotedCategories),
    hiddenCategories: stringList(r.hiddenCategories),
    synonyms: synonymList(r.synonyms),
    photoStrictness: oneOf(r.photoStrictness, strictness, d.photoStrictness),
    photosPerProduct: clampInt(r.photosPerProduct, 1, 15, d.photosPerProduct),
    photoAiCheck: bool(r.photoAiCheck, d.photoAiCheck),
    photoAiCandidates: clampInt(r.photoAiCandidates, 4, 12, d.photoAiCandidates),
    photoAiMinScore: clampInt(r.photoAiMinScore, 1, 10, d.photoAiMinScore),
    logSearches: bool(r.logSearches, d.logSearches),
    aiSpellingHelp: bool(r.aiSpellingHelp, d.aiSpellingHelp),
    itemsWithoutPhotos: oneOf(r.itemsWithoutPhotos, ['services', 'all', 'none'] as const, d.itemsWithoutPhotos),
    pinRules: pinRuleList(r.pinRules),
    unpricedItems: oneOf(r.unpricedItems, ['show', 'hide', 'price_on_request'] as const, d.unpricedItems),
    inStockOnly: bool(r.inStockOnly, d.inStockOnly),
    searchableFields: fieldList(r.searchableFields),
    categoryOverrides: overrideList(r.categoryOverrides),
    photoCheckModel: modelName(r.photoCheckModel),
    spellingModel: modelName(r.spellingModel),
    photoCrop: bool(r.photoCrop, d.photoCrop),
    patchEmbeddings: bool(r.patchEmbeddings, d.patchEmbeddings),
    alertOnDrop: bool(r.alertOnDrop, d.alertOnDrop),
    alertDropPoints: clampInt(r.alertDropPoints, 3, 50, d.alertDropPoints),
  };
}
