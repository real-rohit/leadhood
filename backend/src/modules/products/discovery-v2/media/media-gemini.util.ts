/**
 * Gemini REST calls this package makes itself (package D4): the Decisions API (`gemini-decision-1`,
 * beta) and embedContent with several parts (several photos of one lot as ONE aggregated vector,
 * a voice note, a video). The caller gets the key through AiCoreService.geminiKeyForPaidCall (spend
 * cap + credits checked) and logs the returned cost. Pure apart from `fetch`.
 *
 * Limits (ai.google.dev embeddings docs, read 2026-11-24): up to 6 images per request (PNG / JPEG),
 * audio up to 180 s (MP3 / WAV), video up to 120 s (MP4 / MOV, visual only, ≤ 32 frames sampled),
 * 8,192 input tokens per request; several parts in one `content` give one aggregated vector.
 */
import {
  embeddingCostUsd,
  padEmbeddingToStorageDims,
  parseGeminiEmbeddingUsage,
} from '../../../ai/utils/multimodal-embedding.util.js';

export const DECISION_MODEL = 'gemini-decision-1';
/** USD per million input tokens (no output charge), Decisions API beta, Nov 2026. */
export const DECISION_PRICE_PER_M = 0.1;
export const MAX_EMBED_IMAGES = 6;
export const MAX_EMBED_AUDIO_SEC = 180;
export const MAX_EMBED_VIDEO_SEC = 120;

export type InlineMedia = { mimeType: string; base64: string };

export type DecisionQuestion =
  | { type: 'noul'; instructions: string }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'score'; instructions: string; criteria: string[] };

export type DecisionInputBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      data?: string;
      uri?: string;
      mime_type: string;
      resolution?: 'low' | 'medium' | 'high';
    };

export type DecisionAnswer = {
  type: string;
  choice?: string;
  noul?: boolean;
  score?: number;
  confidence?: number;
  probabilities?: Record<string, number>;
};

export function decisionCostUsd(inputTokens: number): number {
  return (Math.max(0, inputTokens) * DECISION_PRICE_PER_M) / 1_000_000;
}

/** One Decisions API call. Throws on HTTP errors (the caller falls back to the vision model). */
export async function callDecision(
  apiKey: string,
  input: DecisionInputBlock[] | string,
  questions: Record<string, DecisionQuestion>,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<{
  answers: Record<string, DecisionAnswer>;
  inputTokens: number;
  costUsd: number;
  ms: number;
}> {
  const t0 = Date.now();
  const f = opts.fetchImpl ?? fetch;
  const res = await f(
    'https://generativelanguage.googleapis.com/v1beta/decisions',
    {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: DECISION_MODEL, input, questions }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
    },
  );
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(body?.error?.message || res.statusText || 'error').slice(
      0,
      300,
    );
    throw new Error(`Gemini decision failed (${res.status}): ${msg}`);
  }
  const inputTokens =
    Number(body?.usage?.total_input_tokens ?? body?.usage?.total_tokens ?? 0) ||
    0;
  return {
    answers: (body?.answers ?? {}) as Record<string, DecisionAnswer>,
    inputTokens,
    costUsd: decisionCostUsd(inputTokens),
    ms: Date.now() - t0,
  };
}

/**
 * embedContent with several parts → ONE aggregated vector (3072 dims, padded like every stored
 * vector). No task prefix: Google advises none for multimodal input.
 */
export async function embedParts(
  apiKey: string,
  model: string,
  parts: { text?: string; media?: InlineMedia[] },
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<{
  vector: number[];
  costUsd: number;
  ms: number;
  usage: ReturnType<typeof parseGeminiEmbeddingUsage>;
}> {
  const t0 = Date.now();
  const list: Array<Record<string, unknown>> = [];
  if (parts.text?.trim()) list.push({ text: parts.text.trim().slice(0, 4000) });
  const media = parts.media ?? [];
  const images = media.filter((m) => m.mimeType.startsWith('image/'));
  if (images.length > MAX_EMBED_IMAGES)
    throw new Error(`At most ${MAX_EMBED_IMAGES} images per embedding`);
  for (const m of media)
    list.push({ inline_data: { mime_type: m.mimeType, data: m.base64 } });
  if (!list.length) throw new Error('Nothing to embed');
  const f = opts.fetchImpl ?? fetch;
  const res = await f(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: { parts: list },
        outputDimensionality: 3072,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 90000),
    },
  );
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Gemini embedding failed (${res.status}): ${String(body?.error?.message || '').slice(0, 300)}`,
    );
  }
  const values = body?.embedding?.values;
  if (!Array.isArray(values) || !values.length)
    throw new Error('Gemini embedding empty');
  const usage = parseGeminiEmbeddingUsage(body, {
    text: parts.text,
    imageCount: images.length,
  });
  return {
    vector: padEmbeddingToStorageDims(values),
    costUsd: embeddingCostUsd(usage),
    ms: Date.now() - t0,
    usage,
  };
}

/** Probabilities of a choice answer, only for the allowed options. */
export function choiceProbabilities<T extends string>(
  a: DecisionAnswer | undefined,
  allowed: readonly T[],
): Partial<Record<T, number>> {
  const out: Partial<Record<T, number>> = {};
  const p = a?.probabilities ?? {};
  for (const k of allowed) if (typeof p[k] === 'number') out[k] = p[k];
  return out;
}
