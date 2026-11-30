/**
 * The photo reader of the truth card: prompt and Gemini response schema built from the org's own
 * attribute definitions (nothing industry-specific here), and the parser that keeps only allowed
 * values. Pure functions.
 */
import { geminiCallCostUsd } from '../../ai/utils/gemini-pricing.util.js';
import { normalizeValue } from './truth-card-values.util.js';
import type { AttrDef, TruthValue } from './truth-card.types.js';

/** Defs the photo reader fills. */
export const visionDefs = (defs: AttrDef[]) =>
  defs.filter(
    (d) =>
      (d.fill === 'vision' || d.fill === 'feed_vision') &&
      d.key !== 'photo_kinds',
  );

const UNKNOWN = 'unknown';

/** Gemini responseSchema: one property per attribute, enum = the allowed list (+ "unknown"). */
export function buildVisionSchema(
  defs: AttrDef[],
  photoCount: number,
  photoKinds: string[],
): Record<string, any> {
  const props: Record<string, any> = {};
  for (const d of visionDefs(defs)) {
    const allowed = d.allowedValues || [];
    if (d.type === 'multi') {
      props[d.key] = {
        type: 'OBJECT',
        properties: {
          values: {
            type: 'ARRAY',
            items: allowed.length
              ? { type: 'STRING', enum: allowed }
              : { type: 'STRING' },
          },
          confidence: { type: 'NUMBER' },
        },
        required: ['values', 'confidence'],
      };
    } else if (d.type === 'number') {
      props[d.key] = {
        type: 'OBJECT',
        properties: {
          value: { type: 'NUMBER', nullable: true },
          confidence: { type: 'NUMBER' },
        },
        required: ['confidence'],
      };
    } else {
      props[d.key] = {
        type: 'OBJECT',
        properties: {
          value:
            d.type === 'select' && allowed.length
              ? { type: 'STRING', enum: [...allowed, UNKNOWN] }
              : { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['value', 'confidence'],
      };
    }
  }
  return {
    type: 'OBJECT',
    properties: {
      photos: {
        type: 'ARRAY',
        description: `One entry per photo, in order (${photoCount}).`,
        items: {
          type: 'OBJECT',
          properties: {
            index: { type: 'INTEGER' },
            kind: photoKinds.length
              ? { type: 'STRING', enum: photoKinds }
              : { type: 'STRING' },
            shows_product: { type: 'BOOLEAN' },
          },
          required: ['index', 'kind', 'shows_product'],
        },
      },
      attributes: {
        type: 'OBJECT',
        properties: props,
      },
      same_product_in_all_photos: { type: 'BOOLEAN' },
    },
    required: ['photos', 'attributes', 'same_product_in_all_photos'],
  };
}

export function buildVisionPrompt(
  product: { name: string; categoryName?: string | null },
  defs: AttrDef[],
  photoCount: number,
  knownFacts: Array<{ label: string; value: string }>,
): string {
  const lines = visionDefs(defs).map((d) => {
    const allowed = d.allowedValues?.length
      ? ` Allowed: ${d.allowedValues.join(', ')}${d.type === 'multi' ? ' (one or more)' : ''}.`
      : '';
    const hint = d.visionHint ? ` ${d.visionHint}` : '';
    return `- ${d.key} (${d.label}):${allowed}${hint}`;
  });
  return [
    `You read product facts from photos for a sales catalog. These ${photoCount} photos all belong to ONE item (one lot): "${product.name}"${product.categoryName ? ` in category "${product.categoryName}"` : ''}.`,
    'Look at EVERY photo. Judge the item itself, not the background, lighting, people, watermarks or text.',
    'For each attribute below give the value that fits best from the allowed list and a confidence from 0 to 1:',
    '0.9+ = clearly visible in several photos; 0.7 = visible but some doubt; below 0.5 = guess. Use "unknown" (or an empty list) when the photos do not show it. Never invent values outside the allowed list.',
    ...lines,
    knownFacts.length
      ? `Known from the catalog (do not contradict unless the photos clearly show otherwise): ${knownFacts.map((f) => `${f.label}: ${f.value}`).join('; ')}.`
      : '',
    'Also say for every photo (index from 0) what kind of photo it is and whether it shows the item at all, and whether all photos show the same item.',
  ]
    .filter(Boolean)
    .join('\n');
}

export type VisionReading = {
  values: Array<{ key: string; value: TruthValue; confidence: number }>;
  dropped: Array<{ key: string; raw: unknown }>;
  photoKinds: Array<{ index: number; kind: string; showsProduct: boolean }>;
  samePhotosAgree: boolean;
};

const clamp01 = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;

/** Keep only allowed values; everything else is dropped (and counted by the caller). */
export function parseVisionReading(
  defs: AttrDef[],
  data: any,
): VisionReading {
  const out: VisionReading = {
    values: [],
    dropped: [],
    photoKinds: [],
    samePhotosAgree: data?.same_product_in_all_photos !== false,
  };
  const attrs = (data && typeof data.attributes === 'object' && data.attributes) || {};
  for (const d of visionDefs(defs)) {
    const a = attrs[d.key];
    if (!a || typeof a !== 'object') continue;
    const raw = d.type === 'multi' ? a.values : a.value;
    if (raw === null || raw === undefined || raw === UNKNOWN) continue;
    if (Array.isArray(raw) && !raw.length) continue;
    const v = normalizeValue(d, raw);
    if (v === null) {
      out.dropped.push({ key: d.key, raw });
      continue;
    }
    // A multi value with some unknown words: keep the allowed ones, note the rest.
    if (d.type === 'multi' && Array.isArray(raw) && Array.isArray(v) && v.length < raw.length)
      out.dropped.push({ key: d.key, raw: raw.filter((x) => !(v as string[]).includes(String(x).toLowerCase())) });
    // Photos of different items lower trust in everything read from them.
    const conf = clamp01(a.confidence) * (out.samePhotosAgree ? 1 : 0.6);
    out.values.push({ key: d.key, value: v, confidence: Math.round(conf * 100) / 100 });
  }
  if (Array.isArray(data?.photos)) {
    for (const p of data.photos) {
      if (typeof p?.index !== 'number') continue;
      out.photoKinds.push({
        index: p.index,
        kind: typeof p.kind === 'string' ? p.kind.toLowerCase() : 'other',
        showsProduct: p.shows_product !== false,
      });
    }
  }
  return out;
}

/** Rough tokens of one image in Gemini 3 (default media resolution). */
export const IMAGE_TOKENS = 1100;
const PROMPT_TOKENS = 1600;
const OUTPUT_TOKENS = 900; // JSON + thinking

/** Estimated cost of reading one lot with `photos` photos on `model`. */
export function estimateLotCostUsd(model: string, photos: number): number {
  if (photos <= 0) return 0;
  return geminiCallCostUsd(model, {
    promptTokens: PROMPT_TOKENS + photos * IMAGE_TOKENS,
    completionTokens: OUTPUT_TOKENS,
  });
}
