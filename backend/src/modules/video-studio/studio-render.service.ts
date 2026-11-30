import { STUDIO_TRUST_ERRORS } from './studio-trust.messages.js';
import { withRenderBackground } from './background/studio-background.util.js';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import {
  marketingVideos,
  type MarketingVideoOptions,
} from '../../core/database/schema/marketing_videos.js';
import {
  studioGenerations,
  studioProjects,
  studioTakes,
} from '../../core/database/schema/video_studio.js';
import { projectPipeline } from './studio-build.util.js';
import {
  AI_LABEL_ASS_FILE,
  STUDIO_AI_TOOL_NAME,
  aiLabelArgs,
  aiLabelAss,
  watermarkRemoved,
  studioAiParts,
  studioNeedsAiLabel,
  type StudioAiPart,
} from './studio-ai-label.util.js';
import { runFfmpeg } from './render/ffmpeg-runner.js';
import { saveStudioThumb } from './render/studio-thumb.util.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';
import {
  STUDIO_DEFAULT_SETTINGS,
  type StudioAspect,
  type TimelineV1,
} from './studio.types.js';
import {
  timelineDurationMs,
  timelineMediaKeys,
  validateTimelineV1,
} from './studio-timeline.util.js';
import {
  STUDIO_RENDER_ENGINE,
  type StudioRenderEngine,
  type StudioRenderQuality,
} from './studio-render-engine.port.js';
import { StudioFallbackRenderEngine } from './studio-render-fallback.js';
import {
  STUDIO_RENDER_MAX_MS,
  STUDIO_RENDER_TIMEOUT_MS,
  isRenderMediaKeyOfOrg,
  renderMediaFileName,
} from './studio-render.util.js';
import { StudioHandoffService } from './studio-handoff.service.js';
import { StudioCaptionScriptService } from './studio-caption-script.service.js';

export interface StudioRenderResult {
  /** marketing_videos row of the final render; null for a preview. */
  videoId: string | null;
  /** marketing_materials row of the final render; null for a preview. */
  materialId: string | null;
  /** Private `studio/` key of a preview render. */
  previewKey?: string;
  durationMs: number;
  width: number;
  height: number;
}

export type StudioRenderProgress = (pct: number) => void;

/** A failure with a message that can be shown to the person as it is. */
export class StudioRenderError extends Error {}

/** Share of the progress bar the engine fills; the rest is the upload and saving. */
const ENGINE_PROGRESS_FROM = 3;
const ENGINE_PROGRESS_TO = 90;

/**
 * Renders a studio project's Timeline v1. This service only does the plumbing around the render
 * engine (studio-render-engine.port.ts): it loads the project, downloads the timeline's media to a
 * temp folder (files on disk, never a whole video in memory), calls the engine and stores the
 * result.
 *
 * - `final`: the MP4 goes to the marketing library (`products/{org}/marketing/`), a
 *   `marketing_videos` row (template `studio`) and a `marketing_materials` row are added, the
 *   project becomes `rendered`, and a social post draft is made when the project asks for it.
 * - `preview`: the 480p MP4 goes under the private `studio/` prefix; nothing else changes.
 */
@Injectable()
export class StudioRenderService {
  private readonly logger = new Logger(StudioRenderService.name);
  private readonly running = new Set<string>();
  private readonly engine: StudioRenderEngine;

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Optional()
    @Inject(STUDIO_RENDER_ENGINE)
    engine?: StudioRenderEngine,
    @Optional()
    @Inject(forwardRef(() => StudioHandoffService))
    private readonly handoff?: StudioHandoffService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
    @Optional() private readonly captionScript?: StudioCaptionScriptService,
  ) {
    // No engine wired yet = the fallback (until the vs-render engine is merged).
    this.engine = engine ?? new StudioFallbackRenderEngine();
  }

  private get db() {
    return this.database.db;
  }

  render(
    orgId: string,
    projectId: string,
    onProgress?: StudioRenderProgress,
  ): Promise<StudioRenderResult>;
  render(
    orgId: string,
    projectId: string,
    quality: StudioRenderQuality,
    onProgress?: StudioRenderProgress,
  ): Promise<StudioRenderResult>;
  async render(
    orgId: string,
    projectId: string,
    qualityOrProgress?: StudioRenderQuality | StudioRenderProgress,
    maybeProgress?: StudioRenderProgress,
  ): Promise<StudioRenderResult> {
    const quality: StudioRenderQuality =
      qualityOrProgress === 'preview' ? 'preview' : 'final';
    const onProgress =
      typeof qualityOrProgress === 'function'
        ? qualityOrProgress
        : maybeProgress;

    const lock = `${projectId}:${quality}`;
    if (this.running.has(lock)) {
      throw new StudioRenderError('This video is already being rendered.');
    }
    this.running.add(lock);
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-render-'));
    try {
      return await this.run(orgId, projectId, quality, dir, onProgress);
    } finally {
      this.running.delete(lock);
      await rm(dir, { recursive: true, force: true }).catch((e) =>
        this.logger.warn(
          `Render temp folder not removed: ${(e as Error).message}`,
        ),
      );
    }
  }

  private async run(
    orgId: string,
    projectId: string,
    quality: StudioRenderQuality,
    dir: string,
    onProgress?: StudioRenderProgress,
  ): Promise<StudioRenderResult> {
    let lastPct = -1;
    const progress = (pct: number) => {
      const whole = Math.max(lastPct, Math.min(100, Math.round(pct)));
      if (whole === lastPct) return;
      lastPct = whole;
      try {
        onProgress?.(whole);
      } catch {
        // A progress listener never fails the render.
      }
    };

    const { project, orgSettings } = await this.load(orgId, projectId);
    const checked = this.checkedTimeline(
      orgId,
      withRenderBackground(project.timeline, project.timelineMeta),
    );
    // Caption writing (Hinglish in Roman letters / Hindi in Devanagari): only the drawn words
    // change, the saved timeline keeps the words as heard. Before timelineHash, so a preview of
    // the other writing is a new file.
    const timeline = this.captionScript
      ? await this.captionScript.forRender(orgId, project, orgSettings, checked)
      : checked;
    progress(1);

    const mediaDir = join(dir, 'media');
    const workDir = join(dir, 'work');
    await mkdir(mediaDir, { recursive: true });
    await mkdir(workDir, { recursive: true });
    const outPath = join(dir, 'out.mp4');

    // Each key is downloaded once per job, however often the engine asks for it.
    const media = new Map<string, Promise<string>>();
    const resolveMedia = (key: string): Promise<string> => {
      const clean = String(key ?? '').replace(/^\/+/, '');
      let file = media.get(clean);
      if (!file) {
        file = this.download(
          orgId,
          clean,
          join(mediaDir, renderMediaFileName(clean, media.size)),
        );
        media.set(clean, file);
        // The engine sees the rejection when it awaits; this only stops an "unhandled" warning.
        file.catch(() => undefined);
      }
      return file;
    };

    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new StudioRenderError('Rendering this video took too long.'));
      }, STUDIO_RENDER_TIMEOUT_MS);
    });
    let rendered: Awaited<ReturnType<StudioRenderEngine['render']>>;
    try {
      const job = this.engine.render({
        timeline,
        resolveMedia,
        outPath,
        quality,
        workDir,
        signal: abort.signal,
        onProgress: (pct) =>
          progress(
            ENGINE_PROGRESS_FROM +
              (Math.max(0, Math.min(100, pct)) / 100) *
                (ENGINE_PROGRESS_TO - ENGINE_PROGRESS_FROM),
          ),
      });
      // After a timeout the engine's own (late) failure has nobody waiting for it.
      job.catch(() => undefined);
      rendered = await Promise.race([job, timeout]);
    } finally {
      clearTimeout(timer);
    }

    let file = await stat(outPath).catch(() => null);
    if (!file?.size) {
      throw new StudioRenderError('The render did not produce a video file.');
    }
    progress(ENGINE_PROGRESS_TO);

    // FR-28: AI-made people / scenes / voice get the visible label + metadata. Every org, always.
    const aiParts = studioAiParts({
      build: projectPipeline(project).build,
      timeline,
      takes: await this.db
        .select({
          storageKey: studioTakes.storageKey,
          proxyKey: studioTakes.proxyKey,
          device: studioTakes.device,
        })
        .from(studioTakes)
        .where(eq(studioTakes.projectId, projectId)),
    });
    const generationId = randomUUID();
    // The "Made by ventaiq.ai" mark on every video until it is paid off for this one.
    const watermark = !watermarkRemoved(project.settings);
    if (studioNeedsAiLabel(aiParts) || watermark) {
      await this.burnAiLabel(dir, outPath, {
        generationId,
        aiParts,
        watermark,
        width: rendered.width,
        height: rendered.height,
        durationMs: rendered.durationMs,
        signal: abort.signal,
      });
      file = await stat(outPath).catch(() => null);
      if (!file?.size) {
        throw new StudioRenderError('The render did not produce a video file.');
      }
    }
    progress(ENGINE_PROGRESS_TO + 4);

    if (quality === 'preview') {
      const previewKey = this.storage.buildObjectKey(
        'studio',
        orgId,
        projectId,
        'previews',
        `preview-${timelineHash(timeline)}.mp4`,
      );
      await this.storage.uploadFile(previewKey, outPath, 'video/mp4');
      progress(100);
      return {
        videoId: null,
        materialId: null,
        previewKey,
        durationMs: rendered.durationMs,
        width: rendered.width,
        height: rendered.height,
      };
    }

    const saved = await this.saveFinal(
      orgId,
      project,
      timeline,
      outPath,
      file.size,
      rendered,
    );
    if (studioNeedsAiLabel(aiParts)) {
      await this.recordGeneration(
        orgId,
        project,
        generationId,
        aiParts,
        outPath,
        file.size,
        saved,
      );
    }
    progress(98);

    if (autoDraftPost(project.settings, orgSettings)) {
      // A post draft that fails never fails the render: the video is already in the library.
      try {
        await this.handoff?.autoDraftAfterRender(orgId, projectId);
      } catch (err) {
        this.logger.warn(
          `Studio project ${projectId}: post draft after render failed: ${(err as Error).message}`,
        );
      }
    }
    progress(100);
    return {
      ...saved,
      durationMs: rendered.durationMs,
      width: rendered.width,
      height: rendered.height,
    };
  }

  /**
   * FR-28: burns "AI se bana · Leadhood" into the corner for the whole video and writes the
   * generation id + tool name into the MP4. The file at `outPath` is replaced. A failure fails the
   * render: an AI video never leaves without its label.
   */
  private async burnAiLabel(
    dir: string,
    outPath: string,
    opts: {
      generationId: string;
      aiParts: StudioAiPart[];
      watermark?: boolean;
      width: number;
      height: number;
      durationMs: number;
      signal: AbortSignal;
    },
  ): Promise<void> {
    const labelDir = join(dir, 'label');
    await mkdir(labelDir, { recursive: true });
    await writeFile(
      join(labelDir, AI_LABEL_ASS_FILE),
      aiLabelAss(
        opts.width,
        opts.height,
        opts.durationMs,
        process.env.VIDEO_STUDIO_FONT || undefined,
        { label: studioNeedsAiLabel(opts.aiParts), watermark: !!opts.watermark },
      ),
      'utf8',
    );
    const labelled = join(labelDir, 'labelled.mp4');
    try {
      await runFfmpeg(
        aiLabelArgs({
          input: outPath,
          output: labelled,
          generationId: opts.generationId,
          parts: opts.aiParts,
          fontsDir: process.env.VIDEO_STUDIO_FONTS_DIR || undefined,
          x264Preset: process.env.VIDEO_STUDIO_X264_PRESET || undefined,
          threads: Number(process.env.VIDEO_STUDIO_FFMPEG_THREADS) || undefined,
        }),
        {
          cwd: labelDir,
          durationMs: opts.durationMs,
          timeoutMs: STUDIO_RENDER_TIMEOUT_MS,
          signal: opts.signal,
        },
      );
    } catch (err) {
      this.logger.error(`AI label pass failed: ${(err as Error).message}`);
      throw new StudioRenderError(STUDIO_TRUST_ERRORS.aiLabel);
    }
    await rename(labelled, outPath);
  }

  /** FR-28 provenance row of a labelled export (a failure here never loses the video). */
  private async recordGeneration(
    orgId: string,
    project: typeof studioProjects.$inferSelect,
    generationId: string,
    aiParts: StudioAiPart[],
    outPath: string,
    sizeBytes: number,
    saved: { videoId: string; materialId: string },
  ): Promise<void> {
    try {
      const sha256 = await fileSha256(outPath);
      await this.db.insert(studioGenerations).values({
        id: generationId,
        organizationId: orgId,
        projectId: project.id,
        videoId: saved.videoId,
        materialId: saved.materialId,
        tool: STUDIO_AI_TOOL_NAME,
        aiParts,
        labelled: true,
        sha256,
        sizeBytes,
        createdBy: project.createdBy,
      });
    } catch (err) {
      this.logger.error(
        `Studio provenance row for ${generationId} (project ${project.id}) not saved: ${(err as Error).message}`,
      );
    }
  }

  private async load(orgId: string, projectId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const orgSettings = (org?.settings ?? {}) as Record<string, unknown>;
    assertVideoStudioEnabled(orgSettings);

    const [project] = await this.db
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
    if (!project) throw new StudioRenderError('This video was not found.');
    return { project, orgSettings };
  }

  /** The saved timeline, checked: a valid Timeline v1, not too long, only this org's files. */
  private checkedTimeline(orgId: string, raw: unknown): TimelineV1 {
    if (!raw) {
      throw new StudioRenderError(
        'This video has no timeline yet. Run the AI edit first.',
      );
    }
    const problems = validateTimelineV1(raw);
    if (problems.length) {
      throw new StudioRenderError(
        `The timeline cannot be rendered: ${problems[0]}`,
      );
    }
    const timeline = raw as TimelineV1;
    if (!timeline.aroll?.length) {
      throw new StudioRenderError('The timeline has no talking clips.');
    }
    if (timelineDurationMs(timeline) > STUDIO_RENDER_MAX_MS) {
      throw new StudioRenderError(
        `A studio video can be up to ${Math.floor(STUDIO_RENDER_MAX_MS / 60000)} minutes long. Shorten the timeline.`,
      );
    }
    const foreign = timelineMediaKeys(timeline).find(
      (key) => !isRenderMediaKeyOfOrg(key, orgId),
    );
    if (foreign) {
      throw new StudioRenderError(
        'The timeline uses a file that does not belong to this organization.',
      );
    }
    return timeline;
  }

  /** Streams one of the org's stored files to disk. */
  private async download(
    orgId: string,
    key: string,
    filePath: string,
  ): Promise<string> {
    if (!isRenderMediaKeyOfOrg(key, orgId)) {
      throw new StudioRenderError(
        'The timeline uses a file that does not belong to this organization.',
      );
    }
    const found = await this.storage.downloadToFile(key, filePath);
    if (!found) {
      throw new StudioRenderError(
        'A file used in the timeline was not found. Replace it in the editor and render again.',
      );
    }
    return filePath;
  }

  /** Library file + marketing_videos + marketing_materials rows; the project becomes `rendered`. */
  private async saveFinal(
    orgId: string,
    project: typeof studioProjects.$inferSelect,
    timeline: TimelineV1,
    outPath: string,
    sizeBytes: number,
    rendered: { durationMs: number },
  ): Promise<{ videoId: string; materialId: string }> {
    const aspect: StudioAspect = timeline.aspect;
    const seconds = Math.round(rendered.durationMs / 10) / 100;
    const fileName = `studio-${aspect.replace(':', 'x')}-${Date.now()}.mp4`;
    const key = this.storage.buildObjectKey(
      'products',
      orgId,
      'marketing',
      this.storage.buildUniqueFileName(fileName, 'video/mp4'),
    );
    const uploaded = await this.storage.uploadFile(key, outPath, 'video/mp4');
    const url = uploaded.publicUrl || this.storage.getPublicUrl(key);
    // The card in the video list shows this frame; a failure only leaves the card without it.
    await saveStudioThumb(this.storage, uploaded.key || key, outPath).catch((err) =>
      this.logger.warn(`Studio thumbnail: ${(err as Error).message}`),
    );
    const title = (project.title || '').trim() || 'Studio video';
    const now = new Date();
    const previousMaterialId = project.materialId;

    let saved: { videoId: string; materialId: string };
    try {
      saved = await this.db.transaction(async (tx) => {
        const [material] = await tx
          .insert(marketingMaterials)
          .values({
            organizationId: orgId,
            name: `${title} (${aspect})`.slice(0, 255),
            description: `Studio video, ${Math.round(seconds)}s.`,
            mediaType: 'video',
            url,
            storageKey: uploaded.key || key,
            fileName,
            mimeType: 'video/mp4',
            fileSize: sizeBytes,
            tags: [aspect, 'video', 'studio'],
            createdBy: project.createdBy,
          })
          .returning({ id: marketingMaterials.id });
        const [video] = await tx
          .insert(marketingVideos)
          .values({
            organizationId: orgId,
            template: 'studio',
            aspect,
            options: {
              headline: title.slice(0, 200),
              studio: { projectId: project.id, aspect },
            } as MarketingVideoOptions,
            status: 'done',
            materialId: material.id,
            durationSeconds: String(seconds),
            sceneCount: timeline.aroll.length,
            createdBy: project.createdBy,
            startedAt: now,
            finishedAt: now,
          })
          .returning({ id: marketingVideos.id });
        await tx
          .update(studioProjects)
          .set({
            videoId: video.id,
            materialId: material.id,
            status: 'rendered',
            step: 'render',
            progress: 100,
            error: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(studioProjects.id, project.id),
              eq(studioProjects.organizationId, orgId),
            ),
          );
        return { videoId: video.id, materialId: material.id };
      });
    } catch (err) {
      // No rows point at the file: do not leave it in the library bucket.
      await this.storage.delete(uploaded.key || key).catch(() => undefined);
      throw err;
    }

    // A new render replaces the earlier one in automatic picks (Status, posts); its record stays.
    if (previousMaterialId && previousMaterialId !== saved.materialId) {
      await this.db
        .update(marketingMaterials)
        .set({ isActive: false, updatedAt: new Date() })
        .where(
          and(
            eq(marketingMaterials.id, previousMaterialId),
            eq(marketingMaterials.organizationId, orgId),
          ),
        )
        .catch((e) =>
          this.logger.warn(
            `Earlier studio render not hidden: ${(e as Error).message}`,
          ),
        );
    }

    this.eventEmitter?.emit('social.video.updated', {
      organizationId: orgId,
      videoId: saved.videoId,
      status: 'done',
      materialId: saved.materialId,
      url,
      action: 'done',
    });
    return saved;
  }
}

/** Project setting, else the org's studio setting, else the default. */
function autoDraftPost(
  projectSettings: unknown,
  orgSettings: Record<string, unknown>,
): boolean {
  const own = (projectSettings as { autoDraftPost?: unknown } | null)
    ?.autoDraftPost;
  if (typeof own === 'boolean') return own;
  const org = (orgSettings.videoStudio as { autoDraftPost?: unknown } | null)
    ?.autoDraftPost;
  if (typeof org === 'boolean') return org;
  return STUDIO_DEFAULT_SETTINGS.autoDraftPost;
}

/** sha256 of a file on disk, streamed. */
function fileSha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Same timeline = same preview file (a new preview of an unchanged timeline replaces it). */
function timelineHash(timeline: TimelineV1): string {
  return createHash('sha1')
    .update(JSON.stringify(timeline))
    .digest('hex')
    .slice(0, 16);
}
