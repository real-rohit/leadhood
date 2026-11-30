import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { marketingMaterials } from '../../../core/database/schema/marketing_materials.js';
import { marketingVideos } from '../../../core/database/schema/marketing_videos.js';
import {
  studioTakes,
  studioTranslations,
} from '../../../core/database/schema/video_studio.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { downloadClipToTempFile } from '../providers/video-provider.http.js';
import { probeMedia, runFfmpeg } from '../render/ffmpeg-runner.js';
import {
  STUDIO_ASPECTS,
  STUDIO_JOBS,
  STUDIO_MAX_TAKE_BYTES,
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_OPS,
  STUDIO_QUEUE,
  studioAiDryRun,
  type StudioAspect,
} from '../studio.types.js';
import {
  STUDIO_USABLE_TAKE_STATUSES,
  VideoStudioService,
  type StudioActor,
  type StudioProjectRow,
} from '../video-studio.service.js';
import { ElevenLabsDubbingProvider } from './elevenlabs-dubbing.provider.js';
import { HeygenTranslationProvider } from './heygen-translation.provider.js';
import { MockTranslationProvider } from './mock-translation.provider.js';
import { StudioReviewService } from '../review/studio-review.service.js';
import { isKeepEdit, KEEP_EDIT_BUILD } from './studio-keep-edit.util.js';
import {
  mergeLanguages,
  nextTranslationAction,
  pickTranslationProvider,
  pollDelayMs,
  resolveTarget,
  translatedTitle,
  translateQuote,
  translationProgress,
  translationStatusText,
  ELEVENLABS_DUB_MODEL,
  TRANSLATE_MAX_SECONDS,
  TRANSLATE_MAX_TARGETS,
  type StudioTranslationProviderId,
  type TranslateQuote,
} from './studio-translate.util.js';
import type { StudioTranslationProvider } from './translation-provider.port.js';

export type StudioTranslationRow = typeof studioTranslations.$inferSelect;

export interface StudioTranslationJobData {
  orgId: string;
  translationId: string;
}

export const STUDIO_TRANSLATION_SOCKET_EVENT = 'studio:translation:updated';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANGUAGE = /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/;
/** The provider downloads the video from this link; HeyGen can queue for a while. */
const SOURCE_LINK_SECONDS = 6 * 60 * 60;
const JOB_OPTS = { removeOnComplete: 200, removeOnFail: 500 };
const LIBRARY_LIMIT = 60;

export type StudioTranslateSource = 'final' | 'take';

export interface StudioImportInput {
  /** A finished video from the library (marketing_videos id). */
  libraryVideoId?: string;
  /** A keep-edit project whose video was uploaded (POST projects/:id/takes): start its edit. */
  projectId?: string;
  title?: string;
  language?: string;
  aspect?: string;
}

export interface StudioTranslateInput {
  /** Codes ("en") or names from GET translate/languages. */
  targets: string[];
  lipSync?: boolean;
  /** Translated captions on the new video (from its own transcript). Default on. */
  keepCaptions?: boolean;
  /** final = the rendered video, take = the uploaded / recorded video. Default: final if made. */
  source?: StudioTranslateSource;
  provider?: StudioTranslationProviderId;
  /** Required for the start: true, and confirmCostUsd ≥ the quoted total when it costs money. */
  confirm?: boolean;
  confirmCostUsd?: number;
  /** One key per confirmed start (FR-26): a double click starts and charges each language once. */
  idempotencyKey?: string;
}

export interface ResolvedSource {
  kind: StudioTranslateSource;
  key: string;
  seconds: number;
  mime: string;
}

/**
 * "Edit my video" and "Translate" (docs/video-studio/translate.md).
 *
 * Import: a finished video (uploaded through the take upload, or picked from the library) becomes
 * a keep-edit project: the whole video as one A-roll clip, captions from its transcript.
 *
 * Translate: a project's video (the final render or the source take) into other languages. HeyGen
 * (Connected Apps OAuth MCP, never an API key) translates the voice and redraws the lips; with lip
 * sync off HeyGen translates the voice only, or ElevenLabs dubs it. Each language becomes a NEW
 * keep-edit project "<title> (English)" with its own captions, so it is reviewed and commented on
 * like any video. The cost is shown first and must be confirmed. The job runs on the studio queue.
 */
@Injectable()
export class StudioTranslationService {
  private readonly logger = new Logger(StudioTranslationService.name);
  private readonly mock = new MockTranslationProvider();

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly studio: VideoStudioService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    @InjectQueue(STUDIO_QUEUE) private readonly queue: Queue,
    @Optional() private readonly heygen?: HeygenTranslationProvider,
    @Optional() private readonly elevenlabs?: ElevenLabsDubbingProvider,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly review?: StudioReviewService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The provider that really runs (the mock in a dry run). */
  provider(id: StudioTranslationProviderId): StudioTranslationProvider {
    if (studioAiDryRun() || id === 'mock') return this.mock;
    const p = id === 'heygen' ? this.heygen : this.elevenlabs;
    if (!p) throw new BadRequestException(`${id} is not set up on this server.`);
    return p;
  }

  // ================================================================ import ("Edit my video")

  /** Finished videos of the library this org can start from (newest first). */
  async library(orgId: string) {
    await this.studio.assertEnabled(orgId);
    const rows = await this.db
      .select({
        id: marketingVideos.id,
        template: marketingVideos.template,
        aspect: marketingVideos.aspect,
        durationSeconds: marketingVideos.durationSeconds,
        options: marketingVideos.options,
        createdAt: marketingVideos.createdAt,
        name: marketingMaterials.name,
        storageKey: marketingMaterials.storageKey,
        url: marketingMaterials.url,
      })
      .from(marketingVideos)
      .innerJoin(marketingMaterials, eq(marketingMaterials.id, marketingVideos.materialId))
      .where(
        and(
          eq(marketingVideos.organizationId, orgId),
          eq(marketingMaterials.organizationId, orgId),
          eq(marketingVideos.status, 'done'),
          eq(marketingMaterials.mediaType, 'video'),
          isNotNull(marketingMaterials.storageKey),
        ),
      )
      .orderBy(desc(marketingVideos.createdAt))
      .limit(LIBRARY_LIMIT);
    return {
      videos: rows.map((r) => ({
        id: r.id,
        title: r.name,
        template: r.template,
        aspect: r.aspect,
        durationSec: Number(r.durationSeconds) || null,
        studioProjectId: (r.options as { studio?: { projectId?: string } })?.studio?.projectId ?? null,
        url: r.url,
        createdAt: r.createdAt,
      })),
    };
  }

  /**
   * POST video-studio/projects/import.
   * - libraryVideoId: copies that library video into a new keep-edit project and starts its edit.
   * - projectId: the keep-edit project's video is uploaded: starts its edit.
   * - neither: a new, empty keep-edit project; upload the video with POST projects/:id/takes,
   *   then call this again with projectId.
   */
  async importVideo(orgId: string, actor: StudioActor, input: StudioImportInput) {
    await this.studio.assertEnabled(orgId);
    if (input?.libraryVideoId && input?.projectId) {
      throw new BadRequestException('Give a library video or a project, not both.');
    }
    if (input?.projectId) return this.startKeptEdit(orgId, actor, input.projectId);
    if (input?.libraryVideoId) return this.importLibraryVideo(orgId, actor, input);
    const project = await this.newKeepEditProject(orgId, actor, {
      title: input?.title || 'My video',
      aspect: input?.aspect,
      language: input?.language,
    });
    return { project, next: 'upload' as const };
  }

  private async startKeptEdit(orgId: string, actor: StudioActor, projectId: string) {
    const project = await this.ownProject(orgId, projectId);
    if (!isKeepEdit(project)) {
      throw new BadRequestException('This video is not an "Edit my video" project.');
    }
    const takes = await this.studio.takesOf(projectId);
    if (!takes.some((t) => STUDIO_USABLE_TAKE_STATUSES.includes(t.status) && t.storageKey)) {
      throw new BadRequestException('Upload the video first.');
    }
    const view = await this.studio.process(orgId, actor, projectId, { fromStep: 'proxy' });
    return { project: view, next: 'processing' as const };
  }

  private async importLibraryVideo(orgId: string, actor: StudioActor, input: StudioImportInput) {
    const id = String(input.libraryVideoId || '');
    if (!UUID.test(id)) throw new NotFoundException('Library video not found.');
    const [video] = await this.db
      .select({
        id: marketingVideos.id,
        aspect: marketingVideos.aspect,
        status: marketingVideos.status,
        durationSeconds: marketingVideos.durationSeconds,
        name: marketingMaterials.name,
        storageKey: marketingMaterials.storageKey,
        mimeType: marketingMaterials.mimeType,
        fileSize: marketingMaterials.fileSize,
      })
      .from(marketingVideos)
      .innerJoin(marketingMaterials, eq(marketingMaterials.id, marketingVideos.materialId))
      .where(
        and(
          eq(marketingVideos.id, id),
          eq(marketingVideos.organizationId, orgId),
          eq(marketingMaterials.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!video) throw new NotFoundException('Library video not found.');
    if (video.status !== 'done' || !video.storageKey) {
      throw new BadRequestException('This library video is not ready yet.');
    }
    if (Number(video.durationSeconds) > STUDIO_MAX_TAKE_SECONDS + 1) {
      throw new BadRequestException(
        `Videos up to ${Math.round(STUDIO_MAX_TAKE_SECONDS / 60)} minutes can be edited here.`,
      );
    }
    if (video.fileSize && video.fileSize > STUDIO_MAX_TAKE_BYTES) {
      throw new BadRequestException('This video is too large to edit here.');
    }
    const project = await this.newKeepEditProject(orgId, actor, {
      title: input.title || video.name,
      aspect: STUDIO_ASPECTS.includes(video.aspect as StudioAspect) ? video.aspect : input.aspect,
      language: input.language,
      extra: { importedFrom: { libraryVideoId: video.id } },
    });
    try {
      await this.addTakeFromKey(orgId, actor, project.id, video.storageKey, {
        mime: video.mimeType || 'video/mp4',
        seconds: Number(video.durationSeconds) || 0,
        device: 'import',
      });
    } catch (err) {
      await this.studio.deleteProject(orgId, project.id).catch(() => undefined);
      throw err;
    }
    return this.startKeptEdit(orgId, actor, project.id);
  }

  /** A new custom project that keeps the person's edit (no auto-cut, no B-roll). */
  private async newKeepEditProject(
    orgId: string,
    actor: StudioActor,
    input: { title: string; aspect?: string | null; language?: string | null; extra?: Record<string, unknown> },
  ) {
    const created = await this.studio.createProject(orgId, actor, {
      title: input.title,
      ...(input.aspect && STUDIO_ASPECTS.includes(input.aspect as StudioAspect) ? { aspect: input.aspect } : {}),
      ...(input.language && LANGUAGE.test(input.language) ? { language: input.language } : {}),
      build: {
        presenter: KEEP_EDIT_BUILD.presenter,
        voice: KEEP_EDIT_BUILD.voice,
        scenes: KEEP_EDIT_BUILD.scenes,
        sceneTool: KEEP_EDIT_BUILD.sceneTool,
      },
    } as never);
    const row = await this.ownProject(orgId, (created as { id: string }).id);
    const settings = (row.settings ?? {}) as Record<string, unknown>;
    const build = (settings.build ?? {}) as Record<string, unknown>;
    const next = await this.studio.setState(orgId, row.id, {
      settings: { ...settings, ...(input.extra ?? {}), build: { ...build, ...KEEP_EDIT_BUILD } },
    });
    return this.studio.projectView(next ?? row);
  }

  /** Copies a stored video into the project as its take (the library file stays where it is). */
  /**
   * Auto edit: the newest usable camera / uploaded take of another project of the org, copied as
   * the take of `toProjectId` (the original file stays where it is). Nothing is charged.
   */
  async copyTakeFromProject(orgId: string, actor: StudioActor, fromProjectId: string, toProjectId: string) {
    await this.ownProject(orgId, fromProjectId);
    const take = [...(await this.studio.takesOf(fromProjectId))]
      .reverse()
      .find((t) => STUDIO_USABLE_TAKE_STATUSES.includes(t.status) && t.storageKey && t.device !== 'tts' && t.device !== 'avatar');
    if (!take?.storageKey) throw new BadRequestException('That video has no uploaded or recorded video to use.');
    return this.addTakeFromKey(orgId, actor, toProjectId, take.storageKey, {
      mime: take.mimeType || 'video/mp4',
      seconds: Number(take.durationSec) || 0,
      device: 'import',
    });
  }

  private async addTakeFromKey(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    sourceKey: string,
    opts: { mime: string; seconds: number; device: string },
  ) {
    const dir = await fsp.mkdtemp(join(tmpdir(), 'ventaiq-studio-import-'));
    try {
      const file = join(dir, 'video');
      if (!(await this.storage.downloadToFile(sourceKey, file))) {
        throw new BadRequestException('The video file was not found.');
      }
      return await this.saveTakeFile(orgId, actor, projectId, file, opts);
    } finally {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async saveTakeFile(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    file: string,
    opts: { mime: string; seconds: number; device: string },
  ) {
    const { size } = await fsp.stat(file);
    if (size > STUDIO_MAX_TAKE_BYTES) throw new BadRequestException('This video is too large to edit here.');
    let seconds = opts.seconds;
    let width: number | null = null;
    let height: number | null = null;
    try {
      const info = await probeMedia(file);
      if (info.durationMs) seconds = info.durationMs / 1000;
      width = info.width || null;
      height = info.height || null;
    } catch {
      // ffprobe missing (tests): the saved length is used; the proxy step measures it again.
    }
    const ext = opts.mime.includes('quicktime') ? 'mov' : opts.mime.includes('webm') ? 'webm' : 'mp4';
    const key = this.storage.buildObjectKey(
      'studio',
      orgId,
      projectId,
      'takes',
      `take-1-${opts.device}-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`,
    );
    await this.storage.uploadFile(key, file, opts.mime);
    const [take] = await this.db
      .insert(studioTakes)
      .values({
        organizationId: orgId,
        projectId,
        takeNumber: 1,
        status: 'uploaded',
        storageKey: key,
        mimeType: opts.mime,
        sizeBytes: size,
        durationSec: seconds > 0 ? String(Math.round(seconds * 1000) / 1000) : null,
        width,
        height,
        device: opts.device,
        createdBy: actor?.userId ?? null,
      })
      .returning();
    await this.studio.setState(orgId, projectId, { status: 'recorded', error: null });
    return take;
  }

  // ================================================================ translate

  /** GET video-studio/translate/languages */
  async languages(orgId: string) {
    await this.studio.assertEnabled(orgId);
    const dry = studioAiDryRun();
    const heygenOn = dry || (!!this.heygen && (await this.heygen.isAvailable(orgId).catch(() => false)));
    const elevenOn = dry || (!!this.elevenlabs && (await this.elevenlabs.isAvailable(orgId).catch(() => false)));
    const names = heygenOn && !dry && this.heygen ? await this.heygen.languages(orgId) : null;
    const list = mergeLanguages(heygenOn ? (names ?? []) : null).filter(
      (l) => (heygenOn && l.heygen) || (elevenOn && l.elevenlabs),
    );
    return {
      languages: list.map((l) => ({
        id: l.id,
        code: l.code,
        name: l.name,
        lipSync: heygenOn && !!l.heygen,
        voiceOnly: (heygenOn && !!l.heygen) || (elevenOn && !!l.elevenlabs),
      })),
      providers: { heygen: heygenOn, elevenlabs: elevenOn },
      dryRun: dry,
    };
  }

  /** POST video-studio/projects/:id/translate/quote: what it costs, before anything is sent. */
  async quote(orgId: string, projectId: string, input: StudioTranslateInput) {
    await this.studio.assertEnabled(orgId);
    const project = await this.ownProject(orgId, projectId);
    return this.plan(orgId, project, input);
  }

  private async plan(orgId: string, project: StudioProjectRow, input: StudioTranslateInput) {
    const lipSync = input?.lipSync !== false;
    const wanted = Array.isArray(input?.targets) ? input.targets : [];
    if (!wanted.length) throw new BadRequestException('Pick at least one language.');
    if (wanted.length > TRANSLATE_MAX_TARGETS) {
      throw new BadRequestException(`Pick at most ${TRANSLATE_MAX_TARGETS} languages at a time.`);
    }
    const dry = studioAiDryRun();
    const heygenOn = dry || (!!this.heygen && (await this.heygen.isAvailable(orgId).catch(() => false)));
    const elevenOn = !!this.elevenlabs && (await this.elevenlabs.isAvailable(orgId).catch(() => false));
    const picked = pickTranslationProvider({
      lipSync,
      asked: input?.provider ?? null,
      heygen: heygenOn,
      elevenlabs: elevenOn || dry,
    });
    if (!picked.provider) throw new BadRequestException(picked.why);
    const provider = picked.provider;
    const heygenNames = provider === 'heygen' && !dry && this.heygen ? await this.heygen.languages(orgId) : null;
    const list = mergeLanguages(provider === 'heygen' ? (heygenNames ?? []) : null);
    const targets = [];
    const seen = new Set<string>();
    for (const w of wanted) {
      const t = resolveTarget(String(w), list);
      if (!t) throw new BadRequestException(`"${String(w).slice(0, 40)}" is not a language we can translate into.`);
      const providerName = provider === 'elevenlabs' ? t.elevenlabs : t.heygen ?? t.name;
      if (!providerName) {
        throw new BadRequestException(`${t.name} needs HeyGen. Connect it in Settings → Connected Apps.`);
      }
      if (seen.has(providerName)) continue;
      seen.add(providerName);
      targets.push({ id: t.id, code: t.code, name: t.name, providerName });
    }
    const sameLanguage = targets.find((t) => t.code === project.language && !t.name.includes('('));
    if (sameLanguage && targets.length === 1) {
      throw new BadRequestException(`This video is already in ${sameLanguage.name}.`);
    }
    const source = await this.resolveSource(orgId, project, input?.source);
    if (!(source.seconds > 0)) {
      throw new BadRequestException('The length of this video is not known yet. Run the AI edit or render it first.');
    }
    if (source.seconds > TRANSLATE_MAX_SECONDS) {
      throw new BadRequestException(`Videos up to ${TRANSLATE_MAX_SECONDS / 60} minutes can be translated.`);
    }
    // ElevenLabs on a key the org saved itself: it pays ElevenLabs, 0 Leadhood credits.
    const ownKey = provider === 'elevenlabs' && !dry ? await this.elevenLabsOwnKey(orgId) : false;
    const quote = await translateQuote({
      seconds: source.seconds,
      targets: targets.length,
      provider,
      dryRun: dry,
      ownKey,
      // The System Console "elevenlabs:dubbing" price when there is one: the charge is this quote.
      priceUsd: (seconds, tableUsd) => this.ai.mediaQuoteUsd('elevenlabs', ELEVENLABS_DUB_MODEL, { seconds }, tableUsd),
    });
    const limit = provider === 'heygen' && !dry ? await this.heygenMinuteRoom(orgId, quote.planMinutes) : null;
    return {
      projectId: project.id,
      source: { kind: source.kind, seconds: Math.round(source.seconds * 10) / 10 },
      provider,
      lipSync: provider === 'elevenlabs' ? false : lipSync,
      keepCaptions: input?.keepCaptions !== false,
      targets: targets.map(({ providerName: _p, ...t }) => t),
      quote,
      credits: quote.totalUsd > 0 && !quote.ownKey ? await this.ai.estimateCredits(quote.totalUsd) : 0,
      canStart: !limit,
      why: limit,
      // Internal: what start() needs.
      _source: source,
      _targets: targets,
    };
  }

  /** null = fits in the HeyGen monthly minute limit, else the reason it does not. */
  private async heygenMinuteRoom(orgId: string, minutes: number): Promise<string | null> {
    const cap = (await this.heygen?.minuteCap(orgId)) ?? null;
    if (cap === null) return null;
    if (cap === 0) return 'The monthly HeyGen limit is 0 minutes. Raise it in Settings → Connected Apps.';
    const start = new Date();
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
    const rows = await this.db
      .select({ seconds: studioTranslations.sourceSeconds })
      .from(studioTranslations)
      .where(
        and(
          eq(studioTranslations.organizationId, orgId),
          eq(studioTranslations.provider, 'heygen'),
          eq(studioTranslations.dryRun, false),
          inArray(studioTranslations.status, ['submitting', 'translating', 'importing', 'done']),
          gte(studioTranslations.createdAt, start),
        ),
      );
    const used = Math.ceil(rows.reduce((s, r) => s + Number(r.seconds || 0), 0) / 6) / 10;
    return used + minutes > cap
      ? `This would pass the monthly limit of ${cap} HeyGen minutes (${used} used by translations). Raise it in Settings → Connected Apps.`
      : null;
  }

  /** POST video-studio/projects/:id/translate: starts one job per language (after the confirm). */
  async start(orgId: string, actor: StudioActor, projectId: string, input: StudioTranslateInput) {
    await this.studio.assertEnabled(orgId);
    const project = await this.ownProject(orgId, projectId);
    const planned = await this.plan(orgId, project, input);
    if (input?.confirm !== true) {
      throw new BadRequestException({
        message: 'Check the cost and confirm to start the translation.',
        code: 'TRANSLATE_CONFIRM_REQUIRED',
        quote: planned.quote,
      });
    }
    if (!planned.canStart) throw new BadRequestException(planned.why);
    const total = planned.quote.totalUsd;
    if (total > 0) {
      const confirmed = typeof input.confirmCostUsd === 'number' && Number.isFinite(input.confirmCostUsd)
        ? input.confirmCostUsd
        : -1;
      if (confirmed + 0.005 < total) {
        throw new BadRequestException({
          message: 'This translation uses AI credits. Confirm the cost to start.',
          code: 'TRANSLATE_COST_NOT_CONFIRMED',
          quote: planned.quote,
        });
      }
      // The paid path: refused before anything is sent when it would pass a credit or budget cap.
      await this.ai.assertStudioSpendAllowed(orgId, total, STUDIO_OPS.translate, { ownKey: planned.quote.ownKey === true });
    }
    const running = await this.db
      .select({ id: studioTranslations.id, target: studioTranslations.targetLanguage })
      .from(studioTranslations)
      .where(
        and(
          eq(studioTranslations.organizationId, orgId),
          eq(studioTranslations.sourceProjectId, project.id),
          inArray(studioTranslations.status, ['queued', 'submitting', 'translating', 'importing']),
        ),
      );
    const busy = new Set(running.map((r) => r.target));
    const runs = this.studio.runs;
    const keyOf = (code: string) => (input.idempotencyKey ? `${input.idempotencyKey}:${code}`.slice(0, 120) : undefined);
    if (runs && input.idempotencyKey) {
      // The same confirmed start again: the translations it already started, nothing new.
      const prior = (
        await Promise.all(planned._targets.map((t) => runs.existing(orgId, keyOf(t.code))))
      ).filter((r): r is NonNullable<typeof r> => !!r?.targetId);
      if (prior.length) {
        const rows = await this.rowsByIds(orgId, prior.map((r) => r.targetId as string));
        return { translations: rows.map((r) => this.view(r)), quote: planned.quote };
      }
    }
    const dry = studioAiDryRun();
    const jobs: StudioTranslationRow[] = [];
    for (const t of planned._targets) {
      if (busy.has(t.providerName)) {
        throw new ConflictException(`This video is already being translated into ${t.name}.`);
      }
    }
    for (const t of planned._targets) {
      const [row] = await this.db
        .insert(studioTranslations)
        .values({
          organizationId: orgId,
          createdBy: actor?.userId ?? null,
          sourceProjectId: project.id,
          sourceKind: planned._source.kind,
          sourceKey: planned._source.key,
          sourceSeconds: String(Math.round(planned._source.seconds * 1000) / 1000),
          sourceLanguage: project.language,
          targetLanguage: t.providerName,
          targetCode: t.code,
          provider: planned.provider,
          lipSync: planned.lipSync,
          keepCaptions: planned.keepCaptions,
          status: 'queued',
          estimatedUsd: String(planned.quote.perLanguageUsd),
          dryRun: dry,
          meta: { targetName: t.name, sourceTitle: project.title, sourceMime: planned._source.mime },
        })
        .returning();
      jobs.push(row);
      if (runs && total > 0) {
        const { run } = await runs.begin({
          organizationId: orgId,
          userId: actor?.userId ?? null,
          projectId: project.id,
          kind: 'translation',
          targetId: row.id,
          idempotencyKey: keyOf(t.code),
          estimateUsd: planned.quote.perLanguageUsd,
        });
        await runs.markRunning(run.id);
      }
      try {
        await this.queue.add(
          STUDIO_JOBS.translate,
          { orgId, translationId: row.id } satisfies StudioTranslationJobData,
          { ...JOB_OPTS, jobId: `studio-translate-${row.id}-0` },
        );
      } catch (err) {
        await this.fail(row, 'The translation could not be started. Try again in a moment.');
        this.logger.error(`Translation ${row.id} not queued: ${(err as Error).message}`);
      }
    }
    this.logger.log(
      `Studio translation of project ${project.id} into ${planned._targets.map((t) => t.providerName).join(', ')} via ${planned.provider} by ${actor?.userId ?? 'unknown'}`,
    );
    const fresh = await this.rowsByIds(orgId, jobs.map((j) => j.id));
    return { translations: fresh.map((r) => this.view(r)), quote: planned.quote };
  }

  /** GET video-studio/translations/:jobId */
  async get(orgId: string, id: string) {
    await this.studio.assertEnabled(orgId);
    return this.view(await this.row(orgId, id));
  }

  /** The translations of one project (newest first), for the Translate panel. */
  async listForProject(orgId: string, projectId: string) {
    await this.studio.assertEnabled(orgId);
    await this.ownProject(orgId, projectId);
    const rows = await this.db
      .select()
      .from(studioTranslations)
      .where(and(eq(studioTranslations.organizationId, orgId), eq(studioTranslations.sourceProjectId, projectId)))
      .orderBy(desc(studioTranslations.createdAt))
      .limit(30);
    return { translations: rows.map((r) => this.view(r)) };
  }

  view(r: StudioTranslationRow) {
    const meta = (r.meta ?? {}) as Record<string, unknown>;
    return {
      id: r.id,
      sourceProjectId: r.sourceProjectId,
      source: r.sourceKind,
      targetLanguage: r.targetLanguage,
      targetName: (meta.targetName as string) || r.targetLanguage,
      targetCode: r.targetCode,
      provider: r.provider,
      lipSync: r.lipSync,
      keepCaptions: r.keepCaptions,
      status: r.status,
      statusText: translationStatusText(r.status, r.lipSync),
      progress: translationProgress(r.status, r.polls),
      resultProjectId: r.resultProjectId,
      estimatedUsd: Number(r.estimatedUsd) || 0,
      costUsd: Number(r.costUsd) || 0,
      dryRun: r.dryRun,
      error: r.error,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    };
  }

  // ================================================================ the queue job

  /** One step of a translation: send, poll (re-queued with a delay) or bring the result in. */
  async runJob(data: StudioTranslationJobData): Promise<{ status: string }> {
    const row = await this.findRow(data.orgId, data.translationId);
    if (!row) return { status: 'missing' };
    if (!(await this.studio.isEnabled(row.organizationId))) {
      await this.fail(row, 'The Video Studio is turned off for this organization.');
      return { status: 'failed' };
    }
    const action = nextTranslationAction(row);
    try {
      switch (action.kind) {
        case 'stop':
          return { status: row.status };
        case 'fail':
          await this.fail(row, action.error);
          return { status: 'failed' };
        case 'submit':
          return await this.submit(row);
        case 'poll':
          return await this.pollOnce(row);
        case 'import':
          return await this.importResult(row, null);
      }
    } catch (err) {
      this.logger.error(`Translation ${row.id} failed: ${(err as Error)?.message}`, (err as Error)?.stack);
      await this.fail(row, readable(err));
      return { status: 'failed' };
    }
  }

  private async submit(row: StudioTranslationRow) {
    // Claimed first: if this run dies while sending, the next run fails it instead of sending again.
    const [claimed] = await this.db
      .update(studioTranslations)
      .set({ status: 'submitting', updatedAt: new Date() })
      .where(and(eq(studioTranslations.id, row.id), eq(studioTranslations.status, 'queued')))
      .returning();
    if (!claimed) return { status: 'skipped' };
    this.emit(claimed);
    const provider = this.provider(row.provider as StudioTranslationProviderId);
    const videoUrl = await this.sourceLink(row);
    const meta = (row.meta ?? {}) as Record<string, unknown>;
    // Whose ElevenLabs key sends the dub, read just before it is sent: the charge follows it.
    const ownKey =
      row.provider === 'elevenlabs' && !row.dryRun ? await this.elevenLabsOwnKey(row.organizationId) : false;
    const started = await provider.start(row.organizationId, {
      videoUrl,
      targetLanguage: row.targetLanguage,
      sourceLanguage: row.sourceLanguage,
      lipSync: row.lipSync,
      title: translatedTitle(String(meta.sourceTitle || 'Video'), String(meta.targetName || row.targetLanguage)),
      seconds: Number(row.sourceSeconds) || 0,
    });
    const next = await this.save(row.id, {
      status: 'translating',
      providerJobId: started.jobId,
      submittedAt: new Date(),
      meta: { ...meta, ownKey },
    });
    await this.requeue(next, pollDelayMs(0));
    return { status: 'translating' };
  }

  private async pollOnce(row: StudioTranslationRow) {
    const provider = this.provider(row.provider as StudioTranslationProviderId);
    const result = await provider.poll(row.organizationId, String(row.providerJobId), row.targetLanguage);
    if (!result.done) {
      const next = await this.save(row.id, { status: 'translating', polls: row.polls + 1 });
      await this.requeue(next, pollDelayMs(row.polls + 1));
      return { status: 'translating' };
    }
    if ('error' in result) {
      await this.fail(row, result.error);
      return { status: 'failed' };
    }
    const next = await this.save(row.id, {
      status: 'importing',
      polls: row.polls + 1,
      ...(typeof result.costUsd === 'number' ? { costUsd: String(result.costUsd) } : {}),
    });
    return this.importResult(next, result);
  }

  /** The translated file → a new keep-edit project, whose AI edit (captions) starts at once. */
  private async importResult(
    row: StudioTranslationRow,
    result: { file?: { path: string; mime: string }; url?: string; costUsd?: number } | null,
  ) {
    const orgId = row.organizationId;
    const dir = await fsp.mkdtemp(join(tmpdir(), 'ventaiq-studio-translate-'));
    const tempFiles: string[] = [];
    try {
      let file = join(dir, 'translated.mp4');
      let mime = 'video/mp4';
      if (result?.file) {
        tempFiles.push(result.file.path);
        if (result.file.mime.startsWith('audio/')) {
          // A voice track only: put it under the original picture.
          const src = join(dir, 'source');
          if (!(await this.storage.downloadToFile(row.sourceKey, src))) throw new Error('The source video is gone.');
          await runFfmpeg(
            ['-y', '-i', src, '-i', result.file.path, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-shortest', file],
            { cwd: dir, durationMs: (Number(row.sourceSeconds) || 60) * 1000, timeoutMs: 10 * 60_000 },
          );
        } else {
          file = result.file.path;
          mime = result.file.mime || mime;
        }
      } else if (result?.url) {
        const got = await downloadClipToTempFile(result.url, { maxBytes: STUDIO_MAX_TAKE_BYTES });
        tempFiles.push(got.path);
        file = got.path;
        mime = got.mime && got.mime.startsWith('video/') ? got.mime : mime;
      } else if (row.resultKey) {
        // A run that stopped while importing: the file was already stored.
        if (!(await this.storage.downloadToFile(row.resultKey, file))) throw new Error('The translated video is gone.');
      } else {
        // Test mode: the "translation" is the source video itself.
        if (!(await this.storage.downloadToFile(row.sourceKey, file))) throw new Error('The source video is gone.');
        mime = String(((row.meta ?? {}) as Record<string, unknown>).sourceMime || mime);
      }

      const source = row.sourceProjectId ? await this.studio.findProject(orgId, row.sourceProjectId) : null;
      const meta = (row.meta ?? {}) as Record<string, unknown>;
      const actor: StudioActor = { userId: row.createdBy ?? null, role: 'owner' };
      const project = await this.newKeepEditProject(orgId, actor, {
        title: translatedTitle(String(meta.sourceTitle || source?.title || 'My video'), String(meta.targetName || row.targetLanguage)),
        aspect: source?.aspect,
        language: row.targetCode,
        extra: {
          translation: {
            translationId: row.id,
            fromProjectId: row.sourceProjectId,
            language: row.targetLanguage,
            provider: row.provider,
            lipSync: row.lipSync,
          },
          ...(row.keepCaptions ? {} : { captions: false }),
        },
      });
      const take = await this.saveTakeFile(orgId, actor, project.id, file, {
        mime,
        seconds: Number(row.sourceSeconds) || 0,
        device: 'translated',
      });
      const paid = row.provider === 'elevenlabs' && !row.dryRun;
      const costUsd = paid ? Number(row.estimatedUsd) || 0 : 0;
      if (paid && costUsd > 0) {
        await this.ai
          .logMediaUsage(orgId, {
            operationType: STUDIO_OPS.translate,
            vendor: 'elevenlabs',
            model: ELEVENLABS_DUB_MODEL,
            seconds: Number(row.sourceSeconds) || 0,
            costUsd,
            userId: row.createdBy ?? null,
            metadata: { translationId: row.id, projectId: project.id },
            // Sent with the org's own ElevenLabs key: billed 'byok', 0 credits.
            ownKey: meta.ownKey === true,
          })
          .catch((err) => this.logger.warn(`Translation ${row.id}: usage not logged: ${(err as Error).message}`));
      }
      const done = await this.save(row.id, {
        status: 'done',
        resultProjectId: project.id,
        resultKey: take.storageKey,
        costUsd: String(costUsd),
        finishedAt: new Date(),
        error: null,
      });
      // The source project's history shows where its translation went (the versions panel).
      await this.recordOnSource(row, actor, String(meta.targetName || row.targetLanguage), project.title);
      // The new video's own AI edit: transcript in the new language → captions, one A-roll clip.
      await this.studio
        .process(orgId, actor, project.id, { fromStep: 'proxy' })
        .catch((err) => this.logger.warn(`Translation ${row.id}: the new video's edit did not start: ${(err as Error).message}`));
      this.emit(done);
      return { status: 'done' };
    } finally {
      for (const f of tempFiles) await fsp.rm(f, { force: true }).catch(() => undefined);
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // ================================================================ helpers

  /**
   * A version on the SOURCE project: "Translated to English → <new title>". A source without a
   * timeline (or the review module not loaded) only logs: the translation itself is done.
   */
  private async recordOnSource(
    row: StudioTranslationRow,
    actor: StudioActor,
    languageName: string,
    newTitle: string,
  ): Promise<void> {
    if (!row.sourceProjectId || !this.review) return;
    try {
      const version = await this.review.createVersion(
        row.organizationId,
        actor,
        row.sourceProjectId,
        translationVersionNote(languageName, newTitle),
      );
      await this.save(row.id, {
        meta: { ...((row.meta ?? {}) as Record<string, unknown>), sourceVersionNumber: version.number },
      });
    } catch (err) {
      this.logger.warn(
        `Translation ${row.id}: no version saved on source project ${row.sourceProjectId}: ${(err as Error).message}`,
      );
    }
  }

  private async resolveSource(
    orgId: string,
    project: StudioProjectRow,
    wanted?: StudioTranslateSource,
  ): Promise<ResolvedSource> {
    if (wanted !== undefined && wanted !== 'final' && wanted !== 'take') {
      throw new BadRequestException('source must be "final" or "take".');
    }
    if (wanted !== 'take' && project.videoId) {
      const [v] = await this.db
        .select({
          status: marketingVideos.status,
          durationSeconds: marketingVideos.durationSeconds,
          storageKey: marketingMaterials.storageKey,
          mimeType: marketingMaterials.mimeType,
        })
        .from(marketingVideos)
        .innerJoin(marketingMaterials, eq(marketingMaterials.id, marketingVideos.materialId))
        .where(and(eq(marketingVideos.id, project.videoId), eq(marketingVideos.organizationId, orgId)))
        .limit(1);
      if (v?.status === 'done' && v.storageKey) {
        return { kind: 'final', key: v.storageKey, seconds: Number(v.durationSeconds) || 0, mime: v.mimeType || 'video/mp4' };
      }
    }
    if (wanted === 'final') throw new BadRequestException('Render the video first, or translate the uploaded video.');
    const takes = (await this.studio.takesOf(project.id)).filter(
      (t) => STUDIO_USABLE_TAKE_STATUSES.includes(t.status) && t.storageKey,
    );
    // A kept edit or a single take: that video. Several takes: the newest one.
    const take = takes[takes.length - 1];
    if (!take?.storageKey) throw new BadRequestException('This project has no video to translate yet.');
    return {
      kind: 'take',
      key: take.storageKey,
      seconds: Number(take.durationSec) || 0,
      mime: take.mimeType || 'video/mp4',
    };
  }

  /** A link the provider can download (cloud storage), or a clear refusal. */
  private async sourceLink(row: StudioTranslationRow): Promise<string> {
    if (row.dryRun || row.provider === 'mock') return `mock://${row.sourceKey}`;
    const key = row.sourceKey.replace(/^\/+/, '');
    const signed = await this.storage.signedDownloadUrl(key, {
      fileName: key.split('/').pop() || 'video.mp4',
      contentType: this.storage.mimeTypeForKey(key),
      expiresInSeconds: SOURCE_LINK_SECONDS,
    });
    if (signed) return signed;
    const pub = this.storage.getPublicUrl(key);
    if (pub && /^https:\/\//i.test(pub)) return pub;
    throw new Error('The translation service needs a cloud link to the video, and file storage gives none here.');
  }

  private async requeue(row: StudioTranslationRow, delay: number) {
    await this.queue.add(
      STUDIO_JOBS.translate,
      { orgId: row.organizationId, translationId: row.id } satisfies StudioTranslationJobData,
      { ...JOB_OPTS, delay, jobId: `studio-translate-${row.id}-${row.polls + 1}` },
    );
    this.emit(row);
  }

  /** The org's ElevenLabs key is one it saved itself. A failed check = Leadhood's key (credits). */
  private async elevenLabsOwnKey(orgId: string): Promise<boolean> {
    if (!this.elevenlabs) return false;
    try {
      return (await this.elevenlabs.ownKey(orgId)) === true;
    } catch {
      return false;
    }
  }

  private async save(id: string, set: Partial<typeof studioTranslations.$inferInsert>) {
    const [row] = await this.db
      .update(studioTranslations)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(studioTranslations.id, id))
      .returning();
    if (!row) throw new NotFoundException('Translation not found.');
    return row;
  }

  private async fail(row: StudioTranslationRow, error: string) {
    const failed = await this.save(row.id, {
      status: 'failed',
      error: String(error || 'The translation failed.').slice(0, 500),
      finishedAt: new Date(),
    }).catch(() => null);
    if (failed) this.emit(failed);
    // FR-25: the paid run of this language gets its credits back.
    await this.studio.runs
      ?.finishFor(row.organizationId, 'translation', row.id, 'failed', 'translation_failed')
      .catch(() => undefined);
  }

  private emit(row: StudioTranslationRow) {
    try {
      this.realtime?.emitToOrganization(row.organizationId, STUDIO_TRANSLATION_SOCKET_EVENT, this.view(row));
    } catch {
      // The screen also polls GET translations/:id.
    }
  }

  private async findRow(orgId: string, id: string): Promise<StudioTranslationRow | null> {
    if (!UUID.test(String(id || ''))) return null;
    const [row] = await this.db
      .select()
      .from(studioTranslations)
      .where(and(eq(studioTranslations.id, id), eq(studioTranslations.organizationId, orgId)))
      .limit(1);
    return row ?? null;
  }

  private async row(orgId: string, id: string): Promise<StudioTranslationRow> {
    const row = await this.findRow(orgId, id);
    if (!row) throw new NotFoundException('Translation not found.');
    return row;
  }

  private async rowsByIds(orgId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .select()
      .from(studioTranslations)
      .where(and(eq(studioTranslations.organizationId, orgId), inArray(studioTranslations.id, ids)));
  }

  private async ownProject(orgId: string, projectId: string): Promise<StudioProjectRow> {
    const project = await this.studio.findProject(orgId, projectId);
    if (!project || project.deletedAt) throw new NotFoundException('Video not found.');
    return project;
  }
}

/** The note of the source project's version that records a translation. */
export function translationVersionNote(languageName: string, newTitle: string): string {
  return `Translated to ${languageName} → ${newTitle}`.slice(0, 500);
}

/** The message a person can read. */
function readable(err: unknown): string {
  const msg = (err as Error)?.message;
  if (!msg) return 'The translation failed. Try again.';
  const body = (err as { getResponse?: () => unknown })?.getResponse?.();
  const m = body && typeof body === 'object' ? (body as { message?: unknown }).message : null;
  return String((Array.isArray(m) ? m[0] : m) || msg).slice(0, 500);
}

