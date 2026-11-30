/**
 * Gemini Embedding 2 multimodal vectors (text + image in one space).
 * Default output is 3072-d — matches product_embeddings.vector(3072).
 */

import { withLiveEmbeddingRates } from './vendor-price-overlay.util.js';

export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
export const PRODUCT_EMBEDDING_STORAGE_DIMS = 3072;

export function resolveGeminiApiKeyFromEnv(): string | null {
  const key = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.AI_API_KEY ||
    ''
  ).trim();
  return key || null;
}

/** @deprecated Use org Gemini key — kept for tests / env-only hint. */
export function isMultimodalEmbeddingConfigured(): boolean {
  return !!resolveGeminiApiKeyFromEnv();
}

export function padEmbeddingToStorageDims(
  vec: number[],
  target = PRODUCT_EMBEDDING_STORAGE_DIMS,
): number[] {
  if (!Array.isArray(vec) || vec.length === 0) {
    throw new Error('Empty embedding vector');
  }
  if (vec.length === target) return vec;
  if (vec.length > target) return vec.slice(0, target);
  const out = new Array(target);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i];
  for (let i = vec.length; i < target; i++) out[i] = 0;
  return out;
}

export function parseDataUrl(imageRef: string): {
  mimeType: string;
  base64: string;
} | null {
  const m = /^data:([^;]+);base64,(.+)$/i.exec(imageRef.trim());
  if (!m) return null;
  return { mimeType: m[1], base64: m[2] };
}

/** Fetch https image into base64 (PNG/JPEG preferred by Gemini Embedding 2). */
export async function resolveImageInlineData(
  imageRef: string,
): Promise<{ mimeType: string; base64: string }> {
  const trimmed = imageRef.trim();
  const fromData = parseDataUrl(trimmed);
  if (fromData) {
    return {
      mimeType: normalizeImageMime(fromData.mimeType),
      base64: fromData.base64,
    };
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('Image ref must be https URL or data:image/...;base64');
  }

  const res = await fetch(trimmed, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch image for embed (${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const headerMime = res.headers.get('content-type')?.split(';')[0]?.trim();
  const mimeType = normalizeImageMime(headerMime || sniffImageMime(buf));
  return { mimeType, base64: buf.toString('base64') };
}

function normalizeImageMime(mime: string): string {
  const m = (mime || '').toLowerCase();
  if (m === 'image/jpg' || m === 'image/jpeg') return 'image/jpeg';
  if (m === 'image/png') return 'image/png';
  if (m === 'image/webp') return 'image/webp';
  if (m === 'image/gif') return 'image/gif';
  // Gemini Embedding 2 officially lists PNG/JPEG; jpeg is safest default.
  return 'image/jpeg';
}

function sniffImageMime(buf: Buffer): string {
  if (
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  return 'image/jpeg';
}

/**
 * What a text-only input is (D0, 2026-11-24). gemini-embedding-2 takes no `task_type`; the task is
 * written into the text (ai.google.dev/gemini-api/docs/embeddings, read 2026-11-24):
 * - query (a search the customer or staff typed): `task: search result | query: {content}`
 * - document (a stored text that searches look for: product text, facts): `title: {title} | text: {content}`,
 *   with `title: none` when there is no title.
 * Inputs with an image get no prefix: the docs say the text part of a multimodal input should not
 * carry task information.
 */
export type EmbeddingInputType = 'query' | 'document';

/**
 * Format version stored on every vector (`product_embeddings.model_version`). Text vectors before
 * D0 have no version and were made with the query prefix even for documents. `f2` = documents
 * get the document format, queries the query format; image vectors are unchanged by the format
 * but carry the version too, so old and new never mix silently.
 */
export const EMBEDDING_FORMAT_VERSION = 'f2';

/** The text actually sent to the model for a text-only input of this type. */
export function formatEmbeddingText(
  text: string,
  inputType: EmbeddingInputType,
  title?: string | null,
): string {
  const t = (text || '').trim();
  if (!t) return t;
  // Already formatted by the caller: leave it as it is.
  if (/^task:\s/i.test(t) || /^title:\s.*\|\s*text:\s/i.test(t)) return t;
  if (inputType === 'document') {
    const cleanTitle = String(title || '')
      .replace(/\|/g, '/')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    return `title: ${cleanTitle || 'none'} | text: ${t}`;
  }
  return `task: search result | query: ${t}`;
}

export type GeminiMultimodalEmbedInput = {
  apiKey: string;
  model?: string;
  text?: string;
  /**
   * Text-only inputs: query (searches) or document (stored texts). Every caller should say which.
   * Missing = query, the behaviour before D0, so a caller that was not updated keeps its old space.
   */
  inputType?: EmbeddingInputType;
  /** Document title (e.g. the product name); `none` when empty. Ignored for queries. */
  title?: string | null;
  /** https URL or data URL */
  image?: string;
  outputDimensionality?: number;
  signal?: AbortSignal;
};

/** Input tokens per modality for one embedding call. */
export interface GeminiEmbeddingUsage {
  textTokens: number;
  imageTokens: number;
  audioTokens: number;
  videoTokens: number;
}

/**
 * gemini-embedding-2 paid-tier input prices, USD per 1M tokens (ai.google.dev/gemini-api/docs/pricing,
 * checked 2026-09-26). Embeddings have no output tokens. Until §10af every embedding was logged at
 * $0, so product-photo embedding spend (the §10w incident's main cost) never reached the spend cap.
 */
export const GEMINI_EMBEDDING_2_PRICE_PER_M = {
  text: 0.2,
  image: 0.45,
  audio: 6.5,
  video: 12.0,
} as const;

/** Tokens Gemini bills for one image when the response carries no usage (≈ $0.00012/image). */
export const ESTIMATED_TOKENS_PER_IMAGE = 258;

/**
 * Tokens of a text when the provider reported none: ~4 Latin characters per token, but Hindi /
 * Devanagari and other non-Latin scripts take about a token per character (chars / 4 under-counted
 * them about 4x).
 */
export function estimateTextTokens(text: string): number {
  const t = text || '';
  let ascii = 0;
  let other = 0;
  for (const ch of t) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4) + other;
}

/** Prices in force for gemini-embedding-2: the live feed price where the safety rules allow it. */
export function embeddingPricePerM(): {
  text: number;
  image: number;
  audio: number;
  video: number;
} {
  return withLiveEmbeddingRates(GEMINI_EMBEDDING_MODEL, {
    ...GEMINI_EMBEDDING_2_PRICE_PER_M,
  });
}

export function embeddingCostUsd(usage: GeminiEmbeddingUsage): number {
  const p = embeddingPricePerM();
  return (
    (usage.textTokens * p.text +
      usage.imageTokens * p.image +
      usage.audioTokens * p.audio +
      usage.videoTokens * p.video) /
    1_000_000
  );
}

/**
 * Reads `usageMetadata.promptTokenDetails` (per-modality counts). Falls back to an estimate from
 * what was sent when the response has none, so a missing field never silently means $0 again.
 */
export function parseGeminiEmbeddingUsage(
  data: any,
  sent: { text?: string; imageCount: number },
): GeminiEmbeddingUsage {
  const usage: GeminiEmbeddingUsage = {
    textTokens: 0,
    imageTokens: 0,
    audioTokens: 0,
    videoTokens: 0,
  };
  const details = data?.usageMetadata?.promptTokenDetails;
  if (Array.isArray(details) && details.length > 0) {
    for (const d of details) {
      const n = Number(d?.tokenCount) || 0;
      const modality = String(d?.modality || '').toUpperCase();
      if (modality === 'IMAGE') usage.imageTokens += n;
      else if (modality === 'AUDIO') usage.audioTokens += n;
      else if (modality === 'VIDEO') usage.videoTokens += n;
      else usage.textTokens += n;
    }
    return usage;
  }
  const total = Number(data?.usageMetadata?.promptTokenCount) || 0;
  if (total > 0 && sent.imageCount === 0) {
    usage.textTokens = total;
    return usage;
  }
  usage.textTokens = estimateTextTokens(sent.text || '');
  usage.imageTokens = sent.imageCount * ESTIMATED_TOKENS_PER_IMAGE;
  return usage;
}

/**
 * Call Gemini Embedding 2 with text and/or image (same vector space).
 */
export async function fetchGeminiMultimodalEmbedding(
  input: GeminiMultimodalEmbedInput,
): Promise<number[]> {
  return (await fetchGeminiMultimodalEmbeddingWithUsage(input)).values;
}

/** Same call, also returning the billed input tokens per modality. */
export async function fetchGeminiMultimodalEmbeddingWithUsage(
  input: GeminiMultimodalEmbedInput,
): Promise<{ values: number[]; usage: GeminiEmbeddingUsage }> {
  const apiKey = (input.apiKey || '').trim();
  if (!apiKey)
    throw new Error('Gemini API key required for multimodal embedding');

  const text = (input.text || '').trim();
  const imageRef = (input.image || '').trim();
  if (!text && !imageRef) {
    throw new Error('fetchGeminiMultimodalEmbedding requires text or image');
  }

  const parts: Array<Record<string, unknown>> = [];
  let sentText = '';
  if (text) {
    // Text with an image: no task prefix (Google's guidance for multimodal input). Text alone: the
    // query or document format (see EmbeddingInputType).
    const formatted = imageRef
      ? text
      : formatEmbeddingText(text, input.inputType ?? 'query', input.title);
    sentText = formatted.slice(0, 8000);
    parts.push({ text: sentText });
  }
  if (imageRef) {
    const inline = await resolveImageInlineData(imageRef);
    parts.push({
      inline_data: {
        mime_type: inline.mimeType,
        data: inline.base64,
      },
    });
  }

  const model = input.model || GEMINI_EMBEDDING_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(apiKey)}`;
  const body: Record<string, unknown> = {
    content: { parts },
  };
  if (input.outputDimensionality) {
    body.outputDimensionality = input.outputDimensionality;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: input.signal ?? AbortSignal.timeout(90000),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(
      `Gemini multimodal embedding failed (${response.status}): ${err.slice(0, 400)}`,
    );
  }

  const data: any = await response.json();
  const values = data?.embedding?.values;
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error(
      `Gemini multimodal embedding empty: ${JSON.stringify(data).slice(0, 300)}`,
    );
  }
  return {
    values: values as number[],
    usage: parseGeminiEmbeddingUsage(data, {
      text: sentText,
      imageCount: imageRef ? 1 : 0,
    }),
  };
}
