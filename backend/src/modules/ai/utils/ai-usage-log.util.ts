import * as crypto from 'crypto';

/**
 * Pure helpers behind `AiCoreService.logUsage` (roadmap R2: usage-log foundation).
 *
 * `ai_usage_logs` was 437k rows / 2.5 GB with ~6 KB of metadata per row, almost all of it the
 * full prompt (system prompt + chat + every tool definition). Only a few operations are ever read
 * back as text (the AI Metrics expand row, rule replay, the Sandbox); the rest keep a hash and a
 * short head so a row can still be matched to a prompt version and eyeballed.
 */

/** Date the price tables (gemini-pricing.util / claude-pricing.util) were last checked. */
export const AI_PRICING_VERSION = '2026-11-12';

/** Operations whose full prompt / response text is kept (30 days, then log-retention clears it). */
export const FULL_PROMPT_OPERATIONS: ReadonlySet<string> = new Set([
  'general_chat',
  'validate_reply',
  'validate_correction',
  'escalation_arbiter',
  'lead_nurture_classification',
]);

/** Bytes of prompt text kept for every other operation. */
export const PROMPT_HEAD_BYTES = 2048;

/** Responses are small; anything beyond this is trimmed the same way for non-full operations. */
export const RESPONSE_HEAD_BYTES = 4096;

export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Stable hash of the tool list sent with a call: the tool *names in order* (the order is what
 * decides whether a provider prompt cache can be reused, R1), not the descriptions. Null when no
 * tools were sent. 16 hex chars is plenty to count distinct arrays per week.
 */
export function toolsHashOf(tools: unknown): string | null {
  if (!Array.isArray(tools) || tools.length === 0) return null;
  const names = tools.map((t: any) =>
    String(t?.function?.name ?? t?.name ?? (typeof t === 'string' ? t : '')),
  );
  return sha256Hex(JSON.stringify(names)).slice(0, 16);
}

/** Tool names in order, for the row's prompt metadata (definitions are static per release). */
export function toolNamesOf(tools: unknown): string[] | undefined {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  return tools.map((t: any) =>
    String(t?.function?.name ?? t?.name ?? (typeof t === 'string' ? t : '')),
  );
}

export interface TrimmedText {
  /** sha256 of the full serialised text. */
  hash: string;
  /** First `PROMPT_HEAD_BYTES` characters. */
  head: string;
  /** Length of the full serialised text. */
  length: number;
  trimmed: true;
}

function serialise(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Hash + head of any value, for operations whose text is never read back. */
export function trimForLog(value: unknown, headBytes: number): TrimmedText | undefined {
  if (value == null) return undefined;
  const text = serialise(value);
  return { hash: sha256Hex(text), head: text.slice(0, headBytes), length: text.length, trimmed: true };
}

/**
 * What goes into `ai_usage_logs.metadata.prompt` for one call. Tool definitions are always
 * replaced by their names (they repeat on every row and are the same for the whole release);
 * for operations outside `FULL_PROMPT_OPERATIONS` the whole prompt becomes hash + head.
 */
export function promptForLog(
  operationType: string,
  promptData: unknown,
): unknown {
  if (promptData == null) return undefined;
  let data: unknown = promptData;
  if (typeof promptData === 'object' && !Array.isArray(promptData)) {
    const { tools, ...rest } = promptData as Record<string, unknown>;
    data = tools !== undefined ? { ...rest, toolNames: toolNamesOf(tools) } : rest;
  }
  if (FULL_PROMPT_OPERATIONS.has(operationType)) return data;
  return trimForLog(data, PROMPT_HEAD_BYTES);
}

/** Same for the response: kept whole for full-text operations, otherwise trimmed when large. */
export function responseForLog(
  operationType: string,
  responseData: unknown,
): unknown {
  if (responseData == null) return undefined;
  if (FULL_PROMPT_OPERATIONS.has(operationType)) return responseData;
  const text = serialise(responseData);
  if (text.length <= RESPONSE_HEAD_BYTES) return responseData;
  return trimForLog(responseData, RESPONSE_HEAD_BYTES);
}

/** Ratio as a whole percent (0..100); null when there is nothing to divide by. */
export function pct(part: number | null | undefined, whole: number | null | undefined): number | null {
  const w = Number(whole) || 0;
  if (w <= 0) return null;
  return Math.round(((Number(part) || 0) / w) * 1000) / 10;
}
