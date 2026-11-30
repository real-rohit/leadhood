/**
 * Pure helpers for the Video Studio media methods of AiCoreService (long word timings, studio
 * images, Veo clips, spend pre-flight). No network, no DB: everything here is unit tested.
 */

import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { textOf } from '../../../shared/utils/text-of.util.js';

export interface WordTiming {
  w: string;
  start: number;
  end: number;
}

/** Long audio is cut into pieces of about this many seconds before word timings are asked. */
export const STUDIO_SEGMENT_SECONDS = 60;
/** The model reads at most this much of the script as a spelling hint. */
export const WORD_HINT_MAX_CHARS = 4000;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Words of one audio piece, cleaned: real numbers only, inside the piece, never going backwards,
 * each end after its start. Bad rows are dropped (an LLM lists the timings, so they are checked).
 */
export function cleanSegmentWords(
  words:
    Array<{ w?: unknown; start?: unknown; end?: unknown }> | null | undefined,
  durationSec: number,
): WordTiming[] {
  const limit =
    Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Infinity;
  const out: WordTiming[] = [];
  let lastStart = 0;
  for (const row of Array.isArray(words) ? words : []) {
    const w = textOf(row?.w).trim();
    let start = Number(row?.start);
    let end = Number(row?.end);
    if (!w || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0) start = 0;
    // A word that starts after the piece ends was made up.
    if (start > limit + 0.5) continue;
    if (start < lastStart) continue;
    if (end > limit + 0.25) end = limit;
    if (end <= start)
      end = Math.min(start + 0.2, Math.max(limit, start + 0.05));
    if (end <= start) continue;
    out.push({ w, start: round2(start), end: round2(end) });
    lastStart = start;
  }
  return out;
}

/** Pieces in order → one word list on the whole recording's clock. */
export function mergeSegmentWords(
  segments: Array<{
    offsetSec: number;
    durationSec: number;
    words: WordTiming[];
  }>,
): WordTiming[] {
  const out: WordTiming[] = [];
  let floor = 0;
  for (const seg of segments) {
    const offset =
      Number.isFinite(seg.offsetSec) && seg.offsetSec > 0 ? seg.offsetSec : 0;
    for (const word of cleanSegmentWords(seg.words, seg.durationSec)) {
      const start = round2(Math.max(word.start + offset, floor));
      const end = round2(Math.max(word.end + offset, start + 0.05));
      out.push({ w: word.w, start, end });
      floor = start;
    }
  }
  return out;
}

/** Start of each piece on the whole recording's clock, from the measured piece lengths. */
export function segmentOffsets(durationsSec: number[]): number[] {
  const out: number[] = [];
  let at = 0;
  for (const d of durationsSec) {
    out.push(round2(at));
    at += Number.isFinite(d) && d > 0 ? d : 0;
  }
  return out;
}

/**
 * The script text to show the model for piece `index` of `total`. A normal script fits whole; a
 * longer one is cut to a window around the part this piece is likely to cover.
 */
export function segmentHint(
  hintText: string | null | undefined,
  index: number,
  total: number,
): string {
  const text = String(hintText || '').trim();
  if (!text) return '';
  if (text.length <= WORD_HINT_MAX_CHARS || total <= 1)
    return text.slice(0, WORD_HINT_MAX_CHARS);
  // A window of the full hint size, centred on where this piece sits in the script.
  const centre = text.length * ((index + 0.5) / total);
  const from = Math.max(
    0,
    Math.min(
      text.length - WORD_HINT_MAX_CHARS,
      Math.floor(centre - WORD_HINT_MAX_CHARS / 2),
    ),
  );
  return text.slice(from, from + WORD_HINT_MAX_CHARS);
}

/** Dry run: the script words spread evenly over the recording, with a short gap between words. */
export function spreadWordsEvenly(
  text: string | null | undefined,
  durationSec: number,
): WordTiming[] {
  const words = String(text || '')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (!words.length) return [];
  const total =
    Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : words.length * 0.4;
  const slot = total / words.length;
  return words.map((w, i) => ({
    w,
    start: round2(i * slot),
    end: round2(
      Math.max(i * slot + 0.05, (i + 1) * slot - Math.min(0.05, slot * 0.1)),
    ),
  }));
}

// ---------------------------------------------------------------- Veo

/** Clip lengths Veo accepts (seconds). */
export const VEO_SECONDS = [4, 6, 8] as const;
export const DEFAULT_VEO_MODEL = 'veo-3.1-fast-generate-preview';
export const VEO_ASPECTS = ['16:9', '9:16'] as const;

/** The nearest clip length Veo accepts. */
export function snapVeoSeconds(seconds: number): number {
  const s = Number.isFinite(seconds) ? seconds : VEO_SECONDS[1];
  return [...VEO_SECONDS].reduce(
    (best, v) => (Math.abs(v - s) < Math.abs(best - s) ? v : best),
    VEO_SECONDS[0],
  );
}

export const isVeoModel = (m: unknown): m is string =>
  typeof m === 'string' && /^veo-[\w.-]+$/i.test(m.trim());

/**
 * Fallback price per second of a Veo clip, used only when the System Console media price table
 * has no row for the model (AiCoreService.veoClipCostUsd reads that table first). 720p list
 * prices: Lite about $0.05/s, Fast about $0.10/s, Quality (standard) about $0.40/s.
 */
export function veoUsdPerSecond(model?: string | null): number {
  const m = String(model || DEFAULT_VEO_MODEL);
  if (/lite/i.test(m)) return 0.05;
  return /fast/i.test(m) ? 0.1 : 0.4;
}

export function estimateVeoCostUsd(
  seconds: number,
  model?: string | null,
): number {
  return (
    Math.round(snapVeoSeconds(seconds) * veoUsdPerSecond(model) * 10_000) /
    10_000
  );
}

/** The model id inside a Gemini operation name ("models/{model}/operations/{id}"), if any. */
export function veoModelFromOperation(operationName: string): string | null {
  return (
    /^models\/([^/]+)\/operations\//.exec(String(operationName || ''))?.[1] ??
    null
  );
}

/** A Gemini long-running operation name we are willing to poll (nothing else goes in the URL). */
export const isGeminiOperationName = (name: unknown): name is string =>
  typeof name === 'string' &&
  /^(models\/[\w.-]+\/)?operations\/[\w.-]+$/.test(name);

// ---------------------------------------------------------------- Dry run

const DRY_RUN_PREFIX = 'dry-run/';

/** Operation name of a dry-run clip: carries what the placeholder needs, never reaches a network. */
export function dryRunOperationName(
  kind: string,
  aspect: string,
  seconds: number,
  prompt: string,
): string {
  const hash = createHash('sha1')
    .update(String(prompt))
    .digest('hex')
    .slice(0, 12);
  return `${DRY_RUN_PREFIX}${kind}/${aspect.replace(':', 'x')}/${Math.max(1, Math.round(seconds))}/${hash}`;
}

export function parseDryRunOperation(
  name: string,
): { kind: string; aspect: string; seconds: number; hash: string } | null {
  const m = /^dry-run\/([\w-]+)\/(\d+)x(\d+)\/(\d+)\/([0-9a-f]+)$/.exec(
    String(name || ''),
  );
  if (!m) return null;
  return {
    kind: m[1],
    aspect: `${m[2]}:${m[3]}`,
    seconds: Number(m[4]),
    hash: m[5],
  };
}

export const isDryRunOperation = (name: unknown): boolean =>
  typeof name === 'string' && name.startsWith(DRY_RUN_PREFIX);

/** Placeholder frame size per aspect (small on purpose: a dry run only needs the right shape). */
export function dryRunSize(aspect: string): { width: number; height: number } {
  if (aspect === '16:9') return { width: 640, height: 360 };
  if (aspect === '1:1') return { width: 480, height: 480 };
  return { width: 360, height: 640 };
}

/** A calm colour picked from the seed, so the same prompt always gives the same placeholder. */
export function dryRunColor(seed: string): [number, number, number] {
  const h = createHash('sha1').update(String(seed)).digest();
  return [80 + (h[0] % 120), 80 + (h[1] % 120), 80 + (h[2] % 120)];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1)
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A plain one-colour PNG in the asked shape: the dry-run stand-in for an AI image. */
export function dryRunPng(aspect: string, seed: string): Buffer {
  const { width, height } = dryRunSize(aspect);
  const [r, g, b] = dryRunColor(seed);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = r;
    row[2 + x * 3] = g;
    row[3 + x * 3] = b;
  }
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y += 1) row.copy(raw, y * row.length);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- Cost

/** About $0.04 per image when the provider sends no token counts. */
export const STUDIO_IMAGE_FLAT_USD = 0.04;

/** USD per 1M tokens of a Gemini image model: input, image output, text / thinking output. */
export interface GeminiImageRates {
  input: number;
  imageOut: number;
  textOut: number;
  /** Image output tokens of one 1K / 2K image (4K: 2000 on Pro / 3.1 Flash). */
  tokensPerImage: number;
}

/**
 * Gemini API list prices (checked 2026-11-12, ai.google.dev/gemini-api/docs/pricing):
 *   gemini-2.5-flash-image  $0.30 in, $30 image out (1290 tokens ≈ $0.039 a photo)
 *   gemini-3.1-flash-image  $0.50 in, $60 image out, $3 text/thinking out (1120 tokens ≈ $0.067)
 *   gemini-3-pro-image      $2 in, $120 image out, $12 text/thinking out (1120 tokens ≈ $0.134)
 * An unknown image model gets the Pro prices: never too little.
 */
export function geminiImageRates(model: string): GeminiImageRates {
  const m = String(model || '').toLowerCase();
  if (/gemini-2\.5-flash-image/.test(m)) return { input: 0.3, imageOut: 30, textOut: 2.5, tokensPerImage: 1290 };
  if (/gemini-3(\.\d+)?-flash-image/.test(m)) return { input: 0.5, imageOut: 60, textOut: 3, tokensPerImage: 1120 };
  return { input: 2, imageOut: 120, textOut: 12, tokensPerImage: 1120 };
}

/**
 * Real cost of one Gemini image call from its usageMetadata. Candidate tokens are priced at the
 * image rate (they are almost all image; a few text tokens cost a little extra, never less), and
 * thinking tokens (thoughtsTokenCount, billed by Gemini 3 image models) at the text rate.
 * No token counts at all: the per-image estimate, so a made picture never logs as free.
 */
export function studioImageCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
  thoughtsTokens = 0,
): number {
  const r = geminiImageRates(model);
  const cost =
    ((promptTokens || 0) * r.input +
      (completionTokens || 0) * r.imageOut +
      (thoughtsTokens || 0) * r.textOut) /
    1_000_000;
  return cost > 0
    ? Math.round(cost * 1_000_000) / 1_000_000
    : geminiImageEstimateUsd(model);
}

/**
 * Cost of one Gemini image call: a made picture at the image rates (studioImageCostUsd); a refused
 * one (no image back) is billed by Gemini for its input and text / thinking tokens only.
 */
export function geminiImageCallCostUsd(
  model: string,
  usage: { promptTokens?: number; completionTokens?: number; thoughtsTokens?: number },
  madeImage: boolean,
): number {
  if (madeImage) {
    return studioImageCostUsd(model, usage.promptTokens || 0, usage.completionTokens || 0, usage.thoughtsTokens || 0);
  }
  const r = geminiImageRates(model);
  const cost =
    ((usage.promptTokens || 0) * r.input + ((usage.completionTokens || 0) + (usage.thoughtsTokens || 0)) * r.textOut) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/**
 * Price shown before one picture: one 1K image + ~1.5k input tokens (prompt + a reference photo)
 * + ~500 thinking tokens on Gemini 3 models. 4 decimals. 4K images use 2000 image tokens.
 */
export function geminiImageEstimateUsd(model: string, imageSize?: '1K' | '2K' | '4K'): number {
  const r = geminiImageRates(model);
  const thinks = !/gemini-2\.5/.test(String(model || '').toLowerCase());
  const imageTokens = imageSize === '4K' && r.tokensPerImage === 1120 ? 2000 : r.tokensPerImage;
  const usd = (1500 * r.input + imageTokens * r.imageOut + (thinks ? 500 : 0) * r.textOut) / 1_000_000;
  return Math.ceil(usd * 10_000) / 10_000;
}

export interface SpendPreflightInput {
  estimateUsd: number;
  dailyCapUsd?: number | null;
  monthlyCapUsd?: number | null;
  serviceCapUsd?: number | null;
  spentTodayUsd: number;
  spentThisMonthUsd: number;
  serviceSpentTodayUsd: number;
  /** The service the job belongs to (only used to name the cap). */
  service?: string | null;
}

export interface SpendPreflightRefusal {
  scope: string;
  capUsd: number;
  spentUsd: number;
  estimateUsd: number;
}

/**
 * Would this job push spend over a cap? The normal cap check runs before a call and the cost is
 * added after, so a job that costs dollars could cross the org day cap and pause customer
 * replies. This refuses first. `null` = fine to go ahead.
 */
export function spendPreflight(
  input: SpendPreflightInput,
): SpendPreflightRefusal | null {
  const estimate =
    Number.isFinite(input.estimateUsd) && input.estimateUsd > 0
      ? input.estimateUsd
      : 0;
  const checks: Array<[string, number | null | undefined, number]> = [
    ['day', input.dailyCapUsd, input.spentTodayUsd],
    ['month', input.monthlyCapUsd, input.spentThisMonthUsd],
    [
      input.service || 'service',
      input.serviceCapUsd,
      input.serviceSpentTodayUsd,
    ],
  ];
  for (const [scope, cap, spent] of checks) {
    if (!cap || cap <= 0) continue;
    const used = Number.isFinite(spent) ? spent : 0;
    // Small epsilon: float totals from Redis should not refuse a job that fits exactly.
    if (used + estimate > cap + 1e-9)
      return { scope, capUsd: cap, spentUsd: used, estimateUsd: estimate };
  }
  return null;
}
