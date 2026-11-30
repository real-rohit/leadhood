import { StudioGuidanceService } from './studio-guidance.service.js';
import { StudioImpersonationService } from './studio-impersonation.service.js';
import { PlatformMediaLibraryService } from '../platform-media-library/platform-media-library.service.js';
import type { LibraryClipFacts } from '../platform-media-library/platform-media-library.util.js';
import { STUDIO_IMPERSONATION_CODE } from './studio-impersonation.util.js';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import {
  studioAssets,
  studioProjects,
} from '../../core/database/schema/video_studio.js';
import {
  productMediaToKey,
  productMediaToUrl,
} from '../../infrastructure/storage/product-media-key.util.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { MediaService } from '../products/media.service.js';
import { probeVideo } from '../videos/video-captions.service.js';
import {
  findModelSpec,
  providerModelSpecs,
  modelMismatch,
  snapModelSeconds,
} from './providers/price-table.js';
import { downloadClipToTempFile } from './providers/video-provider.http.js';
import {
  discardProviderVideo,
  type StudioVideoProvider,
} from './providers/video-provider.interface.js';
import {
  STUDIO_VIDEO_PROVIDER_ORDER,
  StudioVideoProviderRegistry,
} from './providers/video-provider.registry.js';
import {
  VEO_EXTEND_MAX_AGE_MS,
  VEO_MAX_REFERENCE_IMAGES,
  isVeoMode,
  isVeoVideoUri,
  veoModeMismatch,
  veoModeSeconds,
  veoModelModes,
  type VeoMode,
} from './providers/veo-modes.util.js';
import {
  STUDIO_TOOL_AI_IMAGE,
  STUDIO_TOOL_IMPORT,
  STUDIO_TOOL_OWN_MEDIA,
  buildStudioTools,
  parseStudioToolId,
  snapToolSeconds,
  suggestStudioTool,
  type StudioGenerateTool,
  type StudioToolProviderInput,
  type StudioToolSuggestion,
} from './studio-tools.util.js';
import {
  CLIP_TIER_LINES,
  TIER_UNAVAILABLE_MESSAGE,
} from './tiers/studio-tiers.util.js';
import { safeHttpsUrl } from './providers/video-provider.util.js';
import { parseFlowJobId } from './flow/studio-flow.util.js';
import {
  BROLL_DEFAULT_CLIP_SECONDS,
  BROLL_IMAGE_USD,
  BROLL_MAX_PROMPT_CHARS,
  BROLL_SHOWCASE_SECONDS,
  BROLL_SWAP_KINDS,
  applyAssetToTimeline,
  buildAiVideoPrompt,
  buildImagePrompt,
  clipSecondsForSlot,
  costConfirmed,
  estimatePlan,
  studioSlotsFor,
  type BrollSlotPricing,
  matchProductMedia,
  planBroll,
  resolveBrollSettings,
  steppedDownWhileAiClipsOff,
  type BrollPlanItem,
  type BrollPricing,
  type BrollProduct,
  type StudioBrollSettings,
  type StudioCostEstimate,
} from './studio-broll-plan.util.js';
import { StudioShowcaseService } from './studio-showcase.service.js';
import { withEditQualityClipCap } from './quality/studio-edit-quality.util.js';
import { StudioFlowService } from './flow/studio-flow.service.js';
import { flowSettingsOf } from './flow/studio-flow.util.js';
import { isUuid } from './studio-upload.util.js';
import {
  STUDIO_ASPECTS,
  STUDIO_OPS,
  studioAiDryRun,
  type StudioAspect,
  type StudioAssetKind,
  type StudioFlowSettings,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioProjectMode,
  type StudioScript,
  type StudioScriptSource,
  type StudioTimelineMeta,
  type StudioVideoModel,
  type StudioVideoProviderId,
  type TimelineV1,
} from './studio.types.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import { cleanFocus, cleanPoint, ownAssetKind } from './assets/studio-assets.util.js';

export type StudioAssetRow = typeof studioAssets.$inferSelect;
type StudioProjectRow = typeof studioProjects.$inferSelect;

export interface StudioBrollPlanResult {
  /** The project's B-roll rows after planning (replaced ones left out). */
  assets: StudioAssetRow[];
  /** Cost of what is still to be made: show it and get a confirm before generating. */
  estimate: StudioCostEstimate;
  notes: string[];
}

export interface StudioBrollGenerateOptions {
  /** The cost the person agreed to. Paid AI media is refused without it. */
  confirmCostUsd?: number;
  /**
   * What to do when the clip is refused (cost not confirmed, a limit, a spend cap).
   * 'throw' (default): the error goes to the caller and the row stays as it is.
   * 'fallback': the row is skipped and the product photo is used in its place (the AI edit run).
   */
  onRefusal?: 'throw' | 'fallback';
}

export interface StudioBrollSwapInput {
  kind: StudioBrollKind;
  productId?: string | null;
  /** Reuse a clip this project already has (also an earlier, replaced one). */
  assetId?: string | null;
  /** What an AI picture / AI clip should show. */
  prompt?: string | null;
  /** One exact photo or video of the product; default = the best one not shown yet. */
  mediaUrl?: string | null;
}

/** Veo 3.1 mode of one AI clip and its inputs (links are product media or https images). */
export interface StudioVeoInput {
  mode: VeoMode;
  /** Ingredients: up to 3 reference photos. Default: the product's own photos. */
  referenceUrls?: string[] | null;
  /** Frames: the first frame. Default: the slot's product photo. */
  firstFrameUrl?: string | null;
  /** Frames: the last frame (needed). */
  lastFrameUrl?: string | null;
  /** Extend: the Veo clip of this video to continue. Default: the newest one that can be. */
  extendFromAssetId?: string | null;
}

export interface StudioBrollRegenerateInput {
  prompt?: string | null;
  provider?: StudioVideoProviderId | null;
  model?: string | null;
  /** Veo only: the creative mode (default text). */
  veo?: StudioVeoInput | null;
  /** Clip length to make (default: the clip's own length). "Generate with" passes the quoted one. */
  seconds?: number | null;
  confirmCostUsd?: number;
  /** One key per confirmed clip (a double click makes and charges one clip). */
  idempotencyKey?: string;
}

/** "Generate with": fill one slot with the tool the person picked. */
export interface StudioBrollGenerateWithInput {
  /** A tool id from tools(): own_media, ai_image, veo:<model>:<mode>, <provider>:<model>. */
  tool: string;
  prompt?: string | null;
  /** Own media: the product and the exact photo / video (default: the best one not shown yet). */
  productId?: string | null;
  mediaUrl?: string | null;
  mediaKind?: 'photo' | 'video' | null;
  /** Veo mode inputs (the mode comes from the tool id). */
  veo?: Omit<StudioVeoInput, 'mode'> | null;
  confirmCostUsd?: number;
  /** One key per confirmed clip (a double click makes and charges one clip). */
  idempotencyKey?: string;
}

export interface StudioToolsResult {
  aspect: StudioAspect;
  /** Seconds the prices are for. */
  seconds: number;
  dryRun: boolean;
  /** Org / project default: 'auto' or a tool id. */
  defaultTool: string;
  /** Credits one USD costs today (0 while AI credits are off). */
  creditsPerUsd: number;
  tools: StudioGenerateTool[];
  /** Per slot (with a project): what it uses now and what the AI suggests. */
  slots: Array<{
    slotId: string;
    kind: string;
    currentToolId: string | null;
    suggestion: StudioToolSuggestion;
    tools?: StudioGenerateTool[];
  }>;
}

/** A clip that finished (ready) or gave up (failed / skipped). */
export type StudioAssetSettledListener = (event: {
  orgId: string;
  projectId: string;
  assetId: string;
  status: string;
}) => unknown;

export interface StudioToolQuote {
  toolId: string;
  label: string;
  available: boolean;
  unavailableReason: string | null;
  costKind: StudioGenerateTool['costKind'];
  usd: number | null;
  credits: number | null;
  seconds: number | null;
  /** Pass this as confirmCostUsd to go ahead (0 = free). */
  confirmCostUsd: number;
}

/** The cost was not confirmed (or the confirmed amount is under the estimate). Nothing was made. */
export class StudioBrollCostConfirmError extends BadRequestException {
  constructor(readonly estimateUsd: number) {
    super({
      message: 'This uses AI credits. Confirm the cost to go ahead.',
      code: 'studio_cost_confirm_needed',
      estimateUsd,
    });
  }
}

/** A Studio setting or per-video limit does not allow this clip. Nothing was made. */
export class StudioBrollLimitError extends BadRequestException {}

const AI_KINDS: StudioAssetKind[] = ['ai_image', 'ai_video'];

/** FR-30 look-alike refusal (StudioImpersonationService): thrown to the caller like a cost refusal. */
function isImpersonationBlock(err: unknown): boolean {
  const res = (err as { getResponse?: () => unknown })?.getResponse?.();
  return (
    !!res &&
    typeof res === 'object' &&
    (res as { code?: unknown }).code === STUDIO_IMPERSONATION_CODE
  );
}
const ASSET_KINDS: StudioAssetKind[] = [
  'product_photo',
  'product_video',
  'showcase',
  'ai_image',
  'ai_video',
  'stock',
];
const SLOT_ID = /^[\w-]{1,60}$/;
const MAX_PRODUCTS = 12;
/** A provider job that is still not done after this long is given up (plan §6: about 10 min). */
const POLL_GIVE_UP_MS = 12 * 60 * 1000;
const OUTSIDE_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
const USD_EPSILON = 1e-6;
const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};
const VIDEO_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const text = (v: unknown, max = 500): string =>
  textOf(v).replace(/\s+/g, ' ').trim().slice(0, max);
const metaOf = (row: Pick<StudioAssetRow, 'meta'>): Record<string, unknown> =>
  row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
    ? (row.meta as Record<string, unknown>)
    : {};

interface BrollContext {
  orgId: string;
  project: StudioProjectRow;
  script: StudioScript | null;
  settings: StudioBrollSettings;
  aspect: StudioAspect;
  /** Google Flow settings (the org's): preferred when online, Veo fallback. */
  flow: StudioFlowSettings;
}

interface ResolvedPricing extends BrollPricing {
  allowedSeconds: number[] | null;
  notes: string[];
}

interface ComputedPlan {
  plan: ReturnType<typeof planBroll>;
  /** Rows that stay as they are (one per slot). */
  kept: StudioAssetRow[];
  assets: StudioAssetRow[];
  pricing: ResolvedPricing;
  slotById: Map<string, StudioBrollSlot>;
  /** Paid for AI clips that are not in use any more. */
  paidElsewhere: number;
  /** Slots that show the person's own file (ready at once, nothing to make or pay). */
  own: StudioBrollSlot[];
}

/** Polls that fetch a finished clip again when saving it failed (the vendor already billed it). */
const BROLL_SAVE_RETRIES = 3;

/**
 * Studio steps `broll` (plan) and `generate` (make / poll), and the editor's swap and
 * regenerate. Files stay on disk or go straight to storage; a whole video is never held in
 * memory. Paid media (AI pictures, AI clips) needs a confirmed cost, stays inside the per-video
 * limits and the org spend caps, and is replaced by placeholders in a dry run
 * (VIDEO_STUDIO_AI_DRY_RUN=true).
 */
@Injectable()
export class StudioBrollService {
  private readonly logger = new Logger(StudioBrollService.name);
  /** Called when a clip is done (ready) or gave up (failed / skipped); the review loop listens. */
  private readonly settledListeners: StudioAssetSettledListener[] = [];

  /** Registers a listener for finished clips. Listeners never block or break the clip itself. */
  onAssetSettled(listener: StudioAssetSettledListener): void {
    this.settledListeners.push(listener);
  }

  private notifySettled(asset: StudioAssetRow | null | undefined): void {
    if (!asset?.projectId) return;
    for (const listener of this.settledListeners) {
      Promise.resolve()
        .then(() => listener({ orgId: asset.organizationId, projectId: asset.projectId, assetId: asset.id, status: asset.status }))
        .catch((err) => this.logger.warn(`Studio clip ${asset.id}: settled listener failed: ${this.readable(err)}`));
    }
  }

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    private readonly media: MediaService,
    private readonly registry: StudioVideoProviderRegistry,
    private readonly showcase: StudioShowcaseService,
    @Inject(forwardRef(() => StudioFlowService))
    private readonly flowJobs: StudioFlowService,
    @Optional() private readonly guidance?: StudioGuidanceService,
    @Optional() private readonly lookalike?: StudioImpersonationService,
    @Optional() private readonly library?: PlatformMediaLibraryService,
  ) {}

  /** What a clip shows (the slot's description), the text the platform library matches on. */
  private librarySubject(asset: StudioAssetRow, prompt?: string | null): string {
    return text(metaOf(asset).description, 1000) || text(prompt ?? asset.prompt, 1000) || '';
  }

  /**
   * A text-to-video slot the platform library already has: the stored clip is copied into the
   * project instead of being made again, and the org pays the clip's first credits (never less than
   * today's quote for making it). Null = no match or any problem: the clip is made as usual.
   */
  private async reuseLibraryClip(
    ctx: BrollContext,
    asset: StudioAssetRow,
    input: {
      providerId: string;
      modelId: string;
      seconds: number;
      estimate: number;
      prompt: string;
      facts: Omit<LibraryClipFacts, 'prompt'>;
    },
  ): Promise<StudioAssetRow | null> {
    if (!this.library) return null;
    const subject = this.librarySubject(asset, input.prompt);
    const match = await this.library.findMatch({
      prompt: subject,
      aspect: ctx.aspect,
      seconds: input.seconds,
      facts: input.facts,
    });
    if (!match) return null;
    const { item, similarity } = match;
    // Claim the row first, like a real start: two workers must never charge the same slot twice.
    const [claimed] = await this.databaseService.db
      .update(studioAssets)
      .set({
        status: 'generating',
        error: null,
        prompt: input.prompt,
        provider: input.providerId,
        model: input.modelId,
        durationSec: String(input.seconds),
        estimatedCostUsd: String(input.estimate),
        meta: { ...metaOf(asset), startedAt: new Date().toISOString(), libraryItemId: item.id },
        updatedAt: new Date(),
      })
      .where(and(eq(studioAssets.id, asset.id), inArray(studioAssets.status, ['planned', 'failed'])))
      .returning();
    if (!claimed) return this.asset(ctx.orgId, asset.id);
    const ext = /webm/i.test(item.mimeType) ? 'webm' : 'mp4';
    const key = this.studioKey(ctx, claimed, ext);
    try {
      await this.library.copyInto(item, key);
    } catch (err) {
      this.logger.warn(`Studio clip ${asset.id}: library clip ${item.id} not copied, making a new one: ${this.readable(err)}`);
      await this.databaseService.db
        .update(studioAssets)
        .set({ status: 'planned', meta: metaOf(asset), updatedAt: new Date() })
        .where(and(eq(studioAssets.id, asset.id), eq(studioAssets.status, 'generating')));
      return null;
    }
    const credits = await this.library.reuseCredits(item, input.estimate);
    const done = await this.markReady(claimed, {
      storageKey: key,
      // No vendor cost: the credits are the clip's price (usage row below).
      costUsd: '0',
      durationSec: String(Number(item.seconds) || input.seconds),
      meta: {
        ...metaOf(claimed),
        finishedAt: new Date().toISOString(),
        libraryReuse: { itemId: item.id, similarity: Math.round(similarity * 10000) / 10000, credits },
      },
    });
    await this.ai
      .logExternalMediaUsage(ctx.orgId, {
        operationType: STUDIO_OPS.aiVideo,
        provider: input.providerId,
        model: input.modelId,
        costUsd: 0,
        meta: {
          projectId: asset.projectId,
          assetId: asset.id,
          seconds: Number(item.seconds) || input.seconds,
          libraryItemId: item.id,
        },
        userId: ctx.project.createdBy,
        libraryReuse: { itemId: item.id, credits: Number(item.credits) || 0, floorUsd: input.estimate },
      })
      .catch((err) => this.logger.error(`Studio clip ${asset.id}: library usage log failed: ${this.readable(err)}`));
    await this.library.recordUse({
      item,
      orgId: ctx.orgId,
      projectId: asset.projectId,
      prompt: subject,
      similarity,
      credits,
    });
    this.logger.log(
      `Studio clip ${asset.id} reused library clip ${item.id} (similarity ${similarity.toFixed(3)}, ${credits} credits)`,
    );
    return done;
  }

  /** A finished clip goes into the platform library (best-effort, never blocks the clip). */
  private saveToLibrary(
    ctx: BrollContext,
    asset: StudioAssetRow,
    done: StudioAssetRow,
    input: { mime: string; costUsd: number; ownKey: boolean },
  ): void {
    if (!this.library || !done.storageKey) return;
    const meta = metaOf(asset);
    const facts = (meta.library && typeof meta.library === 'object' ? meta.library : null) as
      | { hasReference?: unknown; ownKey?: unknown; veoMode?: unknown }
      | null;
    void this.library.saveClip({
      orgId: ctx.orgId,
      projectId: asset.projectId,
      prompt: this.librarySubject(asset),
      aspect: ctx.aspect,
      seconds: Number(done.durationSec) || Number(asset.durationSec) || 0,
      storageKey: done.storageKey,
      mimeType: input.mime,
      costUsd: input.costUsd,
      model: asset.model || '',
      facts: {
        kind: asset.kind,
        dryRun: asset.dryRun,
        // Rows started before the library: a source picture means it may show the customer's work.
        hasReference: facts ? facts.hasReference === true : !!asset.sourceUrl,
        ownKey: input.ownKey || facts?.ownKey === true,
        provider: asset.provider,
        veoMode: typeof facts?.veoMode === 'string' ? facts.veoMode : null,
      },
    });
  }

  // ================================================================ plan + estimate

  /**
   * Makes the B-roll rows for the script's slots: product photos and videos first (a different
   * one per slot), showcase clips, and AI pictures / clips only when the settings allow them and
   * they fit the per-video limits. Clips that are already made (or picked by a person) are kept.
   * Nothing is generated here.
   */
  async plan(orgId: string, projectId: string): Promise<StudioBrollPlanResult> {
    const ctx = await this.context(orgId, projectId);
    const computed = await this.computePlan(ctx);
    const dryRun = studioAiDryRun();
    const keptIds = new Set(computed.kept.map((k) => k.id));
    // A failed AI clip stays next to the product photo that took its place (it can be retried).
    for (const k of computed.kept) {
      const failedId = metaOf(k).fallbackOf;
      if (isUuid(failedId)) keptIds.add(failedId);
    }
    const replaced = computed.assets.filter(
      (a) => a.status !== 'skipped' && !keptIds.has(a.id),
    );
    const fresh = computed.plan.items.filter((i) => i.kind !== 'none');

    await this.databaseService.db.transaction(async (tx) => {
      for (const row of replaced) {
        // A paid or running clip keeps its row (the money spent still counts for the video).
        if (row.status === 'generating' || num(row.costUsd) > 0) {
          await tx
            .update(studioAssets)
            .set({
              status: 'skipped',
              error: 'Replaced by a new B-roll plan.',
              updatedAt: new Date(),
            })
            .where(eq(studioAssets.id, row.id));
        } else {
          await tx.delete(studioAssets).where(eq(studioAssets.id, row.id));
        }
      }
      if (computed.own.length) {
        const info = ((ctx.project.source ?? {}) as StudioScriptSource).extraAssetInfo ?? {};
        await tx.insert(studioAssets).values(
          computed.own.map((slot) => {
            const file = info[slot.assetKey as string];
            const kind = ownAssetKind(file, slot.assetKey as string);
            return {
              organizationId: orgId,
              projectId,
              slotId: slot.id,
              kind,
              status: 'ready',
              productId: null,
              storageKey: slot.assetKey as string,
              durationSec: kind === 'product_video' && file?.durationSec ? String(file.durationSec) : null,
              estimatedCostUsd: '0',
              meta: {
                wantedKind: slot.kind,
                description: text(slot.description),
                productId: null,
                lineId: slot.lineId,
                aspect: ctx.aspect,
                own: true,
                assetKey: slot.assetKey,
                focus: slot.focus ?? null,
                pointer: slot.pointer ?? null,
              },
            };
          }),
        );
      }
      if (fresh.length) {
        await tx.insert(studioAssets).values(
          fresh.map((item) => ({
            organizationId: orgId,
            projectId,
            slotId: item.slotId,
            kind: item.kind,
            status: 'planned',
            productId: item.productId,
            sourceUrl: item.mediaUrl,
            prompt: item.prompt,
            provider:
              item.kind === 'ai_video'
                ? (item.provider ?? computed.pricing.provider)
                : null,
            model:
              item.kind === 'ai_video'
                ? item.provider
                  ? (item.model ?? null)
                  : (computed.pricing.model?.id ?? null)
                : null,
            durationSec: item.seconds === null ? null : String(item.seconds),
            estimatedCostUsd: String(dryRun ? 0 : item.estimatedCostUsd),
            meta: this.slotMeta(ctx, computed.slotById.get(item.slotId), item),
          })),
        );
      }
    });

    await this.cancelFlowJobs(
      orgId,
      replaced.filter((r) => r.status === 'generating'),
    );
    const assets = (await this.assetsOf(projectId)).filter(
      (a) => a.status !== 'skipped',
    );
    const estimate = this.estimateOf(ctx, computed, dryRun);
    this.logger.log(
      `Studio B-roll plan for project ${projectId}: ${fresh.length} new, ${computed.kept.length} kept, ${estimate.aiVideoClips} AI clips, ${estimate.aiImages} AI pictures, about $${estimate.totalUsd.toFixed(2)}`,
    );
    return { assets, estimate, notes: estimate.notes };
  }

  /**
   * The cost of the AI B-roll the AI edit would make for this project, before anything is made.
   * Works before and after plan(): it is always worked out from the script and the settings.
   */
  async estimate(
    orgId: string,
    projectId: string,
  ): Promise<StudioCostEstimate> {
    const ctx = await this.context(orgId, projectId);
    const computed = await this.computePlan(ctx);
    return this.estimateOf(ctx, computed, studioAiDryRun());
  }

  // ================================================================ generate + poll

  /**
   * Makes one planned clip.
   * - product photo / video: points at the product file (an outside link is copied in). Ready.
   * - showcase: rendered by StudioShowcaseService. Ready.
   * - AI picture: made and stored. Ready.
   * - AI clip: started at the provider; the row goes to 'generating' and poll() finishes it
   *   (the caller schedules the `poll-asset` job).
   * A failure marks the row 'failed' and the slot falls back to its product photo. A refusal
   * (cost not confirmed, limit, spend cap) is thrown unless `onRefusal: 'fallback'`.
   */
  async generate(
    orgId: string,
    assetId: string,
    opts: StudioBrollGenerateOptions = {},
  ): Promise<StudioAssetRow> {
    const asset = await this.asset(orgId, assetId);
    if (asset.status !== 'planned' && asset.status !== 'failed') return asset;
    const ctx = await this.context(orgId, asset.projectId);
    try {
      return await this.make(ctx, asset, opts);
    } catch (err) {
      const refusal =
        err instanceof StudioBrollCostConfirmError ||
        err instanceof StudioBrollLimitError ||
        err instanceof AiSpendCapExceededError ||
        isImpersonationBlock(err);
      if (refusal && opts.onRefusal !== 'fallback') throw err;
      return this.fail(ctx, asset, err, refusal ? 'skipped' : 'failed');
    }
  }

  /**
   * Checks an AI clip that is being made. Not done: the row comes back unchanged (still
   * 'generating'). Done: the clip is stored under the private studio/ prefix, the cost is
   * recorded and added to the project. Failed or too slow: 'failed' and the product photo is
   * used in its place.
   */
  async poll(orgId: string, assetId: string): Promise<StudioAssetRow> {
    const asset = await this.asset(orgId, assetId);
    if (asset.status !== 'generating') return asset;
    const ctx = await this.context(orgId, asset.projectId);
    const meta = metaOf(asset);
    const jobId = text(meta.jobId, 2000) || asset.providerOperation || '';
    if (asset.kind !== 'ai_video' || !asset.provider || !jobId) {
      return this.fail(ctx, asset, new Error('This clip has no provider job.'));
    }

    let provider: StudioVideoProvider;
    let result: Awaited<ReturnType<StudioVideoProvider['poll']>>;
    try {
      provider = this.registry.get(asset.provider);
      result = await provider.poll(orgId, asset.model || '', jobId);
    } catch (err) {
      // A network blip: keep waiting until the give-up time.
      if (!this.gaveUp(meta, this.waitsFor(asset.provider))) {
        this.logger.warn(
          `Studio clip ${asset.id} poll failed, will retry: ${this.readable(err)}`,
        );
        return asset;
      }
      return this.fail(ctx, asset, err);
    }

    if (!result.done) {
      if (!this.gaveUp(meta, provider.waitsForPersonMs)) return asset;
      return this.fail(
        ctx,
        asset,
        new Error('The AI clip took too long and was stopped.'),
      );
    }
    if (result.error || !result.video) {
      await discardProviderVideo(result.video);
      // The vendor finished (and billed) the clip but it could not be saved: ask again on the next
      // polls (the clip is fetched anew); when it never works, the cost is recorded for Leadhood
      // and the org pays nothing for a clip it did not get.
      const billedUsd =
        asset.dryRun || provider.logsOwnUsage || (await this.registry.ownKey(provider, orgId))
          ? 0
          : round4(Math.max(0, num(result.costUsd)));
      if (billedUsd > 0) {
        const tries = num(meta.saveRetries);
        if (tries < BROLL_SAVE_RETRIES && !this.gaveUp(meta, provider.waitsForPersonMs)) {
          const [waiting] = await this.databaseService.db
            .update(studioAssets)
            .set({ meta: { ...meta, saveRetries: tries + 1, saveError: text(result.error, 300) }, updatedAt: new Date() })
            .where(and(eq(studioAssets.id, asset.id), eq(studioAssets.status, 'generating')))
            .returning();
          this.logger.warn(`Studio clip ${asset.id}: finished but not saved (try ${tries + 1}), will fetch it again`);
          return waiting ?? asset;
        }
        await this.ai
          .logExternalMediaUsage(orgId, {
            operationType: STUDIO_OPS.aiVideo,
            provider: asset.provider,
            model: asset.model || '',
            costUsd: billedUsd,
            meta: {
              projectId: asset.projectId,
              assetId: asset.id,
              platformAbsorbed: true,
              reason: 'clip finished but could not be saved',
            },
            userId: ctx.project.createdBy,
          })
          .catch((err) =>
            this.logger.error(`Studio clip ${asset.id}: lost-clip cost not logged: ${this.readable(err)}`),
          );
      }
      return this.fail(
        ctx,
        asset,
        new Error(result.error || 'The provider returned no clip.'),
      );
    }

    let done: StudioAssetRow | undefined;
    let costUsd = 0;
    try {
      const mime = (result.mime || 'video/mp4').toLowerCase();
      const key = this.studioKey(ctx, asset, VIDEO_EXT[mime] || 'mp4');
      let durationSec = num(asset.durationSec) || null;
      if ('path' in result.video) {
        durationSec = (await this.probeFile(result.video.path)) ?? durationSec;
        await this.storage.uploadFile(key, result.video.path, mime);
      } else {
        await this.storage.uploadBuffer(key, result.video.buffer, mime);
      }
      // A provider that sends no price: the estimate shown before the clip was made.
      costUsd = asset.dryRun
        ? 0
        : round4(
            Math.max(0, num(result.costUsd) || num(asset.estimatedCostUsd)),
          );
      // Only one poll finishes a clip: the cost is logged once.
      [done] = await this.databaseService.db
        .update(studioAssets)
        .set({
          status: 'ready',
          storageKey: key,
          costUsd: String(costUsd),
          durationSec: durationSec === null ? null : String(durationSec),
          error: null,
          meta: {
            ...meta,
            finishedAt: new Date().toISOString(),
            // Veo: the clip's Gemini file, so it can be extended for about 2 days.
            ...(isVeoVideoUri(result.videoUri)
              ? { veoVideoUri: result.videoUri }
              : {}),
          },
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studioAssets.id, asset.id),
            eq(studioAssets.status, 'generating'),
          ),
        )
        .returning();
    } catch (err) {
      return this.fail(ctx, asset, err);
    } finally {
      await discardProviderVideo(result.video);
    }
    if (!done) return this.asset(orgId, asset.id);

    // The clip is saved and paid for: a bookkeeping error below must not mark it failed.
    // The org's own key (Settings → AI): billed 'byok', 0 credits.
    // Unknown (lookup failed): charged as Leadhood's key, but kept out of the shared library.
    let ownKeyKnown = true;
    const ownKey = await this.registry.ownKey(provider, orgId).catch(() => {
      ownKeyKnown = false;
      return false;
    });
    if (costUsd > 0) {
      if (!provider.logsOwnUsage) {
        await this.ai
          .logExternalMediaUsage(orgId, {
            operationType: STUDIO_OPS.aiVideo,
            provider: asset.provider,
            model: asset.model || '',
            costUsd,
            meta: {
              projectId: asset.projectId,
              assetId: asset.id,
              seconds: num(done.durationSec) || null,
              // A vendor price under the quote shown before the clip: the credits stay at the quote.
              creditsFloorUsd: num(asset.estimatedCostUsd),
            },
            userId: ctx.project.createdBy,
            ownKey,
          })
          .catch((err) =>
            this.logger.error(
              `Studio clip ${asset.id}: usage log failed: ${this.readable(err)}`,
            ),
          );
      }
      await this.addProjectCost(asset.projectId, costUsd).catch((err) =>
        this.logger.error(
          `Studio clip ${asset.id}: project cost not added: ${this.readable(err)}`,
        ),
      );
    }
    await this.syncTimeline(done);
    this.saveToLibrary(ctx, asset, done, {
      mime: (result.mime || 'video/mp4').toLowerCase(),
      costUsd,
      ownKey: ownKey || !ownKeyKnown,
    });
    return done;
  }

  /**
   * Price of one AI picture with the org's Studio image model: what is shown, confirmed and checked
   * before the picture, and about what generateStudioImage then logs from the real tokens.
   */
  private async imageUsd(orgId: string): Promise<number> {
    try {
      const usd = await this.ai.studioImageEstimateUsd(orgId);
      return usd > 0 ? usd : BROLL_IMAGE_USD;
    } catch {
      return BROLL_IMAGE_USD;
    }
  }

  // ================================================================ import from Flow

  /**
   * "Import from Flow": a clip the person downloaded from Google Flow (or any MP4 / WebM / MOV
   * they made) goes into this video's B-roll as a ready AI clip at 0 cost. With `slotId` it
   * takes that slot's place on the timeline at once; without it, it waits in the video's B-roll
   * library (Swap → reuse a clip). Works without the extension. Nothing is paid or sent anywhere.
   */
  async importClip(
    orgId: string,
    projectId: string,
    input: {
      body: Buffer;
      mimeType: string;
      slotId?: string | null;
      prompt?: string | null;
      flowJobId?: string | null;
    },
  ): Promise<StudioAssetRow> {
    const ctx = await this.context(orgId, projectId);
    const mime = String(input.mimeType || '')
      .toLowerCase()
      .split(';')[0]
      .trim();
    const ext = VIDEO_EXT[mime];
    if (!ext) {
      throw new BadRequestException('Upload an MP4, WebM or MOV video file.');
    }
    if (!Buffer.isBuffer(input.body) || input.body.length < 1024) {
      throw new BadRequestException('The video file is empty.');
    }
    if (input.body.length > OUTSIDE_VIDEO_MAX_BYTES) {
      throw new BadRequestException('The video is too big (200 MB at most).');
    }
    const slotId = input.slotId ? text(input.slotId, 60) : null;
    const slot = slotId ? this.slotOf(ctx, slotId) : undefined;
    if (slotId && !slot) {
      throw new NotFoundException('That B-roll slot is not in the script.');
    }
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-import-'));
    try {
      const file = join(dir, `clip.${ext}`);
      await writeFile(file, input.body);
      const durationSec = await this.probeFile(file);
      if (durationSec === null) {
        throw new BadRequestException(
          'This file could not be read as a video.',
        );
      }
      const values = {
        organizationId: orgId,
        projectId,
        slotId,
        kind: 'ai_video',
        status: 'planned',
        provider: 'flow',
        model: 'flow-import',
        prompt: text(input.prompt, BROLL_MAX_PROMPT_CHARS) || null,
        durationSec: String(durationSec),
        estimatedCostUsd: '0',
        costUsd: '0',
        meta: {
          imported: 'flow',
          pinned: true,
          ...(slot
            ? {
                wantedKind: slot.kind,
                description: text(slot.description),
                lineId: slot.lineId,
              }
            : {}),
          aspect: ctx.aspect,
          ...(isUuid(input.flowJobId) ? { flowJobId: input.flowJobId } : {}),
          note: 'Imported from Google Flow.',
        },
      } as typeof studioAssets.$inferInsert;
      const row = slotId
        ? await this.replaceSlot(projectId, slotId, values)
        : (
            await this.databaseService.db
              .insert(studioAssets)
              .values(values)
              .returning()
          )[0];
      const key = this.studioKey(ctx, row, ext);
      await this.storage.uploadFile(key, file, mime);
      return this.markReady(row, { storageKey: key });
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // ================================================================ editor actions

  /**
   * Puts something else on a slot. Product photos and videos (and a reused clip) come back
   * ready and are placed on the timeline at once. A showcase or an AI kind comes back 'planned'
   * with its estimated cost: the caller queues `generate-asset` (showcase) or asks the person to
   * confirm the cost and calls generate / regenerate (AI). Kind 'none' clears the slot (null).
   */
  async swap(
    orgId: string,
    projectId: string,
    slotId: string,
    input: StudioBrollSwapInput,
  ): Promise<StudioAssetRow | null> {
    const ctx = await this.context(orgId, projectId);
    const slot = this.slotOf(ctx, slotId);
    const kind = input?.kind;
    if (!BROLL_SWAP_KINDS.includes(kind)) {
      throw new BadRequestException(
        `kind must be one of: ${BROLL_SWAP_KINDS.join(', ')}`,
      );
    }
    const assets = await this.assetsOf(projectId);
    const current = this.activeFor(assets, slotId);

    if (kind === 'none') {
      await this.retireSlot(projectId, slotId);
      await this.syncTimelineChange(projectId, {
        slotId,
        assetId: null,
        kind: 'none',
        mediaKey: null,
      });
      return null;
    }

    const description =
      text(input.prompt) ||
      text(slot?.description) ||
      text(metaOf(current ?? { meta: {} }).description);
    const base = {
      organizationId: orgId,
      projectId,
      slotId,
      status: 'planned',
    } as const;
    const meta = (extra: Record<string, unknown> = {}) => ({
      pinned: true,
      wantedKind: kind,
      description,
      productId: slot?.productId ?? null,
      lineId: slot?.lineId ?? null,
      aspect: ctx.aspect,
      ...extra,
    });

    if (input.assetId) {
      const source = assets.find((a) => a.id === input.assetId);
      if (!source || !source.storageKey) {
        throw new BadRequestException(
          'That clip is not a finished clip of this video.',
        );
      }
      const row = await this.replaceSlot(projectId, slotId, {
        ...base,
        status: 'ready',
        kind: source.kind,
        productId: source.productId,
        sourceUrl: source.sourceUrl,
        storageKey: source.storageKey,
        prompt: source.prompt,
        provider: source.provider,
        model: source.model,
        durationSec: source.durationSec,
        dryRun: source.dryRun,
        meta: meta({ wantedKind: source.kind, copiedFrom: source.id }),
      });
      await this.syncTimeline(row);
      return row;
    }

    const productId =
      (isUuid(input.productId) ? input.productId : null) ??
      slot?.productId ??
      current?.productId ??
      this.onlySourceProduct(ctx);
    const product = productId
      ? (await this.loadProducts(orgId, [productId]))[0]
      : undefined;
    if (input.productId && !product) {
      throw new BadRequestException('That product was not found.');
    }
    const usedUrls = assets
      .filter((a) => a.status !== 'skipped' && a.slotId !== slotId)
      .map((a) => a.sourceUrl)
      .filter((u): u is string => !!u);
    const pick = (want: 'image' | 'video') => {
      const exact = text(input.mediaUrl, 2000);
      const own = exact
        ? product?.media.find((m) => m.url === exact && m.mediaType === want)
        : undefined;
      if (exact && !own) {
        throw new BadRequestException(
          'That photo or video does not belong to the product.',
        );
      }
      return (
        own ??
        matchProductMedia({ description }, product?.media, usedUrls, want)
      );
    };

    if (
      kind === 'product_photo' ||
      kind === 'product_video' ||
      kind === 'showcase'
    ) {
      if (!product) {
        throw new BadRequestException('Pick a product for this B-roll.');
      }
      const item = pick(kind === 'product_video' ? 'video' : 'image');
      if (!item) {
        throw new BadRequestException(
          kind === 'product_video'
            ? `${product.name} has no video. Add one or pick a photo.`
            : `${product.name} has no photo. Add one first.`,
        );
      }
      const row = await this.replaceSlot(projectId, slotId, {
        ...base,
        kind,
        productId: product.id,
        sourceUrl: item.url,
        durationSec:
          kind === 'showcase' ? String(BROLL_SHOWCASE_SECONDS) : null,
        meta: meta({ productId: product.id }),
      });
      // A showcase is rendered by the queue; product media is ready at once.
      return kind === 'showcase' ? row : this.generate(orgId, row.id);
    }

    // AI picture / AI clip: planned with its price; made only after the cost is confirmed.
    if (kind === 'ai_image' && !ctx.settings.aiImages) {
      throw new StudioBrollLimitError(
        'AI pictures are turned off in the Studio settings.',
      );
    }
    if (
      kind === 'ai_video' &&
      !ctx.settings.aiVideo &&
      !this.ownPlanOpen(ctx)
    ) {
      throw new StudioBrollLimitError(
        'AI clips are turned off in the Studio settings.',
      );
    }
    const reference = pick('image')?.url ?? null;
    if (!description && !reference) {
      throw new BadRequestException(
        'Say what the AI should show, or pick a product with a photo.',
      );
    }
    const dryRun = studioAiDryRun();
    const promptInput = {
      description,
      productName: product?.name,
      category: product?.category,
      aspect: ctx.aspect,
      hasReference: !!reference,
      seed: slotId,
    };
    if (kind === 'ai_image') {
      return this.replaceSlot(projectId, slotId, {
        ...base,
        kind,
        productId: product?.id ?? null,
        sourceUrl: reference,
        prompt: buildImagePrompt(promptInput),
        estimatedCostUsd: String(dryRun ? 0 : await this.imageUsd(ctx.orgId)),
        meta: meta({ productId: product?.id ?? null }),
      });
    }
    const choice = await this.resolveVideo(ctx, ctx.settings, !!reference);
    const seconds = this.clipSeconds(
      ctx,
      slot,
      choice.provider.id,
      choice.model,
    );
    return this.replaceSlot(projectId, slotId, {
      ...base,
      kind,
      productId: product?.id ?? null,
      sourceUrl: reference,
      prompt: buildAiVideoPrompt({ ...promptInput, seconds }),
      provider: choice.provider.id,
      model: choice.model.id,
      durationSec: String(seconds),
      estimatedCostUsd: String(
        dryRun
          ? 0
          : await this.registry.quote(
              choice.provider,
              choice.model.id,
              seconds,
            ),
      ),
      meta: meta({
        productId: product?.id ?? null,
        ...(choice.reason ? { note: choice.reason } : {}),
      }),
    });
  }

  /**
   * Makes a slot's AI picture, AI clip or showcase again (a new prompt, provider or model is
   * optional). Paid media needs `confirmCostUsd` at or above the estimate; without it a
   * StudioBrollCostConfirmError carries the estimate. An AI clip comes back 'generating' (the
   * caller schedules `poll-asset`), a showcase 'planned' (the caller queues `generate-asset`).
   */
  async regenerate(
    orgId: string,
    projectId: string,
    slotId: string,
    input: StudioBrollRegenerateInput = {},
  ): Promise<StudioAssetRow> {
    const ctx = await this.context(orgId, projectId);
    const slot = this.slotOf(ctx, slotId);
    const assets = await this.assetsOf(projectId);
    let current = this.activeFor(assets, slotId);
    // A product photo that stands in for a failed AI clip: the AI clip is what is made again.
    const failedId = current ? metaOf(current).fallbackOf : null;
    if (isUuid(failedId)) {
      current = assets.find((a) => a.id === failedId) ?? current;
    }
    if (!current) {
      throw new NotFoundException('This slot has no B-roll to make again.');
    }
    const kind = current.kind as StudioAssetKind;
    if (kind !== 'showcase' && !AI_KINDS.includes(kind)) {
      throw new BadRequestException(
        'Only AI pictures, AI clips and showcase clips can be made again. Swap the B-roll to pick another photo or video.',
      );
    }
    if (current.status === 'generating') {
      throw new BadRequestException(
        'This clip is still being made. Wait for it to finish.',
      );
    }
    const oldMeta = metaOf(current);
    const newText = text(input.prompt);
    const description =
      newText || text(oldMeta.description) || text(slot?.description);
    const [product] = current.productId
      ? await this.loadProducts(orgId, [current.productId])
      : [];
    const dryRun = studioAiDryRun();
    const base = {
      organizationId: orgId,
      projectId,
      slotId,
      status: 'planned',
      kind,
      productId: current.productId,
      sourceUrl: current.sourceUrl,
      meta: {
        ...oldMeta,
        pinned: true,
        description,
        aspect: ctx.aspect,
        regeneratedFrom: current.id,
      },
    } as const;
    const promptInput = {
      description,
      productName: product?.name,
      category: product?.category,
      aspect: ctx.aspect,
      hasReference: !!current.sourceUrl,
      seed: `${slotId}:${assets.length}`,
    };

    if (kind === 'showcase') {
      return this.replaceSlot(projectId, slotId, {
        ...base,
        durationSec: current.durationSec ?? String(BROLL_SHOWCASE_SECONDS),
      });
    }

    if (kind === 'ai_image') {
      if (!ctx.settings.aiImages) {
        throw new StudioBrollLimitError(
          'AI pictures are turned off in the Studio settings.',
        );
      }
      const estimate = dryRun ? 0 : await this.imageUsd(orgId);
      if (!costConfirmed(input.confirmCostUsd, estimate)) {
        throw new StudioBrollCostConfirmError(estimate);
      }
      await this.ai.assertStudioSpendAllowed(orgId, estimate, STUDIO_OPS.image);
      const row = await this.replaceSlot(projectId, slotId, {
        ...base,
        prompt:
          newText || !current.prompt
            ? buildImagePrompt(promptInput)
            : current.prompt,
        estimatedCostUsd: String(estimate),
      });
      return this.generate(orgId, row.id, {
        confirmCostUsd: input.confirmCostUsd,
      });
    }

    // AI clip. With paid clips off only a tool billed by the person's own plan (Flow) runs.
    const wanted = this.videoChoice(ctx, current, input);
    if (!ctx.settings.aiVideo && !this.isOwnPlan(wanted.videoProvider)) {
      throw new StudioBrollLimitError(
        'AI clips are turned off in the Studio settings.',
      );
    }
    const choice = await this.resolveVideo(ctx, wanted, !!current.sourceUrl);
    this.assertPaidAllowed(ctx, choice.provider.id);
    let seconds = this.snapSeconds(
      choice.provider.id,
      choice.model,
      num(input.seconds) ||
        num(current.durationSec) ||
        this.clipSeconds(ctx, slot, choice.provider.id, choice.model),
    );
    // Veo 3.1 mode: the new one asked for, else the clip's own (only while it stays on Veo).
    const veo =
      choice.provider.id === 'veo'
        ? await this.veoInputs(
            ctx,
            assets,
            current,
            choice.model.id,
            input.veo ?? (oldMeta.veo as StudioVeoInput | undefined) ?? null,
          )
        : null;
    if (veo) seconds = veoModeSeconds(veo.mode, seconds);
    const estimate = dryRun
      ? 0
      : await this.registry.quote(
          choice.provider,
          choice.model.id,
          seconds,
          veo?.mode,
        );
    await this.assertVideoLimits(ctx, estimate, current.id);
    if (!costConfirmed(input.confirmCostUsd, estimate)) {
      throw new StudioBrollCostConfirmError(estimate);
    }
    await this.ai.assertStudioSpendAllowed(orgId, estimate, STUDIO_OPS.aiVideo, {
      ownKey: await this.registry.ownKey(choice.provider, orgId),
    });
    const { veo: _oldVeo, ...metaWithoutVeo } = base.meta as Record<
      string,
      unknown
    >;
    const row = await this.replaceSlot(projectId, slotId, {
      ...base,
      meta: veo ? { ...metaWithoutVeo, veo } : metaWithoutVeo,
      prompt:
        newText || !current.prompt
          ? buildAiVideoPrompt({ ...promptInput, seconds })
          : current.prompt,
      provider: choice.provider.id,
      model: choice.model.id,
      durationSec: String(seconds),
      estimatedCostUsd: String(estimate),
    });
    return this.generate(orgId, row.id, {
      confirmCostUsd: input.confirmCostUsd,
    });
  }

  // ================================================================ "Generate with" picker

  /**
   * Every tool that can fill a B-roll slot, with cost (credits), speed, limits, needs and why an
   * option is greyed out. With a project: the project's shape and settings, and per slot what it
   * uses now and the AI's suggestion (the cheapest that fits). Without: the org defaults. Free.
   */
  async tools(
    orgId: string,
    opts: {
      projectId?: string | null;
      slotId?: string | null;
      aspect?: StudioAspect | null;
      seconds?: number | null;
    } = {},
  ): Promise<StudioToolsResult> {
    let ctx: BrollContext | null = null;
    let settings: StudioBrollSettings;
    let aspect: StudioAspect;
    if (opts.projectId) {
      ctx = await this.context(orgId, opts.projectId);
      settings = ctx.settings;
      aspect = ctx.aspect;
    } else {
      const [org] = await this.databaseService.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const orgSettings = (org?.settings ?? {}) as Record<string, unknown>;
      assertVideoStudioEnabled(orgSettings);
      settings = resolveBrollSettings(orgSettings.videoStudio);
      const saved = (
        orgSettings.videoStudio as Record<string, unknown> | undefined
      )?.defaultAspect;
      aspect =
        opts.aspect && STUDIO_ASPECTS.includes(opts.aspect)
          ? opts.aspect
          : STUDIO_ASPECTS.includes(saved as StudioAspect)
            ? (saved as StudioAspect)
            : '9:16';
    }
    const assets = ctx ? await this.assetsOf(ctx.project.id) : [];
    // One slot: price the length its clip has now (else the usual B-roll clip length).
    const slotNow =
      ctx && opts.slotId ? this.activeFor(assets, opts.slotId) : undefined;
    const seconds = Math.min(
      30,
      Math.max(
        1,
        Math.round(
          num(opts.seconds) ||
            num(slotNow?.durationSec) ||
            BROLL_DEFAULT_CLIP_SECONDS,
        ),
      ),
    );
    const dryRun = studioAiDryRun();
    const builtIn = new Set<string>([...STUDIO_VIDEO_PROVIDER_ORDER, 'mock']);
    const providers: StudioToolProviderInput[] = await Promise.all(
      this.registry.ids().map(async (id) => {
        const provider = this.registry.get(id);
        const reason = await this.registry.unavailableReason(provider, orgId);
        const ownKey = !reason && (await this.registry.ownKey(provider, orgId));
        const models = provider.models();
        // Quality tiers: per tier whether it has a working engine for this org, and its line.
        const tierInfo =
          id === 'tier' && provider.modelAvailable
            ? {
                modelReasons: Object.fromEntries(
                  await Promise.all(
                    models.map(async (m) => [
                      m.id,
                      (await provider.modelAvailable!(orgId, m.id, ctx?.project.createdBy).catch(() => false))
                        ? null
                        : TIER_UNAVAILABLE_MESSAGE,
                    ]),
                  ),
                ),
                modelLines: Object.fromEntries(
                  models.map((m) => [m.id, CLIP_TIER_LINES[m.id as keyof typeof CLIP_TIER_LINES] ?? '']),
                ),
              }
            : {};
        return {
          id,
          label: provider.label,
          available: !reason,
          unavailableReason: reason,
          picker: provider.picker,
          models,
          builtIn: builtIn.has(id),
          ...(ownKey ? { ownKey: true } : {}),
          ...tierInfo,
        };
      }),
    );
    // Prices for the lengths the picker shows (Veo: per mode, from the System Console table).
    const prices = new Map<string, number>();
    const key = (p: string, m: string, s: number, mode?: string) =>
      `${p}|${m}|${s}|${mode ?? ''}`;
    for (const p of providers) {
      const provider = this.registry.get(p.id);
      for (const model of p.models) {
        const snapped = snapToolSeconds(model, seconds);
        const modes = p.id === 'veo' ? veoModelModes(model.id) : [undefined];
        for (const mode of modes) {
          const s = mode ? veoModeSeconds(mode, snapped) : snapped;
          if (prices.has(key(p.id, model.id, s, mode))) continue;
          prices.set(
            key(p.id, model.id, s, mode),
            dryRun ? 0 : await this.registry.quote(provider, model.id, s, mode),
          );
        }
      }
    }
    const creditsPerUsd = await this.ai.estimateCredits(1).catch(() => 0);
    const pictureUsd = dryRun ? 0 : await this.imageUsd(orgId);
    const hasVeoClip = assets.some((a) => !!this.extendableUri(a));

    const build = (hasProductPhoto: boolean, hasProductMedia: boolean) =>
      buildStudioTools({
        aspect,
        seconds,
        settings,
        providers,
        priceOf: (p, m, s, mode) => {
          const hit = prices.get(key(p, m, s, mode));
          if (hit !== undefined) return hit;
          const provider = this.registry.get(p);
          return dryRun ? 0 : provider.estimateUsd(m, s);
        },
        creditsPerUsd,
        imageUsd: pictureUsd,
        hasProductPhoto,
        hasProductMedia,
        hasVeoClip,
        dryRun,
        // FR-07: AI clips are offered as quality tiers only, for every org.
        whiteLabel: true,
      });

    const slotsOut: StudioToolsResult['slots'] = [];
    let tools = build(true, true);
    if (ctx) {
      const slots = this.slotsOf(ctx);
      const productIds = slots
        .map((sl) => sl.productId)
        .concat(
          assets.map((a) => a.productId),
          [this.onlySourceProduct(ctx)],
        );
      const products = await this.loadProducts(orgId, productIds);
      const byProduct = new Map(products.map((pr) => [pr.id, pr]));
      for (const slot of slots) {
        if (opts.slotId && slot.id !== opts.slotId) continue;
        const current = this.activeFor(assets, slot.id);
        const product = byProduct.get(
          String(
            current?.productId ??
              slot.productId ??
              this.onlySourceProduct(ctx) ??
              '',
          ),
        );
        const media = product?.media ?? [];
        const slotTools = build(
          media.some((m) => m.mediaType === 'image') || !!current?.sourceUrl,
          media.length > 0,
        );
        const wanted = current ? metaOf(current).wantedKind : null;
        const kind =
          typeof wanted === 'string' && wanted
            ? wanted
            : (current?.kind ?? slot.kind);
        slotsOut.push({
          slotId: slot.id,
          kind,
          currentToolId: current ? this.toolIdOf(current) : null,
          suggestion: suggestStudioTool(
            slotTools,
            { id: slot.id, kind },
            settings.defaultTool,
          ),
          ...(opts.slotId ? { tools: slotTools } : {}),
        });
        if (opts.slotId) tools = slotTools;
      }
    }
    return {
      aspect,
      seconds,
      dryRun,
      defaultTool: settings.defaultTool,
      creditsPerUsd,
      tools,
      slots: slotsOut,
    };
  }

  /** What one tool would cost on one slot, without making anything. */
  async quoteWith(
    orgId: string,
    projectId: string,
    slotId: string,
    toolId: string,
  ): Promise<StudioToolQuote> {
    const found = await this.tools(orgId, { projectId, slotId });
    const tool = (found.slots[0]?.tools ?? found.tools).find(
      (t) => t.id === toolId,
    );
    if (!tool) {
      throw new BadRequestException(
        `"${String(toolId)}" is not a tool for this slot. List them with the tools call.`,
      );
    }
    return {
      toolId: tool.id,
      label: tool.label,
      available: tool.available,
      unavailableReason: tool.unavailableReason,
      costKind: tool.costKind,
      usd: tool.usd,
      credits: tool.credits,
      seconds: tool.seconds,
      confirmCostUsd: tool.costKind === 'credits' ? (tool.usd ?? 0) : 0,
    };
  }

  /**
   * Fills one slot with the tool the person picked. Own media is free and ready at once. An AI
   * tool needs confirmCostUsd at or above its price (StudioBrollCostConfirmError carries it); the
   * slot is not touched until the cost is confirmed. Import a file goes through importFile().
   */
  async generateWith(
    orgId: string,
    projectId: string,
    slotId: string,
    input: StudioBrollGenerateWithInput,
  ): Promise<StudioAssetRow | null> {
    const parsed = parseStudioToolId(input?.tool);
    if (!parsed) throw new BadRequestException('Pick a tool from the list.');
    if (parsed.kind === 'import_file') {
      throw new BadRequestException(
        'Upload the file with "Import a video file" (it is sent as the file itself).',
      );
    }
    if (parsed.kind === 'own_media') {
      return this.swap(orgId, projectId, slotId, {
        kind: input.mediaKind === 'video' ? 'product_video' : 'product_photo',
        productId: input.productId,
        mediaUrl: input.mediaUrl,
        prompt: input.prompt,
      });
    }
    const quote = await this.quoteWith(orgId, projectId, slotId, input.tool);
    if (!quote.available) {
      throw new StudioBrollLimitError(
        quote.unavailableReason || `${quote.label} cannot make this clip now.`,
      );
    }
    // Check the cost before the slot changes, so a refusal leaves the slot as it was.
    if (!costConfirmed(input.confirmCostUsd, quote.confirmCostUsd)) {
      throw new StudioBrollCostConfirmError(quote.confirmCostUsd);
    }
    const assets = await this.assetsOf(projectId);
    const current = this.activeFor(assets, slotId);
    const wantKind: StudioAssetKind =
      parsed.kind === 'ai_image' ? 'ai_image' : 'ai_video';
    if (!current || current.kind !== wantKind) {
      await this.swap(orgId, projectId, slotId, {
        kind: wantKind,
        productId: input.productId ?? current?.productId ?? null,
        prompt: input.prompt,
      });
    }
    return this.regenerate(orgId, projectId, slotId, {
      prompt: input.prompt,
      // The length the quote was for, so the price charged is the price shown.
      seconds: quote.seconds,
      ...(parsed.kind === 'ai_video'
        ? {
            provider: parsed.provider as StudioVideoProviderId,
            model: parsed.model,
            ...(parsed.mode
              ? { veo: { ...(input.veo ?? {}), mode: parsed.mode } }
              : { veo: null }),
          }
        : {}),
      confirmCostUsd: input.confirmCostUsd,
    });
  }

  /** Puts an uploaded video file (the bytes, at most 140 MB) on one slot. Free. */
  async importFile(
    orgId: string,
    projectId: string,
    slotId: string,
    body: unknown,
    mimeType: string,
  ): Promise<StudioAssetRow> {
    const ctx = await this.context(orgId, projectId);
    const slot = this.slotOf(ctx, slotId);
    const mime = String(mimeType || '')
      .toLowerCase()
      .split(';')[0]
      .trim();
    const ext = VIDEO_EXT[mime];
    if (!ext) throw new BadRequestException('Send an MP4, WebM or MOV video.');
    if (!Buffer.isBuffer(body) || !body.length) {
      throw new BadRequestException('The video file is empty.');
    }
    const row = await this.replaceSlot(projectId, slotId, {
      organizationId: orgId,
      projectId,
      slotId,
      status: 'planned',
      kind: 'stock',
      productId: slot?.productId ?? null,
      meta: {
        pinned: true,
        wantedKind: 'stock',
        imported: true,
        toolId: STUDIO_TOOL_IMPORT,
        description: text(slot?.description),
        lineId: slot?.lineId ?? null,
        aspect: ctx.aspect,
      },
    });
    const key = this.studioKey(ctx, row, ext);
    await this.storage.uploadBuffer(key, body, mime);
    const durationSec = await this.probeStored(key);
    return this.markReady(row, {
      storageKey: key,
      durationSec: durationSec === null ? null : String(durationSec),
    });
  }

  /** The picker tool a slot's clip was made with. */
  private toolIdOf(asset: StudioAssetRow): string | null {
    const meta = metaOf(asset);
    if (meta.imported) return STUDIO_TOOL_IMPORT;
    if (typeof meta.toolId === 'string' && meta.toolId) return meta.toolId;
    switch (asset.kind) {
      case 'product_photo':
      case 'product_video':
        return STUDIO_TOOL_OWN_MEDIA;
      case 'ai_image':
        return STUDIO_TOOL_AI_IMAGE;
      case 'ai_video': {
        if (!asset.provider || !asset.model) return null;
        if (asset.provider !== 'veo') return `${asset.provider}:${asset.model}`;
        const mode = this.savedVeo(asset)?.mode ?? 'text';
        return `veo:${asset.model}:${mode}`;
      }
      default:
        return null;
    }
  }

  /** The Veo mode saved on a clip row (meta.veo), checked. */
  private savedVeo(
    asset: StudioAssetRow,
  ): (StudioVeoInput & { extendVideoUri?: string | null }) | null {
    const raw = metaOf(asset).veo as Record<string, unknown> | undefined;
    if (!raw || !isVeoMode(raw.mode)) return null;
    return raw as unknown as StudioVeoInput & {
      extendVideoUri?: string | null;
    };
  }

  /** A finished Veo clip that can still be extended: its Gemini file uri. */
  private extendableUri(asset: StudioAssetRow): string | null {
    if (asset.provider !== 'veo' || asset.status !== 'ready') return null;
    const meta = metaOf(asset);
    const uri = meta.veoVideoUri;
    const at =
      typeof meta.finishedAt === 'string' ? Date.parse(meta.finishedAt) : NaN;
    if (!isVeoVideoUri(uri) || !Number.isFinite(at)) return null;
    return Date.now() - at < VEO_EXTEND_MAX_AGE_MS ? uri : null;
  }

  /**
   * The checked inputs of a Veo 3.1 mode for one clip: reference photos default to the
   * product's own photos (so the real stone shows), the first frame to the slot's photo, extend
   * to the newest Veo clip of this video that can still be continued.
   */
  private async veoInputs(
    ctx: BrollContext,
    assets: StudioAssetRow[],
    current: StudioAssetRow,
    modelId: string,
    raw: StudioVeoInput | null,
  ): Promise<(StudioVeoInput & { extendVideoUri?: string | null }) | null> {
    if (!raw) return null;
    if (!isVeoMode(raw.mode)) {
      throw new BadRequestException(
        'Veo mode must be text, ingredients, frames or extend.',
      );
    }
    const mode = raw.mode;
    if (mode === 'text') return { mode };
    const [product] = current.productId
      ? await this.loadProducts(ctx.orgId, [current.productId])
      : [];
    const photos = (product?.media ?? [])
      .filter((m) => m.mediaType === 'image')
      .map((m) => m.url);
    const link = (v: unknown): string | null => {
      const url = text(v, 2000);
      if (!url) return null;
      // Product media of this org, or a safe https image.
      if (photos.includes(url)) return url;
      const safe = safeHttpsUrl(url);
      if (!safe)
        throw new BadRequestException(
          'A reference picture must be a product photo or an https link.',
        );
      return safe.toString();
    };
    const out: StudioVeoInput & { extendVideoUri?: string | null } = { mode };
    let extendUri: string | null = null;
    if (mode === 'ingredients') {
      const given = (Array.isArray(raw.referenceUrls) ? raw.referenceUrls : [])
        .map(link)
        .filter((u): u is string => !!u);
      out.referenceUrls = (given.length ? given : photos).slice(
        0,
        VEO_MAX_REFERENCE_IMAGES,
      );
    } else if (mode === 'frames') {
      out.firstFrameUrl =
        link(raw.firstFrameUrl) ?? current.sourceUrl ?? photos[0] ?? null;
      out.lastFrameUrl = link(raw.lastFrameUrl);
    } else {
      const from = isUuid(raw.extendFromAssetId)
        ? assets.find((a) => a.id === raw.extendFromAssetId)
        : [...assets].reverse().find((a) => !!this.extendableUri(a));
      extendUri = from ? this.extendableUri(from) : null;
      if (raw.extendFromAssetId && !extendUri) {
        throw new StudioBrollLimitError(
          'That clip cannot be extended: only a Veo clip of this video made in the last 2 days can.',
        );
      }
      out.extendFromAssetId = from?.id ?? null;
      out.extendVideoUri = extendUri;
    }
    const mismatch = veoModeMismatch(modelId, {
      mode,
      aspect: ctx.aspect,
      referenceCount: out.referenceUrls?.length ?? 0,
      hasFirstFrame: !!out.firstFrameUrl,
      hasLastFrame: !!out.lastFrameUrl,
      extendVideoUri: extendUri,
    });
    if (mismatch) throw new StudioBrollLimitError(mismatch);
    return out;
  }

  // ================================================================ making one clip

  private async make(
    ctx: BrollContext,
    asset: StudioAssetRow,
    opts: StudioBrollGenerateOptions,
  ): Promise<StudioAssetRow> {
    switch (asset.kind as StudioAssetKind) {
      case 'product_photo':
      case 'product_video': {
        if (!asset.sourceUrl) {
          throw new Error('This B-roll has no product photo or video.');
        }
        const file = await this.importProductMedia(ctx, asset, asset.sourceUrl);
        return this.markReady(asset, {
          storageKey: file.key,
          durationSec:
            file.durationSec === null ? null : String(file.durationSec),
        });
      }
      case 'showcase': {
        const out = await this.showcase.render(ctx.orgId, asset.id);
        return this.markReady(asset, {
          storageKey: out.storageKey,
          durationSec: String(out.durationSec),
        });
      }
      case 'ai_image':
      case 'ai_video':
        // FR-30: no real celebrity / politician in an AI picture or clip; before any spend.
        await this.lookalike?.assertAllowed(ctx.orgId, {
          visuals: [asset.prompt],
        });
        return asset.kind === 'ai_image'
          ? this.makeImage(ctx, asset, opts)
          : this.startClip(ctx, asset, opts);
      default:
        throw new Error(`B-roll kind "${asset.kind}" cannot be made.`);
    }
  }

  private async makeImage(
    ctx: BrollContext,
    asset: StudioAssetRow,
    opts: StudioBrollGenerateOptions,
  ): Promise<StudioAssetRow> {
    if (!ctx.settings.aiImages) {
      throw new StudioBrollLimitError(
        'AI pictures are turned off in the Studio settings.',
      );
    }
    const estimate = studioAiDryRun() ? 0 : await this.imageUsd(ctx.orgId);
    if (!costConfirmed(opts.confirmCostUsd, estimate)) {
      throw new StudioBrollCostConfirmError(estimate);
    }
    await this.ai.assertStudioSpendAllowed(
      ctx.orgId,
      estimate,
      STUDIO_OPS.image,
    );
    const prompt =
      text(asset.prompt, BROLL_MAX_PROMPT_CHARS) ||
      buildImagePrompt({
        description: text(metaOf(asset).description),
        aspect: ctx.aspect,
        hasReference: !!asset.sourceUrl,
        seed: asset.slotId,
      });
    const reference = this.publicLink(asset.sourceUrl);
    const run = (referenceImage: string | null) =>
      this.ai.generateStudioImage(ctx.orgId, prompt, {
        aspect: ctx.aspect,
        referenceImage,
        operationType: STUDIO_OPS.image,
      });
    let image: Awaited<ReturnType<typeof run>>;
    try {
      image = await run(reference);
    } catch (err) {
      // The product photo could not be loaded: the picture is still worth making from words.
      if (!reference || !/reference photo/i.test(this.readable(err))) throw err;
      image = await run(null);
    }
    const mime = (image.mime || 'image/png').toLowerCase();
    const key = this.studioKey(ctx, asset, IMAGE_EXT[mime] || 'png');
    await this.storage.uploadBuffer(key, image.buffer, mime);
    const costUsd = image.dryRun ? 0 : round4(Math.max(0, num(image.costUsd)));
    const row = await this.markReady(asset, {
      storageKey: key,
      prompt,
      provider: null,
      model: image.model,
      costUsd: String(costUsd),
      dryRun: image.dryRun === true,
    });
    // generateStudioImage wrote its own usage row; only the project total is added here.
    if (costUsd > 0) await this.addProjectCost(asset.projectId, costUsd);
    return row;
  }

  private async startClip(
    ctx: BrollContext,
    asset: StudioAssetRow,
    opts: StudioBrollGenerateOptions,
  ): Promise<StudioAssetRow> {
    const wantedProvider = asset.provider || ctx.settings.videoProvider;
    if (!ctx.settings.aiVideo && !this.isOwnPlan(wantedProvider)) {
      throw new StudioBrollLimitError(
        'AI clips are turned off in the Studio settings.',
      );
    }
    const reference = this.publicLink(asset.sourceUrl);
    const choice = await this.resolveVideo(
      ctx,
      {
        videoProvider: wantedProvider,
        videoModel: asset.model || ctx.settings.videoModel,
        // A scene picked for the person's own plan stays there (no swap, no paid fallback).
        ...(!ctx.settings.aiVideo
          ? { flowPreferWhenOnline: false, flowFallbackToVeo: false }
          : {}),
      },
      !!reference,
    );
    this.assertPaidAllowed(ctx, choice.provider.id);
    const { provider, model } = choice;
    let seconds = this.snapSeconds(
      provider.id,
      model,
      num(asset.durationSec) || BROLL_DEFAULT_CLIP_SECONDS,
    );
    const veo = provider.id === 'veo' ? this.savedVeo(asset) : null;
    if (veo) seconds = veoModeSeconds(veo.mode, seconds);
    const dryRun = studioAiDryRun();
    const estimate = dryRun
      ? 0
      : await this.registry.quote(provider, model.id, seconds, veo?.mode);
    await this.assertVideoLimits(ctx, estimate, asset.id);
    if (!costConfirmed(opts.confirmCostUsd, estimate)) {
      throw new StudioBrollCostConfirmError(estimate);
    }
    const ownKey = await this.registry.ownKey(provider, ctx.orgId);
    await this.ai.assertStudioSpendAllowed(
      ctx.orgId,
      estimate,
      STUDIO_OPS.aiVideo,
      { ownKey },
    );

    const prompt =
      text(asset.prompt, BROLL_MAX_PROMPT_CHARS) ||
      buildAiVideoPrompt({
        description: text(metaOf(asset).description),
        aspect: ctx.aspect,
        seconds,
        hasReference: !!reference,
        seed: asset.slotId,
      });
    // Whether a customer's picture / clip goes into this clip (never shared through the library).
    const usesReference = !!(reference && model.imageToVideo) || (!!veo && veo.mode !== 'text');
    const libraryFacts = {
      kind: 'ai_video',
      dryRun,
      hasReference: usesReference,
      ownKey,
      provider: provider.id,
      veoMode: veo?.mode ?? null,
    };
    // The platform library already has this clip: reuse it (same credits as making it).
    const reused = await this.reuseLibraryClip(ctx, asset, {
      providerId: provider.id,
      modelId: model.id,
      seconds,
      estimate,
      prompt,
      facts: libraryFacts,
    });
    if (reused) return reused;
    // Claim the row first: two workers must never start (and pay for) the same clip.
    const [claimed] = await this.databaseService.db
      .update(studioAssets)
      .set({
        status: 'generating',
        error: null,
        prompt,
        provider: provider.id,
        model: model.id,
        durationSec: String(seconds),
        estimatedCostUsd: String(estimate),
        meta: {
          ...metaOf(asset),
          startedAt: new Date().toISOString(),
          ...(choice.fallback && choice.reason ? { note: choice.reason } : {}),
          // Read when the clip is done: may it go into the platform library?
          library: { hasReference: usesReference, ownKey, veoMode: veo?.mode ?? null },
        },
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studioAssets.id, asset.id),
          inArray(studioAssets.status, ['planned', 'failed']),
        ),
      )
      .returning();
    if (!claimed) return this.asset(ctx.orgId, asset.id);

    const firstFrame =
      veo?.mode === 'frames'
        ? (this.publicLink(veo.firstFrameUrl) ?? reference)
        : veo?.mode === 'ingredients' || veo?.mode === 'extend'
          ? null
          : reference;
    const links = (urls: unknown): string[] =>
      (Array.isArray(urls) ? urls : [])
        .map((u) => this.publicLink(typeof u === 'string' ? u : null))
        .filter((u): u is string => !!u)
        .slice(0, VEO_MAX_REFERENCE_IMAGES);
    const lastFrame =
      veo?.mode === 'frames' ? this.publicLink(veo.lastFrameUrl) : null;
    // A quality tier may route to Flow as one of its engines, so it gets the same fields.
    const flowFields =
      provider.id === 'flow' || provider.id === 'tier'
        ? {
            requestedBy: ctx.project.createdBy,
            projectId: ctx.project.id,
            assetId: asset.id,
            referenceKeys: await this.flowRefs(ctx, asset),
            flowMode:
              metaOf(asset).flowMode === 'frames' ||
              metaOf(asset).flowMode === 'text' ||
              metaOf(asset).flowMode === 'ingredients'
                ? (metaOf(asset).flowMode as 'frames' | 'text' | 'ingredients')
                : null,
          }
        : {};
    let started: Awaited<ReturnType<StudioVideoProvider['start']>>;
    try {
      started = await provider.start(ctx.orgId, {
        modelId: model.id,
        prompt,
        aspect: ctx.aspect,
        seconds,
        ...(firstFrame && model.imageToVideo
          ? { referenceImage: { url: firstFrame } }
          : {}),
        ...(veo
          ? {
              veo: {
                mode: veo.mode,
                referenceImages: links(veo.referenceUrls).map((url) => ({
                  url,
                })),
                ...(lastFrame ? { lastFrame: { url: lastFrame } } : {}),
                ...(veo.extendVideoUri
                  ? { extendVideoUri: veo.extendVideoUri }
                  : {}),
              },
            }
          : {}),
        ...flowFields,
      });
    } catch (err) {
      // Nothing was started: the row is free again and the caller's fallback runs.
      await this.databaseService.db
        .update(studioAssets)
        .set({ status: 'planned', updatedAt: new Date() })
        .where(
          and(
            eq(studioAssets.id, asset.id),
            eq(studioAssets.status, 'generating'),
          ),
        );
      throw err;
    }
    const jobId = String(started.jobId || '');
    if (!jobId) throw new Error('The provider did not start the clip.');
    const [row] = await this.databaseService.db
      .update(studioAssets)
      .set({
        // The column holds 300 characters; a longer job id lives in meta.
        providerOperation: jobId.length <= 300 ? jobId : null,
        dryRun: started.dryRun === true,
        estimatedCostUsd: String(started.dryRun ? 0 : estimate),
        meta: { ...metaOf(claimed), jobId },
        updatedAt: new Date(),
      })
      .where(eq(studioAssets.id, asset.id))
      .returning();
    this.logger.log(
      `Studio clip ${asset.id} started on ${provider.id}/${model.id}: ${seconds}s, about $${estimate.toFixed(2)}${started.dryRun ? ' (dry run)' : ''}`,
    );
    return row ?? claimed;
  }

  /**
   * A product photo or video as a storage key the render can read. Our own product files are
   * used where they are; an outside link (a pasted URL) is copied under studio/.
   */
  private async importProductMedia(
    ctx: BrollContext,
    asset: StudioAssetRow,
    url: string,
  ): Promise<{ key: string; durationSec: number | null }> {
    const isVideo = asset.kind === 'product_video';
    const ownKey = productMediaToKey(url).replace(/^\/+/, '');
    if (ownKey.startsWith(`products/${ctx.orgId}/`) && !ownKey.includes('..')) {
      return {
        key: ownKey,
        durationSec: isVideo ? await this.probeStored(ownKey) : null,
      };
    }
    const link = this.publicLink(url);
    if (!link || !safeHttpsUrl(link)) {
      throw new Error('This product photo or video link cannot be used.');
    }
    const urlExt = extname(new URL(link).pathname)
      .replace('.', '')
      .toLowerCase();
    if (!isVideo) {
      const ext = /^(jpe?g|png|webp)$/.test(urlExt) ? urlExt : 'jpg';
      const key = this.studioKey(ctx, asset, ext);
      const saved = await this.storage.uploadFromUrl(link, key);
      if (saved.mimeType && !saved.mimeType.startsWith('image/')) {
        await this.storage.delete(key).catch(() => undefined);
        throw new Error('This product photo link is not a picture.');
      }
      return { key, durationSec: null };
    }
    // Videos are streamed to disk, never held in memory.
    const file = await downloadClipToTempFile(link, {
      maxBytes: OUTSIDE_VIDEO_MAX_BYTES,
    });
    try {
      const ext =
        VIDEO_EXT[file.mime] ||
        (/^(mp4|webm|mov)$/.test(urlExt) ? urlExt : 'mp4');
      const key = this.studioKey(ctx, asset, ext);
      const durationSec = await this.probeFile(file.path);
      await this.storage.uploadFile(key, file.path, file.mime);
      return { key, durationSec };
    } finally {
      await discardProviderVideo({ path: file.path });
    }
  }

  // ================================================================ failure + fallback

  private async fail(
    ctx: BrollContext,
    asset: StudioAssetRow,
    err: unknown,
    status: 'failed' | 'skipped' = 'failed',
  ): Promise<StudioAssetRow> {
    const message = this.readable(err);
    this.logger.warn(
      `Studio B-roll ${asset.id} (${asset.kind}) ${status}: ${message}`,
    );
    const [row] = await this.databaseService.db
      .update(studioAssets)
      .set({ status, error: message, updatedAt: new Date() })
      .where(eq(studioAssets.id, asset.id))
      .returning();
    await this.fallback(ctx, asset).catch((e) =>
      this.logger.warn(
        `Studio B-roll ${asset.id}: fallback failed: ${this.readable(e)}`,
      ),
    );
    const out = row ?? { ...asset, status, error: message };
    this.notifySettled(out);
    return out;
  }

  /**
   * An AI clip that could not be made: its product photo (the AI's reference) fills the slot, or,
   * with no product photo, an AI picture of the same scene (e.g. a clip the video provider's safety
   * check blocked), so the line is not left without its visual.
   */
  private async fallback(
    ctx: BrollContext,
    asset: StudioAssetRow,
  ): Promise<void> {
    if (!AI_KINDS.includes(asset.kind as StudioAssetKind) || !asset.slotId) return;
    if (!asset.sourceUrl || !ctx.settings.productMedia) {
      if (asset.kind === 'ai_video' && ctx.settings.aiImages) {
        await this.pictureFallback(ctx, asset);
      }
      return;
    }
    const others = await this.assetsOf(asset.projectId);
    const taken = others.some(
      (a) =>
        a.slotId === asset.slotId &&
        a.id !== asset.id &&
        (a.status === 'ready' ||
          a.status === 'planned' ||
          a.status === 'generating'),
    );
    if (taken) return;
    const [row] = await this.databaseService.db
      .insert(studioAssets)
      .values({
        organizationId: ctx.orgId,
        projectId: asset.projectId,
        slotId: asset.slotId,
        kind: 'product_photo',
        status: 'planned',
        productId: asset.productId,
        sourceUrl: asset.sourceUrl,
        meta: {
          ...metaOf(asset),
          fallbackOf: asset.id,
          note: 'Uses a product photo because the AI clip could not be made.',
        },
      })
      .returning();
    await this.importFallbackPhoto(ctx, row, asset.sourceUrl);
  }

  /** The AI picture that stands in for an AI clip that could not be made (no product photo). */
  private async pictureFallback(ctx: BrollContext, asset: StudioAssetRow): Promise<void> {
    if (await this.slotTaken(asset)) return;
    const [row] = await this.databaseService.db
      .insert(studioAssets)
      .values({
        organizationId: ctx.orgId,
        projectId: asset.projectId,
        slotId: asset.slotId,
        kind: 'ai_image',
        status: 'planned',
        productId: asset.productId,
        meta: {
          ...metaOf(asset),
          jobId: undefined,
          fallbackOf: asset.id,
          note: 'Uses an AI picture because the AI clip could not be made.',
        },
      })
      .returning();
    try {
      // The person already agreed to the clip, which costs more than a picture.
      await this.makeImage(ctx, row, {
        confirmCostUsd: Math.max(num(asset.estimatedCostUsd), await this.imageUsd(ctx.orgId)),
      });
    } catch (err) {
      await this.databaseService.db
        .update(studioAssets)
        .set({ status: 'failed', error: this.readable(err), updatedAt: new Date() })
        .where(eq(studioAssets.id, row.id));
      throw err;
    }
  }

  /** Another clip already fills (or will fill) this slot. */
  private async slotTaken(asset: StudioAssetRow): Promise<boolean> {
    const others = await this.assetsOf(asset.projectId);
    return others.some(
      (a) =>
        a.slotId === asset.slotId &&
        a.id !== asset.id &&
        (a.status === 'ready' || a.status === 'planned' || a.status === 'generating'),
    );
  }

  private async importFallbackPhoto(
    ctx: BrollContext,
    row: StudioAssetRow,
    sourceUrl: string,
  ): Promise<void> {
    try {
      const file = await this.importProductMedia(ctx, row, sourceUrl);
      await this.markReady(row, { storageKey: file.key });
    } catch (err) {
      await this.databaseService.db
        .update(studioAssets)
        .set({
          status: 'failed',
          error: this.readable(err),
          updatedAt: new Date(),
        })
        .where(eq(studioAssets.id, row.id));
      throw err;
    }
  }

  // ================================================================ planning helpers

  private async computePlan(ctx: BrollContext): Promise<ComputedPlan> {
    const script = ctx.script;
    if (!script?.lines?.length) {
      throw new BadRequestException(
        'Write the script first: B-roll is planned from it.',
      );
    }
    const slots = this.slotsOf(ctx);
    const slotById = new Map(slots.map((s) => [s.id, s]));
    const assets = await this.assetsOf(ctx.project.id);

    // One clip per slot is kept: a person's pick, or a made / running clip for an unchanged slot.
    const kept: StudioAssetRow[] = [];
    for (const slot of slots) {
      const current = this.activeFor(assets, slot.id);
      if (!current) continue;
      const meta = metaOf(current);
      const unchanged =
        meta.wantedKind === slot.kind &&
        text(meta.description) === text(slot.description) &&
        (meta.productId ?? null) === (slot.productId ?? null) &&
        (meta.tool ?? null) === (slot.tool ?? null) &&
        (meta.productScene ?? null) === (slot.productScene ?? null) &&
        (meta.assetKey ?? null) === (slot.assetKey ?? null) &&
        JSON.stringify(meta.focus ?? null) === JSON.stringify(slot.focus ?? null) &&
        JSON.stringify(meta.pointer ?? null) === JSON.stringify(slot.pointer ?? null);
      const made =
        current.status === 'ready' || current.status === 'generating';
      // A stand-in made while AI clips were off is planned again now that they are on.
      const upgrade = steppedDownWhileAiClipsOff(current, ctx.settings.aiVideo);
      if (meta.pinned === true || (made && unchanged && !upgrade)) kept.push(current);
    }
    const keptIds = new Set(kept.map((k) => k.id));
    const paidElsewhere = assets
      .filter((a) => a.kind === 'ai_video' && !keptIds.has(a.id))
      .reduce((sum, a) => sum + num(a.costUsd), 0);

    const source = (ctx.project.source ?? {}) as StudioScriptSource;
    // The person's own files: shown as they are, outside the AI plan.
    const ownKeys = new Set(source.extraAssetKeys ?? []);
    const isOwn = (sl: StudioBrollSlot) =>
      !!sl.assetKey &&
      ownKeys.has(sl.assetKey) &&
      (sl.assetKey.startsWith(`studio/${ctx.orgId}/`) || sl.assetKey.startsWith(`products/${ctx.orgId}/`));
    const own = slots.filter((sl) => isOwn(sl) && !kept.some((k) => k.slotId === sl.id));
    const planned = slots.filter((sl) => !isOwn(sl));
    const loaded = await this.loadProducts(ctx.orgId, [
      ...(source.productIds ?? []),
      ...slots.map((s) => s.productId),
    ]);
    const pricing = await this.pricing(ctx);
    const slotPricing = await this.slotPricing(
      ctx,
      planned.filter((sl) => !kept.some((k) => k.slotId === sl.id)),
    );
    // Picked skills + reference style shape every AI scene prompt (Flow, Veo, fal, pictures).
    const guide = this.guidance ? await this.guidance.forPicks(ctx.orgId, source) : null;
    const plan = planBroll({
      style: guide?.active
        ? { rules: guide.sceneRules, template: guide.sceneTemplate }
        : null,
      slotPricing,
      slots: planned,
      lines: script.lines,
      products: loaded,
      settings: ctx.settings,
      aspect: ctx.aspect,
      pricing,
      allowedSeconds: pricing.allowedSeconds,
      spentAiVideoUsd: paidElsewhere,
      existing: kept.map((k) => ({
        slotId: k.slotId as string,
        kind: k.kind as StudioAssetKind,
        mediaUrl: AI_KINDS.includes(k.kind as StudioAssetKind)
          ? null
          : k.sourceUrl,
        costUsd: Math.max(num(k.costUsd), num(k.estimatedCostUsd)),
      })),
    });
    return { plan, kept, assets, pricing, slotById, paidElsewhere, own };
  }

  private estimateOf(
    ctx: BrollContext,
    computed: ComputedPlan,
    dryRun: boolean,
  ): StudioCostEstimate {
    // A person's pick that is not made yet (an AI kind waiting for its confirm) is still to pay.
    const waiting: BrollPlanItem[] = computed.kept
      .filter(
        (k) =>
          k.status === 'planned' &&
          AI_KINDS.includes(k.kind as StudioAssetKind),
      )
      .map((k) => ({
        slotId: k.slotId as string,
        lineId: '',
        kind: k.kind as StudioAssetKind,
        wantedKind: k.kind as StudioAssetKind,
        productId: k.productId,
        mediaUrl: k.sourceUrl,
        prompt: k.prompt,
        seconds: num(k.durationSec) || null,
        estimatedCostUsd: num(k.estimatedCostUsd),
        note: null,
      }));
    const spent =
      computed.paidElsewhere +
      computed.kept
        .filter((k) => k.kind === 'ai_video' && k.status !== 'planned')
        .reduce(
          (sum, k) => sum + Math.max(num(k.costUsd), num(k.estimatedCostUsd)),
          0,
        );
    return estimatePlan([...computed.plan.items, ...waiting], {
      settings: {
        ...ctx.settings,
        // What will really be used (a fallback provider when the saved one cannot make it).
        videoProvider: computed.pricing.provider,
      },
      pricing: computed.pricing,
      spentAiVideoUsd: spent,
      dryRun,
      notes: [...computed.pricing.notes, ...computed.plan.notes],
    });
  }

  /** Provider, model and prices for this project's AI clips (looked up only when they are on). */
  private async pricing(ctx: BrollContext): Promise<ResolvedPricing> {
    const settings = ctx.settings;
    const off: ResolvedPricing = {
      provider: settings.videoProvider,
      model: null,
      providerAvailable: false,
      imageUsd: await this.imageUsd(ctx.orgId),
      allowedSeconds: null,
      notes: [],
    };
    if (!settings.aiVideo) return off;
    try {
      const choice = await this.registry.resolve(
        ctx.orgId,
        { ...settings, ...this.flowChoice(ctx) },
        { aspect: ctx.aspect, userId: ctx.project.createdBy },
      );
      const { provider, model } = choice;
      // Prices of every length the model makes, from the price that credits are charged at.
      const spec = findModelSpec(provider.id, model.id);
      const lengths = spec?.secondsOptions?.length
        ? spec.secondsOptions
        : Array.from(
            { length: Math.max(0, model.maxSeconds - model.minSeconds) + 1 },
            (_, i) => model.minSeconds + i,
          ).slice(0, 30);
      const prices = new Map<number, number>();
      for (const len of lengths) {
        prices.set(len, await this.registry.quote(provider, model.id, len));
      }
      return {
        provider: provider.id,
        model,
        providerAvailable: true,
        imageUsd: await this.imageUsd(ctx.orgId),
        clipUsd: (seconds) =>
          prices.get(
            spec ? snapModelSeconds(spec, seconds) : Math.round(seconds),
          ) ?? provider.estimateUsd(model.id, seconds),
        allowedSeconds:
          findModelSpec(provider.id, model.id)?.secondsOptions ?? null,
        // No AI company named (FR-07): the reason with names stays in the server log.
        notes:
          choice.fallback && choice.reason
            ? ['AI clips use another engine for this video because the saved one cannot make them now.']
            : [],
      };
    } catch (err) {
      return { ...off, notes: [this.readable(err)] };
    }
  }

  private async resolveVideo(
    ctx: BrollContext,
    choice: {
      videoProvider?: string | null;
      videoModel?: string | null;
      flowPreferWhenOnline?: boolean;
      flowFallbackToVeo?: boolean;
    },
    hasReferenceImage: boolean,
  ) {
    try {
      return await this.registry.resolve(
        ctx.orgId,
        { ...this.flowChoice(ctx), ...choice },
        {
          aspect: ctx.aspect,
          hasReferenceImage,
          userId: ctx.project.createdBy,
        },
      );
    } catch (err) {
      // No provider can make this clip: a limit, not a crash.
      throw new StudioBrollLimitError(this.readable(err));
    }
  }

  /** A provider billed by the person's own plan (Google Flow in their Chrome): no Leadhood credits. */
  private isOwnPlan(providerId: string | null | undefined): boolean {
    if (!providerId) return false;
    try {
      return this.registry.get(providerId).picker?.costKind === 'own_plan';
    } catch {
      return false;
    }
  }

  /** Some own-plan provider (Flow) is switched on for this org. */
  private ownPlanOpen(ctx: BrollContext): boolean {
    return (
      ctx.flow.enabled && this.registry.ids().some((id) => this.isOwnPlan(id))
    );
  }

  /** With paid AI clips off, a fallback to a paid provider is refused. */
  private assertPaidAllowed(ctx: BrollContext, providerId: string): void {
    if (!ctx.settings.aiVideo && !this.isOwnPlan(providerId)) {
      throw new StudioBrollLimitError(
        'AI clips are turned off in the Studio settings. Google Flow could not make this clip now.',
      );
    }
  }

  /**
   * Pricing of the scenes that have their own "Generate with" AI clip pick. A pick billed by the
   * person's own plan (Flow) works with paid clips off; a paid pick needs AI clips on.
   */
  private async slotPricing(
    ctx: BrollContext,
    slots: StudioBrollSlot[],
  ): Promise<Record<string, BrollSlotPricing>> {
    const out: Record<string, BrollSlotPricing> = {};
    const cache = new Map<string, BrollSlotPricing>();
    for (const slot of slots) {
      if (slot.kind !== 'ai_video' || !slot.tool) continue;
      const parsed = parseStudioToolId(slot.tool);
      if (!parsed || parsed.kind !== 'ai_video' || !parsed.provider) continue;
      let sp = cache.get(slot.tool);
      if (!sp) {
        sp = await this.toolPricing(ctx, parsed.provider, parsed.model ?? '');
        cache.set(slot.tool, sp);
      }
      out[slot.id] = sp;
    }
    return out;
  }

  private async toolPricing(
    ctx: BrollContext,
    providerId: string,
    modelId: string,
  ): Promise<BrollSlotPricing> {
    const none: BrollSlotPricing = {
      provider: providerId as StudioVideoProviderId,
      model: null,
      providerAvailable: false,
      imageUsd: await this.imageUsd(ctx.orgId),
      ownPlan: false,
      allowedSeconds: null,
    };
    let provider;
    try {
      provider = this.registry.get(providerId);
    } catch {
      return none;
    }
    const ownPlan = provider.picker?.costKind === 'own_plan';
    const model =
      provider.models().find((m) => m.id === modelId) ??
      (ownPlan ? (provider.models()[0] ?? null) : null);
    const reason = await this.registry
      .unavailableReason(provider, ctx.orgId)
      .catch(() => 'not available');
    const allowed = ownPlan || ctx.settings.aiVideo;
    if (!model || !allowed || !model.aspects.includes(ctx.aspect)) {
      return { ...none, ownPlan, model: allowed ? model : null };
    }
    const spec = findModelSpec(provider.id, model.id);
    const dryRun = studioAiDryRun();
    const lengths = spec?.secondsOptions?.length
      ? spec.secondsOptions
      : Array.from(
          { length: Math.max(0, model.maxSeconds - model.minSeconds) + 1 },
          (_, i) => model.minSeconds + i,
        ).slice(0, 30);
    const prices = new Map<number, number>();
    for (const len of lengths) {
      prices.set(
        len,
        dryRun || ownPlan
          ? 0
          : await this.registry.quote(provider, model.id, len),
      );
    }
    return {
      provider: provider.id,
      model,
      providerAvailable: !reason,
      imageUsd: await this.imageUsd(ctx.orgId),
      clipUsd: (seconds) =>
        prices.get(
          spec ? snapModelSeconds(spec, seconds) : Math.round(seconds),
        ) ?? (ownPlan ? 0 : provider.estimateUsd(model.id, seconds)),
      ownPlan,
      allowedSeconds: spec?.secondsOptions ?? null,
    };
  }

  private flowChoice(ctx: BrollContext) {
    return {
      flowPreferWhenOnline: ctx.flow.enabled && ctx.flow.preferWhenOnline,
      flowFallbackToVeo: ctx.flow.fallbackToVeo,
    };
  }

  /** The provider + model a regenerate should use: the person's choice, else the clip's own. */
  private videoChoice(
    ctx: BrollContext,
    current: StudioAssetRow,
    input: StudioBrollRegenerateInput,
  ): {
    videoProvider: string;
    videoModel: string;
    flowPreferWhenOnline?: boolean;
  } {
    const provider =
      text(input.provider, 30) ||
      current.provider ||
      ctx.settings.videoProvider;
    let model = text(input.model, 120);
    if (!model) {
      const sameProvider =
        provider === (current.provider || ctx.settings.videoProvider);
      model = sameProvider
        ? current.model || ctx.settings.videoModel
        : // Another provider without a model: its cheapest model that fits is picked by resolve().
          '';
    }
    if (input.provider) {
      // Throws a readable 400 for an unknown provider id.
      this.registry.get(provider);
    }
    if (
      input.model &&
      !findModelSpec(provider as StudioVideoProviderId, model) &&
      providerModelSpecs(provider as StudioVideoProviderId).length &&
      provider !== 'heygen'
    ) {
      throw new BadRequestException(
        `"${model}" is not a model of this video provider.`,
      );
    }
    // A provider the person picked for this clip is used as picked (Flow is not swapped in).
    return {
      videoProvider: provider,
      videoModel: model,
      ...(input.provider ? { flowPreferWhenOnline: false } : {}),
    };
  }

  private clipSeconds(
    ctx: BrollContext,
    slot: StudioBrollSlot | undefined,
    providerId: StudioVideoProviderId,
    model: StudioVideoModel,
  ): number {
    const line = ctx.script?.lines?.find((l) => l.id === slot?.lineId);
    return clipSecondsForSlot(
      slot ?? {},
      line,
      model,
      findModelSpec(providerId, model.id)?.secondsOptions,
    );
  }

  private snapSeconds(
    providerId: StudioVideoProviderId,
    model: StudioVideoModel,
    seconds: number,
  ): number {
    const spec = findModelSpec(providerId, model.id);
    if (spec && !modelMismatch(spec, {}))
      return snapModelSeconds(spec, seconds);
    return Math.min(
      model.maxSeconds,
      Math.max(model.minSeconds, Math.round(seconds)),
    );
  }

  /**
   * Per-video limits for AI clips. Money already spent on this video's AI clips (also replaced
   * ones) and clips being made count; `replacingId` is the clip this one takes the place of.
   */
  private async assertVideoLimits(
    ctx: BrollContext,
    estimateUsd: number,
    replacingId: string | null,
  ): Promise<void> {
    const rows = (await this.assetsOf(ctx.project.id)).filter(
      (a) => a.kind === 'ai_video',
    );
    const active = rows.filter(
      (a) =>
        a.id !== replacingId &&
        (a.status === 'ready' || a.status === 'generating'),
    ).length;
    const maxClips = ctx.settings.maxAiVideoClips;
    if (active + 1 > maxClips) {
      throw new StudioBrollLimitError(
        `This video already has ${active} AI clip${active === 1 ? '' : 's'}. The limit is ${maxClips} per video (Studio settings).`,
      );
    }
    const spent = rows.reduce(
      (sum, a) =>
        sum +
        (a.status === 'generating'
          ? Math.max(num(a.costUsd), num(a.estimatedCostUsd))
          : num(a.costUsd)),
      0,
    );
    const cap = ctx.settings.maxAiVideoUsdPerVideo;
    if (estimateUsd > 0 && spent + estimateUsd > cap + USD_EPSILON) {
      throw new StudioBrollLimitError(
        'This AI clip would go past the limit for AI clips in one video (Studio settings). Raise the limit or pick a cheaper tool.',
      );
    }
  }

  // ================================================================ rows

  private async context(
    orgId: string,
    projectId: string,
  ): Promise<BrollContext> {
    if (!isUuid(projectId)) throw new NotFoundException('Video not found.');
    const db = this.databaseService.db;
    const [project] = await db
      .select()
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.id, projectId),
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
        ),
      )
      .limit(1);
    if (!project) throw new NotFoundException('Video not found.');
    const [org] = await db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const orgSettings = (org?.settings ?? {}) as Record<string, unknown>;
    assertVideoStudioEnabled(orgSettings);
    const aspect = STUDIO_ASPECTS.includes(project.aspect as StudioAspect)
      ? (project.aspect as StudioAspect)
      : '9:16';
    return {
      orgId,
      project,
      script: (project.script as StudioScript | null) ?? null,
      // Only the B-roll part of the Studio settings is read here; AI keys never are. An edit
      // quality with an AI video engine gets a clip spend limit that fits its clips.
      settings: withEditQualityClipCap(
        resolveBrollSettings(
          orgSettings.videoStudio,
          project.settings,
          project.mode as StudioProjectMode,
        ),
        project.settings,
      ),
      aspect,
      flow: flowSettingsOf(orgSettings),
    };
  }

  private async asset(orgId: string, assetId: string): Promise<StudioAssetRow> {
    if (!isUuid(assetId)) throw new NotFoundException('B-roll not found.');
    const [row] = await this.databaseService.db
      .select()
      .from(studioAssets)
      .where(
        and(
          eq(studioAssets.id, assetId),
          eq(studioAssets.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('B-roll not found.');
    return row;
  }

  private assetsOf(projectId: string): Promise<StudioAssetRow[]> {
    return this.databaseService.db
      .select()
      .from(studioAssets)
      .where(eq(studioAssets.projectId, projectId))
      .orderBy(asc(studioAssets.createdAt), asc(studioAssets.id));
  }

  /** The clip a slot uses now: its newest row that was not replaced. */
  private activeFor(
    assets: StudioAssetRow[],
    slotId: string,
  ): StudioAssetRow | undefined {
    const rows = assets.filter(
      (a) => a.slotId === slotId && a.status !== 'skipped',
    );
    // A made clip wins over a failed one (the fallback photo of a failed AI clip).
    return (
      [...rows].reverse().find((a) => a.status !== 'failed') ??
      rows[rows.length - 1]
    );
  }

  private slotOf(
    ctx: BrollContext,
    slotId: string,
  ): StudioBrollSlot | undefined {
    if (typeof slotId !== 'string' || !SLOT_ID.test(slotId)) {
      throw new BadRequestException('That B-roll slot is not valid.');
    }
    return this.slotsOf(ctx).find((s) => s.id === slotId);
  }

  /** The script's B-roll slots; a faceless video also gets one per line that has none. */
  private slotsOf(ctx: BrollContext): StudioBrollSlot[] {
    const source = (ctx.project.source ?? {}) as StudioScriptSource;
    return studioSlotsFor({
      project: {
        mode: ctx.project.mode,
        settings: ctx.project.settings,
        source: { productIds: (source.productIds ?? []).filter(isUuid) },
      },
      lines: ctx.script?.lines ?? [],
      slots: ctx.script?.brollSlots ?? [],
      settings: ctx.settings,
    });
  }

  private onlySourceProduct(ctx: BrollContext): string | null {
    const ids = ((ctx.project.source ?? {}) as StudioScriptSource).productIds;
    return Array.isArray(ids) && ids.length === 1 && isUuid(ids[0])
      ? ids[0]
      : null;
  }

  /** Replaced rows are kept as 'skipped' (their cost still counts; a person can reuse them). */
  private async retireSlot(projectId: string, slotId: string): Promise<void> {
    await this.databaseService.db
      .update(studioAssets)
      .set({ status: 'skipped', updatedAt: new Date() })
      .where(
        and(
          eq(studioAssets.projectId, projectId),
          eq(studioAssets.slotId, slotId),
          ne(studioAssets.status, 'skipped'),
        ),
      );
  }

  private async replaceSlot(
    projectId: string,
    slotId: string,
    values: typeof studioAssets.$inferInsert,
  ): Promise<StudioAssetRow> {
    if (!ASSET_KINDS.includes(values.kind as StudioAssetKind)) {
      throw new BadRequestException('That B-roll kind is not valid.');
    }
    return this.databaseService.db.transaction(async (tx) => {
      await tx
        .update(studioAssets)
        .set({ status: 'skipped', updatedAt: new Date() })
        .where(
          and(
            eq(studioAssets.projectId, projectId),
            eq(studioAssets.slotId, slotId),
            ne(studioAssets.status, 'skipped'),
          ),
        );
      const [row] = await tx.insert(studioAssets).values(values).returning();
      return row;
    });
  }

  private async markReady(
    asset: StudioAssetRow,
    patch: Partial<typeof studioAssets.$inferInsert>,
  ): Promise<StudioAssetRow> {
    const [row] = await this.databaseService.db
      .update(studioAssets)
      .set({ ...patch, status: 'ready', error: null, updatedAt: new Date() })
      .where(eq(studioAssets.id, asset.id))
      .returning();
    if (!row) throw new NotFoundException('B-roll not found.');
    await this.syncTimeline(row);
    return row;
  }

  private slotMeta(
    ctx: BrollContext,
    slot: StudioBrollSlot | undefined,
    item: BrollPlanItem,
  ): Record<string, unknown> {
    return {
      wantedKind: slot?.kind ?? item.wantedKind,
      description: text(slot?.description),
      productId: slot?.productId ?? null,
      lineId: item.lineId,
      aspect: ctx.aspect,
      ...(slot?.tool ? { tool: slot.tool } : {}),
      ...(slot?.productScene ? { productScene: slot.productScene } : {}),
      ...(item.note ? { note: item.note } : {}),
      // Whether AI clips were on for this plan (steppedDownWhileAiClipsOff).
      aiVideoOn: ctx.settings.aiVideo,
    };
  }

  private async addProjectCost(projectId: string, usd: number): Promise<void> {
    if (!(usd > 0)) return;
    await this.databaseService.db
      .update(studioProjects)
      .set({
        costUsd: sql`${studioProjects.costUsd} + ${usd.toFixed(4)}::numeric`,
        updatedAt: new Date(),
      })
      .where(eq(studioProjects.id, projectId));
  }

  // ================================================================ timeline

  /** A clip that became ready after the timeline was built is put on it (editor swaps, late AI clips). */
  private async syncTimeline(asset: StudioAssetRow): Promise<void> {
    if (!asset.slotId || asset.status !== 'ready' || !asset.storageKey) return;
    const durationSec = num(asset.durationSec);
    const meta = metaOf(asset);
    await this.syncTimelineChange(asset.projectId, {
      slotId: asset.slotId,
      assetId: asset.id,
      kind: asset.kind as StudioAssetKind,
      mediaKey: asset.storageKey,
      durationMs: durationSec > 0 ? Math.round(durationSec * 1000) : null,
      prompt: text(meta.description) || null,
      // The person's own file: its focus, or the whole picture (shown whole, never cut to fill).
      focus: cleanFocus(meta.focus) ?? (meta.own === true ? { x: 0, y: 0, w: 1, h: 1 } : null),
      pointer: cleanFocus(meta.focus) ? cleanPoint(meta.pointer) : null,
    });
    this.notifySettled(asset);
  }

  private async syncTimelineChange(
    projectId: string,
    change: Parameters<typeof applyAssetToTimeline>[2],
  ): Promise<void> {
    try {
      // Read and write under a row lock, so an editor save in between is neither lost nor
      // overwritten (saveTimeline takes the same lock).
      await this.databaseService.db.transaction(async (tx) => {
        const [project] = await tx
          .select({
            timeline: studioProjects.timeline,
            timelineMeta: studioProjects.timelineMeta,
          })
          .from(studioProjects)
          .where(eq(studioProjects.id, projectId))
          .for('update')
          .limit(1);
        const next = applyAssetToTimeline(
          project?.timeline as TimelineV1 | null,
          project?.timelineMeta as StudioTimelineMeta | null,
          change,
        );
        if (!next) return;
        await tx
          .update(studioProjects)
          .set({
            timeline: next.timeline,
            timelineMeta: next.meta,
            updatedAt: new Date(),
          })
          .where(eq(studioProjects.id, projectId));
      });
    } catch (err) {
      // The clip itself is saved; the editor can still place it by hand.
      this.logger.warn(
        `Studio project ${projectId}: timeline not updated for slot ${change.slotId}: ${this.readable(err)}`,
      );
    }
  }

  // ================================================================ products + files

  private async loadProducts(
    orgId: string,
    ids: Array<string | null | undefined>,
  ): Promise<BrollProduct[]> {
    const wanted = [...new Set(ids.filter(isUuid))].slice(0, MAX_PRODUCTS);
    if (!wanted.length) return [];
    const rows = await this.databaseService.db
      .select({
        id: products.id,
        name: products.name,
        category: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.organizationId, orgId),
          inArray(products.id, wanted),
          isNull(products.deletedAt),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: BrollProduct[] = [];
    // The order the project lists them in.
    for (const id of wanted) {
      const row = byId.get(id);
      if (!row) continue;
      const listed = await this.media
        .listProductMedia(orgId, id)
        .catch(() => ({ items: [] }));
      out.push({
        id,
        name: row.name,
        category: row.category ?? null,
        media: listed.items
          .filter((m) => typeof m.url === 'string' && m.url)
          .map((m) => ({
            url: m.url,
            mediaType: m.mediaType,
            kind: m.kind,
            tags: m.tags,
            caption: m.caption,
            isCover: m.isCover,
            aiGenerated: m.aiGenerated,
            position: m.position,
          })),
      });
    }
    return out;
  }

  private studioKey(
    ctx: BrollContext,
    asset: StudioAssetRow,
    ext: string,
  ): string {
    return this.storage.buildObjectKey(
      'studio',
      ctx.orgId,
      asset.projectId,
      `broll-${asset.id}.${ext}`,
    );
  }

  /** A product media value (key or link) as a link a provider or the AI can load. */
  private publicLink(value: string | null | undefined): string | null {
    const link = value ? productMediaToUrl(value.trim()) : '';
    return /^https?:\/\//i.test(link) ? link : null;
  }

  private async probeFile(file: string): Promise<number | null> {
    try {
      const info = await probeVideo(file);
      return info.duration > 0 ? Math.round(info.duration * 1000) / 1000 : null;
    } catch {
      return null;
    }
  }

  /** Length of a stored video (streamed to a temp file, never into memory). Null when unreadable. */
  private async probeStored(key: string): Promise<number | null> {
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-broll-'));
    try {
      const file = join(dir, 'clip');
      if (!(await this.storage.downloadToFile(key, file))) return null;
      return await this.probeFile(file);
    } catch {
      return null;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private gaveUp(meta: Record<string, unknown>, waitMs?: number): boolean {
    const started = Date.parse(textOf(meta.startedAt));
    return (
      Number.isFinite(started) &&
      Date.now() - started > Math.max(POLL_GIVE_UP_MS, waitMs ?? 0)
    );
  }

  private waitsFor(providerId: string | null): number | undefined {
    try {
      return providerId
        ? this.registry.get(providerId).waitsForPersonMs
        : undefined;
    } catch {
      return undefined;
    }
  }

  /** Google Flow jobs of B-roll rows that are not wanted any more leave the person's Chrome. */
  private async cancelFlowJobs(
    orgId: string,
    rows: StudioAssetRow[],
  ): Promise<void> {
    for (const row of rows) {
      if (row.provider !== 'flow') continue;
      const jobId = parseFlowJobId(
        text(metaOf(row).jobId, 200) || row.providerOperation,
      );
      if (!jobId) continue;
      await this.flowJobs
        .cancel(orgId, jobId, {
          userId: '',
          admin: true,
          reason: 'The B-roll plan changed.',
        })
        .catch((err) =>
          this.logger.warn(
            `Flow job ${jobId} not stopped: ${this.readable(err)}`,
          ),
        );
    }
  }

  /**
   * Up to 3 of the product's own photos (storage keys) for Flow's Ingredients: the clip's
   * reference first, then the cover and the next photos. Outside links are left out.
   */
  private async flowRefs(
    ctx: BrollContext,
    asset: StudioAssetRow,
  ): Promise<Array<{ key: string; role: 'ingredient' }>> {
    const own = (value: string | null | undefined): string | null => {
      const key = value ? productMediaToKey(value).replace(/^\/+/, '') : '';
      return key &&
        !key.includes('..') &&
        (key.startsWith(`products/${ctx.orgId}/`) ||
          key.startsWith(`studio/${ctx.orgId}/`))
        ? key
        : null;
    };
    const keys: string[] = [];
    const first = own(asset.sourceUrl);
    if (first) keys.push(first);
    if (asset.productId) {
      const [product] = await this.loadProducts(ctx.orgId, [asset.productId]);
      const photos = (product?.media ?? [])
        .filter((m) => m.mediaType !== 'video')
        .sort(
          (a, b) =>
            Number(!!b.isCover) - Number(!!a.isCover) ||
            Number(a.position ?? 0) - Number(b.position ?? 0),
        );
      for (const m of photos) {
        const k = own(m.url);
        if (k && !keys.includes(k)) keys.push(k);
        if (keys.length >= 3) break;
      }
    }
    return keys
      .slice(0, 3)
      .map((key) => ({ key, role: 'ingredient' as const }));
  }

  private readable(err: unknown): string {
    const response = (err as { getResponse?: () => unknown })?.getResponse?.();
    const fromResponse =
      response && typeof response === 'object'
        ? (response as { message?: unknown }).message
        : response;
    const message = Array.isArray(fromResponse)
      ? fromResponse.join('. ')
      : typeof fromResponse === 'string'
        ? fromResponse
        : (err as Error)?.message || String(err);
    return text(message, 500) || 'Something went wrong.';
  }
}
