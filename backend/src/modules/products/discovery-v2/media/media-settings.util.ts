/**
 * Settings of the media steps of discovery engine v2 (package D4). Stored in
 * `organizations.settings.discoveryMedia`, edited in AI Orchestration → Product discovery →
 * "Photo, voice note and video" and over MCP. Every step only runs while engine v2 is on
 * (contracts.ts `isDiscoveryV2On`) AND `enabled` here is on. Pure functions.
 */
import type { MediaPhotoKind } from './contracts.js';

export type KindPresetId = 'natural_stone' | 'general';

export type DiscoveryMediaSettings = {
  /** Media steps of engine v2 run for customer photos, voice notes and videos. Default off. */
  enabled: boolean;
  /** Which descriptions the photo-kind check uses (natural stone or any product). */
  kindPreset: KindPresetId;
  /** Own words per kind; empty = the preset's words. */
  kindDescriptions: Partial<Record<MediaPhotoKind, string>>;
  /** Who decides the photo kind: Gemini Decisions API (fast, cheap) or the photo-reading model. */
  kindClassifier: 'decision' | 'vision';
  /** Below this confidence a "not a product" answer still lets the search run (0.3–0.95). */
  notProductMinConfidence: number;
  /** Find the product in the photo and search the crop as well. */
  cropToProduct: boolean;
  /** Read the product's attributes from the photo (uses the truth-card attribute lists). */
  readAttributes: boolean;
  /** Lots taken from the image search before the verdict (3–20). */
  candidates: number;
  /** Lots the verdict model compares with the photo (1–8). */
  verdictCandidates: number;
  /** Photos of each lot the verdict model looks at (1–6). */
  photosPerCandidate: number;
  /** Who gives the same / very similar / similar / different verdict. */
  verdictBy: 'decision' | 'vision';
  /** Vision model for reading and the vision verdict; empty = the org's photo-reading model. */
  visionModel: string;
  /** Correct product names in voice-note transcripts against the catalog and approved aliases. */
  voiceCorrection: boolean;
  /** Also embed the voice note itself and search by it (second signal, costs more). */
  voiceAudioEmbedding: boolean;
  /** Read customer videos: find the frames that show the product, then the photo path. */
  customerVideo: boolean;
  /** Frames of a customer video put through the photo path (1–6). */
  customerVideoFrames: number;
  /** Frames sampled from each product video by the indexing run (1–12). */
  productVideoFrames: number;
  /** The indexing run also embeds each product video directly (one vector per video, ≤ 120 s). */
  productVideoDirect: boolean;
  /** Default budget of one product-video indexing run, USD (0.5–15). */
  defaultBudgetUsd: number;
};

export const DEFAULT_DISCOVERY_MEDIA: DiscoveryMediaSettings = {
  enabled: false,
  kindPreset: 'general',
  kindDescriptions: {},
  kindClassifier: 'decision',
  notProductMinConfidence: 0.55,
  cropToProduct: false,
  readAttributes: true,
  candidates: 12,
  verdictCandidates: 4,
  photosPerCandidate: 3,
  verdictBy: 'decision',
  visionModel: '',
  voiceCorrection: true,
  voiceAudioEmbedding: false,
  customerVideo: true,
  customerVideoFrames: 3,
  productVideoFrames: 4,
  productVideoDirect: false,
  defaultBudgetUsd: 3,
};

export const MAX_MEDIA_JOB_BUDGET_USD = 15;

/** Words the photo-kind check reads for each kind. Only presets name an industry. */
export const KIND_PRESETS: Record<
  KindPresetId,
  Record<MediaPhotoKind, string>
> = {
  // business-words: ok-start (a preset the business picks; the default is general)
  natural_stone: {
    close_up:
      'A close view of a stone slab, tile or block surface (the pattern of the stone fills most of the photo).',
    in_use:
      'Stone already installed or in use: a floor, wall, counter, stairs, bathroom or facade.',
    screenshot:
      'A screenshot of a catalog, website, social media post or chat that shows a stone.',
    not_product:
      'No stone product: a person, document, invoice, map, vehicle, building site without visible stone, a blank or unclear photo.',
  },
  general: {
  // business-words: ok-end
    close_up:
      'A close view of one product (the product fills most of the photo).',
    in_use:
      'The product in use or installed, shown in a room, on a person or in its setting.',
    screenshot:
      'A screenshot of a catalog, website, social media post or chat that shows a product.',
    not_product:
      'No product: a person, document, invoice, map, a blank or unclear photo, or something this business does not sell.',
  },
};

export function kindDescriptionsFor(
  s: DiscoveryMediaSettings,
): Record<MediaPhotoKind, string> {
  const base = KIND_PRESETS[s.kindPreset] ?? KIND_PRESETS.general;
  const out = { ...base };
  for (const k of Object.keys(base) as MediaPhotoKind[]) {
    const own = s.kindDescriptions?.[k];
    if (typeof own === 'string' && own.trim())
      out[k] = own.trim().slice(0, 300);
  }
  return out;
}

const clampNum = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const intIn = (v: unknown, lo: number, hi: number, dflt: number) =>
  Math.round(clampNum(v, lo, hi, dflt));
const bool = (v: unknown, dflt: boolean) => (typeof v === 'boolean' ? v : dflt);
const oneOf = <T extends string>(
  v: unknown,
  allowed: readonly T[],
  dflt: T,
): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v)
    ? (v as T)
    : dflt;
const MODEL_RE = /^gemini-[a-z0-9.-]{1,60}$/i;

/** Saved JSON (any shape) → full settings with every value inside its range. */
export function resolveDiscoveryMediaSettings(
  raw: unknown,
): DiscoveryMediaSettings {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_DISCOVERY_MEDIA;
  const kd: Partial<Record<MediaPhotoKind, string>> = {};
  const rawKd =
    r.kindDescriptions && typeof r.kindDescriptions === 'object'
      ? (r.kindDescriptions as Record<string, unknown>)
      : {};
  for (const k of [
    'close_up',
    'in_use',
    'screenshot',
    'not_product',
  ] as MediaPhotoKind[]) {
    if (typeof rawKd[k] === 'string' && rawKd[k].trim())
      kd[k] = rawKd[k].trim().slice(0, 300);
  }
  const model = typeof r.visionModel === 'string' ? r.visionModel.trim() : '';
  return {
    enabled: bool(r.enabled, d.enabled),
    kindPreset: oneOf(
      r.kindPreset,
      ['natural_stone', 'general'] as const,
      d.kindPreset,
    ),
    kindDescriptions: kd,
    kindClassifier: oneOf(
      r.kindClassifier,
      ['decision', 'vision'] as const,
      d.kindClassifier,
    ),
    notProductMinConfidence: clampNum(
      r.notProductMinConfidence,
      0.3,
      0.95,
      d.notProductMinConfidence,
    ),
    cropToProduct: bool(r.cropToProduct, d.cropToProduct),
    readAttributes: bool(r.readAttributes, d.readAttributes),
    candidates: intIn(r.candidates, 3, 20, d.candidates),
    verdictCandidates: intIn(r.verdictCandidates, 1, 8, d.verdictCandidates),
    photosPerCandidate: intIn(r.photosPerCandidate, 1, 6, d.photosPerCandidate),
    verdictBy: oneOf(r.verdictBy, ['decision', 'vision'] as const, d.verdictBy),
    visionModel: model && MODEL_RE.test(model) ? model : '',
    voiceCorrection: bool(r.voiceCorrection, d.voiceCorrection),
    voiceAudioEmbedding: bool(r.voiceAudioEmbedding, d.voiceAudioEmbedding),
    customerVideo: bool(r.customerVideo, d.customerVideo),
    customerVideoFrames: intIn(
      r.customerVideoFrames,
      1,
      6,
      d.customerVideoFrames,
    ),
    productVideoFrames: intIn(
      r.productVideoFrames,
      1,
      12,
      d.productVideoFrames,
    ),
    productVideoDirect: bool(r.productVideoDirect, d.productVideoDirect),
    defaultBudgetUsd: clampNum(
      r.defaultBudgetUsd,
      0.5,
      MAX_MEDIA_JOB_BUDGET_USD,
      d.defaultBudgetUsd,
    ),
  };
}

/** Saved + patch: only keys present in the patch change (an unset key never wipes a saved value). */
export function mergeDiscoveryMediaSettings(
  saved: unknown,
  patch: Record<string, unknown>,
): DiscoveryMediaSettings {
  const base = resolveDiscoveryMediaSettings(saved);
  const defined: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (v !== undefined && k in DEFAULT_DISCOVERY_MEDIA) defined[k] = v;
  }
  if (defined.kindDescriptions && typeof defined.kindDescriptions === 'object')
    defined.kindDescriptions = {
      ...base.kindDescriptions,
      ...defined.kindDescriptions,
    };
  return resolveDiscoveryMediaSettings({ ...base, ...defined });
}
