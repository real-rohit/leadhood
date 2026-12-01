/**
 * Contract between discovery engine v2 (package D3, the text engine and the conversation
 * requirement) and its media part (package D4, this folder: photo, voice note, video).
 *
 * D3 calls `DiscoveryMediaService.analyzeMessageMedia(...)` with the media of ONE customer message
 * and the requirement the conversation already has, and gets a `MediaAnalysis` back:
 *  - `photo.fragment`: what the photo shows, as attribute values with a confidence. It is ONE MORE
 *    input to the requirement: `mergeMediaFragment` (requirement-merge.util.ts) only fills keys the
 *    customer has not stated in words. A stated budget, colour or type is never replaced.
 *  - `photo.candidates`: lots compared with the photo, each with a verdict and evidence. Only
 *    `same` may be worded as "we have this" (`wording.mayClaimHave`); `similar`
 *    always comes with the named difference. Lots that break a stated must-have are left out and
 *    listed in `excludedByStated`.
 *  - `voice.correctedText`: the transcript with product names corrected against the catalog and
 *    the approved aliases. D3 runs its text path on this text.
 *  - Nothing is searched for a photo of kind `not_product`.
 *
 * Nothing here is about one industry: photo kinds are generic, their descriptions and the
 * attributes come from configuration (a natural-stone preset exists, see media-presets.ts).
 */
import { resolveDiscoveryV2Settings } from '../discovery-v2-settings.util.js';

/** What a customer photo (or video frame) shows. Fixed, generic set. */
export const MEDIA_PHOTO_KINDS = [
  'close_up',
  'in_use',
  'screenshot',
  'not_product',
] as const;
export type MediaPhotoKind = (typeof MEDIA_PHOTO_KINDS)[number];

/** How close a lot is to the customer's photo, strongest first. */
export const MEDIA_VERDICTS = [
  'same',
  'very_similar',
  'similar',
  'different',
] as const;
export type MediaVerdict = (typeof MEDIA_VERDICTS)[number];

/** A verdict that allows the reply to say "we have this". */
/**
 * Only `same` (agreed with D3 on 2026-11-24): on the not-stocked photo cases of the test set "very
 * similar" led to wrong substitutions. A very similar lot is offered as "very close, differs in X".
 */
export const CLAIMABLE_VERDICTS: ReadonlySet<MediaVerdict> = new Set(['same']);

export type MediaSource = 'photo' | 'voice' | 'video';

/** One attribute read from a photo / frame, using the org's attribute list (truth cards, D1). */
export type MediaAttr = {
  key: string;
  label: string;
  value: string | number | boolean | string[];
  confidence: number;
  source: MediaSource;
};

/** What the media says about the requirement (never more than what was seen). */
export type RequirementFragment = { attrs: MediaAttr[] };

/** A requirement value the conversation already has (from D3's requirement state). */
export type StatedRequirementValue = {
  key: string;
  value: string | number | boolean | string[];
  /** said = the customer's own words (never replaced); inferred = a guess (a photo may refine it). */
  standing: 'said' | 'inferred' | 'confirmed';
};

/** Must-haves stated in words that every photo candidate must still meet. */
export type StatedRequirement = {
  values: StatedRequirementValue[];
  priceMax?: number | null;
  priceMin?: number | null;
};

export type CandidateDifference = {
  /** Attribute key, or `look` for a difference only the photo model named. */
  key: string;
  label: string;
  photo: string | null;
  lot: string | null;
};

export type MediaCandidate = {
  productId: string;
  name: string;
  verdict: MediaVerdict;
  /** 0–1: how sure the verdict is (model probability, lowered by conflicts). */
  confidence: number;
  /** Differences in words, always at least one for `similar`. */
  differences: CandidateDifference[];
  evidence: {
    /** Best cosine distance between the customer photo (or crop) and any vector of this lot. */
    vectorDistance: number | null;
    /** Which vector of the lot was closest (image, image:2, vframe:0:3…). */
    closestKind: string | null;
    /** Lot photos the verdict model looked at. */
    photosCompared: number;
    /** Share of read attributes that agree with the lot's truth card (null = nothing to compare). */
    attributeAgreement: number | null;
    /** The verdict model's own answer before the rules (and its probabilities when it gives them). */
    modelVerdict: MediaVerdict | null;
    modelProbabilities?: Partial<Record<MediaVerdict, number>>;
    verdictBy: 'decision' | 'vision' | 'vector' | null;
  };
};

export type MediaWording = {
  /** True only when at least one candidate is `same`. */
  mayClaimHave: boolean;
  /** One instruction line for the reply model (English, prompt text). */
  hint: string;
};

export type PhotoKindResult = {
  kind: MediaPhotoKind;
  confidence: number;
  probabilities?: Partial<Record<MediaPhotoKind, number>>;
  by: 'decision' | 'vision' | 'none';
  ms: number;
};

export type PhotoTimingsV2 = {
  loadMs: number;
  kindMs: number;
  readMs: number;
  embedMs: number;
  searchMs: number;
  verdictMs: number;
  totalMs: number;
};

export type MediaPhotoResult = {
  kind: PhotoKindResult;
  /** False for not_product (and when nothing could be loaded): no product search ran. */
  searched: boolean;
  cropped: boolean;
  fragment: RequirementFragment;
  candidates: MediaCandidate[];
  /** Lots the photo matched that break a must-have the customer stated in words. */
  excludedByStated: Array<{ productId: string; name: string; reason: string }>;
  wording: MediaWording;
  timings: PhotoTimingsV2;
  costUsd: number;
};

export type TranscriptChange = {
  from: string;
  to: string;
  level: 'exact' | 'normalised' | 'sound';
  /** product = a catalog name; alias = an approved other name (D2); not_stocked = a known name we do not stock. */
  by: 'product' | 'alias' | 'not_stocked';
};

export type MediaVoiceResult = {
  transcript: string;
  correctedText: string;
  changes: TranscriptChange[];
  /** Direct audio embedding (second signal), when switched on: closest lots by meaning. */
  audioSignal: Array<{
    productId: string;
    name: string;
    distance: number;
  }> | null;
  costUsd: number;
  ms: number;
};

export type MediaVideoResult = {
  durationSec: number | null;
  framesSampled: number;
  framesWithProduct: number;
  /** The photo result of the best frame(s), merged. Null when no frame showed a product. */
  photo: MediaPhotoResult | null;
  frames: Array<{ atSec: number; kind: MediaPhotoKind; confidence: number }>;
  costUsd: number;
  ms: number;
};

/** One media item of a customer message (storage key or link, like InboundCustomerImageRef). */
export type MediaRef = {
  url?: string;
  storageKey?: string;
  mimeType?: string;
  /** Data URL of a test upload (the test box); never stored. */
  dataUrl?: string;
};

export type AnalyzeMediaInput = {
  organizationId: string;
  /** Media of THIS message only (a photo counts for the message it came with). */
  images?: MediaRef[];
  audio?: (MediaRef & { transcript?: string | null }) | null;
  video?: MediaRef | null;
  /** The customer's words in the same message (caption), if any. */
  text?: string | null;
  stated?: StatedRequirement | null;
  source?: 'ai_chat' | 'test';
};

export type MediaAnalysis = {
  /** False when the org has engine v2 or the media steps off: the caller keeps today's path. */
  used: boolean;
  photo: MediaPhotoResult | null;
  voice: MediaVoiceResult | null;
  video: MediaVideoResult | null;
  /** Requirement after the media input (stated words always win). */
  mergedRequirement: StatedRequirement | null;
  costUsd: number;
  ms: number;
};

/** Photo-kind check, swappable (Gemini Decisions API, or the org's vision model). */
export interface PhotoKindClassifier {
  readonly id: 'decision' | 'vision';
  classify(
    organizationId: string,
    image: { mimeType: string; base64: string },
    kindDescriptions: Record<MediaPhotoKind, string>,
  ): Promise<PhotoKindResult & { costUsd: number }>;
}

/**
 * The per-org switch of discovery engine v2, shared with D3: read through D3's own resolver
 * (`organizations.settings.discoveryV2.enabled`).
 */
export function isDiscoveryV2On(orgSettings: unknown): boolean {
  const s =
    orgSettings && typeof orgSettings === 'object'
      ? (orgSettings as Record<string, any>)
      : {};
  return resolveDiscoveryV2Settings(s.discoveryV2).enabled;
}

/**
 * D3's photo input (`PhotoDiscoveryInput` in discovery-v2/discovery-v2.types.ts on D3's branch),
 * written out here so this file does not depend on an unmerged branch. D3 passes the result as
 * `photo` in `DiscoveryV2Input`.
 */
export type PhotoDiscoveryInputShape = {
  kind:
    'product_closeup' | 'installed' | 'screenshot' | 'not_product' | 'unknown';
  productScores: Array<{ productId: string; similarity: number }>;
  attributes?: Record<string, string>;
  evidence?: Record<string, MediaVerdict>;
};

const KIND_TO_D3: Record<MediaPhotoKind, PhotoDiscoveryInputShape['kind']> = {
  close_up: 'product_closeup',
  in_use: 'installed',
  screenshot: 'screenshot',
  not_product: 'not_product',
};

/**
 * D4 photo result → D3 photo input. Similarity = 1 − closest vector distance (0–1); a photo that was
 * not searched gives no scores; a kind with no confidence (check failed) is `unknown`.
 */
export function toPhotoDiscoveryInput(
  r: MediaPhotoResult,
): PhotoDiscoveryInputShape {
  const kind =
    r.kind.by === 'none' && r.kind.confidence === 0
      ? 'unknown'
      : KIND_TO_D3[r.kind.kind];
  const scored = r.searched ? r.candidates : [];
  return {
    kind,
    productScores: scored.map((c) => ({
      productId: c.productId,
      similarity:
        c.evidence.vectorDistance === null
          ? 0
          : Math.max(
              0,
              Math.min(
                1,
                Math.round((1 - c.evidence.vectorDistance) * 1000) / 1000,
              ),
            ),
    })),
    attributes: Object.fromEntries(
      r.fragment.attrs.map((a) => [
        a.key,
        Array.isArray(a.value) ? String(a.value[0] ?? '') : String(a.value),
      ]),
    ),
    evidence: Object.fromEntries(scored.map((c) => [c.productId, c.verdict])),
  };
}
