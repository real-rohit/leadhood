import { createHash } from 'node:crypto';
import type {
  CreativeTag,
  CreativeTagKey,
  CreativeTags,
  CreativeTagStanding,
} from '../../../core/database/schema/meta_creative_learning.js';

/**
 * Creative tags (package M3). Every tag says how it is known:
 * - `source`: read from a field that states it (Meta's creative, the ad's chat referral, the Leadhood
 *   draft that made the ad, a lead-form attribution);
 * - `ai`: read from the text, the name or the picture by a rule or a model (may be wrong);
 * - `person`: set or confirmed by a person. A sync never overwrites it.
 */

export const CREATIVE_TAG_KEYS: CreativeTagKey[] = [
  'format',
  'destination',
  'product',
  'family',
  'hook',
  'hookType',
  'offer',
  'offerType',
  'language',
  'cta',
];

export const CREATIVE_FORMATS = [
  'image',
  'video',
  'carousel',
  'catalog',
] as const;
export const CREATIVE_DESTINATIONS = [
  'whatsapp',
  'form',
  'site',
  'messenger',
  'instagram',
] as const;
export const HOOK_TYPES = [
  'price',
  'stock',
  'factory_direct',
  'problem',
  'quality',
  'question',
  'other',
] as const;
export const OFFER_TYPES = [
  'price_from',
  'price',
  'free_sample',
  'free_delivery',
  'discount',
  'visit',
  'none',
] as const;
export const CREATIVE_LANGUAGES = [
  'english',
  'hindi',
  'hinglish',
  'mixed',
] as const;

/** What the Graph API gives for one ad (fields of GET act_x/ads with creative{...}). */
export interface GraphAdInput {
  id: string;
  name?: string | null;
  status?: string | null;
  adset_id?: string | null;
  adset?: { id?: string; name?: string } | null;
  campaign_id?: string | null;
  campaign?: { id?: string; name?: string } | null;
  creative?: {
    id?: string;
    object_type?: string | null;
    title?: string | null;
    body?: string | null;
    image_url?: string | null;
    image_hash?: string | null;
    thumbnail_url?: string | null;
    video_id?: string | null;
    call_to_action_type?: string | null;
    product_set_id?: string | null;
    link_url?: string | null;
    object_story_spec?: Record<string, any> | null;
    asset_feed_spec?: Record<string, any> | null;
  } | null;
}

/** What a click-to-WhatsApp chat's referral stored (meta_ad_attributions.raw_payload, source referral). */
export interface ReferralInput {
  headline?: string | null;
  body?: string | null;
  media_type?: string | null;
  image_url?: string | null;
  video_url?: string | null;
  thumbnail_url?: string | null;
  source_url?: string | null;
}

/** The Leadhood campaign draft that made the ad (meta_campaign_drafts.spec). */
export interface DraftInput {
  draftId: string;
  objective?: string | null;
  creative?: {
    sourceType?: string | null;
    sourceId?: string | null;
    mediaType?: string | null;
    mediaUrl?: string | null;
    primaryText?: string | null;
    headline?: string | null;
    link?: string | null;
  } | null;
}

export interface ProductRef {
  id: string;
  name: string;
  family: string | null;
}

export interface CreativeInputs {
  adId: string;
  adName?: string | null;
  graph?: GraphAdInput | null;
  referral?: ReferralInput | null;
  /** True when lead-form leads came from this ad. */
  leadForm?: boolean;
  draft?: DraftInput | null;
  /** Draft's product (when the draft used a product). */
  draftProduct?: ProductRef | null;
}

export interface CreativeContent {
  headline: string | null;
  body: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  mediaKey: string | null;
  textKey: string | null;
  creativeId: string | null;
}

const clean = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s : null;
};

function tag(
  value: string | null,
  standing: CreativeTagStanding,
  detail: string,
  at: string,
  confidence = standing === 'source' ? 1 : 0.6,
  ref?: string | null,
): CreativeTag {
  return { value, standing, detail, confidence, at, ...(ref ? { ref } : {}) };
}

/** Headline, body, media and the keys that tell near-identical creatives apart. */
export function creativeContent(input: CreativeInputs): CreativeContent {
  const g = input.graph?.creative ?? null;
  const story = g?.object_story_spec ?? {};
  const link = (story.link_data ?? {}) as Record<string, any>;
  const video = (story.video_data ?? {}) as Record<string, any>;
  const r = input.referral ?? null;
  const d = input.draft?.creative ?? null;
  const headline =
    clean(g?.title) ??
    clean(link.name) ??
    clean(video.title) ??
    clean(r?.headline) ??
    clean(d?.headline);
  const body =
    clean(g?.body) ??
    clean(link.message) ??
    clean(video.message) ??
    clean(r?.body) ??
    clean(d?.primaryText);
  const mediaUrl =
    clean(g?.image_url) ??
    clean(r?.image_url) ??
    clean(r?.video_url) ??
    clean(d?.mediaUrl);
  const thumbnailUrl =
    clean(g?.thumbnail_url) ??
    clean(r?.thumbnail_url) ??
    clean(r?.image_url) ??
    (d?.mediaType === 'image' ? clean(d?.mediaUrl) : null);
  const mediaKey = clean(g?.image_hash)
    ? `hash:${g!.image_hash}`
    : clean(g?.video_id)
      ? `video:${g!.video_id}`
      : mediaUrl
        ? `url:${urlPath(mediaUrl)}`.slice(0, 128)
        : null;
  return {
    headline,
    body,
    mediaUrl,
    thumbnailUrl,
    mediaKey,
    textKey: textKeyOf(hookLine(body, headline), headline),
    creativeId: clean(g?.id),
  };
}

function urlPath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url.split('?')[0];
  }
}

/** Lowercase letters and digits only: "Alaska Gold — 34 slab ready!" and "alaska gold 34 slab ready" match. */
export function normaliseText(s: string | null | undefined): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function textKeyOf(
  hook: string | null,
  headline: string | null,
): string | null {
  const n = normaliseText(`${hook ?? ''} ${headline ?? ''}`);
  if (!n) return null;
  return createHash('sha1').update(n).digest('hex').slice(0, 20);
}

/** First line of the main text that has words in it (else the headline). */
export function hookLine(
  body: string | null,
  headline: string | null,
): string | null {
  const lines = String(body ?? '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
  const first = lines[0] ?? clean(headline);
  return first ? first.slice(0, 160) : null;
}

const HOOK_RULES: Array<[(typeof HOOK_TYPES)[number], RegExp]> = [
  [
    'problem',
    /mistake|avoid|wrong|galti|bach(o|ein|en)\b|problem|cost you|ruin/i,
  ],
  [
    'price',
    /₹|\brs\.?\s?\d|\d+\s*\/\s*-?\s*sq|per\s*sq|\brate\b|\bprice\b|\bdaam\b|\bbhav\b|\bkeemat\b|\bkimat\b/i,
  ],
  ['stock', /\bready\b|in stock|\bslabs?\b|\blots?\b|available|\bstock\b/i],
  [
    'factory_direct',
    /factory|\bdirect\b|manufacturer|seedha|middlem[ae]n|beech ke/i,
  ],
  [
    'quality',
    /premium|quality|same shade|one block|ek hi block|\bfinish\b|polish|luxury|exotic/i,
  ],
  ['question', /\?\s*$|^(what|which|how|why|kya|kaun|kaise)\b/i],
];

export function hookTypeOf(
  text: string | null,
): (typeof HOOK_TYPES)[number] | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  for (const [type, re] of HOOK_RULES) if (re.test(t)) return type;
  return 'other';
}

const PRICE_RE =
  // business-words: ok (price per common unit)
  /(₹|rs\.?|inr)\s?(\d[\d,]*(?:\.\d+)?)(\s*(?:\/|per)\s*-?\s*(?:sq\.?\s?ft|sqft|sq\.?\s?m|sqm|ft))?(\s*(?:se\s+shuru|onwards|starting|from|se))?/i;

export interface OfferRead {
  offer: string | null;
  offerType: (typeof OFFER_TYPES)[number];
  /** Price stated in the ad, as a number (for the claims check). */
  price: number | null;
}

export function offerOf(text: string | null): OfferRead {
  const t = String(text ?? '');
  if (/free\s+sample/i.test(t))
    return {
      offer: matchText(t, /free\s+samples?[^.\n]*/i),
      offerType: 'free_sample',
      price: null,
    };
  if (/free\s+(delivery|shipping)/i.test(t))
    return {
      offer: matchText(t, /free\s+(delivery|shipping)[^.\n]*/i),
      offerType: 'free_delivery',
      price: null,
    };
  if (/\d+\s?%\s?(off|discount|chhoot|chhut)/i.test(t))
    return {
      offer: matchText(t, /\d+\s?%\s?(off|discount|chhoot|chhut)[^.\n]*/i),
      offerType: 'discount',
      price: null,
    };
  const m = PRICE_RE.exec(t);
  if (m) {
    const before = t.slice(Math.max(0, m.index - 12), m.index);
    const from = Boolean(m[4]) || /\b(from|starting|se)\s*$/i.test(before);
    return {
      offer: m[0].trim().slice(0, 120),
      offerType: from ? 'price_from' : 'price',
      price: Number(m[2].replace(/,/g, '')),
    };
  }
  if (/factory visit|visit (our|the) factory|site visit/i.test(t))
    return {
      offer: matchText(t, /[^.\n]*visit[^.\n]*/i),
      offerType: 'visit',
      price: null,
    };
  return { offer: null, offerType: 'none', price: null };
}

function matchText(t: string, re: RegExp): string | null {
  const m = re.exec(t);
  return m ? m[0].trim().slice(0, 120) : null;
}

const HINGLISH =
  /\b(hai|hain|ke|ki|ka|se|kya|aur|sirf|lo|ye|yeh|abhi|me|mein|nahi|aap|apne|ghar|chahiye|wala|wale|karo|kare|shuru|seedha)\b/gi;

export function languageOf(
  text: string | null,
): (typeof CREATIVE_LANGUAGES)[number] | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const letters = t.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return null;
  const deva = t.match(/[ऀ-ॿ]/g)?.length ?? 0;
  const share = deva / letters;
  if (share > 0.6) return 'hindi';
  if (share > 0.1) return 'mixed';
  const hits = t.match(HINGLISH)?.length ?? 0;
  return hits >= 2 ? 'hinglish' : 'english';
}

const DRAFT_DESTINATION: Record<
  string,
  (typeof CREATIVE_DESTINATIONS)[number]
> = {
  whatsapp: 'whatsapp',
  instant_form: 'form',
  messenger: 'messenger',
  instagram_dm: 'instagram',
  catalog: 'site',
};

const CTA_DESTINATION: Record<string, (typeof CREATIVE_DESTINATIONS)[number]> =
  {
    WHATSAPP_MESSAGE: 'whatsapp',
    MESSAGE_PAGE: 'messenger',
    INSTAGRAM_MESSAGE: 'instagram',
    SIGN_UP: 'form',
    APPLY_NOW: 'form',
    GET_QUOTE: 'form',
    LEARN_MORE: 'site',
    SHOP_NOW: 'site',
  };

const DRAFT_CTA: Record<string, string> = {
  whatsapp: 'WHATSAPP_MESSAGE',
  instant_form: 'SIGN_UP',
  messenger: 'MESSAGE_PAGE',
  instagram_dm: 'INSTAGRAM_MESSAGE',
  catalog: 'SHOP_NOW',
};

function formatFromGraph(
  g: NonNullable<GraphAdInput['creative']>,
): (typeof CREATIVE_FORMATS)[number] | null {
  const type = String(g.object_type ?? '').toUpperCase();
  const story = g.object_story_spec ?? {};
  const cards = story.link_data?.child_attachments;
  if (
    g.product_set_id ||
    /PRODUCT|CATALOG|DYNAMIC/.test(type) ||
    story.template_data
  )
    return 'catalog';
  if (
    (Array.isArray(cards) && cards.length > 1) ||
    (Array.isArray(g.asset_feed_spec?.images) &&
      g.asset_feed_spec.images.length > 1 &&
      g.asset_feed_spec?.ad_formats?.includes?.('CAROUSEL'))
  )
    return 'carousel';
  if (g.video_id || /VIDEO/.test(type) || story.video_data) return 'video';
  if (
    g.image_url ||
    g.image_hash ||
    /PHOTO|IMAGE|SHARE|STATUS/.test(type) ||
    story.link_data
  )
    return 'image';
  return null;
}

function formatFromName(
  name: string | null | undefined,
): (typeof CREATIVE_FORMATS)[number] | null {
  const n = String(name ?? '');
  if (/carou?sel/i.test(n)) return 'carousel';
  if (/catalog|\bdpa\b/i.test(n)) return 'catalog';
  if (/video|reel/i.test(n)) return 'video';
  if (/image|photo|static|poster|banner/i.test(n)) return 'image';
  return null;
}

function destinationFromName(
  name: string | null | undefined,
): (typeof CREATIVE_DESTINATIONS)[number] | null {
  const n = String(name ?? '');
  if (/\blead\b|\bform\b|\botp\b/i.test(n)) return 'form';
  if (/whats\s?app|\bctwa\b|\bwa\b/i.test(n)) return 'whatsapp';
  return null;
}

/** Products and families named in the text (longest names first; ids kept). */
export function productsIn(
  text: string,
  products: ProductRef[],
): { product: ProductRef | null; families: string[] } {
  const n = ` ${normaliseText(text)} `;
  if (!n.trim()) return { product: null, families: [] };
  let product: ProductRef | null = null;
  const sorted = [...products]
    .filter((p) => normaliseText(p.name).length >= 4)
    .sort((a, b) => b.name.length - a.name.length);
  for (const p of sorted) {
    if (n.includes(` ${normaliseText(p.name)} `)) {
      product = p;
      break;
    }
  }
  const families = new Map<string, number>();
  const famNames = [
    ...new Set(
      products.map((p) => p.family).filter((f): f is string => Boolean(f)),
    ),
  ];
  for (const f of famNames) {
    const key = normaliseText(f);
    const idx = key.length >= 4 ? n.indexOf(` ${key} `) : -1;
    if (idx >= 0) families.set(f, idx);
  }
  if (product?.family && !families.has(product.family))
    families.set(product.family, -1);
  return {
    product,
    families: [...families.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([f]) => f),
  };
}

/**
 * Every tag a sync can read for one ad. A missing value is left out (not stored as null), so an
 * older read stays until something better replaces it.
 */
export function readCreativeTags(
  input: CreativeInputs,
  products: ProductRef[],
  now = new Date(),
): CreativeTags {
  const at = now.toISOString();
  const out: CreativeTags = {};
  const content = creativeContent(input);
  const g = input.graph?.creative ?? null;
  const r = input.referral ?? null;
  const d = input.draft ?? null;
  const name = input.adName ?? input.graph?.name ?? null;

  // Format
  const graphFormat = g ? formatFromGraph(g) : null;
  const nameFormat = formatFromName(name);
  const draftFormat = d
    ? d.objective === 'catalog'
      ? 'catalog'
      : d.creative?.mediaType === 'video'
        ? 'video'
        : d.creative?.mediaType
          ? 'image'
          : null
    : null;
  const refFormat =
    r?.media_type === 'video'
      ? 'video'
      : r?.media_type === 'image'
        ? 'image'
        : null;
  if (graphFormat) out.format = tag(graphFormat, 'source', 'graph', at);
  else if (draftFormat) out.format = tag(draftFormat, 'source', 'draft', at);
  else if (
    refFormat === 'image' &&
    (nameFormat === 'carousel' || nameFormat === 'catalog')
  )
    out.format = tag(nameFormat, 'ai', 'name_rule', at, 0.7);
  else if (refFormat) out.format = tag(refFormat, 'source', 'referral', at);
  else if (nameFormat) out.format = tag(nameFormat, 'ai', 'name_rule', at, 0.5);

  // Destination + call to action
  const cta = clean(g?.call_to_action_type)?.toUpperCase() ?? null;
  if (cta && CTA_DESTINATION[cta])
    out.destination = tag(CTA_DESTINATION[cta], 'source', 'graph', at);
  else if (d?.objective && DRAFT_DESTINATION[d.objective])
    out.destination = tag(
      DRAFT_DESTINATION[d.objective],
      'source',
      'draft',
      at,
    );
  else if (r) out.destination = tag('whatsapp', 'source', 'referral', at);
  else if (input.leadForm)
    out.destination = tag('form', 'source', 'lead_form', at);
  else {
    const byName = destinationFromName(name);
    if (byName) out.destination = tag(byName, 'ai', 'name_rule', at, 0.5);
  }
  if (cta) out.cta = tag(cta, 'source', 'graph', at);
  else if (d?.objective && DRAFT_CTA[d.objective])
    out.cta = tag(DRAFT_CTA[d.objective], 'source', 'draft', at);
  else if (r) out.cta = tag('WHATSAPP_MESSAGE', 'source', 'referral', at);
  else if (input.leadForm) out.cta = tag('SIGN_UP', 'ai', 'lead_form', at, 0.6);

  // Product and family
  const text = [content.headline, content.body, name]
    .filter(Boolean)
    .join('\n');
  if (input.draftProduct) {
    out.product = tag(
      input.draftProduct.name,
      'source',
      'draft',
      at,
      1,
      input.draftProduct.id,
    );
    if (input.draftProduct.family)
      out.family = tag(input.draftProduct.family, 'source', 'draft', at);
  }
  const found = productsIn(text, products);
  if (!out.product && found.product)
    out.product = tag(
      found.product.name,
      'ai',
      'text_rule',
      at,
      0.7,
      found.product.id,
    );
  if (!out.family && found.families.length) {
    out.family = tag(
      found.families.length > 1
        ? found.families.join(' + ')
        : found.families[0],
      'ai',
      'text_rule',
      at,
      found.families.length > 1 ? 0.6 : 0.7,
    );
  }

  // Hook, offer, language (from the ad's own words)
  const textSource =
    g && (g.body || g.title)
      ? 'graph'
      : r && (r.body || r.headline)
        ? 'referral'
        : d?.creative?.primaryText
          ? 'draft'
          : null;
  const hook = hookLine(content.body, content.headline);
  if (hook && textSource) {
    out.hook = tag(hook, 'source', textSource, at);
    const ht = hookTypeOf(`${hook}\n${content.headline ?? ''}`);
    if (ht) out.hookType = tag(ht, 'ai', 'text_rule', at, 0.6);
    const offer = offerOf(`${content.headline ?? ''}\n${content.body ?? ''}`);
    out.offerType = tag(offer.offerType, 'ai', 'text_rule', at, 0.6);
    if (offer.offer) out.offer = tag(offer.offer, 'ai', 'text_rule', at, 0.7);
    const lang = languageOf(`${content.headline ?? ''}\n${content.body ?? ''}`);
    if (lang) out.language = tag(lang, 'ai', 'text_rule', at, 0.7);
  } else if (name) {
    const ht = hookTypeOf(name);
    if (ht && ht !== 'other')
      out.hookType = tag(ht, 'ai', 'name_rule', at, 0.4);
  }
  return out;
}

const STANDING_RANK: Record<CreativeTagStanding, number> = {
  ai: 1,
  source: 2,
  person: 3,
};
const MODEL_DETAILS = new Set(['text_model', 'vision_model']);

/**
 * One tag after a new read: a person's tag is never replaced; a source read beats an AI read; a
 * model read is not replaced by a rule read; otherwise the newer read wins.
 */
export function mergeTag(
  existing: CreativeTag | undefined,
  incoming: CreativeTag | undefined,
): CreativeTag | undefined {
  if (!incoming) return existing;
  if (!existing) return incoming;
  if (existing.standing === 'person') return existing;
  const a = STANDING_RANK[existing.standing];
  const b = STANDING_RANK[incoming.standing];
  if (b > a) return incoming;
  if (b < a) return existing;
  if (
    existing.standing === 'ai' &&
    MODEL_DETAILS.has(existing.detail) &&
    !MODEL_DETAILS.has(incoming.detail)
  )
    return existing;
  return incoming;
}

export function mergeTags(
  existing: CreativeTags | null | undefined,
  incoming: CreativeTags,
): CreativeTags {
  const out: CreativeTags = { ...(existing ?? {}) };
  for (const key of CREATIVE_TAG_KEYS) {
    const merged = mergeTag(out[key], incoming[key]);
    if (merged) out[key] = merged;
  }
  return out;
}

const ALLOWED: Partial<Record<CreativeTagKey, readonly string[]>> = {
  format: CREATIVE_FORMATS,
  destination: CREATIVE_DESTINATIONS,
  hookType: HOOK_TYPES,
  offerType: OFFER_TYPES,
  language: CREATIVE_LANGUAGES,
};

/** A person's value for one tag (checked against the fixed lists). Null value = "none". */
export function personTag(
  key: CreativeTagKey,
  value: string | null,
  userId: string | null,
  now = new Date(),
  ref?: string | null,
): CreativeTag {
  if (!CREATIVE_TAG_KEYS.includes(key)) throw new Error(`Unknown tag ${key}`);
  const v = value === null ? null : String(value).trim().slice(0, 300);
  const allowed = ALLOWED[key];
  if (v !== null && allowed && !allowed.includes(v))
    throw new Error(`Allowed values: ${allowed.join(', ')}`);
  return {
    value: v,
    standing: 'person',
    detail: 'person',
    confidence: 1,
    by: userId,
    at: now.toISOString(),
    ...(ref ? { ref } : {}),
  };
}

export function tagValue(
  tags: CreativeTags | null | undefined,
  key: CreativeTagKey,
): string | null {
  return tags?.[key]?.value ?? null;
}
