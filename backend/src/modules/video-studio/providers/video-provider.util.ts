/**
 * Pure helpers shared by the AI video providers: request checks, job ids, request bodies and
 * answer parsing for fal.ai / Replicate / Runway. No network, no DB, no file system.
 */

import type { StudioAspect, StudioVideoProviderId } from '../studio.types.js';
import type {
  StudioVideoReferenceImage,
  StudioVideoStartRequest,
} from './video-provider.interface.js';
import {
  findModelSpec,
  modelMismatch,
  snapModelSeconds,
  VIDEO_PROVIDER_LABELS,
  type StudioVideoModelSpec,
} from './price-table.js';
import { textOf } from '../../../shared/utils/text-of.util.js';

export const MAX_PROMPT_CHARS = 2000;
/** A reference image sent inline (data URL) may be this large; bigger ones must be a link. */
export const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
/** A finished clip larger than this is refused (clips are a few seconds long). */
export const MAX_CLIP_BYTES = 200 * 1024 * 1024;

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// ---------------------------------------------------------------- request

export interface PreparedVideoRequest {
  spec: StudioVideoModelSpec;
  prompt: string;
  aspect: StudioAspect;
  /** Seconds the model will make. */
  seconds: number;
  /** The reference image is used (the model can do image-to-video and one was given). */
  useImage: boolean;
}

/** Checks a start request against the model table. Throws a readable error when it cannot run. */
export function prepareVideoRequest(
  provider: StudioVideoProviderId,
  req: StudioVideoStartRequest,
): PreparedVideoRequest {
  const label = VIDEO_PROVIDER_LABELS[provider] ?? provider;
  const spec = findModelSpec(provider, req?.modelId);
  if (!spec) {
    throw new Error(
      `"${String(req?.modelId || '')}" is not a ${label} video model`,
    );
  }
  const prompt = String(req?.prompt || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PROMPT_CHARS);
  if (!prompt) throw new Error('A clip prompt is needed');
  const hasReferenceImage = hasImage(req.referenceImage);
  const mismatch = modelMismatch(spec, {
    aspect: req.aspect,
    hasReferenceImage,
  });
  if (mismatch) throw new Error(mismatch);
  return {
    spec,
    prompt,
    aspect: req.aspect,
    seconds: snapModelSeconds(spec, Number(req.seconds)),
    useImage: hasReferenceImage && spec.imageToVideo,
  };
}

/**
 * The model id as the price table lists it. A HeyGen model id may carry the avatar look after a
 * colon ("heygen-avatar:<look id>").
 */
export function baseModelId(
  provider: StudioVideoProviderId,
  modelId: string | null | undefined,
): string {
  const id = String(modelId || '').trim();
  return provider === 'heygen' ? id.split(':')[0] : id;
}

export function hasImage(
  ref: StudioVideoReferenceImage | null | undefined,
): ref is StudioVideoReferenceImage {
  if (!ref) return false;
  if ('url' in ref) return typeof ref.url === 'string' && ref.url.length > 0;
  return Buffer.isBuffer(ref.data) && ref.data.length > 0;
}

/**
 * The reference image as something a provider can read: an https link as it is, bytes as a
 * data URL. Throws for a non-https link, an unknown image type or bytes that are too large.
 */
export function referenceImageUrl(
  ref: StudioVideoReferenceImage,
  maxInlineBytes = MAX_INLINE_IMAGE_BYTES,
): string {
  if ('url' in ref) {
    if (!safeHttpsUrl(ref.url)) {
      throw new Error('The reference photo must be a public https link');
    }
    return ref.url;
  }
  const mime = String(ref.mime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!IMAGE_MIMES.has(mime)) {
    throw new Error('The reference photo must be a JPEG, PNG or WebP image');
  }
  if (!ref.data?.length) throw new Error('The reference photo is empty');
  if (ref.data.length > maxInlineBytes) {
    throw new Error(
      `The reference photo is too large (${Math.round(maxInlineBytes / (1024 * 1024))} MB at most)`,
    );
  }
  return `data:${mime};base64,${ref.data.toString('base64')}`;
}

/**
 * A link we are willing to fetch or hand to a provider: https, a real host name, not this
 * machine or a private network address. Returns the parsed URL or null.
 */
export function safeHttpsUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return null;
  if (host.endsWith('.local') || host.endsWith('.internal')) return null;
  // IPv6 literals and bare IPv4 addresses are never what a provider's CDN gives.
  if (host.includes(':')) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  if (!host.includes('.')) return null;
  return url;
}

// ---------------------------------------------------------------- job ids

const DRY_RUN_JOB_PREFIX = 'dry-run/';
const DRY_RUN_CLIP_PREFIX = 'dry-run/clip/';
const DRY_RUN_TEXT_CHARS = 90;

export interface DryRunJob {
  provider: string;
  aspect: StudioAspect;
  seconds: number;
  /** Start of the prompt, drawn on the placeholder. */
  text: string;
}

/** Job id of a placeholder clip. It carries all the mock needs and never reaches a network. */
export function dryRunJobId(
  provider: string,
  aspect: StudioAspect,
  seconds: number,
  prompt: string,
): string {
  const text = Buffer.from(
    String(prompt || '').slice(0, DRY_RUN_TEXT_CHARS),
    'utf8',
  ).toString('base64url');
  const secs = Math.max(1, Math.round(Number(seconds) || 1));
  const safeProvider =
    String(provider || 'mock').replace(/[^\w-]/g, '') || 'mock';
  return `${DRY_RUN_CLIP_PREFIX}${safeProvider}/${aspect.replace(':', 'x')}/${secs}/${text || '-'}`;
}

export function parseDryRunJobId(jobId: unknown): DryRunJob | null {
  const m = /^dry-run\/clip\/([\w-]+)\/(\d+)x(\d+)\/(\d+)\/([\w-]+)$/.exec(
    textOf(jobId),
  );
  if (!m) return null;
  const aspect = `${m[2]}:${m[3]}`;
  if (aspect !== '9:16' && aspect !== '1:1' && aspect !== '16:9') return null;
  let text = '';
  if (m[5] !== '-') {
    try {
      text = Buffer.from(m[5], 'base64url').toString('utf8');
    } catch {
      text = '';
    }
  }
  return { provider: m[1], aspect, seconds: Number(m[4]), text };
}

/** Any dry-run id (ours or AiCoreService's "dry-run/veo/…"): it must never reach a provider. */
export const isDryRunJobId = (jobId: unknown): boolean =>
  typeof jobId === 'string' && jobId.startsWith(DRY_RUN_JOB_PREFIX);

/**
 * A real provider job id that also remembers the clip length, so the finished poll can state
 * the cost without a lookup: "s<seconds>.<provider id>".
 */
export function encodeJobId(seconds: number, remoteId: string): string {
  return `s${Math.max(1, Math.round(Number(seconds) || 1))}.${remoteId}`;
}

export function decodeJobId(jobId: unknown): {
  seconds: number | null;
  remoteId: string;
} {
  const raw = textOf(jobId).trim();
  const m = /^s(\d{1,3})\.(.+)$/.exec(raw);
  return m
    ? { seconds: Number(m[1]), remoteId: m[2] }
    : { seconds: null, remoteId: raw };
}

/** Ids we put in a provider URL: letters, digits, dash and underscore only. */
export const isRemoteId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\w-]{1,128}$/.test(id);

/** Cost of a finished clip from its job id. Unknown length: the longest clip, never too little. */
export function finishedCostUsd(
  spec: StudioVideoModelSpec | null,
  seconds: number | null,
): number {
  if (!spec) return 0;
  const secs = seconds ?? spec.maxSeconds;
  return Math.round(secs * spec.usdPerSecond * 10_000) / 10_000;
}

// ---------------------------------------------------------------- answers

/** The first https video link in a provider answer (fal, Replicate and Runway shapes). */
export function pickVideoUrl(value: unknown, depth = 0): string | null {
  if (depth > 4 || value == null) return null;
  if (typeof value === 'string') return safeHttpsUrl(value) ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = pickVideoUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of [
      'video',
      'video_url',
      'url',
      'output',
      'videos',
      'data',
    ]) {
      if (key in obj) {
        const found = pickVideoUrl(obj[key], depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

/** A short, readable reason from a provider's error answer. Never includes request headers. */
export function providerErrorText(body: unknown, fallback: string): string {
  const pick = (v: unknown): string => {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map(pick).filter(Boolean).join('; ');
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const key of [
        'message',
        'msg',
        'detail',
        'error',
        'failure',
        'title',
      ]) {
        const text = pick(o[key]);
        if (text) return text;
      }
    }
    return '';
  };
  const text = pick(body).replace(/\s+/g, ' ').trim();
  return (text || fallback).slice(0, 300);
}

export type RemoteJobState = 'pending' | 'done' | 'failed';

/** fal queue: IN_QUEUE / IN_PROGRESS / COMPLETED. */
export function falJobState(status: unknown): RemoteJobState {
  const s = textOf(status).toUpperCase();
  if (s === 'COMPLETED') return 'done';
  if (s === 'FAILED' || s === 'ERROR' || s === 'CANCELLED') return 'failed';
  return 'pending';
}

/** Replicate prediction: starting / processing / succeeded / failed / canceled. */
export function replicateJobState(status: unknown): RemoteJobState {
  const s = textOf(status).toLowerCase();
  if (s === 'succeeded') return 'done';
  if (
    s === 'failed' ||
    s === 'canceled' ||
    s === 'cancelled' ||
    s === 'aborted'
  )
    return 'failed';
  return 'pending';
}

/** Runway task: PENDING / THROTTLED / RUNNING / SUCCEEDED / FAILED / CANCELLED. */
export function runwayJobState(status: unknown): RemoteJobState {
  const s = textOf(status).toUpperCase();
  if (s === 'SUCCEEDED') return 'done';
  if (s === 'FAILED' || s === 'CANCELLED' || s === 'CANCELED') return 'failed';
  return 'pending';
}

// ---------------------------------------------------------------- fal.ai

/** The fal endpoint for this request ("fal-ai/kling-video/v2.1/pro/image-to-video"). */
export function modelEndpoint(
  spec: StudioVideoModelSpec,
  useImage: boolean,
): string {
  const endpoint = useImage
    ? (spec.endpoints?.imageToVideo ?? (spec.endpoints ? undefined : spec.id))
    : (spec.endpoints?.textToVideo ?? (spec.endpoints ? undefined : spec.id));
  if (!endpoint) {
    throw new Error(
      useImage
        ? `${spec.label} cannot start from a reference image`
        : `${spec.label} needs a reference image`,
    );
  }
  return endpoint;
}

/** fal queue status / result links use the app id: the first two parts of the endpoint. */
export function falAppId(endpoint: string): string {
  return String(endpoint || '')
    .split('/')
    .filter(Boolean)
    .slice(0, 2)
    .join('/');
}

export const isFalPath = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[\w.-]+(\/[\w.-]+){1,6}$/.test(v) &&
  !v.includes('..');

export interface ProviderInputRequest {
  prompt: string;
  aspect: StudioAspect;
  seconds: number;
  /** https link or data URL; only when the model starts from the image. */
  imageUrl?: string | null;
}

/** Request body for a fal video model. Field names differ per model family. */
export function buildFalInput(
  spec: StudioVideoModelSpec,
  req: ProviderInputRequest,
): Record<string, unknown> {
  const image = req.imageUrl ? { image_url: req.imageUrl } : {};
  const fixed = { ...(spec.input ?? {}) };
  // Image-to-video takes its shape from the image (Luma also accepts an aspect).
  const aspect = req.imageUrl ? {} : { aspect_ratio: req.aspect };
  switch (spec.family) {
    case 'kling':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: String(req.seconds),
        ...aspect,
        ...image,
      };
    case 'luma':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: `${req.seconds}s`,
        aspect_ratio: req.aspect,
        ...image,
      };
    case 'seedance':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: String(req.seconds),
        ...aspect,
        ...image,
      };
    case 'hailuo':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: String(req.seconds),
        prompt_optimizer: true,
        ...image,
      };
    case 'wan':
      return { ...fixed, prompt: req.prompt, ...aspect, ...image };
    default:
      return {
        ...fixed,
        prompt: req.prompt,
        duration: req.seconds,
        ...aspect,
        ...image,
      };
  }
}

// ---------------------------------------------------------------- Replicate

export const isReplicateModel = (v: unknown): v is string =>
  typeof v === 'string' && /^[\w.-]+\/[\w.-]+$/.test(v) && !v.includes('..');

/** Request body ("input") for a Replicate video model. Field names differ per model family. */
export function buildReplicateInput(
  spec: StudioVideoModelSpec,
  req: ProviderInputRequest,
): Record<string, unknown> {
  const fixed = { ...(spec.input ?? {}) };
  const aspect = req.imageUrl ? {} : { aspect_ratio: req.aspect };
  switch (spec.family) {
    case 'kling':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: req.seconds,
        ...aspect,
        ...(req.imageUrl ? { start_image: req.imageUrl } : {}),
      };
    case 'luma':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: req.seconds,
        aspect_ratio: req.aspect,
        ...(req.imageUrl ? { start_image_url: req.imageUrl } : {}),
      };
    case 'seedance':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: req.seconds,
        ...aspect,
        ...(req.imageUrl ? { image: req.imageUrl } : {}),
      };
    case 'hailuo':
      return {
        ...fixed,
        prompt: req.prompt,
        duration: req.seconds,
        prompt_optimizer: true,
        ...(req.imageUrl ? { first_frame_image: req.imageUrl } : {}),
      };
    case 'wan':
      return {
        ...fixed,
        prompt: req.prompt,
        ...aspect,
        ...(req.imageUrl ? { image: req.imageUrl } : {}),
      };
    default:
      return {
        ...fixed,
        prompt: req.prompt,
        duration: req.seconds,
        ...aspect,
        ...(req.imageUrl ? { image: req.imageUrl } : {}),
      };
  }
}

// ---------------------------------------------------------------- Runway

export const RUNWAY_RATIOS: Record<StudioAspect, string> = {
  '16:9': '1280:720',
  '9:16': '720:1280',
  '1:1': '960:960',
};
export const RUNWAY_MAX_PROMPT_CHARS = 1000;

export function buildRunwayBody(
  spec: StudioVideoModelSpec,
  req: ProviderInputRequest,
): Record<string, unknown> {
  if (!req.imageUrl) throw new Error(`${spec.label} needs a reference image`);
  return {
    ...(spec.input ?? {}),
    model: spec.id,
    promptImage: req.imageUrl,
    promptText: req.prompt.slice(0, RUNWAY_MAX_PROMPT_CHARS),
    ratio: RUNWAY_RATIOS[req.aspect],
    duration: req.seconds,
  };
}

// ---------------------------------------------------------------- placeholder text

/** Prompt text wrapped into short lines for the placeholder clip (drawtext has no wrapping). */
export function wrapPlaceholderText(
  text: string,
  lineChars = 26,
  maxLines = 5,
): string {
  const words = String(text || '')
    // drawtext reads % and \ as commands even from a text file with expansion on; keep it plain.
    .replace(/[^\p{L}\p{N} .,!?'()-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > lineChars && line) {
      lines.push(line);
      line = word.slice(0, lineChars);
    } else {
      line = next.slice(0, lineChars);
    }
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines.join('\n');
}
