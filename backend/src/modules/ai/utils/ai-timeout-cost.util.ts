import { textCallCostUsd } from './ai-call-cost.util.js';

/**
 * Calls that time out or are aborted after the request reached the vendor may still be billed
 * (the vendor read the whole prompt, or finished the job after we stopped waiting). Such a call is
 * logged in ai_usage_logs with an ESTIMATED cost that Leadhood pays (credits 0 for the customer,
 * metadata { timedOut, estimated }), so the logs add up to the vendor bill.
 */

/** Gemini bills about this many input tokens per picture / media part. */
export const MEDIA_PART_TOKENS = 258;
/** A text prompt is about 4 characters per token. */
const CHARS_PER_TOKEN = 4;

export interface TimedOutEstimate {
  /** Characters of text sent (prompt + system prompt). */
  promptChars?: number;
  /** Pictures / audio / video parts sent. */
  mediaParts?: number;
  /** A known price for the request (an image, a clip): wins over the token estimate. */
  costUsd?: number;
}

/** AbortSignal.timeout, an aborted fetch, SDK timeouts (Anthropic / OpenAI / Gemini) and socket timeouts. */
export function isTimeoutLikeError(
  err: unknown,
  signal?: AbortSignal | null,
): boolean {
  if (signal?.aborted) return true;
  const seen = new Set<unknown>();
  let e = err as
    | { name?: string; code?: string; message?: string; cause?: unknown }
    | null
    | undefined;
  for (
    let depth = 0;
    e && typeof e === 'object' && depth < 4 && !seen.has(e);
    depth++
  ) {
    seen.add(e);
    const name = String(e.name || '');
    if (
      /^(AbortError|TimeoutError|APIConnectionTimeoutError|APIUserAbortError|AiCallTimeoutError)$/.test(
        name,
      )
    )
      return true;
    const code = String(e.code || '');
    if (
      /^(ETIMEDOUT|ESOCKETTIMEDOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_CONNECT_TIMEOUT|ABORT_ERR|23)$/.test(
        code,
      )
    )
      return true;
    if (
      /\b(timed out|timeout|time out|took too long|aborted|operation was aborted)\b/i.test(
        String(e.message || ''),
      )
    )
      return true;
    e = e.cause as typeof e;
  }
  return false;
}

/** Estimated USD of a timed-out call: the known request price, else the prompt's input tokens (no output). */
export function estimateTimedOutCostUsd(
  providerType: string,
  model: string,
  est: TimedOutEstimate = {},
): number {
  if (
    typeof est.costUsd === 'number' &&
    Number.isFinite(est.costUsd) &&
    est.costUsd > 0
  )
    return est.costUsd;
  const promptTokens =
    Math.ceil(Math.max(0, est.promptChars || 0) / CHARS_PER_TOKEN) +
    Math.max(0, est.mediaParts || 0) * MEDIA_PART_TOKENS;
  if (promptTokens <= 0) return 0;
  return textCallCostUsd(providerType, model || '', {
    promptTokens,
    completionTokens: 0,
  });
}

/**
 * Audio of `bytes` as media parts for the estimate: about 16 KB per second of compressed audio and
 * 32 Gemini tokens per second, in parts of MEDIA_PART_TOKENS (at least one).
 */
export function audioMediaParts(bytes: number): number {
  const seconds = Math.max(0, bytes || 0) / 16_000;
  return Math.max(1, Math.ceil((seconds * 32) / MEDIA_PART_TOKENS));
}

/**
 * Text characters and media parts of a request: a prompt string, chat messages ({ content }),
 * Gemini parts / contents, or a list of those. Pictures and audio count as media parts, so their
 * base64 is never counted as text.
 */
export function requestSize(...values: unknown[]): {
  promptChars: number;
  mediaParts: number;
} {
  let promptChars = 0;
  let mediaParts = 0;
  const walk = (v: unknown, depth: number) => {
    if (v == null || depth > 8) return;
    if (typeof v === 'string') {
      promptChars += v.length;
      return;
    }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const type = typeof o.type === 'string' ? o.type : '';
    if (
      o.inline_data ||
      o.inlineData ||
      o.file_data ||
      o.fileData ||
      /^(image|image_url|input_image|audio|input_audio|document|file|video)$/.test(
        type,
      )
    ) {
      mediaParts += 1;
      return;
    }
    if (typeof o.text === 'string') promptChars += o.text.length;
    for (const k of ['parts', 'contents', 'content'] as const)
      if (o[k] != null) walk(o[k], depth + 1);
  };
  values.forEach((v) => walk(v, 0));
  return { promptChars, mediaParts };
}
