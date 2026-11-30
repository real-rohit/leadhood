/**
 * AI video providers for Video Studio B-roll (plan §0 Revision 2). One interface, one class per
 * company. Feature code talks to StudioVideoProviderRegistry, never to a provider class.
 *
 * Rules every provider follows:
 * - Keys come only from AiCoreService.getVideoProviderKey (Veo: the org Gemini key inside
 *   AiCoreService; HeyGen: the Connected Apps OAuth connection). Never organizations.settings.
 * - Providers never decide spend caps. The caller (B-roll service) shows estimateUsd, gets a
 *   confirm, calls AiCoreService.assertStudioSpendAllowed before start, and logs the cost with
 *   AiCoreService.logExternalMediaUsage after a finished poll, unless `logsOwnUsage` is true.
 * - Dry run (studioAiDryRun()): the registry sends start / poll to the mock provider, so no
 *   provider reaches the network.
 * - A finished clip is a temp file on disk ({ path }) or, for small clips that the source
 *   already holds in memory, a buffer. The caller uploads it and then calls
 *   discardProviderVideo().
 */

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { VeoMode } from './veo-modes.util.js';
import type {
  StudioAspect,
  StudioVideoModel,
  StudioVideoProviderId,
} from '../studio.types.js';

export type StudioVideoReferenceImage =
  { data: Buffer; mime: string } | { url: string };

export interface StudioVideoStartRequest {
  /** A model id from the provider's models(). */
  modelId: string;
  prompt: string;
  aspect: StudioAspect;
  /** Wanted clip length. Snapped to a length the model accepts (see snapModelSeconds). */
  seconds: number;
  /** First frame / look reference for image-to-video. */
  referenceImage?: StudioVideoReferenceImage;
  /** Veo 3.1 creative mode and its inputs (Veo only; other providers ignore it). */
  veo?: {
    mode: VeoMode;
    /** Ingredients: up to 3 reference photos. */
    referenceImages?: StudioVideoReferenceImage[];
    /** Frames: the last frame (referenceImage is the first). */
    lastFrame?: StudioVideoReferenceImage;
    /** Extend: Gemini file uri of the Veo clip to continue. */
    extendVideoUri?: string;
  };
  /**
   * Google Flow only (provider `flow`): the member whose own Chrome makes the clip, the video and
   * B-roll row it is for, up to 3 product photos as storage keys (Ingredients) or first / last
   * frames, and the Flow mode wanted. Other providers ignore these.
   */
  requestedBy?: string | null;
  projectId?: string | null;
  assetId?: string | null;
  referenceKeys?: Array<{ key: string; role: 'ingredient' | 'first' | 'last' }>;
  flowMode?: 'text' | 'ingredients' | 'frames' | null;
}

export interface StudioVideoStartResult {
  /** Opaque id to poll with. Store it on the asset row so a restarted worker never pays twice. */
  jobId: string;
  dryRun: boolean;
}

export type StudioVideoFile = { path: string } | { buffer: Buffer };

export interface StudioVideoPollResult {
  done: boolean;
  video?: StudioVideoFile;
  mime?: string;
  /** Set with done = true when the provider failed or refused the clip. */
  error?: string;
  /** Estimated cost of the finished clip (0 in a dry run, and for a failed clip). */
  costUsd?: number;
  /** Veo: Gemini file uri of the finished clip (kept about 2 days), for Extend. */
  videoUri?: string;
}

/** How a provider shows in the "Generate with" picker (all optional; sensible defaults). */
export interface StudioVideoPickerInfo {
  /** credits (default): charged in AI credits. free. own_plan: billed by the person's own plan. */
  costKind?: 'credits' | 'free' | 'own_plan';
  speed?: 'instant' | 'fast' | 'medium' | 'slow';
  /** What it needs: 'api_key' | 'connected_app' | 'chrome_extension' | 'product_photo' ... */
  needs?: string[];
  description?: string;
  /** Use it for B-roll slots (default true; HeyGen avatar presenters are false). */
  broll?: boolean;
}

export interface StudioVideoProvider {
  readonly id: StudioVideoProviderId;
  readonly label: string;
  /**
   * True when the provider writes its own ai_usage_logs row (Veo, through AiCoreService). The
   * caller must then NOT call logExternalMediaUsage for this clip.
   */
  readonly logsOwnUsage?: boolean;
  /**
   * The clip is made outside Leadhood and may wait hours (Google Flow: the person's OK in Chrome).
   * The B-roll then waits up to this long before it gives up, and the AI edit does not wait for it.
   */
  readonly waitsForPersonMs?: number;
  /**
   * The provider only routes to other (guarded) providers (the quality tiers): the registry does
   * not wrap it in the dry-run guard, the providers it calls are guarded already.
   */
  readonly delegates?: boolean;
  /** One model can be used by this org now (tiers: the tier has a working engine). */
  modelAvailable?(orgId: string, modelId: string, userId?: string | null): Promise<boolean>;
  models(): StudioVideoModel[];
  /**
   * Key saved / app connected for this org. `userId`: the member a clip would be made for (only
   * Google Flow, which runs in that member's own Chrome, looks at it).
   */
  isAvailable(orgId: string, userId?: string | null): Promise<boolean>;
  /** Estimated price of one clip, seconds snapped to what the model accepts. 0 for an unknown model. */
  estimateUsd(modelId: string, seconds: number): number;
  /**
   * The price credits are charged at, when it comes from somewhere async (the System Console
   * price table for Veo). Absent: estimateUsd.
   */
  quoteUsd?(modelId: string, seconds: number, mode?: VeoMode): Promise<number>;
  /** Picker details (cost kind, speed, needs). */
  readonly picker?: StudioVideoPickerInfo;
  /** Why it is not available for this org now (shown on a greyed-out option). */
  unavailableReason?(orgId: string): Promise<string | null>;
  /**
   * True when this org's clips run on a key it saved itself (not Leadhood's platform key): the org
   * pays the vendor, so the picker shows 0 credits, no credits are needed and the clip is logged
   * as 'byok'. Absent: Leadhood's key (credits).
   */
  ownKey?(orgId: string): Promise<boolean>;
  start(
    orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult>;
  poll(
    orgId: string,
    modelId: string,
    jobId: string,
  ): Promise<StudioVideoPollResult>;
}

/** Removes the temp file (and its private temp folder) of a finished clip. Safe to call twice. */
export async function discardProviderVideo(
  video: StudioVideoFile | null | undefined,
): Promise<void> {
  if (!video || !('path' in video) || !video.path) return;
  const dir = path.dirname(video.path);
  // Clips are written into their own "vs-clip-" folder: remove the folder, never anything else.
  if (path.basename(dir).startsWith(PROVIDER_TEMP_PREFIX)) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  } else {
    await fsp.rm(video.path, { force: true }).catch(() => undefined);
  }
}

/** Prefix of the private temp folder each downloaded / placeholder clip gets. */
export const PROVIDER_TEMP_PREFIX = 'vs-clip-';
