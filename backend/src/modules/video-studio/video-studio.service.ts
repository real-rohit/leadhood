import { EXPLAINER_SKILL_ID } from './skills/studio-skill-starters.js';
import {
  isKeepEdit,
  keepEditEstimate,
} from './translate/studio-keep-edit.util.js';
import {
  editLevelAvatarSettings,
  editLevelOf,
  editLevelProject,
  isStudioEditLevel,
} from './studio-edit-level.util.js';
import { StudioEditQualityService } from './quality/studio-edit-quality.service.js';
import {
  editQualityOf,
  editQualitySettings,
  effectiveEditQuality,
  isStudioEditQuality,
} from './quality/studio-edit-quality.util.js';
import { autoScenesStale, keptAiExtras, scenesKey } from './studio-auto-scenes.util.js';
import {
  autoEditCameraSettings,
  autoEditOfSkills,
  type StudioSkillAutoEdit,
} from './skills/studio-skill-auto-edit.util.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  studioAiParts,
  studioNeedsAiLabel,
  studioWatermarkRemoveUsd,
  watermarkRemoved,
} from './studio-ai-label.util.js';

/**
 * True when the video carries the AI-made label: it sits where the "Made by" mark was and names
 * Leadhood, so there is no separate mark to pay off (team request 2026-11-20).
 */
function labelReplacesMark(row: { timeline?: unknown; mode?: string | null; settings?: unknown }): boolean {
  const t = (row.timeline ?? {}) as { aroll?: unknown[]; broll?: unknown[] };
  return studioNeedsAiLabel(
    studioAiParts({
      build: projectPipeline(row).build,
      timeline: { aroll: (t.aroll ?? []) as never, broll: (t.broll ?? []) as never },
    }),
  );
}
import { InjectQueue } from '@nestjs/bullmq';
import type { JobsOptions, Queue } from 'bullmq';
import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { productMedia, products } from '../../core/database/schema/products.js';
import { socialPostTargets } from '../../core/database/schema/social.js';
import { studioIssues, takeKeeps, type StudioTakeKeep } from './studio-issues.util.js';
import { languageForScript } from './studio-language.util.js';
import {
  studioAssets,
  studioProjects,
  studioSkills,
  studioTakes,
} from '../../core/database/schema/video_studio.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { StudioCreditsService } from './credits/studio-credits.service.js';
import { StudioEventsService } from './credits/studio-events.service.js';
import { progressStage, queuePosition } from './credits/studio-credits.util.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  ACTIVITY_MAX_MARKS,
  ACTIVITY_TTL_SEC,
  activityKey,
  buildActivityFeed,
  musicName,
  nextActivityMark,
  type StudioActivityMark,
} from './studio-activity.util.js';
import { saveStudioThumb, studioThumbKey } from './render/studio-thumb.util.js';
import { StudioVideoProviderRegistry } from './providers/video-provider.registry.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { FLOW_MODULE_KEY } from './flow/studio-flow.util.js';
import {
  StudioBrollCostConfirmError,
  StudioBrollService,
  type StudioBrollGenerateWithInput,
  type StudioBrollRegenerateInput,
  type StudioBrollSwapInput,
} from './studio-broll.service.js';
import {
  addTtsCost,
  costConfirmed,
  type StudioCostEstimate,
} from './studio-broll-plan.util.js';
import { cleanWordTimings } from './avatar/avatar-speech.util.js';
import { StudioHandoffService } from './studio-handoff.service.js';
import {
  STUDIO_BUILD_PRESETS,
  STUDIO_BUILD_PRESET_HELP,
  STUDIO_SILENT_VOICE,
  buildScriptRules,
  checkStudioBuild,
  isSilentVoice,
  needsAiVoice,
  projectPipeline,
  silentNarration,
  storedBuild,
} from './studio-build.util.js';
import { StudioScriptService } from './studio-script.service.js';
import {
  MAX_PROJECT_REFERENCES,
  MAX_PROJECT_SKILLS,
  StudioGuidanceService,
} from './studio-guidance.service.js';
import { parseProductMentions, splitScriptDirections, userScriptLines } from './studio-guidance.util.js';
import {
  clampTargetSeconds,
  normalizeScript,
  validateScript,
} from './studio-script.util.js';
import {
  canEditStudioSettings,
  isEmptySettingsPatch,
  mergeSettingsPatch,
  resolveSettings,
  validateSettingsPatch,
  type StudioResolvedSettings,
} from './studio-settings.util.js';
import {
  applyAspect,
  timelineMediaKeys,
  validateTimelineV1,
} from './studio-timeline.util.js';
import {
  StudioUploadService,
  type StudioStartTakeInput,
} from './studio-upload.service.js';
import { isStudioKeyOfOrg, isUuid } from './studio-upload.util.js';
import {
  STUDIO_USABLE_TAKE_STATUSES,
  takeCanRetry,
  transcriptMissing,
} from './studio-takes.util.js';
import { StudioVoicesService } from './studio-voices.service.js';
import { StudioAvatarsService } from './studio-avatars.service.js';
import { cleanProjectAvatar } from './studio-avatar.util.js';
import { estimateTtsUsd } from './tts/tts-price-table.js';
import { StudioTtsRegistry } from './tts/tts.registry.js';
import { discardTtsAudio } from './tts/tts-provider.interface.js';
import { TTS_MAX_CHARS } from './tts/tts-price-table.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  narrationHash,
  narrationText,
  normalizeProjectVoice,
  ttsWordsToStudioWords,
  type ProjectVoiceInput,
} from './tts/tts.util.js';
import {
  STUDIO_ASPECTS,
  STUDIO_JOBS,
  STUDIO_OPS,
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_PROJECT_MODES,
  STUDIO_QUEUE,
  studioAiDryRun,
  type StudioAspect,
  type StudioDailySource,
  type StudioProjectMode,
  type StudioProjectStatus,
  type StudioProjectVoice,
  type StudioScript,
  type StudioScriptSource,
  type StudioStep,
  type StudioTimelineMeta,
  type StudioTranscript,
  type StudioTtsProviderInfo,
  type StudioVideoProviderInfo,
  type TimelineV1,
  STUDIO_BUILD_PRESETS_LIST,
  type StudioExtraAssetInfo,
} from './studio.types.js';
import { StudioAssetsService } from './assets/studio-assets.service.js';
import {
  STUDIO_ASSET_LINK_TTL_MS,
  signStudioAssetTicket,
  studioApiBase,
  verifyStudioAssetTicket,
  type StudioAssetUploadTicket,
} from './assets/studio-asset-link.util.js';
import {
  MAX_PROJECT_ASSETS,
  assetStorageKey,
  cleanAssetNote,
  onlyOwnScenes,
} from './assets/studio-assets.util.js';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
import { StudioImpersonationService } from './studio-impersonation.service.js';
import {
  scriptAiSceneTexts,
  scriptLineTexts,
} from './studio-impersonation.util.js';
import {
  assertVideoStudioEnabled,
  isStudioV2,
  videoStudioEnabled,
} from './video-studio-flags.js';

export type StudioProjectRow = typeof studioProjects.$inferSelect;
export type StudioTakeRow = typeof studioTakes.$inferSelect;
export type StudioAssetRow = typeof studioAssets.$inferSelect;

export const STUDIO_SOCKET_EVENT = 'studio:project:updated';

/** Steps of the `process` job, in order (`render` is its own job). */
export const STUDIO_PROCESS_STEPS: StudioStep[] = [
  'narrate',
  'proxy',
  'transcribe',
  'pick',
  'cut',
  'grade',
  'broll',
  'generate',
  'timeline',
];

/** The queue is working on the project: nothing else may change it. */
const BUSY: StudioProjectStatus[] = ['processing', 'rendering'];
/** Takes the AI edit can use (studio-takes.util.ts, kept here for the existing imports). */
export { STUDIO_USABLE_TAKE_STATUSES };
const DEFAULT_TITLE = 'New video';
const LINK_SECONDS = 60 * 60;
const TONES = ['friendly', 'expert', 'energetic', 'calm'] as const;
/** Poll of an AI clip: every 15 s (1 s in a dry run). */
export const STUDIO_POLL_DELAY_MS = 15_000;
export const STUDIO_POLL_DELAY_DRY_RUN_MS = 1_000;

export interface StudioActor {
  userId: string | null;
  role?: string | null;
}

export interface StudioCreateProjectInput {
  title?: string;
  aspect?: string;
  mode?: string;
  language?: string;
  source?: StudioScriptSource | Record<string, unknown> | null;
  /** Faceless / avatar: the voice (same shape as PUT /projects/:id/voice). */
  voice?: ProjectVoiceInput | null;
  /** A ready-made start: on_camera | faceless | avatar | pure_ai | custom (wins over mode). */
  preset?: string | null;
  /** The choices of a custom video (presenter, voice, scenes, sceneTool), over the preset. */
  build?: Record<string, unknown> | null;
}

/** Marks only the morning brief runner sets on a new project (see StudioBriefPlansService). */
export interface StudioInternalSource {
  daily?: StudioDailySource;
  subject?: string;
}

export interface StudioAvatarTakeInput {
  takeKey?: unknown;
  durationMs?: unknown;
  words?: unknown;
}

/** Where a synthetic take's file may come from: the avatar module's take store of the org. */
export const avatarTakePrefix = (orgId: string) =>
  `products/${orgId}/video-studio/avatar-takes/`;

export interface StudioUpdateProjectInput {
  title?: string;
  aspect?: string;
  language?: string;
  settings?: unknown;
  script?: unknown;
}

export interface StudioProcessInput {
  fromStep?: string;
  confirmCostUsd?: number;
  /** One key per confirmed run (FR-26): a double click or retry with it starts nothing new. */
  idempotencyKey?: string;
}

/** Where a busy video is in the studio queue (FR-27). */
export interface StudioQueueState {
  state: 'queued' | 'running';
  /** 1 = next to start; null while running. */
  position: number | null;
  runId: string | null;
}

export interface StudioHandoffRequest {
  channels: string[];
  placement?: string;
  caption?: string;
  scheduleAt?: string | null;
  publishNow?: boolean;
}

export interface StudioProjectUpdatedEvent {
  projectId: string;
  status: StudioProjectStatus;
  step: StudioStep | null;
  progress: number;
  error: string | null;
  /** The edit step, or the render phase (preparing | rendering | saving). */
  stage?: string | null;
  /** Waiting in line (with its place) or running; absent when not known. */
  queue?: StudioQueueState | null;
}

export interface StudioProcessJobData {
  projectId: string;
  orgId: string;
  fromStep?: StudioStep;
  confirmCostUsd?: number;
  /** studio_run_charges.id of the confirmed run. */
  runId?: string;
  /**
   * "A video I already have": only read and hear the uploaded video, then write the script from
   * what was said and stop (the person checks the words and picks how much to edit next).
   */
  listenOnly?: boolean;
}

export interface StudioRenderJobData {
  projectId: string;
  orgId: string;
  /** studio_run_charges.id of the confirmed run. */
  runId?: string;
  quality: 'preview' | 'final';
  /** Status to go back to after a preview render. */
  prevStatus?: StudioProjectStatus;
}

export interface StudioAssetJobData {
  projectId: string;
  orgId: string;
  assetId: string;
  confirmCostUsd?: number;
  /** The confirmed clip run (paid clips only). */
  runId?: string;
  /** poll-asset: when the first poll was queued (ms). */
  startedAt?: number;
}

const JOB_KEEP: JobsOptions = {
  attempts: 1,
  removeOnComplete: 200,
  removeOnFail: 200,
};

/**
 * AI + Human Video Studio: projects, settings, script, queueing, links and the socket event.
 * The heavy steps run in the `video-studio` queue (video-studio.processor.ts). Every method
 * checks the Super Admin flag for the org first; only config() answers while it is off.
 * Plan: docs/video-studio/plan.md
 */
@Injectable()
export class VideoStudioService {
  private readonly logger = new Logger(VideoStudioService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @InjectQueue(STUDIO_QUEUE) private readonly queue: Queue,
    private readonly scripts: StudioScriptService,
    private readonly uploads: StudioUploadService,
    private readonly broll: StudioBrollService,
    private readonly handoffs: StudioHandoffService,
    private readonly registry: StudioVideoProviderRegistry,
    private readonly tts: StudioTtsRegistry,
    private readonly voices: StudioVoicesService,
    private readonly avatars: StudioAvatarsService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly guidance?: StudioGuidanceService,
    @Optional() private readonly ownAssets?: StudioAssetsService,
    @Optional() readonly runs?: StudioCreditsService,
    @Optional() readonly studioEvents?: StudioEventsService,
    @Optional() private readonly lookalike?: StudioImpersonationService,
    // forwardRef: the AI module and the studio module load each other.
    @Optional() @Inject(forwardRef(() => AiCoreService)) private readonly ai?: AiCoreService,
    @Optional() private readonly editQuality?: StudioEditQualityService,
    // The "what the AI is doing" feed (studio-activity.util.ts).
    @Optional() private readonly redis?: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ================================================================ org + flag

  async orgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings ?? {}) as Record<string, unknown>;
  }

  /** 403 unless a Super Admin turned the studio on for this org. Returns the org settings. */
  async assertEnabled(orgId: string): Promise<Record<string, unknown>> {
    const settings = await this.orgSettings(orgId);
    assertVideoStudioEnabled(settings);
    return settings;
  }

  /** For the queue: a job of an org that has the studio off is skipped. */
  async isEnabled(orgId: string): Promise<boolean> {
    return videoStudioEnabled(await this.orgSettings(orgId));
  }

  // ================================================================ config + settings

  /** Never throws while the studio is off: the apps use it to decide what to show. */
  async config(orgId: string, actor: StudioActor) {
    const orgSettings = await this.orgSettings(orgId);
    const enabled = videoStudioEnabled(orgSettings);
    const settings = resolveSettings(orgSettings.videoStudio);
    let videoProviders: StudioVideoProviderInfo[] = [];
    let ttsProviders: StudioTtsProviderInfo[] = [];
    if (enabled) {
      ttsProviders = await this.tts.list(orgId).catch((err) => {
        this.logger.warn(
          `Studio voice providers not listed for org ${orgId}: ${(err as Error).message}`,
        );
        return [];
      });
      // White label (FR-07): only the quality tiers, never the AI companies behind them.
      videoProviders = await this.registry
        .list(orgId, actor?.userId)
        .then((all) => {
          const tiers = all.filter((p) => p.id === 'tier');
          return tiers.length ? tiers : all.filter((p) => p.id === 'mock');
        })
        .catch((err) => {
          this.logger.warn(
            `Studio video providers not listed for org ${orgId}: ${(err as Error).message}`,
          );
          return [];
        });
    }
    return {
      enabled,
      settings,
      canEditSettings: enabled && canEditStudioSettings(actor?.role),
      dryRun: studioAiDryRun(),
      videoProviders,
      ttsProviders,
      // Google Flow in the member's Chrome: module videoStudioFlow (Super Admin) is on.
      flowModule: enabled && isModuleOn(orgSettings, FLOW_MODULE_KEY),
      // PRD v2 customer screens (Super Admin module studioV2, off by default).
      studioV2: enabled && isStudioV2(orgSettings),
      // Ready-made ways to make a video (the old modes and Pure AI) over the custom choices.
      buildPresets: STUDIO_BUILD_PRESETS_LIST.map((id) => ({
        ...STUDIO_BUILD_PRESETS[id],
        id,
        mode: id === 'pure_ai' || id === 'custom' ? 'custom' : id,
        help: STUDIO_BUILD_PRESET_HELP[id],
      })),
    };
  }

  async ttsProviders(orgId: string): Promise<StudioTtsProviderInfo[]> {
    await this.assertEnabled(orgId);
    return this.tts.list(orgId);
  }

  async videoProviders(
    orgId: string,
    userId?: string | null,
  ): Promise<StudioVideoProviderInfo[]> {
    await this.assertEnabled(orgId);
    // FR-07 white label: customers see the quality tiers (provider `tier`), never the AI
    // companies behind them. The Super Admin page lists the real providers.
    const all = await this.registry.list(orgId, userId);
    const tiers = all.filter((p) => p.id === 'tier');
    return tiers.length ? tiers : all.filter((p) => p.id === 'mock');
  }

  /** Org defaults (owner / admin). Only the sent keys change. */
  async updateSettings(
    orgId: string,
    actor: StudioActor,
    patch: unknown,
  ): Promise<StudioResolvedSettings> {
    const orgSettings = await this.assertEnabled(orgId);
    if (!canEditStudioSettings(actor?.role)) {
      throw new ForbiddenException(
        'Only an owner or admin can change the Studio settings',
      );
    }
    const saved = orgSettings.videoStudio;
    const checked = validateSettingsPatch(patch, {
      scope: 'org',
      providers: await this.registry.list(orgId),
      // Saved choices are checked against every provider (older picks stay valid).
      ttsProviders: await this.tts.listAll(orgId),
      current: resolveSettings(saved),
    });
    if (checked.errors.length) {
      throw new BadRequestException({
        message: checked.errors[0],
        errors: checked.errors,
      });
    }
    if (isEmptySettingsPatch(checked.patch)) return resolveSettings(saved);

    // Re-read inside the write so two saves at once never drop each other's keys.
    const next = await this.db.transaction(async (tx) => {
      const [org] = await tx
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .for('update');
      const current = ((org?.settings ?? {}) as Record<string, unknown>)
        .videoStudio;
      const merged = mergeSettingsPatch(current, checked.patch);
      await tx
        .update(organizations)
        .set({
          settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{videoStudio}', ${JSON.stringify(merged)}::jsonb, true)`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
      return merged;
    });
    // The Flow switch is read through the 30 s org settings cache: drop it on this process.
    clearOrgModulesCache(orgId);
    this.logger.log(
      `Studio settings of org ${orgId} changed by ${actor.userId ?? 'unknown'}: ${Object.keys(checked.patch).join(', ')}`,
    );
    return resolveSettings(next);
  }

  // ================================================================ projects

  async listProjects(orgId: string, status?: string) {
    await this.assertEnabled(orgId);
    const rows = await this.db
      .select({
        id: studioProjects.id,
        title: studioProjects.title,
        status: studioProjects.status,
        mode: studioProjects.mode,
        aspect: studioProjects.aspect,
        language: studioProjects.language,
        source: studioProjects.source,
        script: studioProjects.script,
        settings: studioProjects.settings,
        step: studioProjects.step,
        progress: studioProjects.progress,
        error: studioProjects.error,
        costUsd: studioProjects.costUsd,
        videoId: studioProjects.videoId,
        materialId: studioProjects.materialId,
        socialPostId: studioProjects.socialPostId,
        scheduledFor: studioProjects.scheduledFor,
        createdBy: studioProjects.createdBy,
        createdAt: studioProjects.createdAt,
        updatedAt: studioProjects.updatedAt,
      })
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
          status ? eq(studioProjects.status, status) : undefined,
        ),
      )
      .orderBy(desc(studioProjects.createdAt))
      .limit(200);
    // The list leaves the heavy timeline out; the project page loads it.
    const thumbs = await this.listThumbs(orgId, rows);
    return rows.map((r) => ({
      ...r,
      build: projectPipeline(r).build,
      timeline: null,
      timelineMeta: { brollAssets: {} },
      bestTakePlan: null,
      thumbUrl: thumbs.get(r.id) ?? null,
    }));
  }

  /** Videos whose poster frame is being made now (one try per video per server run). */
  private readonly thumbTried = new Set<string>();

  /**
   * Links to the poster frames of the finished videos in a list. A finished video without one gets
   * it made in the background (a few per call), so the next list shows it.
   */
  private async listThumbs(
    orgId: string,
    rows: Array<{ id: string; status: string; materialId: string | null }>,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const done = rows.filter((r) => r.materialId && (r.status === 'rendered' || r.status === 'posted'));
    if (!done.length) return out;
    const mats = await this.db
      .select({ id: marketingMaterials.id, key: marketingMaterials.storageKey })
      .from(marketingMaterials)
      .where(and(eq(marketingMaterials.organizationId, orgId), inArray(marketingMaterials.id, done.map((r) => r.materialId!))));
    const keyOf = new Map(mats.filter((m) => m.key).map((m) => [m.id, m.key!]));
    let started = 0;
    await Promise.all(
      done.map(async (r) => {
        const videoKey = keyOf.get(r.materialId!);
        if (!videoKey) return;
        const thumb = studioThumbKey(videoKey);
        const there = await this.storage.statObject(thumb).catch(() => null);
        if (there) {
          const url = await this.link(thumb).catch(() => null);
          if (url) out.set(r.id, url);
          return;
        }
        if (this.thumbTried.has(videoKey) || started >= 3) return;
        started++;
        this.thumbTried.add(videoKey);
        void saveStudioThumb(this.storage, videoKey).catch((err) =>
          this.logger.warn(`Studio thumbnail for ${r.id}: ${(err as Error).message}`),
        );
      }),
    );
    return out;
  }

  async createProject(
    orgId: string,
    actor: StudioActor,
    input: StudioCreateProjectInput,
    internal: StudioInternalSource = {},
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const settings = resolveSettings(orgSettings.videoStudio);
    let mode = (input?.mode ?? 'on_camera') as StudioProjectMode;
    if (!STUDIO_PROJECT_MODES.includes(mode)) {
      throw new BadRequestException(
        `mode must be one of: ${STUDIO_PROJECT_MODES.join(', ')}`,
      );
    }
    // A preset or build choices: the old presets keep their own mode, anything else is custom.
    let projectSettings: Record<string, unknown> | null = null;
    if (
      (input?.preset !== undefined && input?.preset !== null) ||
      (input?.build !== undefined && input?.build !== null) ||
      mode === 'custom'
    ) {
      const checked = checkStudioBuild(
        {
          ...(input?.build && typeof input.build === 'object'
            ? input.build
            : {}),
          ...(input?.preset
            ? { preset: input.preset }
            : mode !== 'custom'
              ? { preset: mode }
              : {}),
        },
        null,
      );
      if (checked.errors.length || !checked.build || !checked.mode) {
        throw new BadRequestException({
          message: checked.errors[0] ?? 'The build is not valid.',
          errors: checked.errors,
        });
      }
      mode = checked.mode;
      if (mode === 'custom') {
        projectSettings = { build: storedBuild(checked.build) };
      }
    }
    if (mode === 'faceless' && !settings.faceless.enabled) {
      throw new BadRequestException(
        'Faceless videos are turned off in the Studio settings',
      );
    }
    const aspect = this.aspectOf(input?.aspect, settings.defaultAspect);
    // daily / subject are the morning brief runner's own marks, never taken from a request.
    const source: StudioScriptSource = {
      ...this.cleanSource(input?.source, settings),
      ...(internal.daily ? { daily: internal.daily } : {}),
      ...(internal.subject ? { subject: internal.subject } : {}),
    };
    // No skill picked for the new video: it starts with the skill of this person's last video.
    if (!internal.daily && !source.skillIds?.length && !source.skillsChosen) {
      const last = await this.lastUsedSkillIds(orgId, actor?.userId, null).catch(() => [] as string[]);
      if (last.length) source.skillIds = last;
    }
    let voice: StudioProjectVoice | null = null;
    if (input?.voice !== undefined && input?.voice !== null) {
      const { build } = projectPipeline({ mode, settings: projectSettings });
      if (!needsAiVoice(build)) {
        throw new BadRequestException(
          'A voice is set only for videos that an AI voice reads.',
        );
      }
      voice = await this.checkVoice(orgId, settings, input.voice, actor);
    }
    const title =
      this.cleanTitle(input?.title) ||
      this.cleanTitle(source.topic) ||
      DEFAULT_TITLE;
    const [row] = await this.db
      .insert(studioProjects)
      .values({
        organizationId: orgId,
        createdBy: actor?.userId ?? null,
        title,
        mode,
        aspect,
        language: this.languageOf(input?.language, settings.language),
        source,
        ...(voice ? { voice } : {}),
        ...(projectSettings ? { settings: projectSettings } : {}),
        status: 'draft',
      })
      .returning();
    void this.studioEvents?.track({ organizationId: orgId, userId: actor?.userId ?? null, projectId: row.id, event: 'project_created' });
    // A skill picked at the start with "Auto edit settings" sets the video up the same way.
    const withSkill = source.skillIds?.length ? await this.applySkillAutoEdit(orgId, row) : row;
    this.emit(orgId, withSkill);
    return this.projectView(withSkill);
  }

  /**
   * Changes how a video is made (presenter, voice, scenes, default scene tool, or a preset). An
   * old preset with nothing changed keeps its own mode; any other choice makes the video custom.
   * The presenter cannot change once takes of another kind exist (recorded takes, a narration or
   * an avatar clip): delete them first.
   */
  async setProjectBuild(
    orgId: string,
    projectId: string,
    patch: Record<string, unknown> | null | undefined,
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const now = projectPipeline(project);
    const checked = checkStudioBuild(patch ?? null, now.build);
    if (checked.errors.length || !checked.build || !checked.mode) {
      throw new BadRequestException({
        message: checked.errors[0] ?? 'The build is not valid.',
        errors: checked.errors,
      });
    }
    const next = checked.build;
    if (next.presenter !== now.build.presenter) {
      const takes = await this.takesOf(projectId);
      const device =
        next.presenter === 'none'
          ? 'tts'
          : next.presenter === 'avatar'
            ? 'avatar'
            : null;
      const other = takes.filter((t) =>
        device
          ? t.device !== device
          : t.device === 'tts' || t.device === 'avatar',
      );
      if (other.length) {
        throw new BadRequestException(
          now.build.presenter === 'camera'
            ? 'This video already has recorded takes. Delete them first, or start a new video.'
            : now.build.presenter === 'avatar'
              ? 'This video already has an avatar clip. Start a new video for another presenter.'
              : 'This video already has a narration. Start a new video for another presenter.',
        );
      }
    }
    const settings = resolveSettings(orgSettings.videoStudio);
    if (checked.mode === 'faceless' && !settings.faceless.enabled) {
      throw new BadRequestException(
        'Faceless videos are turned off in the Studio settings',
      );
    }
    const saved = { ...((project.settings ?? {}) as Record<string, unknown>) };
    if (checked.mode === 'custom') saved.build = storedBuild(next);
    else delete saved.build;
    const [row] = await this.db
      .update(studioProjects)
      .set({ mode: checked.mode, settings: saved, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  async getProject(orgId: string, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const [takes, assets] = await Promise.all([
      this.takesOf(projectId),
      this.assetsOf(projectId),
    ]);
    return {
      project: {
        ...this.projectView(project),
        // FR-27: waiting in line (#N) or running, for a busy video.
        queue: BUSY.includes(project.status as StudioProjectStatus) ? await this.queueState(orgId, projectId) : null,
      },
      // The rendered video, when there is one (its public link, for MCP and sharing).
      finalVideo: await this.finalVideoOf(orgId, project.videoId),
      // The open problems as error cards: the screen and the studio agent read this same list.
      issues: studioIssues({
        project: {
          status: project.status,
          step: project.step,
          error: project.error,
          aspect: project.aspect,
          language: project.language,
          script: project.script,
          pipeline: isKeepEdit(project) ? 'keep_edit' : projectPipeline(project).pipeline,
        },
        takes,
        assets,
        post: await this.postStateOf(orgId, project.socialPostId),
      }),
      takes: takes.map((t) => this.takeView(t)),
      assets: await Promise.all(
        assets
          .filter((a) => a.status !== 'skipped')
          .map((a) => this.assetView(a)),
      ),
    };
  }

  /** The failed channel of the post made from this video (for the POST_TOKEN_EXPIRED card). */
  private async postStateOf(orgId: string, postId: string | null | undefined) {
    if (!postId) return null;
    const [row] = await this.db
      .select({ status: socialPostTargets.status, error: socialPostTargets.error })
      .from(socialPostTargets)
      .where(and(eq(socialPostTargets.postId, postId), eq(socialPostTargets.organizationId, orgId), eq(socialPostTargets.status, 'failed')))
      .limit(1)
      .catch(() => [] as Array<{ status: string; error: string | null }>);
    return row ?? null;
  }

  private async finalVideoOf(orgId: string, videoId: string | null | undefined) {
    if (!videoId) return null;
    const [row] = await this.db
      .select({ id: marketingVideos.id, status: marketingVideos.status, materialId: marketingVideos.materialId, url: marketingMaterials.url })
      .from(marketingVideos)
      .leftJoin(marketingMaterials, eq(marketingMaterials.id, marketingVideos.materialId))
      .where(and(eq(marketingVideos.id, videoId), eq(marketingVideos.organizationId, orgId)))
      .limit(1);
    return row ? { videoId: row.id, status: row.status, materialId: row.materialId, url: row.url ?? null } : null;
  }

  async updateProject(
    orgId: string,
    projectId: string,
    patch: StudioUpdateProjectInput,
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const set: Partial<typeof studioProjects.$inferInsert> = {};

    if (patch?.title !== undefined) {
      const title = this.cleanTitle(patch.title);
      if (!title) throw new BadRequestException('The title cannot be empty');
      set.title = title;
    }
    if (patch?.language !== undefined) {
      set.language = this.languageOf(patch.language, project.language);
    }
    if (patch?.aspect !== undefined) {
      const aspect = this.aspectOf(patch.aspect, null);
      set.aspect = aspect;
      if (project.timeline) {
        set.timeline = applyAspect(project.timeline as TimelineV1, aspect);
      }
    }
    if (patch?.settings !== undefined) {
      const checked = validateSettingsPatch(patch.settings, {
        scope: 'project',
        providers: await this.registry.list(orgId),
        current: resolveSettings(orgSettings.videoStudio, project.settings),
      });
      if (checked.errors.length) {
        throw new BadRequestException({
          message: checked.errors[0],
          errors: checked.errors,
        });
      }
      set.settings = mergeSettingsPatch(project.settings, checked.patch);
    }
    if (patch?.script !== undefined) {
      if (!patch.script || typeof patch.script !== 'object') {
        throw new BadRequestException('Send the whole script to save it');
      }
      const source = (project.source ?? {}) as StudioScriptSource;
      const script = normalizeScript(
        { ...(patch.script as Record<string, unknown>), editedByUser: true },
        {
          language: set.language ?? project.language,
          productIds: source.productIds ?? [],
          fallbackTitle: project.title,
        },
      );
      if (!script.lines.length) {
        throw new BadRequestException('The script needs at least one line');
      }
      set.script = { ...script, ...keptAiExtras(project.script as StudioScript | null, script) };
      // A Hinglish script in a project left on English (the org default): follow the script, so
      // speech-to-text, captions and the voice use the language really spoken (bug B2).
      if (patch?.language === undefined) {
        const follow = languageForScript(project.language, script);
        if (follow) {
          set.language = follow;
          set.script = { ...script, language: follow };
        }
      }
    }
    if (!Object.keys(set).length) return this.projectView(project);

    const [row] = await this.db
      .update(studioProjects)
      .set({ ...set, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  /** Soft delete. The cleanup job removes the raw files a day later. */
  async deleteProject(orgId: string, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    await this.db
      .update(studioProjects)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId));
    return { deleted: true, id: projectId };
  }

  // ================================================================ script

  async generateScript(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    sourceInput?: StudioScriptSource | Record<string, unknown> | null,
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    // Only a video a person recorded keeps its script. An AI-voice or avatar video (its takes are
    // made by the Studio: device tts / avatar) can get a new script; the next AI edit makes it again.
    const recorded =
      !['draft', 'ready_to_record'].includes(project.status) &&
      (await this.takesOf(projectId)).some((t) => t.device !== 'tts' && t.device !== 'avatar');
    if (recorded) {
      throw new BadRequestException(
        'This video is already recorded. Edit the script lines, or start a new video for a new script.',
      );
    }
    const settings = resolveSettings(orgSettings.videoStudio, project.settings);
    const source = this.cleanSource(sourceInput ?? project.source, settings);
    // A morning brief draft stays one when its script is written again from a new source.
    const saved = (project.source ?? {}) as StudioScriptSource;
    if (saved.daily) source.daily = saved.daily;
    if (saved.subject) source.subject = saved.subject;
    if (sourceInput && source.instructions == null && saved.instructions)
      source.instructions = saved.instructions;
    // Brief picks made on the Brief card stay when the script is written from a new source.
    if (sourceInput) {
      const given = sourceInput as Record<string, unknown>;
      for (const k of ['skillIds', 'referenceIds', 'userScript', 'extraAssetKeys', 'extraAssetInfo'] as const) {
        if (given[k] === undefined && saved[k] !== undefined && source[k] === undefined)
          (source as Record<string, unknown>)[k] = saved[k];
      }
    }
    // A pasted brief as "my own script": its Scene / SFX / Transition lines guide the visuals
    // (the person's instructions) instead of being spoken.
    if (source.userScript && !source.instructions) {
      const { directions } = splitScriptDirections(source.userScript);
      if (directions) source.instructions = directions.slice(0, 2000);
    }
    const guide = await this.guidance?.forPicks(orgId, source);
    const script = source.userScript
      ? // "Use my own script": the person's words as lines, no AI call.
        normalizeScript(
          {
            title: project.title === DEFAULT_TITLE ? undefined : project.title,
            lines: userScriptLines(source.userScript).map((text) => ({ text })),
            brollSlots: [],
            editedByUser: true,
          },
          {
            language: project.language,
            productIds: source.productIds ?? [],
            fallbackTitle: project.title,
          },
        )
      : await this.scripts.writeScript(orgId, actor?.userId ?? '', source, {
          language: project.language,
          targetSeconds: source.targetSeconds ?? settings.targetSeconds,
          aspect: project.aspect as StudioAspect,
          ...(project.mode !== 'on_camera'
            ? { buildRules: buildScriptRules(projectPipeline(project).build) }
            : {}),
          ...(guide?.scriptRules.length ? { guidance: guide.scriptRules } : {}),
        });
    if (!script.lines.length) {
      throw new BadRequestException('The script needs at least one line.');
    }
    // The person's own pictures / clips go on the lines they explain (Claude sees them).
    let placed =
      source.extraAssetKeys?.length && this.ownAssets
        ? await this.ownAssets.place(orgId, script, source)
        : script;
    // Scenes "upload": own files only, never an AI picture or clip (the AI may still plan one).
    if (projectPipeline(project).build.scenes === 'upload')
      placed = onlyOwnScenes(placed, source.extraAssetInfo ?? {});
    // The person's own words in Hinglish while the project says English: follow the words.
    const follow = source.userScript ? languageForScript(project.language, placed) : null;
    if (follow) placed = { ...placed, language: follow };
    const [row] = await this.db
      .update(studioProjects)
      .set({
        script: placed,
        ...(follow ? { language: follow } : {}),
        source,
        status: 'draft',
        error: null,
        ...(project.title === DEFAULT_TITLE && this.cleanTitle(script.title)
          ? { title: this.cleanTitle(script.title) }
          : {}),
        updatedAt: new Date(),
      })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  /**
   * The Brief: skills, reference videos, the person's own script, instructions and extra assets
   * (skills-references-review.md §3). Only the sent keys change; null clears one.
   */
  async setBrief(
    orgId: string,
    projectId: string,
    input: {
      skillIds?: string[] | null;
      referenceIds?: string[] | null;
      userScript?: string | null;
      instructions?: string | null;
      extraAssetKeys?: string[] | null;
      /** Notes of own files, by storage key ("" or null clears one). */
      extraAssetNotes?: Record<string, string | null> | null;
    },
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const settings = resolveSettings(orgSettings.videoStudio, project.settings);
    const saved = { ...((project.source ?? {}) as Record<string, unknown>) };
    for (const [k, v] of Object.entries(input ?? {})) {
      if (!['skillIds', 'referenceIds', 'userScript', 'instructions', 'extraAssetKeys'].includes(k)) continue;
      if (k === 'extraAssetKeys' && Array.isArray(v) && v.length > MAX_PROJECT_ASSETS)
        throw new BadRequestException('A video can have at most 40 of your own pictures and clips.');
      if (v === undefined) continue;
      if (v === null) delete saved[k];
      else saved[k] = v;
    }
    // The person's own skill pick, even "no skill": the org's last skill is no longer used here.
    if (input && 'skillIds' in input && input.skillIds !== undefined) saved.skillsChosen = true;
    for (const key of (Array.isArray(saved.extraAssetKeys) ? saved.extraAssetKeys : []) as unknown[]) {
      if (!this.ownsKey(orgId, key))
        throw new BadRequestException('An extra asset is not one of this organization\'s files.');
    }
    if (isPlainObject(input?.extraAssetNotes)) {
      const info = { ...(isPlainObject(saved.extraAssetInfo) ? saved.extraAssetInfo : {}) } as Record<string, any>;
      for (const [key, note] of Object.entries(input.extraAssetNotes)) {
        if (!isPlainObject(info[key])) continue;
        info[key] = { ...info[key], note: cleanAssetNote(note) };
      }
      saved.extraAssetInfo = info;
    }
    const source = this.cleanSource(saved, settings);
    const keep = (project.source ?? {}) as StudioScriptSource;
    if (keep.daily) source.daily = keep.daily;
    if (keep.subject) source.subject = keep.subject;
    // Files taken out of the brief leave the scenes too.
    const kept = new Set(source.extraAssetKeys ?? []);
    const script = project.script as StudioScript | null;
    const pruned =
      script?.brollSlots?.some((sl) => sl.assetKey && !kept.has(sl.assetKey))
        ? { ...script, brollSlots: script.brollSlots.filter((sl) => !sl.assetKey || kept.has(sl.assetKey)) }
        : null;
    const [row] = await this.db
      .update(studioProjects)
      .set({ source, ...(pruned ? { script: pruned } : {}), updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    // A new skill pick reaches the AI's "Full edit" scenes too (they are written again with it).
    const skillsBefore = ((keep.skillIds ?? []) as unknown[]).map(String).sort().join(',');
    const skillsNow = (source.skillIds ?? []).map(String).sort().join(',');
    // A reference video ("edit it like this one") reaches them too, once it is analysed.
    const refsBefore = ((keep.referenceIds ?? []) as unknown[]).map(String).sort().join(',');
    const refsNow = (source.referenceIds ?? []).map(String).sort().join(',');
    // A newly picked skill with "Auto edit settings" sets the edit level, quality, scenes, AI clips,
    // captions, music and end card of an uploaded / recorded video (Perfect Edit: full edit).
    const withSkill = skillsBefore !== skillsNow ? await this.applySkillAutoEdit(orgId, row) : row;
    const fresh =
      input && ('skillIds' in input || 'referenceIds' in input)
        ? await this.refreshAutoScenes(orgId, withSkill, skillsBefore !== skillsNow || refsBefore !== refsNow)
        : withSkill;
    this.emit(orgId, fresh);
    return this.projectView(fresh);
  }

  // ================================================================ own pictures / clips

  /**
   * Adds one of the person's own pictures or clips to a video's brief (a file, or a public https
   * link). Stored privately under the project; the AI puts it on the line it explains when the
   * script is written (or with placeProjectAssets).
   */
  async addProjectAsset(
    orgId: string,
    projectId: string,
    input: { file?: Buffer | null; url?: string | null; fileName?: string | null; note?: string | null },
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const assets = this.requireAssets();
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const current = ((project.source ?? {}) as StudioScriptSource).extraAssetKeys ?? [];
    if (current.length >= MAX_PROJECT_ASSETS)
      throw new BadRequestException('A video can have at most 40 of your own pictures and clips. Remove one first.');
    let buf = Buffer.isBuffer(input?.file) ? input.file : null;
    let fileName = input?.fileName ?? null;
    if (!buf?.length) {
      if (!input?.url) throw new BadRequestException('Send the picture or video file, or a public https link to it.');
      const got = await assets.download(input.url);
      buf = got.buf;
      fileName ??= got.fileName;
    }
    const prepared = await assets.prepare(buf, fileName);
    const key = assetStorageKey(orgId, projectId, assets.newId(), prepared.ext);
    await assets.store(key, buf, prepared.mime);
    // Re-read: another add may have finished meanwhile.
    const fresh = await this.project(orgId, projectId);
    const saved = { ...((fresh.source ?? {}) as Record<string, unknown>) };
    const keys = [...((saved.extraAssetKeys as string[] | undefined) ?? []), key];
    if (keys.length > MAX_PROJECT_ASSETS) {
      await assets.removeFile(key);
      throw new BadRequestException('A video can have at most 40 of your own pictures and clips. Remove one first.');
    }
    saved.extraAssetKeys = keys;
    saved.extraAssetInfo = {
      ...(isPlainObject(saved.extraAssetInfo) ? saved.extraAssetInfo : {}),
      [key]: { ...prepared.info, note: cleanAssetNote(input?.note) },
    };
    const settings = resolveSettings(orgSettings.videoStudio, fresh.settings);
    const source = this.cleanSource(saved, settings);
    const keep = (fresh.source ?? {}) as StudioScriptSource;
    if (keep.daily) source.daily = keep.daily;
    if (keep.subject) source.subject = keep.subject;
    const [row] = await this.db
      .update(studioProjects)
      .set({ source, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return { key, ...source.extraAssetInfo?.[key], url: await this.link(key).catch(() => null) };
  }

  /**
   * Adds marketing-library items and product photos (this organization's own) to the video as
   * own files, read straight from storage. Each one is added on its own: one that fails is
   * reported, the rest still go in.
   */
  async addProjectAssetsFromLibrary(
    orgId: string,
    projectId: string,
    input: { materialIds?: string[] | null; productMediaIds?: string[] | null; productIds?: string[] | null },
  ) {
    await this.assertEnabled(orgId);
    const uuid = /^[0-9a-f-]{36}$/i;
    const materialIds = [...new Set((input.materialIds ?? []).filter((x) => uuid.test(x)))].slice(0, MAX_PROJECT_ASSETS);
    const mediaIds = [...new Set((input.productMediaIds ?? []).filter((x) => uuid.test(x)))].slice(0, MAX_PROJECT_ASSETS);
    const productIds = [...new Set((input.productIds ?? []).filter((x) => uuid.test(x)))].slice(0, MAX_PROJECT_ASSETS);
    // A picked product brings its main photo (the first one by position).
    if (productIds.length) {
      const rows = await this.db
        .select({ id: productMedia.id, productId: productMedia.productId, mime: productMedia.mimeType })
        .from(productMedia)
        .where(and(eq(productMedia.organizationId, orgId), inArray(productMedia.productId, productIds)))
        .orderBy(productMedia.position, productMedia.createdAt);
      const seen = new Set<string>();
      for (const r of rows) {
        if (seen.has(r.productId) || (r.mime && !/^image\//i.test(r.mime))) continue;
        seen.add(r.productId);
        if (!mediaIds.includes(r.id)) mediaIds.push(r.id);
      }
    }
    if (!materialIds.length && !mediaIds.length) throw new BadRequestException('Pick at least one photo or video.');
    const items: Array<{ id: string; key: string | null; url: string; fileName: string | null; note: string | null }> = [];
    if (materialIds.length) {
      const rows = await this.db
        .select({
          id: marketingMaterials.id,
          key: marketingMaterials.storageKey,
          url: marketingMaterials.url,
          fileName: marketingMaterials.fileName,
          name: marketingMaterials.name,
          description: marketingMaterials.description,
        })
        .from(marketingMaterials)
        .where(and(eq(marketingMaterials.organizationId, orgId), inArray(marketingMaterials.id, materialIds)));
      for (const r of rows) {
        items.push({ id: r.id, key: r.key, url: r.url, fileName: r.fileName, note: [r.name, r.description].filter(Boolean).join(': ') || null });
      }
    }
    if (mediaIds.length) {
      const rows = await this.db
        .select({
          id: productMedia.id,
          key: productMedia.key,
          url: productMedia.url,
          fileName: productMedia.fileName,
          product: products.name,
          caption: productMedia.caption,
        })
        .from(productMedia)
        .innerJoin(products, eq(products.id, productMedia.productId))
        .where(and(eq(productMedia.organizationId, orgId), inArray(productMedia.id, mediaIds)));
      for (const r of rows) {
        items.push({ id: r.id, key: r.key, url: String(r.url ?? ''), fileName: r.fileName, note: [r.product, r.caption].filter(Boolean).join(': ') || null });
      }
    }
    const added: Array<{ id: string; key: string }> = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const it of items) {
      try {
        let file: Buffer | null = null;
        if (it.key) {
          const obj = await this.storage.readObject(it.key).catch(() => null);
          file = obj?.buffer ?? (obj?.path ? await readFile(obj.path) : null);
        }
        const fileName = it.fileName ?? (it.key ? it.key.split('/').pop() ?? null : null);
        const res = file?.length
          ? await this.addProjectAsset(orgId, projectId, { file, fileName, note: it.note?.slice(0, 300) ?? null })
          : await this.addProjectAsset(orgId, projectId, { url: it.url, note: it.note?.slice(0, 300) ?? null });
        added.push({ id: it.id, key: res.key });
      } catch (err) {
        failed.push({ id: it.id, error: (err as Error).message });
      }
    }
    return { added, failed };
  }

  /**
   * A 30-minute link that takes one raw file PUT (curl --data-binary) and adds it to the video
   * like addProjectAsset. For AIs (MCP): a picture as base64 in a tool call is too long.
   */
  async createProjectAssetUploadLink(
    orgId: string,
    userId: string | null,
    projectId: string,
    input: { fileName?: string | null; note?: string | null },
  ) {
    await this.assertEnabled(orgId);
    this.requireAssets();
    const project = await this.project(orgId, projectId);
    const current = ((project.source ?? {}) as StudioScriptSource).extraAssetKeys ?? [];
    if (current.length >= MAX_PROJECT_ASSETS)
      throw new BadRequestException('A video can have at most 40 of your own pictures and clips. Remove one first.');
    const fileName = (input.fileName ?? '').replace(/[^\w. -]+/g, '_').slice(0, 120) || null;
    const ticket: StudioAssetUploadTicket = {
      org: orgId,
      pid: projectId,
      uid: userId,
      fileName,
      note: cleanAssetNote(input.note) ?? null,
      exp: Date.now() + STUDIO_ASSET_LINK_TTL_MS,
    };
    const uploadUrl = `${studioApiBase()}/video-studio/asset-upload?token=${encodeURIComponent(signStudioAssetTicket(ticket))}`;
    const file = fileName ?? 'picture.png';
    return {
      uploadUrl,
      method: 'PUT',
      contentType: 'application/octet-stream',
      expiresAt: new Date(ticket.exp).toISOString(),
      curl: `curl -fS -X PUT -H 'Content-Type: application/octet-stream' --data-binary @'${file.replace(/'/g, '')}' '${uploadUrl}'`,
    };
  }

  /** The PUT side of createProjectAssetUploadLink: the signed token is the auth. */
  async addProjectAssetFromLink(token: string, file: Buffer) {
    const t = verifyStudioAssetTicket(token);
    return this.addProjectAsset(t.org, t.pid, { file, fileName: t.fileName, note: t.note });
  }

  /** The video's own pictures / clips with short-lived links, and the scenes each one is on. */
  async listProjectAssets(orgId: string, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const source = (project.source ?? {}) as StudioScriptSource;
    const slots = ((project.script as StudioScript | null)?.brollSlots ?? []).filter((s) => s.assetKey);
    const assets = [];
    for (const key of source.extraAssetKeys ?? []) {
      assets.push({
        key,
        ...(source.extraAssetInfo?.[key] ?? { kind: /\.(mp4|mov|webm)$/i.test(key) ? 'video' : 'image' }),
        url: await this.link(key).catch(() => null),
        scenes: slots
          .filter((s) => s.assetKey === key)
          .map((s) => ({ slotId: s.id, lineId: s.lineId, focus: s.focus ?? null, pointer: s.pointer ?? null })),
      });
    }
    return { assets, max: MAX_PROJECT_ASSETS };
  }

  /** Takes one own file out of the video (brief and scenes); its stored copy is deleted. */
  async removeProjectAsset(orgId: string, projectId: string, key: string) {
    const project = await this.project(orgId, projectId);
    const keys = ((project.source ?? {}) as StudioScriptSource).extraAssetKeys ?? [];
    if (!keys.includes(key)) throw new NotFoundException('That file is not in this video.');
    let view = await this.setBrief(orgId, projectId, { extraAssetKeys: keys.filter((k) => k !== key) });
    // The edit must not keep showing a file that is gone: a render of it would fail.
    const timeline = project.timeline as { broll?: Array<{ mediaKey?: string | null }> } | null;
    if (timeline?.broll?.some((b) => b.mediaKey === key)) {
      const [row] = await this.db
        .update(studioProjects)
        .set({
          timeline: { ...timeline, broll: timeline.broll.filter((b) => b.mediaKey !== key) } as typeof project.timeline,
          updatedAt: new Date(),
        })
        .where(this.projectWhere(orgId, projectId))
        .returning();
      if (row) {
        this.emit(orgId, row);
        view = this.projectView(row);
      }
    }
    if (key.startsWith(`studio/${orgId}/assets/${projectId}/`)) await this.ownAssets?.removeFile(key);
    return view;
  }

  /**
   * Puts the own files on the script again (after the script or the files changed) without
   * writing a new script. Claude sees the pictures; small AI cost.
   */
  async placeProjectAssets(orgId: string, projectId: string) {
    await this.assertEnabled(orgId);
    const assets = this.requireAssets();
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const script = project.script as StudioScript | null;
    if (!script?.lines?.length) throw new BadRequestException('Write the script first.');
    const source = (project.source ?? {}) as StudioScriptSource;
    if (!source.extraAssetKeys?.length) throw new BadRequestException('Add your pictures or clips first.');
    let placed = await assets.place(orgId, script, source);
    if (projectPipeline(project).build.scenes === 'upload')
      placed = onlyOwnScenes(placed, source.extraAssetInfo ?? {});
    const [row] = await this.db
      .update(studioProjects)
      .set({ script: placed, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  private requireAssets(): StudioAssetsService {
    if (!this.ownAssets) throw new BadRequestException('Own pictures are not available on this server.');
    return this.ownAssets;
  }

  /** Rewrites one line with the AI and saves it into the script. Returns the new line. */
  async rewriteLine(
    orgId: string,
    projectId: string,
    lineId: string,
    instruction: string,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const script = project.script as StudioScript | null;
    if (!script?.lines?.length) {
      throw new BadRequestException('This video has no script yet');
    }
    const line = await this.scripts.rewriteLine(
      orgId,
      script,
      lineId,
      instruction,
    );
    const next: StudioScript = {
      ...script,
      lines: script.lines.map((l) =>
        l.id === lineId ? { ...l, ...line, id: l.id } : l,
      ),
      editedByUser: true,
    };
    next.estSeconds =
      Math.round(
        next.lines.reduce((sum, l) => sum + (l.estSeconds || 0), 0) * 10,
      ) / 10;
    await this.db
      .update(studioProjects)
      .set({ script: next, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId));
    return next.lines.find((l) => l.id === lineId) ?? line;
  }

  async approveScript(orgId: string, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const problems = validateScript(project.script as StudioScript | null);
    if (problems.length) {
      throw new BadRequestException({ message: problems[0], errors: problems });
    }
    if (project.status !== 'draft') return this.projectView(project);
    // The language the script is really in (a Hinglish script in a project left on English):
    // the takes are heard, captioned and voiced in it.
    const follow = languageForScript(project.language, project.script as StudioScript | null);
    void this.studioEvents?.track({ organizationId: orgId, userId: null, projectId, event: 'script_done' });
    const [row] = await this.db
      .update(studioProjects)
      .set({
        status: 'ready_to_record',
        error: null,
        ...(follow ? { language: follow, script: { ...(project.script as StudioScript), language: follow } } : {}),
        updatedAt: new Date(),
      })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  // ================================================================ watermark

  /**
   * Removes the "Made by ventaiq.ai" mark from this video: the price shows first (confirmCostUsd
   * must cover it, else the confirm error carries the price), then it is charged and the final
   * video is made again without the mark. A failed render gives the credits back.
   */
  async removeWatermark(orgId: string, actor: StudioActor, projectId: string, confirmCostUsd?: unknown, idempotencyKey?: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    if (!project.timeline) throw new BadRequestException('This video has no timeline yet. Run the AI edit first.');
    if (watermarkRemoved(project.settings)) return this.render(orgId, actor, projectId, 'final', idempotencyKey);
    // An AI video shows the label in the mark's place: nothing to remove, so nothing is charged.
    if (labelReplacesMark(project)) return this.render(orgId, actor, projectId, 'final', idempotencyKey);
    const usd = studioWatermarkRemoveUsd();
    if (!costConfirmed(confirmCostUsd, usd)) throw new StudioBrollCostConfirmError(usd);
    return this.render(orgId, actor, projectId, 'final', idempotencyKey, {
      usd,
      operation: STUDIO_OPS.watermark,
      onCharged: async () => {
        const fresh = await this.project(orgId, projectId);
        await this.setState(orgId, projectId, {
          settings: { ...((fresh.settings ?? {}) as Record<string, unknown>), watermarkRemoved: true },
        });
      },
    });
  }

  // ================================================================ a video I already have

  /** A camera video with an uploaded take (or, when allowed, an avatar video with its clip). */
  /**
   * A video made from the person's own takes (camera / upload) or, with allowAvatar, an avatar
   * clip. `avatarClipLater`: an avatar video may go on while its clip is still being made (the
   * edit level only needs the script; the AI edit itself still waits for the clip).
   */
  private async ownVideoProject(orgId: string, projectId: string, allowAvatar = false, avatarClipLater = false) {
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const presenter = projectPipeline(project).build.presenter;
    const avatar = allowAvatar && presenter === 'avatar';
    if (presenter !== 'camera' && !avatar) {
      throw new BadRequestException('This works only for a video you recorded or uploaded.');
    }
    const takes = (await this.takesOf(projectId)).filter(
      (t) =>
        // A camera take whose words could not be heard last time is tried again ("Listen to
        // the video again"), so it counts here too (see takeCanRetry).
        ((STUDIO_USABLE_TAKE_STATUSES.includes(t.status) && t.storageKey) || (!avatar && takeCanRetry(t))) &&
        (avatar ? t.device === 'avatar' : t.device !== 'avatar' && t.device !== 'tts'),
    );
    if (!takes.length && !(avatar && avatarClipLater)) {
      throw new BadRequestException(avatar ? 'Make the avatar clip first.' : 'Upload your video first.');
    }
    return project;
  }

  /**
   * "A video I already have": hear the uploaded video and write the script from what was said
   * (the words become the captions). Only the reading and hearing run; nothing is charged as an
   * edit. The person checks the words, then picks how much to edit.
   */
  async listen(orgId: string, actor: StudioActor, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.ownVideoProject(orgId, projectId);
    const row = await this.claim(orgId, projectId, 'processing', 'proxy');
    const data: StudioProcessJobData = { projectId, orgId, fromStep: 'proxy', listenOnly: true };
    const jobId = `studio-listen-${projectId}-${Date.now()}`;
    await this.enqueueOrRevert(STUDIO_JOBS.process, data, jobId, project);
    this.logger.log(`Studio listen queued for project ${projectId} by ${actor?.userId ?? 'unknown'}`);
    const queue = await this.queueState(orgId, projectId);
    this.emit(orgId, row, { queue });
    return { ...this.projectView(row), queue };
  }

  /**
   * "A video I already have": how much the AI edits it (keep / clean / full, see
   * studio-edit-level.util.ts). Full asks the AI for scenes over some of the spoken lines.
   */
  async setEditLevel(orgId: string, projectId: string, level: unknown) {
    await this.assertEnabled(orgId);
    if (!isStudioEditLevel(level)) {
      throw new BadRequestException('level must be keep, clean or full.');
    }
    // A video nobody picked a skill for writes its scenes with the org's last used skill.
    const project = await this.applyDefaultSkill(orgId, await this.ownVideoProject(orgId, projectId, true, true));
    const script = project.script as StudioScript | null;
    if (!script?.lines?.length) {
      throw new BadRequestException('The words of the video are not ready yet. Wait for them, then pick the edit.');
    }
    const avatar = projectPipeline(project).build.presenter === 'avatar';
    const { mode, settings } = avatar
      ? { mode: project.mode as StudioProjectMode, settings: editLevelAvatarSettings(project.settings, level) }
      : editLevelProject(project.settings, level);
    let nextScript: StudioScript = script;
    if (level === 'full') {
      if (!script.brollSlots?.length) {
        // The picked skill steers which lines get scenes and what they show, and the AI of the
        // edit quality writes them; a later quality or skill pick writes them again.
        nextScript = await this.writeAutoScenes(orgId, project, script, settings);
      }
    } else if (script.brollSlots?.length) {
      // Keep and clean show no AI scenes.
      nextScript = { ...script, brollSlots: [] };
    }
    // An edit already made at another level (e.g. "Edit my video" keeps everything and only adds
    // captions) is dropped, so the next AI edit builds the level picked now instead of reusing it.
    const before = editLevelOf(project.settings) ?? (isKeepEdit(project) ? 'keep' : null);
    const rebuild = !!project.timeline && before !== level;
    const [row] = await this.db
      .update(studioProjects)
      .set({ mode, settings, script: nextScript, ...(rebuild ? { timeline: null } : {}), updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  /**
   * Edit quality: High quality / Medium quality / Fast & low cost (quality/studio-edit-quality.util.ts).
   * The models behind each are set by a Super Admin; the person only picks the quality. It also
   * sets the AI video engine of the scenes, so the cost estimate follows the pick.
   */
  async setEditQuality(orgId: string, projectId: string, quality: unknown) {
    await this.assertEnabled(orgId);
    if (!isStudioEditQuality(quality)) {
      throw new BadRequestException('quality must be high, medium or fast.');
    }
    if (!this.editQuality) throw new BadRequestException('Edit quality is not available.');
    const tier = (await this.editQuality.config()).tiers.find((t) => t.id === quality && t.enabled);
    if (!tier) throw new BadRequestException('This quality is not available now. Pick another one.');
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const changed = editQualityOf(project.settings) !== tier.id;
    const [row] = await this.db
      .update(studioProjects)
      .set({ settings: editQualitySettings(project.settings, tier), updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    // The AI's scenes follow the quality: High writes them again with its own AI.
    const fresh = await this.refreshAutoScenes(orgId, row, changed);
    this.emit(orgId, fresh);
    return this.projectView(fresh);
  }

  /**
   * Writes the "Full edit" scenes with the AI of the project's edit quality and its picked skill
   * (studio-auto-scenes.util.ts), and notes what they were written with.
   */
  private async writeAutoScenes(
    orgId: string,
    project: StudioProjectRow,
    script: StudioScript,
    settings: unknown,
  ): Promise<StudioScript> {
    const source = (project.source ?? {}) as StudioScriptSource;
    const guide = await this.guidance?.forPicks(orgId, source).catch(() => null);
    const rules = guide?.active ? [...guide.scriptRules, ...guide.sceneRules] : [];
    const quality = this.editQuality
      ? effectiveEditQuality(await this.editQuality.config(), settings).id
      : null;
    const { slots, cards, keywords, notes } = await this.inQuality(settings, () =>
      this.scripts.scenesForSpokenScript(orgId, { ...script, brollSlots: [] }, source.productIds ?? [], rules),
    );
    let next: StudioScript = { ...script, brollSlots: slots, titleCards: cards, emphasisWords: keywords, stickyNotes: notes };
    // The person's own pictures / clips stay on the lines they explain (Claude places them again).
    next = await this.withOwnFilesPlaced(orgId, project, next);
    return {
      ...next,
      autoScenes: {
        quality,
        skillIds: (source.skillIds ?? []).map(String),
        slotsKey: scenesKey(next.brollSlots),
        instructions: (source.instructions ?? "").trim() || null,
        referenceIds: await this.readyReferenceIds(orgId, source),
      },
    };
  }

  /**
   * The script with every own picture / clip of the video (source.extraAssetKeys) on a line:
   * Claude looks at each file and picks the line it explains (StudioAssetsService.place). Owner
   * 2026-11-19: "photos / clips I upload should be used where the script talks about them". A
   * video whose scenes are "upload" keeps only own files. A failure keeps the script as it was.
   */
  private async withOwnFilesPlaced(orgId: string, project: StudioProjectRow, script: StudioScript): Promise<StudioScript> {
    const source = (project.source ?? {}) as StudioScriptSource;
    if (!this.ownAssets || !source.extraAssetKeys?.length || !script.lines?.length) return script;
    try {
      let placed = await this.ownAssets.place(orgId, script, source);
      if (projectPipeline(project).build.scenes === 'upload') placed = onlyOwnScenes(placed, source.extraAssetInfo ?? {});
      return placed;
    } catch (err) {
      this.logger.warn(`Studio own files not placed for project ${project.id}: ${(err as Error)?.message || err}`);
      return script;
    }
  }

  /**
   * Right before the AI edit: own pictures / clips added after the scenes were written (the phone's
   * "Your photos & clips" step) are placed on the script now, so the edit uses them. Not for the
   * Captions-only / Clean levels, which show no scenes.
   */
  private async placeMissingOwnFiles(orgId: string, row: StudioProjectRow): Promise<StudioProjectRow> {
    const script = row.script as StudioScript | null;
    const source = (row.source ?? {}) as StudioScriptSource;
    const level = editLevelOf(row.settings);
    if (!script?.lines?.length || !source.extraAssetKeys?.length || level === 'keep' || level === 'clean') return row;
    const onScenes = new Set((script.brollSlots ?? []).map((s) => s.assetKey).filter(Boolean));
    if (source.extraAssetKeys.every((k) => onScenes.has(k))) return row;
    let placed = await this.withOwnFilesPlaced(orgId, row, script);
    if (placed === script) return row;
    // Still the AI's scenes (now with the person's files): a later quality / skill pick may redo them.
    if (placed.autoScenes) placed = { ...placed, autoScenes: { ...placed.autoScenes, slotsKey: scenesKey(placed.brollSlots) } };
    const [saved] = await this.db
      .update(studioProjects)
      .set({ script: placed, updatedAt: new Date() })
      .where(this.projectWhere(orgId, row.id))
      .returning();
    this.logger.log(`Studio own files placed before the AI edit for project ${row.id}: ${source.extraAssetKeys.length} file(s)`);
    return saved ?? row;
  }

  /** The project's reference videos that are analysed (the ones the scenes can follow), sorted. */
  private async readyReferenceIds(orgId: string, source: StudioScriptSource): Promise<string[]> {
    const ids = (source.referenceIds ?? []).map(String);
    if (!ids.length || !this.guidance) return [];
    const ready = await this.guidance.references(orgId, ids).catch(() => [] as Array<{ id: string }>);
    return ready.map((r) => String(r.id)).sort();
  }

  /**
   * The skills of this person's most recently changed video in the org that has one (still
   * existing), or [].
   * New videos, and videos where nobody picked a skill, start with it (owner 2026-11-19: "the
   * skill was not used" — it had to be picked again on every video).
   */
  async lastUsedSkillIds(
    orgId: string,
    userId: string | null | undefined,
    exceptProjectId: string | null,
  ): Promise<string[]> {
    // The person's own last skill first (a teammate's pick does not override theirs). Someone who
    // never picked one starts with the organization's last used skill: skills belong to the whole
    // organization (owner report 2026-11-20), but not a starter a teammate only tried.
    if (!userId) return [];
    const lastWith = async (mine: boolean) => {
      const [last] = await this.db
        .select({ source: studioProjects.source })
        .from(studioProjects)
        .where(
          and(
            eq(studioProjects.organizationId, orgId),
            ...(mine ? [eq(studioProjects.createdBy, userId)] : []),
            isNull(studioProjects.deletedAt),
            sql`jsonb_typeof(${studioProjects.source}->'skillIds') = 'array'`,
            sql`jsonb_array_length(${studioProjects.source}->'skillIds') > 0`,
            ...(exceptProjectId ? [sql`${studioProjects.id} <> ${exceptProjectId}`] : []),
          ),
        )
        .orderBy(desc(studioProjects.updatedAt))
        .limit(1);
      const raw = ((last?.source ?? {}) as StudioScriptSource).skillIds;
      return Array.isArray(raw) ? raw.map(String) : [];
    };
    // A ready-made starter is not carried over (only the default recipe is): a new video follows
    // the default recipe or the organisation's own skills.
    const carried = (x: string[]) => x.filter((id) => !id.startsWith('starter:') || id === EXPLAINER_SKILL_ID);
    let ids = carried(await lastWith(true));
    if (!ids.length) ids = (await lastWith(false)).filter((id) => !id.startsWith('starter:'));
    if (!ids.length) return [];
    const uuids = ids.filter((id) => isUuid(id));
    const live = uuids.length
      ? await this.db
          .select({ id: studioSkills.id })
          .from(studioSkills)
          .where(and(eq(studioSkills.organizationId, orgId), isNull(studioSkills.deletedAt), inArray(studioSkills.id, uuids)))
      : [];
    const ok = new Set(live.map((r) => String(r.id)));
    return ids.filter((id) => id.startsWith('starter:') || ok.has(id));
  }

  /** A video with no skill picked gets its creator's last used skill (saved on it). */
  private async applyDefaultSkill(orgId: string, row: StudioProjectRow): Promise<StudioProjectRow> {
    const source = (row.source ?? {}) as StudioScriptSource;
    if (source.skillIds?.length || source.skillsChosen) return row;
    const last = await this.lastUsedSkillIds(orgId, row.createdBy, row.id).catch(() => [] as string[]);
    if (!last.length) return row;
    const [saved] = await this.db
      .update(studioProjects)
      .set({ source: { ...source, skillIds: last }, updatedAt: new Date() })
      .where(this.projectWhere(orgId, row.id))
      .returning();
    return saved ?? row;
  }

  /**
   * After a quality or skill pick: a "Full edit" video whose scenes the AI wrote (and the person
   * left as they are) gets them written again when the quality or the skill is now different.
   * Videos from before autoScenes was saved are written again only when this pick changed
   * something (`changed`). A failure keeps the old scenes.
   */
  /**
   * The autoEdit block of the project's first picked skill that has one, or null. Only skills
   * with their own block count here: a skill without one leaves the person's settings alone.
   */
  async skillAutoEditOf(orgId: string, source: unknown): Promise<StudioSkillAutoEdit | null> {
    const ids = ((source ?? {}) as StudioScriptSource).skillIds ?? [];
    if (!ids.length || !this.guidance) return null;
    const skills = await this.guidance.skills(orgId, ids.map(String)).catch(() => []);
    return autoEditOfSkills(skills);
  }

  /**
   * Applies an autoEdit block to a camera video (recorded or uploaded): edit level, edit quality,
   * scenes, AI clips, captions, music, sound effects and end card. A video whose presenter is not
   * the person on camera (faceless, avatar) is left alone. Never throws: a failure keeps the row.
   */
  async applyAutoEdit(orgId: string, row: StudioProjectRow, auto: StudioSkillAutoEdit): Promise<StudioProjectRow> {
    try {
      if (projectPipeline(row).build.presenter !== 'camera') return row;
      let settings: unknown = row.settings;
      if (this.editQuality) {
        const tier = (await this.editQuality.config()).tiers.find((t) => t.id === auto.editQuality && t.enabled);
        if (tier) settings = editQualitySettings(settings, tier);
      }
      const next = autoEditCameraSettings(settings, auto);
      const script = row.script as StudioScript | null;
      // Keep and clean show no AI scenes; a level change drops an edit made at another level.
      const dropScenes = auto.editLevel !== 'full' && !!script?.brollSlots?.length;
      const before = editLevelOf(row.settings) ?? (isKeepEdit(row) ? 'keep' : null);
      const rebuild = !!row.timeline && before !== auto.editLevel;
      const [saved] = await this.db
        .update(studioProjects)
        .set({
          mode: next.mode,
          settings: next.settings,
          ...(dropScenes ? { script: { ...script!, brollSlots: [] } } : {}),
          ...(rebuild ? { timeline: null } : {}),
          updatedAt: new Date(),
        })
        .where(this.projectWhere(orgId, row.id))
        .returning();
      return saved ?? row;
    } catch (err) {
      this.logger.warn(`Studio auto edit settings not applied to project ${row.id}: ${(err as Error)?.message || err}`);
      return row;
    }
  }

  /** applyAutoEdit with the picked skill's block, when it has one. */
  private async applySkillAutoEdit(orgId: string, row: StudioProjectRow): Promise<StudioProjectRow> {
    const auto = await this.skillAutoEditOf(orgId, row.source);
    return auto ? this.applyAutoEdit(orgId, row, auto) : row;
  }

  private async refreshAutoScenes(
    orgId: string,
    row: StudioProjectRow,
    changed: boolean,
  ): Promise<StudioProjectRow> {
    const script = row.script as StudioScript | null;
    if (editLevelOf(row.settings) !== 'full' || !script?.lines?.length) return row;
    // A "Full edit" video with no scenes at all (its script was written again after the level was
    // picked): the AI writes them now, so the edit is not captions only.
    if (!script.brollSlots?.length) {
      try {
        const next = await this.writeAutoScenes(orgId, row, script, row.settings);
        const [saved] = await this.db
          .update(studioProjects)
          .set({ script: next, updatedAt: new Date() })
          .where(this.projectWhere(orgId, row.id))
          .returning();
        return saved ?? row;
      } catch (err) {
        this.logger.warn(`Studio scenes for project ${row.id} not written: ${(err as Error)?.message || err}`);
        return row;
      }
    }
    const source = (row.source ?? {}) as StudioScriptSource;
    const quality = this.editQuality
      ? effectiveEditQuality(await this.editQuality.config(), row.settings).id
      : null;
    // Scenes from before autoScenes was saved (and with no own files in them) were written by the
    // org's normal model with no skill: the same as Medium quality and no skill.
    // (Own files on them are placed again after the AI writes the scenes: withOwnFilesPlaced.)
    const auto =
      script.autoScenes ?? { quality: 'medium', skillIds: [] as string[], slotsKey: scenesKey(script.brollSlots) };
    // AI scenes written before title cards existed are written again once, so they get cards too
    // (owner 2026-11-19: edits had captions only, no cards or their sound effects).
    const stale =
      !!auto &&
      ((changed && !script.autoScenes) ||
        ((script.titleCards === undefined || script.stickyNotes === undefined) &&
          auto.slotsKey === scenesKey(script.brollSlots)) ||
        autoScenesStale({ ...script, autoScenes: auto }, {
          quality,
          skillIds: (source.skillIds ?? []).map(String),
          instructions: source.instructions ?? null,
          referenceIds: await this.readyReferenceIds(orgId, source),
        }));
    if (!stale) return row;
    try {
      const next = await this.writeAutoScenes(orgId, row, script, row.settings);
      const [saved] = await this.db
        .update(studioProjects)
        .set({ script: next, updatedAt: new Date() })
        .where(this.projectWhere(orgId, row.id))
        .returning();
      this.logger.log(
        `Studio scenes written again for project ${row.id} (quality ${quality ?? 'none'}, ${source.skillIds?.length ?? 0} skill): ${next.brollSlots.length} scenes`,
      );
      return saved ?? row;
    } catch (err) {
      this.logger.warn(`Studio scenes for project ${row.id} not written again: ${(err as Error)?.message || err}`);
      return row;
    }
  }

  /** The qualities a person can pick (no model names) and the one picked first. */
  async editQualities(orgId: string) {
    await this.assertEnabled(orgId);
    if (!this.editQuality) return { defaultQuality: 'medium', qualities: [] };
    return this.editQuality.publicView();
  }

  /** Runs `fn` with the AI models of the project's edit quality. */
  inQuality<T>(projectSettings: unknown, fn: () => Promise<T>): Promise<T> {
    return this.editQuality ? this.editQuality.inQuality(projectSettings, fn) : fn();
  }

  // ================================================================ takes

  /** Opens a take upload (the bytes go through StudioUploadController). */
  async startTake(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    input: StudioStartTakeInput,
  ) {
    const started = await this.uploads.startTake(
      orgId,
      actor?.userId ?? null,
      projectId,
      input,
    );
    return { ...started, take: this.takeView(started.take) };
  }

  /**
   * "Keep anyway" on a take warning (sideways video, quiet sound): the card stops showing and
   * the take is used as it is.
   */
  async keepTake(orgId: string, takeId: string, what: unknown) {
    await this.assertEnabled(orgId);
    if (what !== 'landscape' && what !== 'low_audio') {
      throw new BadRequestException('Say what to keep: landscape or low_audio');
    }
    const take = await this.take(orgId, takeId);
    const checks = (take.checks ?? {}) as Record<string, unknown>;
    const keep = [...new Set<StudioTakeKeep>([...takeKeeps(checks), what])];
    const [row] = await this.db
      .update(studioTakes)
      .set({ checks: { ...checks, keep } as never, updatedAt: new Date() })
      .where(and(eq(studioTakes.id, takeId), eq(studioTakes.organizationId, orgId)))
      .returning();
    const project = await this.project(orgId, take.projectId);
    this.emit(orgId, project);
    return this.takeView(row ?? take);
  }

  async deleteTake(orgId: string, takeId: string) {
    await this.assertEnabled(orgId);
    const take = await this.take(orgId, takeId);
    const project = await this.project(orgId, take.projectId);
    this.assertNotBusy(project);
    const keys = [take.storageKey, take.proxyKey].filter(
      (k): k is string => !!k,
    );
    const timeline = project.timeline as TimelineV1 | null;
    if (timeline?.aroll?.some((c) => keys.includes(c.takeKey))) {
      throw new BadRequestException(
        'This take is used in the edit. Run the AI edit again without it, or remove its clips from the timeline first.',
      );
    }
    await this.uploads.abortForTake(orgId, takeId).catch((err) => {
      this.logger.warn(
        `Open upload of take ${takeId} not stopped: ${(err as Error).message}`,
      );
    });
    await this.db
      .delete(studioTakes)
      .where(
        and(eq(studioTakes.id, takeId), eq(studioTakes.organizationId, orgId)),
      );
    for (const key of keys) {
      if (!isStudioKeyOfOrg(key, orgId)) continue;
      await this.storage.delete(key).catch((err) => {
        this.logger.warn(
          `Take file ${key} not deleted: ${(err as Error).message}`,
        );
      });
    }
    const left = await this.takesOf(project.id);
    const usable = left.some((t) =>
      STUDIO_USABLE_TAKE_STATUSES.includes(t.status),
    );
    if (!usable && project.status === 'recorded') {
      const [row] = await this.db
        .update(studioProjects)
        .set({ status: 'ready_to_record', updatedAt: new Date() })
        .where(this.projectWhere(orgId, project.id))
        .returning();
      this.emit(orgId, row);
    }
    return { deleted: true, id: takeId };
  }

  // ================================================================ AI edit

  async estimate(orgId: string, projectId: string) {
    const orgSettings = await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const takes = await this.takesOf(projectId);
    const { build, pipeline } = projectPipeline(project);
    const ttsNeeded =
      pipeline === 'faceless' &&
      !silentNarration(build) &&
      !this.narrationFresh(project, takes, project.voice as StudioProjectVoice);
    return this.fullEstimate(orgId, project, orgSettings, ttsNeeded);
  }

  /** B-roll estimate plus, when a new narration will be made, its TTS cost. */
  private async fullEstimate(
    orgId: string,
    project: StudioProjectRow,
    orgSettings: Record<string, unknown>,
    ttsNeeded: boolean,
    voice?: StudioProjectVoice | null,
  ): Promise<StudioCostEstimate> {
    if (isKeepEdit(project)) return keepEditEstimate();
    const base = await this.broll.estimate(orgId, project.id);
    const { build, pipeline } = projectPipeline(project);
    if (pipeline !== 'faceless') {
      return addTtsCost(base, { usd: 0, chars: 0 });
    }
    if (silentNarration(build)) {
      return addTtsCost(base, {
        usd: 0,
        chars: 0,
        note:
          build.voice === 'music'
            ? 'No voice: the video plays music under the scenes.'
            : build.voice === 'veo_audio'
              ? 'No voice: the AI clips play their own sound.'
              : 'No voice: the scenes play without sound.',
      });
    }
    if (!ttsNeeded) {
      return addTtsCost(base, {
        usd: 0,
        chars: 0,
        note: 'The narration is already made: it is used again.',
      });
    }
    const settings = resolveSettings(orgSettings.videoStudio, project.settings);
    const v = voice ?? (project.voice as StudioProjectVoice | null);
    const provider = v?.provider ?? settings.faceless.ttsProvider;
    const model = v?.model ?? settings.faceless.ttsModel;
    const chars = narrationText(project.script as StudioScript | null).length;
    const dryRun = studioAiDryRun();
    return addTtsCost(base, {
      usd: estimateTtsUsd(provider, model, chars),
      chars,
      dryRun,
      note: dryRun
        ? null
        : 'The narration price is an estimate (per 1,000 characters).',
    });
  }

  // ================================================================ voice (faceless / avatar)

  /** The voice a faceless or avatar video speaks with. */
  async setProjectVoice(
    orgId: string,
    projectId: string,
    input: ProjectVoiceInput,
    actor: StudioActor | null = null,
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    if (projectPipeline(project).build.presenter === 'camera') {
      throw new BadRequestException(
        'A voice is set only for videos that an AI voice reads.',
      );
    }
    const settings = resolveSettings(orgSettings.videoStudio, project.settings);
    const voice = await this.checkVoice(orgId, settings, input, actor);
    // The last narration stays on record; the next AI edit makes a new one when the voice changed.
    const old = (project.voice ?? {}) as Partial<StudioProjectVoice>;
    const next: StudioProjectVoice = {
      ...voice,
      narrationKey: old.narrationKey ?? null,
      narrationMs: old.narrationMs ?? null,
      words: old.words ?? [],
      costUsd: old.costUsd ?? 0,
      dryRun: old.dryRun ?? false,
      narrationHash: old.narrationHash ?? null,
      narratedAt: old.narratedAt ?? null,
    };
    const [row] = await this.db
      .update(studioProjects)
      .set({ voice: next, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  /**
   * The avatar an avatar video's presenter uses: a stock presenter (`stockId`) or a saved avatar of
   * the org (`avatarId`, any member's; it must be ready). null clears it (the member's default is
   * used). Nothing is made now; the Avatar step opens with this avatar.
   */
  async setProjectAvatar(
    orgId: string,
    projectId: string,
    input: unknown,
    _actor: StudioActor | null = null,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    if (projectPipeline(project).build.presenter !== 'avatar') {
      throw new BadRequestException(
        'An avatar is set only for videos an avatar presents.',
      );
    }
    const checked = cleanProjectAvatar(input);
    if (checked.error) throw new BadRequestException(checked.error);
    if (checked.value?.kind === 'saved') {
      await this.avatars.assertEnabled(orgId);
      const ready = await this.avatars.readyAvatar(orgId, checked.value.avatarId);
      if (!ready) {
        throw new BadRequestException(
          'This avatar is no longer available. Pick another avatar.',
        );
      }
    }
    const [row] = await this.db
      .update(studioProjects)
      .set({ avatar: checked.value, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    this.emit(orgId, row);
    return this.projectView(row);
  }

  /**
   * Checks a voice choice against the providers this org can use and its clones. A cloned voice
   * is found by its studio id or its provider voice id and must still be ready; any member of the
   * org may use it (the voice owner's consent covers the team's videos for the org).
   */
  private async checkVoice(
    orgId: string,
    settings: StudioResolvedSettings,
    input: ProjectVoiceInput,
    actor: StudioActor | null,
  ): Promise<StudioProjectVoice> {
    const providers = await this.tts.listAll(orgId);
    const known = await this.voices.cloneFor(
      orgId,
      input?.studioVoiceId,
      input?.voiceId,
    );
    if (known) {
      if (
        known.deletedAt ||
        known.status !== 'ready' ||
        !known.providerVoiceId
      ) {
        throw new BadRequestException(
          'This cloned voice is no longer available. Pick another voice.',
        );
      }
    } else if (
      input?.studioVoiceId !== undefined &&
      input?.studioVoiceId !== null
    ) {
      throw new BadRequestException(
        'This cloned voice is no longer available. Pick another voice.',
      );
    }
    const clone = known;
    // White label: a clone is the voice tier `own` (the engine stays in the voice id).
    const asTier =
      !!clone && clone.provider !== 'tier' && providers.some((p) => p.id === 'tier');
    const checked = normalizeProjectVoice(asTier ? { ...input, model: 'own' } : input, {
      providers,
      defaultProvider: settings.faceless.ttsProvider,
      defaultModel: settings.faceless.ttsModel,
      clone: clone
        ? asTier
          ? {
              id: clone.id,
              provider: 'tier',
              providerVoiceId: `${clone.provider}:${clone.providerVoiceId}`,
            }
          : {
              id: clone.id,
              provider: clone.provider as StudioProjectVoice['provider'],
              providerVoiceId: clone.providerVoiceId as string,
            }
        : null,
    });
    if (!checked.voice) {
      throw new BadRequestException({
        message: checked.errors[0],
        errors: checked.errors,
      });
    }
    return checked.voice;
  }

  /**
   * The voice the narration uses: the project's (when its clone is still ready), else the member's
   * ready clone when preferClonedVoice, else faceless.stockVoiceId, else the provider's first
   * stock voice. Throws a readable 400 when none can speak.
   */
  private async narrationVoice(
    orgId: string,
    project: StudioProjectRow,
    settings: StudioResolvedSettings,
    actor: StudioActor,
  ): Promise<StudioProjectVoice> {
    const saved = project.voice as StudioProjectVoice | null;
    const usable =
      !!saved?.voiceId &&
      !!saved?.provider &&
      !!saved?.model &&
      (!saved.studioVoiceId ||
        !!(await this.voices.readyVoice(orgId, saved.studioVoiceId)));
    let providerId = usable ? saved.provider : settings.faceless.ttsProvider;
    let provider = this.tts.get(providerId);
    if (!usable && !(await this.tts.available(provider, orgId)) && providerId !== 'gemini') {
      // The picked voice has no key: the Gemini voice (the org's Gemini key) reads it instead.
      const gemini = this.tts.get('gemini');
      if (await this.tts.available(gemini, orgId)) {
        providerId = 'gemini';
        provider = gemini;
      }
    }
    if (!(await this.tts.available(provider, orgId))) {
      throw new BadRequestException(
        providerId === 'mock'
          ? 'The test voice works in a dry run only. Pick the Gemini voice or ElevenLabs in the Studio settings.'
          : `Add a ${provider.label} API key in Settings → AI to make the narration.`,
      );
    }
    if (usable) return saved;
    const models = provider.models();
    const model = models.some((m) => m.id === settings.faceless.ttsModel)
      ? settings.faceless.ttsModel
      : (models[0]?.id ?? '');
    const stockVoiceId =
      providerId === settings.faceless.ttsProvider ? settings.faceless.stockVoiceId : null;
    const base = {
      ...(saved ?? {}),
      provider: providerId,
      model,
      studioVoiceId: null,
    };
    if (settings.faceless.preferClonedVoice) {
      const clone = await this.voices.memberVoice(
        orgId,
        project.createdBy ?? actor?.userId,
      );
      if (clone && clone.provider === providerId) {
        return {
          ...base,
          voiceId: clone.providerVoiceId as string,
          studioVoiceId: clone.id,
        };
      }
    }
    if (stockVoiceId) {
      return { ...base, voiceId: stockVoiceId };
    }
    const stock = await provider.listVoices(orgId).catch(() => []);
    if (!stock[0]?.id) {
      throw new BadRequestException('Pick a voice for the narration first.');
    }
    return { ...base, voiceId: stock[0].id };
  }

  /**
   * An avatar video about to get a presenter clip made on the server: the project (checked: studio
   * on, avatar video, not busy, script written) and the voice that reads the narration (saved on
   * the project like the faceless narration's voice).
   */
  async presenterClipContext(
    orgId: string,
    projectId: string,
    actor: StudioActor,
  ): Promise<{ project: StudioProjectRow; voice: StudioProjectVoice }> {
    const orgSettings = await this.assertEnabled(orgId);
    await this.avatars.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    if (projectPipeline(project).pipeline !== 'avatar') {
      throw new BadRequestException(
        'A presenter clip can be made for avatar videos only.',
      );
    }
    if (!(project.script as StudioScript | null)?.lines?.length) {
      throw new BadRequestException('Write the script first.');
    }
    const settings = resolveSettings(orgSettings.videoStudio, project.settings);
    const voice = await this.narrationVoice(orgId, project, settings, actor);
    if (JSON.stringify(project.voice ?? null) !== JSON.stringify(voice)) {
      await this.db
        .update(studioProjects)
        .set({ voice, updatedAt: new Date() })
        .where(this.projectWhere(orgId, projectId));
    }
    return { project: { ...project, voice }, voice };
  }

  /** 403 unless the studio and its avatar module are on for this org. */
  async assertAvatarEnabled(orgId: string): Promise<void> {
    await this.avatars.assertEnabled(orgId);
  }

  /** Adds a cost (USD) to the project's running total (e.g. the presenter clip's narration). */
  async addProjectCost(orgId: string, projectId: string, usd: number): Promise<void> {
    if (!(usd > 0)) return;
    await this.db
      .update(studioProjects)
      .set({ costUsd: sql`${studioProjects.costUsd} + ${String(usd)}::numeric` })
      .where(this.projectWhere(orgId, projectId));
  }

  /** The saved narration was made from this text and voice and its take is still there. */
  private narrationFresh(
    project: StudioProjectRow,
    takes: StudioTakeRow[],
    voice: StudioProjectVoice | null | undefined,
  ): boolean {
    if (!voice?.narrationKey || !voice.narrationHash) return false;
    const text = narrationText(project.script as StudioScript | null);
    if (voice.narrationHash !== narrationHash(text, voice, project.aspect)) {
      return false;
    }
    return takes.some(
      (t) =>
        t.device === 'tts' &&
        t.status === 'ready' &&
        t.storageKey === voice.narrationKey,
    );
  }

  /**
   * Registers the avatar clip (recorded in the browser, stored by POST /video-studio/avatar/takes)
   * as the project's one take: device 'avatar', ready, transcript from the word timings.
   */
  async registerAvatarTake(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    input: StudioAvatarTakeInput,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    if (projectPipeline(project).pipeline !== 'avatar') {
      throw new BadRequestException(
        'An avatar clip can be added to avatar videos only.',
      );
    }
    const takeKey =
      typeof input?.takeKey === 'string'
        ? input.takeKey.trim().replace(/^\/+/, '')
        : '';
    if (
      !takeKey.startsWith(avatarTakePrefix(orgId)) ||
      takeKey.includes('..') ||
      takeKey.includes('\\') ||
      takeKey.length > 500
    ) {
      throw new BadRequestException(
        'takeKey must be the key the avatar take upload returned.',
      );
    }
    const durationMs = Number(input?.durationMs);
    if (
      !Number.isFinite(durationMs) ||
      durationMs < 500 ||
      durationMs > STUDIO_MAX_TAKE_SECONDS * 1000
    ) {
      throw new BadRequestException(
        `durationMs must be from 500 to ${STUDIO_MAX_TAKE_SECONDS * 1000}.`,
      );
    }
    const raw = Array.isArray(input?.words) ? input.words.slice(0, 3000) : [];
    const words = cleanWordTimings(
      raw.map((w) => {
        const o = (w ?? {}) as Record<string, unknown>;
        return {
          text: typeof o.text === 'string' ? o.text.slice(0, 60) : '',
          startMs: Number(o.startMs),
          endMs: Math.min(Number(o.endMs), durationMs),
        };
      }),
    );
    if (!words.length) {
      throw new BadRequestException(
        'words must hold the word timings of the clip.',
      );
    }
    const transcript: StudioTranscript = {
      words: ttsWordsToStudioWords(words),
      text: words.map((w) => w.text).join(' '),
      language: project.language,
      model: 'avatar',
      matchRatio: 1,
    };
    // Takes still uploading lose their open multipart upload first (its parts would stay forever).
    const replaced = await this.db
      .select({ id: studioTakes.id, status: studioTakes.status })
      .from(studioTakes)
      .where(eq(studioTakes.projectId, projectId));
    for (const t of replaced.filter((t) => t.status === 'uploading')) {
      await this.uploads.abortForTake(orgId, t.id).catch(() => undefined);
    }
    const take = await this.db.transaction(async (tx) => {
      await tx.delete(studioTakes).where(eq(studioTakes.projectId, projectId));
      const [row] = await tx
        .insert(studioTakes)
        .values({
          organizationId: orgId,
          projectId,
          takeNumber: 1,
          status: 'ready',
          storageKey: takeKey,
          proxyKey: takeKey,
          mimeType: takeKey.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
          durationSec: String(Math.round(durationMs) / 1000),
          device: 'avatar',
          checks: {},
          transcript,
          score: {
            overall: 100,
            fluency: 100,
            scriptMatch: 100,
            audio: 100,
            notes: ['Avatar clip'],
          },
          createdBy: actor?.userId ?? null,
        })
        .returning();
      await tx
        .update(studioProjects)
        .set({
          bestTakePlan: null,
          ...(['draft', 'ready_to_record', 'failed'].includes(project.status)
            ? { status: 'recorded', error: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(this.projectWhere(orgId, projectId));
      return row;
    });
    await this.emitCurrent(orgId, projectId);
    return this.takeView(take);
  }

  /**
   * Queues the AI edit. Paid AI B-roll needs `confirmCostUsd` at or above the estimate: without it
   * the 400 carries `code: 'studio_cost_confirm_needed'` and `estimateUsd`.
   */
  async process(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    input: StudioProcessInput = {},
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    // FR-26: the same confirmed run again (double click, retry, agent re-send): no new run, no new charge.
    if (await this.runs?.existing(orgId, input.idempotencyKey)) return this.busyView(orgId, project);
    if (BUSY.includes(project.status as StudioProjectStatus)) {
      throw new ConflictException(
        project.status === 'rendering'
          ? 'This video is being rendered. Wait for it to finish.'
          : 'The AI edit is already running for this video.',
      );
    }
    // A kept edit ("Edit my video") gets its script from what is heard in the video.
    if (
      !(project.script as StudioScript | null)?.lines?.length &&
      !isKeepEdit(project)
    ) {
      throw new BadRequestException('Write the script first.');
    }
    if (
      input.fromStep !== undefined &&
      !STUDIO_PROCESS_STEPS.includes(input.fromStep as StudioStep)
    ) {
      throw new BadRequestException(
        `fromStep must be one of: ${STUDIO_PROCESS_STEPS.join(', ')}`,
      );
    }
    // Edit quality: a video with no pick yet edits at the default quality. It is saved before the
    // estimate, so the run (AI video scenes, models) is the one the cost check covers. Before this,
    // a run started right after the cost step edited with AI clips off and saved the pick later.
    if (this.editQuality && !editQualityOf(project.settings)) {
      const tier = effectiveEditQuality(await this.editQuality.config(), project.settings);
      const settings = editQualitySettings(project.settings, tier);
      await this.db
        .update(studioProjects)
        .set({ settings, updatedAt: new Date() })
        .where(this.projectWhere(orgId, projectId));
      project.settings = settings;
    }
    // The AI's "Full edit" scenes always match the quality and skill the edit runs with: a video
    // with no skill picked takes the org's last used one, and scenes written at another quality or
    // skill (or before this was tracked) are written again now, before the cost is worked out.
    // Owner 2026-11-19: "Run AI edit again" kept the old scenes, so High quality / skills never
    // reached the visuals. A changed cost is asked again by the app (studio_cost_confirm_needed).
    if (!isKeepEdit(project)) {
      Object.assign(project, await this.refreshAutoScenes(orgId, await this.applyDefaultSkill(orgId, project), false));
      Object.assign(project, await this.placeMissingOwnFiles(orgId, project));
    }
    // FR-30: no real celebrity / politician look-alike in AI scenes or an AI speaker's script;
    // checked before anything is queued or spent.
    {
      const { build: b } = projectPipeline(project);
      const aiSpeaker = b.presenter === 'avatar' || b.voice === 'ai_voice';
      await this.lookalike?.assertAllowed(orgId, {
        visuals: scriptAiSceneTexts(project.script),
        speech: aiSpeaker
          ? [project.title, ...scriptLineTexts(project.script)]
          : [],
      });
    }
    const asked = input.fromStep as StudioStep | undefined;
    const allTakes = await this.takesOf(projectId);
    const orgSettings = await this.orgSettings(orgId);
    const idx = (step: StudioStep) => STUDIO_PROCESS_STEPS.indexOf(step);
    let fromStep: StudioStep;
    let ttsNeeded = false;
    let voice: StudioProjectVoice | null = null;

    const { build, pipeline } = projectPipeline(project);
    if (pipeline === 'faceless') {
      const settings = resolveSettings(
        orgSettings.videoStudio,
        project.settings,
      );
      const saved = (project.voice ?? null) as StudioProjectVoice | null;
      voice = silentNarration(build)
        ? isSilentVoice(saved)
          ? saved
          : { ...STUDIO_SILENT_VOICE }
        : await this.narrationVoice(orgId, project, settings, actor);
      const fresh = this.narrationFresh(project, allTakes, voice);
      // The narration is made again only when asked, or when the text or voice changed.
      ttsNeeded = asked === 'narrate' || !fresh;
      fromStep = ttsNeeded
        ? 'narrate'
        : !asked || idx(asked) < idx('pick') || !project.bestTakePlan
          ? 'pick'
          : asked;
      if (JSON.stringify(saved) !== JSON.stringify(voice)) {
        await this.db
          .update(studioProjects)
          .set({ voice, updatedAt: new Date() })
          .where(this.projectWhere(orgId, projectId));
      }
    } else if (pipeline === 'avatar') {
      const avatarTake = allTakes.some(
        (t) => t.device === 'avatar' && t.status === 'ready' && t.storageKey,
      );
      if (!avatarTake) {
        throw new BadRequestException('Make the avatar clip first.');
      }
      fromStep =
        !asked || idx(asked) < idx('pick') || !project.bestTakePlan
          ? 'pick'
          : asked;
    } else {
      const takes = allTakes.filter(
        (t) => STUDIO_USABLE_TAKE_STATUSES.includes(t.status) && t.storageKey,
      );
      // Takes an earlier run left out are tried again (the pipeline puts them back in line).
      const retry = allTakes.filter((t) => takeCanRetry(t));
      if (!takes.length && !retry.length) {
        throw new BadRequestException(
          'Record or upload at least one take first.',
        );
      }
      fromStep = !asked || asked === 'narrate' ? 'proxy' : asked;
      // A later start only works when the earlier steps left their results.
      const need: StudioStep =
        retry.length || takes.some((t) => !t.proxyKey)
          ? 'proxy'
          : takes.some((t) => transcriptMissing(t))
            ? 'transcribe'
            : !project.bestTakePlan
              ? 'pick'
              : 'timeline';
      if (idx(need) < idx(fromStep)) fromStep = need;
    }

    const estimate = await this.fullEstimate(
      orgId,
      project,
      orgSettings,
      ttsNeeded,
      voice,
    );
    if (!costConfirmed(input.confirmCostUsd, estimate.totalUsd)) {
      throw new StudioBrollCostConfirmError(estimate.totalUsd);
    }

    const run = await this.beginRun(orgId, actor, project, 'process', estimate.totalUsd, input.idempotencyKey);
    if (run?.duplicate) return this.busyView(orgId, project);
    let row: StudioProjectRow;
    try {
      row = await this.claim(orgId, projectId, 'processing', fromStep);
    } catch (err) {
      if (run) await this.runs?.discard(run.id);
      throw err;
    }
    const data: StudioProcessJobData = {
      projectId,
      orgId,
      fromStep,
      ...(typeof input.confirmCostUsd === 'number'
        ? { confirmCostUsd: input.confirmCostUsd }
        : {}),
      ...(run ? { runId: run.id } : {}),
    };
    // One job id per run: the queue itself refuses a second job for the same confirmed run.
    const jobId = run ? `studio-process-${run.id}` : `studio-process-${projectId}-${Date.now()}`;
    try {
      await this.enqueueOrRevert(STUDIO_JOBS.process, data, jobId, project);
    } catch (err) {
      if (run) await this.runs?.discard(run.id);
      throw err;
    }
    if (run) await this.runs?.attachJob(run.id, jobId);
    this.logger.log(
      `Studio AI edit queued for project ${projectId} from "${fromStep}" by ${actor?.userId ?? 'unknown'} (estimate $${estimate.totalUsd.toFixed(2)})`,
    );
    const queue = await this.queueState(orgId, projectId);
    this.emit(orgId, row, { queue });
    return { ...this.projectView(row), queue };
  }

  /** Records the confirmed run (FR-08 / FR-26); null when the credit service is not loaded. */
  private async beginRun(
    orgId: string,
    actor: StudioActor,
    project: StudioProjectRow,
    kind: 'process' | 'render',
    estimateUsd: number,
    idempotencyKey: unknown,
  ): Promise<{ id: string; duplicate: boolean } | null> {
    if (!this.runs) return null;
    const { run, duplicate } = await this.runs.begin({
      organizationId: orgId,
      userId: actor?.userId ?? null,
      projectId: project.id,
      kind,
      idempotencyKey,
      estimateUsd,
      prevStatus: project.status,
    });
    return { id: run.id, duplicate };
  }

  /** The project as it is now, with its place in the queue (a repeated confirm gets this). */
  private async busyView(orgId: string, project: StudioProjectRow) {
    const fresh = (await this.findProject(orgId, project.id)) ?? project;
    return { ...this.projectView(fresh), queue: await this.queueState(orgId, project.id) };
  }

  /**
   * FR-27: a busy video's place in line. The studio queue runs one job at a time for everyone,
   * so a video can wait: `queued` with #N, distinct from `failed`.
   */
  async queueState(orgId: string, projectId: string): Promise<StudioQueueState | null> {
    const run = await this.runs?.openRun(orgId, projectId, ['process', 'render']).catch(() => null);
    if (!run) return null;
    if (run.status === 'running') return { state: 'running', position: null, runId: run.id };
    try {
      const waiting = await this.queue.getWaiting(0, -1);
      const pos = queuePosition(waiting.map((j) => String(j.id)), run.jobId);
      if (pos === null) return { state: 'running', position: null, runId: run.id };
      return { state: 'queued', position: pos, runId: run.id };
    } catch {
      return { state: 'queued', position: null, runId: run.id };
    }
  }

  /** A job started: every video still waiting moved up one place (their screens are told). */
  async emitQueuePositions(): Promise<void> {
    if (!this.runs) return;
    try {
      const waiting = await this.queue.getWaiting(0, -1);
      const ids = waiting.map((j) => String(j.id));
      for (const job of waiting) {
        const d = job.data as { orgId?: string; projectId?: string; runId?: string } | undefined;
        if (!d?.orgId || !d.projectId || !d.runId) continue;
        const row = await this.findProject(d.orgId, d.projectId);
        if (row) this.emit(d.orgId, row, { queue: { state: 'queued', position: queuePosition(ids, String(job.id)), runId: d.runId } });
      }
    } catch (err) {
      this.logger.debug(`Queue positions not sent: ${(err as Error).message}`);
    }
  }

  /**
   * FR-27: cancel a run that is still waiting in line. The job is removed, the video goes back to
   * where it was and the run is refunded in full. A run that already started cannot be cancelled.
   */
  async cancelQueued(orgId: string, actor: StudioActor, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const run = await this.runs?.openRun(orgId, projectId, ['process', 'render']);
    if (!run || run.status !== 'queued' || !run.jobId) {
      throw new ConflictException('This video is not waiting in line, so it cannot be cancelled now.');
    }
    const job = await this.queue.getJob(run.jobId);
    const state = job ? await job.getState() : 'unknown';
    if (job && !['waiting', 'delayed', 'prioritized', 'paused'].includes(state)) {
      throw new ConflictException('This video has already started, so it cannot be cancelled now.');
    }
    if (job) await job.remove().catch(() => undefined);
    const back = (run.prevStatus && !BUSY.includes(run.prevStatus as StudioProjectStatus) ? run.prevStatus : 'editing') as StudioProjectStatus;
    const [row] = await this.db
      .update(studioProjects)
      .set({ status: back, progress: 0, error: null, updatedAt: new Date() })
      .where(and(this.projectWhere(orgId, projectId), inArray(studioProjects.status, BUSY)))
      .returning();
    await this.runs?.finish(run.id, 'cancelled', 'cancelled_by_user');
    this.logger.log(`Studio run ${run.id} of project ${projectId} cancelled while queued by ${actor?.userId ?? 'unknown'}`);
    const out = row ?? project;
    this.emit(orgId, out, { queue: null });
    return { ...this.projectView(out), queue: null };
  }

  /** Saves the editor's timeline: a valid Timeline v1 that plays only this org's files. */
  async saveTimeline(orgId: string, projectId: string, timeline: unknown) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    if (!project.timeline) {
      throw new BadRequestException(
        'This video has no timeline yet. Run the AI edit first.',
      );
    }
    const problems = validateTimelineV1(timeline);
    if (problems.length) {
      throw new BadRequestException({ message: problems[0], errors: problems });
    }
    const next = timeline as TimelineV1;
    const foreign = timelineMediaKeys(next).find(
      (key) => !this.ownsKey(orgId, key),
    );
    if (foreign) {
      throw new BadRequestException(
        'The timeline uses a file that does not belong to this organization.',
      );
    }
    // Under the row lock B-roll updates also take (StudioBrollService.syncTimelineChange), so the
    // meta read here is the current one. Links of B-roll entries the person removed go.
    const row = await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ timelineMeta: studioProjects.timelineMeta })
        .from(studioProjects)
        .where(this.projectWhere(orgId, projectId))
        .for('update')
        .limit(1);
      const meta = (locked?.timelineMeta ??
        project.timelineMeta ??
        {}) as Partial<StudioTimelineMeta> & Record<string, unknown>;
      const ids = new Set((next.broll ?? []).map((b) => b.id));
      const brollAssets = Object.fromEntries(
        Object.entries(meta.brollAssets ?? {}).filter(([id]) => ids.has(id)),
      );
      const [saved] = await tx
        .update(studioProjects)
        .set({
          timeline: next,
          timelineMeta: { ...meta, brollAssets },
          aspect: next.aspect,
          ...(project.status === 'failed'
            ? { status: 'editing', error: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(this.projectWhere(orgId, projectId))
        .returning();
      return saved;
    });
    this.emit(orgId, row);
    return this.projectView(row);
  }

  /** Puts something else on a B-roll slot. Returns the new clip, or null when the slot was cleared. */
  async swapBroll(
    orgId: string,
    projectId: string,
    slotId: string,
    input: StudioBrollSwapInput,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const asset = await this.broll.swap(orgId, projectId, slotId, input);
    if (asset?.status === 'planned' && asset.kind === 'showcase') {
      await this.enqueueAsset(STUDIO_JOBS.generateAsset, {
        projectId,
        orgId,
        assetId: asset.id,
      });
    }
    await this.emitCurrent(orgId, projectId);
    return asset ? this.assetView(asset) : null;
  }

  /** Makes a slot's AI picture, AI clip or showcase again (paid media needs `confirmCostUsd`). */
  async regenerateBroll(
    orgId: string,
    projectId: string,
    slotId: string,
    input: StudioBrollRegenerateInput = {},
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const again = await this.runs?.existing(orgId, input.idempotencyKey);
    if (again?.targetId) {
      const prior = (await this.assetsOf(projectId)).find((a) => a.id === again.targetId);
      if (prior) return this.assetView(prior);
    }
    this.assertNotBusy(project);
    const run = await this.beginClipRun(orgId, project, input.confirmCostUsd, input.idempotencyKey);
    let asset: StudioAssetRow;
    try {
      asset = await this.inRun(orgId, run?.id, () => this.broll.regenerate(orgId, projectId, slotId, input));
    } catch (err) {
      if (run) await this.runs?.discard(run.id);
      throw err;
    }
    await this.clipRunStarted(run?.id, asset);
    if (asset.status === 'generating') {
      await this.enqueuePoll({
        projectId,
        orgId,
        assetId: asset.id,
        startedAt: Date.now(),
        ...(run ? { runId: run.id } : {}),
      });
    } else if (asset.status === 'planned') {
      await this.enqueueAsset(STUDIO_JOBS.generateAsset, {
        projectId,
        orgId,
        assetId: asset.id,
        ...(typeof input.confirmCostUsd === 'number'
          ? { confirmCostUsd: input.confirmCostUsd }
          : {}),
        ...(run ? { runId: run.id } : {}),
      });
    }
    await this.emitCurrent(orgId, projectId);
    return this.assetView(asset);
  }

  /** Runs `fn` with the run id on its AI usage rows (plain call without the credit service). */
  inRun<T>(orgId: string, runId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
    return this.runs ? this.runs.withRun(orgId, runId, fn) : fn();
  }

  /** A paid clip (confirmed cost above 0) is its own run; free clips have none. */
  private async beginClipRun(
    orgId: string,
    project: StudioProjectRow,
    confirmCostUsd: number | undefined,
    idempotencyKey: unknown,
  ): Promise<{ id: string } | null> {
    if (!this.runs || !(typeof confirmCostUsd === 'number' && confirmCostUsd > 0)) return null;
    const { run } = await this.runs.begin({
      organizationId: orgId,
      userId: project.createdBy ?? null,
      projectId: project.id,
      kind: 'clip',
      idempotencyKey,
      estimateUsd: confirmCostUsd,
    });
    return { id: run.id };
  }

  /** The clip row exists now: link the run to it and close the run when the clip is already over. */
  private async clipRunStarted(runId: string | undefined, asset: StudioAssetRow): Promise<void> {
    if (!runId || !this.runs) return;
    await this.runs.setTarget(runId, asset.id);
    await this.runs.markRunning(runId);
    await this.runs.settleClip(runId, asset.status);
  }

  // ================================================================ "Generate with" picker

  /** Every tool that can fill a B-roll slot (cost, speed, limits, needs, greyed-out reason). */
  async generateTools(
    orgId: string,
    opts: {
      projectId?: string | null;
      slotId?: string | null;
      aspect?: StudioAspect | null;
      seconds?: number | null;
    } = {},
  ) {
    await this.assertEnabled(orgId);
    return this.broll.tools(orgId, opts);
  }

  /** What one tool would cost on one slot (nothing is made). */
  async quoteTool(
    orgId: string,
    projectId: string,
    slotId: string,
    tool: string,
  ) {
    await this.assertEnabled(orgId);
    return this.broll.quoteWith(orgId, projectId, slotId, tool);
  }

  /** Fills one slot with the picked tool (paid tools need `confirmCostUsd`). */
  async generateWith(
    orgId: string,
    projectId: string,
    slotId: string,
    input: StudioBrollGenerateWithInput,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const again = await this.runs?.existing(orgId, input.idempotencyKey);
    if (again?.targetId) {
      const prior = (await this.assetsOf(projectId)).find((a) => a.id === again.targetId);
      if (prior) return this.assetView(prior);
    }
    this.assertNotBusy(project);
    const run = await this.beginClipRun(orgId, project, input.confirmCostUsd, input.idempotencyKey);
    let asset: StudioAssetRow | null;
    try {
      asset = await this.inRun(orgId, run?.id, () =>
        this.broll.generateWith(orgId, projectId, slotId, input),
      );
    } catch (err) {
      if (run) await this.runs?.discard(run.id);
      throw err;
    }
    if (asset) await this.clipRunStarted(run?.id, asset);
    else if (run) await this.runs?.discard(run.id);
    if (asset?.status === 'generating') {
      await this.enqueuePoll({
        projectId,
        orgId,
        assetId: asset.id,
        startedAt: Date.now(),
        ...(run ? { runId: run.id } : {}),
      });
    } else if (asset?.status === 'planned' && asset.kind === 'showcase') {
      await this.enqueueAsset(STUDIO_JOBS.generateAsset, {
        projectId,
        orgId,
        assetId: asset.id,
      });
    }
    await this.emitCurrent(orgId, projectId);
    return asset ? this.assetView(asset) : null;
  }

  /** Puts an uploaded video file on one slot (free). */
  async importBroll(
    orgId: string,
    projectId: string,
    slotId: string,
    body: unknown,
    mimeType: string,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.assertNotBusy(project);
    const asset = await this.broll.importFile(
      orgId,
      projectId,
      slotId,
      body,
      mimeType,
    );
    await this.emitCurrent(orgId, projectId);
    return this.assetView(asset);
  }

  // ================================================================ render + hand-off

  async render(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    quality: 'preview' | 'final' = 'final',
    idempotencyKey?: string,
    /** A paid render (removing the watermark): charged on the run, so a failed render refunds it. */
    paid?: { usd: number; operation: string; onCharged: () => Promise<void> },
  ) {
    await this.assertEnabled(orgId);
    if (quality !== 'preview' && quality !== 'final') {
      throw new BadRequestException('quality must be preview or final');
    }
    const project = await this.project(orgId, projectId);
    if (await this.runs?.existing(orgId, idempotencyKey)) return this.busyView(orgId, project);
    if (BUSY.includes(project.status as StudioProjectStatus)) {
      throw new ConflictException(
        project.status === 'rendering'
          ? 'This video is already being rendered.'
          : 'The AI edit is still running for this video.',
      );
    }
    if (!project.timeline) {
      throw new BadRequestException(
        'This video has no timeline yet. Run the AI edit first.',
      );
    }
    const problems = validateTimelineV1(project.timeline);
    if (problems.length) {
      throw new BadRequestException({ message: problems[0], errors: problems });
    }
    if (paid && paid.usd > 0) await this.ai?.assertMediaSpend(orgId, paid.operation, paid.usd);
    const run = await this.beginRun(orgId, actor, project, 'render', paid?.usd ?? 0, idempotencyKey);
    if (run?.duplicate) return this.busyView(orgId, project);
    let row: StudioProjectRow;
    try {
      row = await this.claim(orgId, projectId, 'rendering', 'render');
    } catch (err) {
      if (run) await this.runs?.discard(run.id);
      throw err;
    }
    if (paid) {
      try {
        if (paid.usd > 0) {
          if (!this.ai) throw new Error('Credits are not available right now.');
          const ai = this.ai;
          const log = () =>
            ai.logMediaUsage(orgId, {
              operationType: paid.operation,
              vendor: 'self_hosted',
              model: 'watermark-removal',
              costUsd: paid.usd,
              userId: actor?.userId ?? null,
              metadata: { projectId },
            });
          await (this.runs ? this.runs.withRun(orgId, run?.id, log) : log());
        }
        await paid.onCharged();
      } catch (err) {
        await this.setState(orgId, projectId, { status: project.status, step: project.step, progress: project.progress });
        if (run) await this.runs?.finish(run.id, 'failed', 'charge');
        throw err;
      }
    }
    const prev = project.status as StudioProjectStatus;
    const data: StudioRenderJobData = {
      projectId,
      orgId,
      quality,
      prevStatus: prev === 'failed' ? 'editing' : prev,
      ...(run ? { runId: run.id } : {}),
    };
    const jobId = run ? `studio-render-${run.id}` : `studio-render-${projectId}-${Date.now()}`;
    try {
      await this.enqueueOrRevert(STUDIO_JOBS.render, data, jobId, project);
    } catch (err) {
      if (run) await this.runs?.discard(run.id);
      throw err;
    }
    if (run) await this.runs?.attachJob(run.id, jobId);
    this.logger.log(
      `Studio ${quality} render queued for project ${projectId} by ${actor?.userId ?? 'unknown'}`,
    );
    const queue = await this.queueState(orgId, projectId);
    this.emit(orgId, row, { queue });
    return { ...this.projectView(row), queue };
  }

  /** Sends the finished video to a social post draft and / or WhatsApp Status. */
  async handoff(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    input: StudioHandoffRequest,
  ) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    if (!project.materialId) {
      throw new BadRequestException('Render the video before posting it.');
    }
    const result = await this.handoffs.handoff(
      orgId,
      actor?.userId ?? null,
      projectId,
      input as Parameters<StudioHandoffService['handoff']>[3],
      actor?.role ?? null,
    );
    await this.emitCurrent(orgId, projectId);
    return result;
  }

  // ================================================================ links

  /** Play link of a take: the 720p editor copy when it is ready, else the recording. */
  async takeUrl(orgId: string, takeId: string) {
    await this.assertEnabled(orgId);
    const take = await this.take(orgId, takeId);
    const key = take.proxyKey || take.storageKey;
    // Avatar clips live in the org's own products/ library; every other take under studio/.
    if (!key || !this.ownsKey(orgId, key)) {
      throw new NotFoundException('This take has no file yet');
    }
    return { url: await this.link(key) };
  }

  async assetUrl(orgId: string, assetId: string) {
    await this.assertEnabled(orgId);
    if (!isUuid(assetId)) throw new NotFoundException('B-roll clip not found');
    const [asset] = await this.db
      .select()
      .from(studioAssets)
      .where(
        and(
          eq(studioAssets.id, assetId),
          eq(studioAssets.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!asset) throw new NotFoundException('B-roll clip not found');
    const url = await this.assetLink(asset);
    if (!url) throw new NotFoundException('This B-roll clip has no file yet');
    return { url };
  }

  /**
   * Link for any file a timeline of this project plays (the editor's media resolver). A raw take
   * is answered with its 720p editor copy when there is one: same timing, plays in every browser.
   */
  async mediaUrl(orgId: string, projectId: string, key: string) {
    await this.assertEnabled(orgId);
    await this.project(orgId, projectId);
    const clean = String(key ?? '')
      .trim()
      .replace(/^\/+/, '');
    if (!clean || !this.ownsKey(orgId, clean)) {
      throw new ForbiddenException(
        'This file does not belong to this organization',
      );
    }
    let playKey = clean;
    if (clean.startsWith('studio/')) {
      const [take] = await this.db
        .select({ proxyKey: studioTakes.proxyKey })
        .from(studioTakes)
        .where(
          and(
            eq(studioTakes.projectId, projectId),
            eq(studioTakes.organizationId, orgId),
            eq(studioTakes.storageKey, clean),
          ),
        )
        .limit(1);
      if (take?.proxyKey && isStudioKeyOfOrg(take.proxyKey, orgId)) {
        playKey = take.proxyKey;
      }
    }
    return { url: await this.link(playKey) };
  }

  // ================================================================ for the queue

  async findProject(
    orgId: string,
    projectId: string,
  ): Promise<StudioProjectRow | null> {
    if (!isUuid(projectId)) return null;
    const [row] = await this.db
      .select()
      .from(studioProjects)
      .where(this.projectWhere(orgId, projectId))
      .limit(1);
    return row ?? null;
  }

  takesOf(projectId: string): Promise<StudioTakeRow[]> {
    return this.db
      .select()
      .from(studioTakes)
      .where(eq(studioTakes.projectId, projectId))
      .orderBy(studioTakes.takeNumber);
  }

  assetsOf(projectId: string): Promise<StudioAssetRow[]> {
    return this.db
      .select()
      .from(studioAssets)
      .where(eq(studioAssets.projectId, projectId))
      .orderBy(studioAssets.createdAt);
  }

  /** Saves where a job stands and tells the org's open screens. */
  async setState(
    orgId: string,
    projectId: string,
    set: Partial<typeof studioProjects.$inferInsert>,
  ): Promise<StudioProjectRow | null> {
    const [row] = await this.db
      .update(studioProjects)
      .set({ ...set, updatedAt: new Date() })
      .where(this.projectWhere(orgId, projectId))
      .returning();
    if (row) this.emit(orgId, row);
    return row ?? null;
  }

  /**
   * Progress of a running job. Only written while the project still has `whileStatus`, so a late
   * progress write never lands on a project that already finished or failed.
   */
  async bumpProgress(
    orgId: string,
    projectId: string,
    whileStatus: 'processing' | 'rendering',
    step: StudioStep,
    progress: number,
  ): Promise<void> {
    const [row] = await this.db
      .update(studioProjects)
      .set({
        step,
        progress: Math.max(0, Math.min(100, Math.round(progress))),
        updatedAt: new Date(),
      })
      .where(
        and(
          this.projectWhere(orgId, projectId),
          eq(studioProjects.status, whileStatus),
        ),
      )
      .returning();
    if (row) {
      this.emit(orgId, row);
      void this.runs?.touchProject(orgId, projectId);
    }
  }

  /** Socket event `studio:project:updated` to the org room. */
  emit(
    orgId: string,
    row: Pick<
      StudioProjectRow,
      'id' | 'status' | 'step' | 'progress' | 'error'
    >,
    extra: { queue?: StudioQueueState | null } = {},
  ): void {
    if (!row) return;
    const payload: StudioProjectUpdatedEvent = {
      projectId: row.id,
      status: row.status as StudioProjectStatus,
      step: (row.step as StudioStep | null) ?? null,
      progress: row.progress ?? 0,
      error: row.error ?? null,
      // FR-02: what is happening now (the edit step or the render phase) next to the %.
      stage: progressStage(String(row.status), row.step ?? null, row.progress ?? 0),
      ...('queue' in extra ? { queue: extra.queue ?? null } : {}),
    };
    void this.noteActivity(row.id, payload.status, payload.stage ?? null, payload.progress);
    try {
      this.realtime?.emitToOrganization(orgId, STUDIO_SOCKET_EVENT, payload);
    } catch (err) {
      this.logger.debug(
        `Studio socket event not sent: ${(err as Error).message}`,
      );
    }
  }

  /** Notes a new step / phase / end of a running video for its activity feed (never throws). */
  private async noteActivity(
    projectId: string,
    status: string,
    stage: string | null,
    progress: number,
  ): Promise<void> {
    const client = this.redis?.getClient?.();
    if (!client) return;
    try {
      const key = activityKey(projectId);
      const raw = await client.lindex(key, -1);
      const last = raw ? (JSON.parse(raw) as StudioActivityMark) : null;
      const next = nextActivityMark(last, { status, stage, progress }, new Date());
      if (!next) return;
      const multi = client.multi();
      if (next.reset) multi.del(key);
      multi
        .rpush(key, JSON.stringify(next.mark))
        .ltrim(key, -ACTIVITY_MAX_MARKS, -1)
        .expire(key, ACTIVITY_TTL_SEC);
      await multi.exec();
    } catch (err) {
      this.logger.debug(`Studio activity not noted: ${(err as Error).message}`);
    }
  }

  /**
   * `GET /video-studio/projects/:id/activity`: the live "what the AI is doing" page after
   * "Make my video": every step with its time, the pictures / clips / background / music it used,
   * the % and the time since the start.
   */
  async getActivity(orgId: string, projectId: string) {
    await this.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    let marks: StudioActivityMark[] = [];
    const client = this.redis?.getClient?.();
    if (client) {
      const raw = await client.lrange(activityKey(projectId), 0, -1).catch(() => [] as string[]);
      marks = raw
        .map((r) => {
          try {
            return JSON.parse(r) as StudioActivityMark;
          } catch {
            return null;
          }
        })
        .filter((m): m is StudioActivityMark => !!m);
    }
    const assets = await this.assetsOf(projectId);
    const meta = (project.timelineMeta ?? {}) as {
      background?: { fill?: { mediaKey?: string | null; kind?: string }; updatedAt?: string };
    };
    const bgKey = meta.background?.fill?.mediaKey ?? null;
    const bgUrl =
      bgKey && this.ownsKey(orgId, bgKey) ? await this.link(bgKey).catch(() => null) : null;
    const timeline = (project.timeline ?? null) as {
      audio?: { music?: { trackKey?: string | null } | null };
    } | null;
    const musicKey = timeline?.audio?.music?.trackKey ?? null;
    const now = new Date();
    const items = buildActivityFeed({
      marks,
      assets: await Promise.all(
        assets.map(async (a) => ({
          id: a.id,
          kind: a.kind,
          status: a.status,
          prompt: a.prompt,
          error: a.error,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
          previewUrl: a.status === 'ready' ? await this.assetLink(a).catch(() => null) : null,
        })),
      ),
      background: bgUrl
        ? {
            url: bgUrl,
            kind: meta.background?.fill?.kind === 'video' ? 'video' : 'image',
            at: meta.background?.updatedAt ?? null,
          }
        : null,
      music: musicKey ? { name: musicName(musicKey) } : null,
      error: project.error,
      now,
    });
    // The skill(s) the video is made with (the picked ones, or the default recipe).
    const skills = this.guidance
      ? (await this.guidance.forPicks(orgId, (project.source ?? {}) as { skillIds?: string[] })).skills.map(
          (s) => ({ id: s.id, name: s.name, starter: s.starter }),
        )
      : [];
    const startedAt = marks[0]?.at ?? null;
    const last = marks[marks.length - 1];
    const endedAt = last && !['processing', 'rendering'].includes(last.status) ? last.at : null;
    return {
      projectId,
      status: project.status,
      step: project.step ?? null,
      progress: project.progress ?? 0,
      stage: progressStage(String(project.status), project.step ?? null, project.progress ?? 0),
      startedAt,
      elapsedSec: startedAt
        ? Math.max(
            0,
            Math.round(
              ((endedAt ? Date.parse(endedAt) : now.getTime()) - Date.parse(startedAt)) / 1000,
            ),
          )
        : null,
      skills,
      items,
    };
  }

  async emitCurrent(orgId: string, projectId: string): Promise<void> {
    const row = await this.findProject(orgId, projectId);
    if (row) this.emit(orgId, row);
  }

  async enqueueAsset(
    name: typeof STUDIO_JOBS.generateAsset,
    data: StudioAssetJobData,
  ): Promise<void> {
    await this.queue.add(name, data, {
      ...JOB_KEEP,
      jobId: `studio-asset-${data.assetId}-${Date.now()}`,
    });
  }

  /** The new-background job (StudioBackgroundService.runJob); delayMs > 0 = the next look. */
  async enqueueBackground(
    data: { orgId: string; projectId: string; userId?: string | null },
    delayMs: number,
  ): Promise<void> {
    await this.queue.add(STUDIO_JOBS.background, data, {
      ...JOB_KEEP,
      ...(delayMs > 0 ? { delay: delayMs } : {}),
      jobId: `studio-bg-${data.projectId}-${Date.now()}`,
    });
  }

  /** Next check of an AI clip that is being made. */
  async enqueuePoll(data: StudioAssetJobData): Promise<void> {
    await this.queue.add(STUDIO_JOBS.pollAsset, data, {
      ...JOB_KEEP,
      delay: studioAiDryRun()
        ? STUDIO_POLL_DELAY_DRY_RUN_MS
        : STUDIO_POLL_DELAY_MS,
      jobId: `studio-poll-${data.assetId}-${Date.now()}`,
    });
  }

  /**
   * Projects the queue left in `processing` / `rendering` with no change for `olderThanMs`
   * (a worker that died mid-job): marked failed so the person can start again.
   */
  async failStale(olderThanMs: number, skipProjectIds: string[] = []): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMs);
    const rows = await this.db
      .update(studioProjects)
      .set({
        status: 'failed',
        error: 'This took too long and was stopped. Start it again.',
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(studioProjects.status, BUSY),
          isNull(studioProjects.deletedAt),
          sql`${studioProjects.updatedAt} < ${cutoff.toISOString()}::timestamptz`,
          ...(skipProjectIds.length ? [notInArray(studioProjects.id, skipProjectIds)] : []),
        ),
      )
      .returning({
        id: studioProjects.id,
        organizationId: studioProjects.organizationId,
        status: studioProjects.status,
        step: studioProjects.step,
        progress: studioProjects.progress,
        error: studioProjects.error,
      });
    for (const row of rows) this.emit(row.organizationId, row);
    return rows.length;
  }

  /** The sweeper stopped this video's paid run: shown as failed (with why), if it is still busy. */
  async failStuckProject(orgId: string, projectId: string, message: string): Promise<void> {
    const [row] = await this.db
      .update(studioProjects)
      .set({ status: 'failed', error: message, updatedAt: new Date() })
      .where(and(this.projectWhere(orgId, projectId), inArray(studioProjects.status, BUSY)))
      .returning();
    if (row) this.emit(orgId, row, { queue: null });
  }

  // ================================================================ views

  projectView(row: StudioProjectRow) {
    const { organizationId: _org, deletedAt: _deleted, ...rest } = row;
    // How the video is made, resolved (old modes: their preset). The apps read this, not mode.
    return {
      ...rest,
      build: projectPipeline(row).build,
      // The "Made by ventaiq.ai" mark: on until paid off for this video (price in USD, shown as credits).
      // removable false: an AI video, whose AI-made label stands where the mark was.
      watermark: {
        removed: watermarkRemoved(row.settings),
        removeUsd: studioWatermarkRemoveUsd(),
        removable: !labelReplacesMark(row),
      },
    };
  }

  takeView(row: StudioTakeRow) {
    return {
      id: row.id,
      projectId: row.projectId,
      takeNumber: row.takeNumber,
      status: row.status,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      durationSec: row.durationSec,
      width: row.width,
      height: row.height,
      device: row.device,
      checks: row.checks ?? {},
      transcript: row.transcript ?? null,
      score: row.score ?? null,
      hasProxy: !!row.proxyKey,
      error: row.error,
      createdAt: row.createdAt,
    };
  }

  async assetView(row: StudioAssetRow) {
    return {
      id: row.id,
      slotId: row.slotId,
      kind: row.kind,
      status: row.status,
      productId: row.productId,
      prompt: row.prompt,
      durationSec: row.durationSec,
      estimatedCostUsd: row.estimatedCostUsd,
      costUsd: row.costUsd,
      dryRun: row.dryRun,
      previewUrl: await this.assetLink(row).catch(() => null),
      provider: row.provider,
      model: row.model,
      error: row.error,
    };
  }

  // ================================================================ helpers

  private projectWhere(orgId: string, projectId: string) {
    return and(
      eq(studioProjects.id, projectId),
      eq(studioProjects.organizationId, orgId),
      isNull(studioProjects.deletedAt),
    );
  }

  private async project(
    orgId: string,
    projectId: string,
  ): Promise<StudioProjectRow> {
    const row = await this.findProject(orgId, projectId);
    if (!row) throw new NotFoundException('Video not found');
    return row;
  }

  private async take(orgId: string, takeId: string): Promise<StudioTakeRow> {
    if (!isUuid(takeId)) throw new NotFoundException('Take not found');
    const [row] = await this.db
      .select()
      .from(studioTakes)
      .where(
        and(eq(studioTakes.id, takeId), eq(studioTakes.organizationId, orgId)),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Take not found');
    return row;
  }

  private assertNotBusy(project: StudioProjectRow): void {
    if (project.status === 'processing') {
      throw new ConflictException(
        'The AI edit is running for this video. Wait for it to finish.',
      );
    }
    if (project.status === 'rendering') {
      throw new ConflictException(
        'This video is being rendered. Wait for it to finish.',
      );
    }
  }

  /** Moves the project into a queue status; only one request wins when two arrive together. */
  private async claim(
    orgId: string,
    projectId: string,
    status: 'processing' | 'rendering',
    step: StudioStep,
  ): Promise<StudioProjectRow> {
    const [row] = await this.db
      .update(studioProjects)
      .set({ status, step, progress: 0, error: null, updatedAt: new Date() })
      .where(
        and(
          this.projectWhere(orgId, projectId),
          notInArray(studioProjects.status, BUSY),
        ),
      )
      .returning();
    if (!row) {
      throw new ConflictException('This video is already being worked on.');
    }
    return row;
  }

  /** Adds the job; when the queue cannot take it the project goes back to where it was. */
  private async enqueueOrRevert(
    name: string,
    data: StudioProcessJobData | StudioRenderJobData,
    jobId: string,
    before: StudioProjectRow,
  ): Promise<void> {
    try {
      await this.queue.add(name, data, {
        ...JOB_KEEP,
        // A render killed by the server (memory, while a deploy builds) runs once more 90 s later.
        ...(name === STUDIO_JOBS.render ? { attempts: 2, backoff: { type: 'fixed', delay: 90_000 } } : {}),
        jobId,
      });
    } catch (err) {
      await this.db
        .update(studioProjects)
        .set({
          status: before.status,
          step: before.step,
          progress: before.progress,
          error: before.error,
          updatedAt: new Date(),
        })
        .where(this.projectWhere(before.organizationId, before.id));
      this.logger.error(
        `Studio job "${name}" not queued for project ${before.id}: ${(err as Error).message}`,
      );
      throw new BadRequestException(
        'The job could not be started. Try again in a moment.',
      );
    }
  }

  /**
   * A voice-over from text (tutorials, ads, a line to drop on the timeline): the Gemini voice by
   * default (the cheaper one), or ElevenLabs. Spend is checked and logged by the TTS registry.
   * The MP3 is stored under studio/<org>/voiceovers/ and also returned as base64 when small.
   */
  async makeVoiceover(
    orgId: string,
    actor: StudioActor,
    input: { text: string; provider?: string | null; voiceId?: string | null; model?: string | null; language?: string | null; speed?: number | null },
  ) {
    const orgSettings = await this.assertEnabled(orgId);
    const settings = resolveSettings(orgSettings.videoStudio);
    const text = String(input?.text ?? '').trim();
    if (!text) throw new BadRequestException('Write the text to read out.');
    if (text.length > TTS_MAX_CHARS)
      throw new BadRequestException(`A voice-over can be at most ${TTS_MAX_CHARS} characters. Split it into parts.`);
    let providerId = String(input?.provider || settings.faceless.ttsProvider || 'gemini');
    let provider = this.tts.get(providerId);
    if (!input?.provider && !(await this.tts.available(provider, orgId)) && providerId !== 'gemini') {
      providerId = 'gemini';
      provider = this.tts.get('gemini');
    }
    if (!(await this.tts.available(provider, orgId)))
      throw new BadRequestException(`Add a ${provider.label} API key in Settings → AI first.`);
    const models = provider.models();
    const model = models.some((m) => m.id === input?.model)
      ? String(input.model)
      : models.some((m) => m.id === settings.faceless.ttsModel)
        ? settings.faceless.ttsModel
        : (models[0]?.id ?? '');
    let voiceId = String(input?.voiceId ?? '').trim();
    if (!voiceId) {
      const stock = await provider.listVoices(orgId).catch(() => []);
      voiceId = (providerId === settings.faceless.ttsProvider && settings.faceless.stockVoiceId) || stock[0]?.id || '';
    }
    if (!voiceId) throw new BadRequestException('Pick a voice.');
    const speed = Number(input?.speed);
    const result = await provider.synthesize(orgId, {
      text,
      voiceId,
      model,
      language: input?.language ?? undefined,
      ...(Number.isFinite(speed) ? { speed: Math.min(1.2, Math.max(0.7, speed)) } : {}),
    });
    try {
      const key = `studio/${orgId}/voiceovers/${randomUUID()}.mp3`;
      const bytes = await readFile(result.audioPath);
      await this.storage.uploadBuffer(key, bytes, result.mime || 'audio/mpeg');
      this.logger.log(`Studio voice-over (${providerId}/${model}, ${text.length} chars) by ${actor?.userId ?? 'unknown'}`);
      return {
        key,
        url: await this.link(key),
        mime: result.mime || 'audio/mpeg',
        durationMs: result.durationMs,
        chars: result.chars,
        costUsd: result.costUsd,
        dryRun: result.dryRun,
        provider: providerId,
        model,
        voiceId,
        words: result.words,
        // Small files come back inline so an AI can use them without a download.
        audioBase64: bytes.length <= 3 * 1024 * 1024 ? bytes.toString('base64') : null,
      };
    } finally {
      await discardTtsAudio(result.audioPath);
    }
  }

  /** A short-lived link for one of this org's own files (skills, references, versions). */
  async orgFileLink(orgId: string, key: string): Promise<string> {
    if (!this.ownsKey(orgId, key)) {
      throw new BadRequestException('That file does not belong to this organization.');
    }
    return this.link(key);
  }

  /** True for this org's studio files and its product media. */
  isOrgKey(orgId: string, key: unknown): boolean {
    return this.ownsKey(orgId, key);
  }

  /** This org's private studio files and its product / library media. */
  private ownsKey(orgId: string, key: unknown): boolean {
    if (typeof key !== 'string') return false;
    const clean = key.replace(/^\/+/, '');
    if (!clean || clean.includes('..') || clean.includes('\\')) return false;
    return (
      clean.startsWith(`studio/${orgId}/`) ||
      clean.startsWith(`products/${orgId}/`)
    );
  }

  /** Short-lived link that plays in a `<video>` / `<img>`. */
  private async link(key: string): Promise<string> {
    const clean = key.replace(/^\/+/, '');
    const signed = await this.storage.signedDownloadUrl(clean, {
      fileName: clean.split('/').pop() || 'file',
      contentType: this.storage.mimeTypeForKey(clean),
      expiresInSeconds: LINK_SECONDS,
      inline: true,
    });
    if (signed) return signed;
    // Local disk storage (development): library files are public, studio files go through the
    // signed-in media route.
    if (clean.startsWith('products/')) return this.storage.getPublicUrl(clean);
    return `/api/storage/media?key=${encodeURIComponent(clean)}`;
  }

  private async assetLink(asset: StudioAssetRow): Promise<string | null> {
    const key = asset.storageKey;
    if (key && this.ownsKey(asset.organizationId, key)) return this.link(key);
    const source = (asset.sourceUrl ?? '').trim();
    return /^https?:\/\//i.test(source) ? source : null;
  }

  private aspectOf(raw: unknown, fallback: StudioAspect | null): StudioAspect {
    if (raw === undefined || raw === null || raw === '') {
      if (fallback) return fallback;
    } else if (STUDIO_ASPECTS.includes(raw as StudioAspect)) {
      return raw as StudioAspect;
    }
    throw new BadRequestException(
      `aspect must be one of: ${STUDIO_ASPECTS.join(', ')}`,
    );
  }

  private languageOf(raw: unknown, fallback: string): string {
    const s = typeof raw === 'string' ? raw.trim() : '';
    return /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/.test(s) && s.length <= 10
      ? s
      : fallback || 'en';
  }

  private cleanTitle(raw: unknown): string {
    return typeof raw === 'string'
      ? raw.replace(/\s+/g, ' ').trim().slice(0, 200)
      : '';
  }

  /** What the video is about, as saved on the project: known keys only. */
  private cleanSource(
    raw: unknown,
    settings: StudioResolvedSettings,
  ): StudioScriptSource {
    const src = (raw && typeof raw === 'object' ? raw : {}) as Record<
      string,
      unknown
    >;
    const text = (v: unknown, max: number): string | null => {
      const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
      return s ? s.slice(0, max) : null;
    };
    const productIds = Array.isArray(src.productIds)
      ? [
          ...new Set(src.productIds.filter((id): id is string => isUuid(id))),
        ].slice(0, 5)
      : [];
    const out: StudioScriptSource = {
      productIds,
      offerId: isUuid(src.offerId) ? src.offerId : null,
      postIdeaId: text(src.postIdeaId, 120),
      topic: text(src.topic, 200),
      brief: text(src.brief, 2000),
      instructions: text(src.instructions, 2000),
      targetSeconds: clampTargetSeconds(
        src.targetSeconds ?? settings.targetSeconds,
      ),
    };
    // Brief picks (skills-references-review.md §3). Skill ids are uuids or `starter:<slug>`.
    const ids = (v: unknown, max: number, re: RegExp) =>
      Array.isArray(v)
        ? [...new Set(v.filter((x): x is string => typeof x === 'string' && re.test(x)))].slice(0, max)
        : [];
    const skillIds = ids(src.skillIds, MAX_PROJECT_SKILLS, /^([0-9a-f-]{36}|starter:[a-z0-9-]{1,80})$/i);
    const referenceIds = ids(src.referenceIds, MAX_PROJECT_REFERENCES, /^[0-9a-f-]{36}$/i);
    if (skillIds.length) out.skillIds = skillIds;
    if (src.skillsChosen === true) out.skillsChosen = true;
    if (referenceIds.length) out.referenceIds = referenceIds;
    const userScript =
      typeof src.userScript === 'string' ? src.userScript.replace(/\r/g, '').trim().slice(0, 8000) : '';
    if (userScript) out.userScript = userScript;
    const extraAssetKeys = Array.isArray(src.extraAssetKeys)
      ? [...new Set(src.extraAssetKeys.filter((k): k is string => typeof k === 'string'))]
          .filter((k) => k.length <= 500 && /^(studio|products)\/[0-9a-f-]{36}\//.test(k) && !k.includes('..'))
          .slice(0, MAX_PROJECT_ASSETS)
      : [];
    if (extraAssetKeys.length) out.extraAssetKeys = extraAssetKeys;
    // What each own file is (kind, note, size): only for the files still in the brief.
    const infoIn = isPlainObject(src.extraAssetInfo) ? (src.extraAssetInfo as Record<string, unknown>) : {};
    const info: Record<string, StudioExtraAssetInfo> = {};
    for (const key of extraAssetKeys) {
      const i = infoIn[key];
      if (!isPlainObject(i)) continue;
      const v = i as Record<string, unknown>;
      const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);
      info[key] = {
        kind: v.kind === 'video' ? 'video' : 'image',
        note: cleanAssetNote(v.note),
        fileName: typeof v.fileName === 'string' ? v.fileName.slice(0, 120) : null,
        width: n(v.width),
        height: n(v.height),
        durationSec: n(v.durationSec),
      };
    }
    if (Object.keys(info).length) out.extraAssetInfo = info;
    // @product chips in the brief, instructions or own script add those products.
    const mentioned = [out.brief, out.instructions, out.userScript].flatMap(
      (t) => parseProductMentions(t).productIds,
    );
    if (mentioned.length) {
      out.productIds = [...new Set([...(out.productIds ?? []), ...mentioned])].slice(0, 5);
    }
    if (TONES.includes(src.tone as (typeof TONES)[number])) {
      out.tone = src.tone as StudioScriptSource['tone'];
    }
    return out;
  }
}
