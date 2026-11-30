import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { videoCaptionSettings } from '../../core/database/schema/video_caption_settings.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { loadOrgTimezone, zonedParts, zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';
import { HyperframesRendererService } from './hyperframes-renderer.service.js';
import { VideoRendererService } from './video-renderer.service.js';
import { VideosService } from './videos.service.js';
import { buildCaptionsComposition } from './captions-composition.util.js';
import {
  CAPTION_CORNERS,
  CAPTION_POSITIONS,
  CAPTION_STYLES,
  CAPTION_TEMPLATE,
  MAX_CAPTION_SECONDS,
  alignCaptionWords,
  scriptWords,
  validateWordTimings,
  type CaptionCorner,
  type CaptionPosition,
  type CaptionStyle,
} from './captions-align.util.js';

const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;
const PROGRESS_TOUCH_MS = 60 * 1000;
const MAX_TEXT_CHARS = 5000;
const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin']);

export interface CaptionSettings {
  autoCaptions: boolean;
  style: CaptionStyle;
  position: CaptionPosition;
  showLogo: boolean;
  logoCorner: CaptionCorner;
  /** null = no limit. */
  monthlyLimit: number | null;
}

export const DEFAULT_CAPTION_SETTINGS: CaptionSettings = {
  autoCaptions: true,
  style: 'bold_pop',
  position: 'bottom',
  showLogo: true,
  logoCorner: 'top_right',
  monthlyLimit: null,
};

export type CaptionSettingsPatch = Partial<CaptionSettings>;

/** Validates a partial settings update; only the given keys come back. */
export function cleanCaptionSettingsPatch(raw: Record<string, unknown> | null | undefined): CaptionSettingsPatch {
  const r = definedOnly(raw ?? {}) as Record<string, unknown>;
  const out: CaptionSettingsPatch = {};
  const bool = (k: keyof CaptionSettings) => {
    if (r[k] === undefined) return;
    if (typeof r[k] !== 'boolean') throw new BadRequestException(`${k} must be true or false`);
    (out as Record<string, unknown>)[k] = r[k];
  };
  bool('autoCaptions');
  bool('showLogo');
  if (r.style !== undefined) {
    if (!CAPTION_STYLES.includes(r.style as CaptionStyle)) {
      throw new BadRequestException(`style must be one of: ${CAPTION_STYLES.join(', ')}`);
    }
    out.style = r.style as CaptionStyle;
  }
  if (r.position !== undefined) {
    if (!CAPTION_POSITIONS.includes(r.position as CaptionPosition)) {
      throw new BadRequestException(`position must be one of: ${CAPTION_POSITIONS.join(', ')}`);
    }
    out.position = r.position as CaptionPosition;
  }
  if (r.logoCorner !== undefined) {
    if (!CAPTION_CORNERS.includes(r.logoCorner as CaptionCorner)) {
      throw new BadRequestException(`logoCorner must be one of: ${CAPTION_CORNERS.join(', ')}`);
    }
    out.logoCorner = r.logoCorner as CaptionCorner;
  }
  if (r.monthlyLimit !== undefined) {
    if (r.monthlyLimit === null) out.monthlyLimit = null;
    else {
      const n = Number(r.monthlyLimit);
      if (!Number.isInteger(n) || n < 1 || n > 500) {
        throw new BadRequestException('monthlyLimit must be empty (no limit) or a whole number from 1 to 500');
      }
      out.monthlyLimit = n;
    }
  }
  return out;
}

export interface CaptionRequest {
  style?: CaptionStyle;
  position?: CaptionPosition;
  showLogo?: boolean;
  text?: string;
}

class CaptionJobError extends Error {}

/**
 * Animated captions for finished HeyGen videos: Gemini finds when each word is spoken, our own
 * script text is shown at those times by HyperFrames (transparent video), and ffmpeg lays that
 * over the original, copying the audio. The result is a new marketing video + material; the
 * original is never touched. Jobs run on the product-video queue, one at a time.
 */
@Injectable()
export class VideoCaptionsService {
  private readonly logger = new Logger(VideoCaptionsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly renderer: VideoRendererService,
    private readonly hyperframes: HyperframesRendererService,
    private readonly videos: VideosService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    @InjectQueue('video-render') private readonly queue: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings

  async getSettings(organizationId: string): Promise<CaptionSettings> {
    const [row] = await this.db
      .select()
      .from(videoCaptionSettings)
      .where(eq(videoCaptionSettings.organizationId, organizationId))
      .limit(1);
    if (!row) return { ...DEFAULT_CAPTION_SETTINGS };
    return {
      autoCaptions: row.autoCaptions,
      style: row.style as CaptionStyle,
      position: row.position as CaptionPosition,
      showLogo: row.showLogo,
      logoCorner: row.logoCorner as CaptionCorner,
      monthlyLimit: row.monthlyLimit,
    };
  }

  /** Captioned videos finished this calendar month (org time zone). */
  async usageThisMonth(organizationId: string): Promise<number> {
    const tz = await loadOrgTimezone(this.db, organizationId);
    const p = zonedParts(new Date(), tz);
    const monthStart = zonedWallToUtc(p.year, p.month, 1, 0, 0, tz);
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.template, CAPTION_TEMPLATE),
          eq(marketingVideos.status, 'done'),
          gte(marketingVideos.finishedAt, monthStart),
        ),
      );
    return row?.n ?? 0;
  }

  async settingsWithUsage(organizationId: string) {
    const [settings, usageThisMonth] = await Promise.all([
      this.getSettings(organizationId),
      this.usageThisMonth(organizationId),
    ]);
    return { settings, usageThisMonth };
  }

  /** The org has a logo (website brand / business profile) the captions can show. */
  async hasLogo(organizationId: string): Promise<boolean> {
    return !!(await this.videos.brand(organizationId)).logoUrl;
  }

  /** Partial update: keys that were not sent keep their saved value. Owner/admin only. */
  async updateSettings(
    organizationId: string,
    actor: { userId: string | null; role: string },
    patch: Record<string, unknown>,
  ) {
    if (!MANAGER_ROLES.has(String(actor.role || ''))) {
      throw new ForbiddenException('Only the owner or an admin can change caption settings');
    }
    const clean = cleanCaptionSettingsPatch(patch);
    const merged = { ...(await this.getSettings(organizationId)), ...clean };
    await this.db
      .insert(videoCaptionSettings)
      .values({ organizationId, ...merged, updatedBy: actor.userId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: videoCaptionSettings.organizationId,
        set: { ...clean, updatedBy: actor.userId, updatedAt: new Date() },
      });
    return this.settingsWithUsage(organizationId);
  }

  /** Caption jobs queued or rendering right now. */
  private async inProgress(organizationId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.template, CAPTION_TEMPLATE),
          inArray(marketingVideos.status, ['queued', 'rendering']),
        ),
      );
    return row?.n ?? 0;
  }

  /**
   * Word timings Gemini already heard for this HeyGen video (any earlier caption job): they
   * depend only on the audio, so "make again" with another style or fixed words needs no AI call.
   */
  private async savedWords(organizationId: string, sourceVideoId: string) {
    const [row] = await this.db
      .select({ options: marketingVideos.options })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.template, CAPTION_TEMPLATE),
          sql`${marketingVideos.options}->'captions'->>'sourceVideoId' = ${sourceVideoId}`,
          sql`jsonb_array_length(coalesce(${marketingVideos.options}->'captions'->'words', '[]'::jsonb)) > 0`,
        ),
      )
      .orderBy(desc(marketingVideos.createdAt))
      .limit(1);
    return row?.options?.captions?.words;
  }

  private limitReached(settings: CaptionSettings, used: number): boolean {
    return settings.monthlyLimit != null && used >= settings.monthlyLimit;
  }

  // ---------------------------------------------------------------- queue a job

  /** The source HeyGen video and its saved MP4, or a plain-language error. */
  private async source(organizationId: string, videoId: string) {
    const [row] = await this.db
      .select()
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.id, videoId),
          eq(marketingVideos.template, 'heygen'),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('HeyGen video not found');
    if (row.status !== 'done' || !row.materialId) {
      throw new BadRequestException('Captions can be added once the HeyGen video is finished and saved');
    }
    const seconds = row.durationSeconds ? Number(row.durationSeconds) : row.options?.heygen?.estimatedSeconds;
    if (seconds && seconds > MAX_CAPTION_SECONDS + 0.5) {
      throw new BadRequestException(`Captions work on videos up to ${MAX_CAPTION_SECONDS} seconds`);
    }
    return row;
  }

  /**
   * Queues a caption job for a finished HeyGen video. Missing fields come from the org's caption
   * settings. The button (auto = false) refuses at the monthly limit; the automatic hook skips
   * quietly (returns null), also when it already queued one for this video.
   */
  async request(
    organizationId: string,
    userId: string | null,
    sourceVideoId: string,
    input: CaptionRequest = {},
    opts: { auto?: boolean } = {},
  ) {
    const src = await this.source(organizationId, sourceVideoId);
    const settings = await this.getSettings(organizationId);
    // Jobs still on the way count too, so several requests at once can't pass the limit.
    if (this.limitReached(settings, (await this.usageThisMonth(organizationId)) + (await this.inProgress(organizationId)))) {
      if (opts.auto) return null;
      throw new BadRequestException('Monthly caption limit reached (raise it in Caption settings)');
    }
    const style = input.style ?? settings.style;
    const position = input.position ?? settings.position;
    if (!CAPTION_STYLES.includes(style)) throw new BadRequestException(`style must be one of: ${CAPTION_STYLES.join(', ')}`);
    if (!CAPTION_POSITIONS.includes(position)) throw new BadRequestException(`position must be one of: ${CAPTION_POSITIONS.join(', ')}`);
    const text = (input.text ?? '').trim().slice(0, MAX_TEXT_CHARS) || src.options?.heygen?.script?.trim() || '';
    if (!scriptWords(text).length) throw new BadRequestException('There is no text to show as captions');
    const words = await this.savedWords(organizationId, src.id);

    const values = {
      organizationId,
      template: CAPTION_TEMPLATE,
      aspect: src.aspect,
      createdBy: userId,
      options: {
        captions: {
          sourceVideoId: src.id,
          sourceMaterialId: src.materialId as string,
          style,
          position,
          logo: { show: input.showLogo ?? settings.showLogo, corner: settings.logoCorner },
          text,
          ...(words?.length ? { words } : {}),
          ...(opts.auto ? { auto: true } : {}),
        },
      },
    };
    // One automatic job per source video: the unique index turns a repeat into a no-op.
    const [row] = await this.db
      .insert(marketingVideos)
      .values(values)
      .onConflictDoNothing()
      .returning();
    if (!row) {
      if (opts.auto) return null;
      throw new BadRequestException('Could not start the captions — try again');
    }
    await this.enqueue(row.id);
    return row;
  }

  /** The HeyGen poller calls this when a video is done: a default-style copy if switched on. */
  async maybeAuto(row: { id: string; organizationId: string; createdBy: string | null }) {
    try {
      const settings = await this.getSettings(row.organizationId);
      if (!settings.autoCaptions) return null;
      return await this.request(row.organizationId, row.createdBy, row.id, {}, { auto: true });
    } catch (err) {
      // Captions are an extra: a problem here never fails or delays the HeyGen video itself.
      this.logger.warn(`Automatic captions for ${row.id} skipped: ${(err as Error).message}`);
      return null;
    }
  }

  private enqueue(videoId: string) {
    return this.queue.add(
      'captions',
      { videoId },
      { jobId: `captions-${videoId}`, attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
    );
  }

  // ---------------------------------------------------------------- worker

  /** Worker: one caption job. The queued→rendering flip is the lock against double work. */
  async process(videoId: string): Promise<void> {
    const [job] = await this.db
      .update(marketingVideos)
      .set({ status: 'rendering', startedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(marketingVideos.id, videoId),
          eq(marketingVideos.status, 'queued'),
          eq(marketingVideos.template, CAPTION_TEMPLATE),
        ),
      )
      .returning();
    if (!job) return;

    const dir = await this.renderer.workDir();
    const t0 = Date.now();
    try {
      const out = await this.run(job, dir);
      this.logger.log(`Captions ${job.id} done in ${Math.round((Date.now() - t0) / 1000)}s (${job.aspect})`);
      await this.db
        .update(marketingVideos)
        .set({
          status: 'done',
          materialId: out.materialId,
          durationSeconds: String(out.seconds),
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(marketingVideos.id, job.id));
    } catch (err) {
      const message = this.reason(err);
      this.logger.warn(`Captions ${job.id} failed: ${(err as Error).message}`);
      await this.db
        .update(marketingVideos)
        .set({ status: 'failed', error: message.slice(0, 500), finishedAt: new Date(), updatedAt: new Date() })
        .where(eq(marketingVideos.id, job.id));
    } finally {
      await this.renderer.cleanup(dir);
    }
  }

  /** Plain words for the library row (PRD 5.2). */
  private reason(err: unknown): string {
    if (err instanceof CaptionJobError) return err.message;
    if (err instanceof AiSpendCapExceededError) return 'Your AI spend limit is reached';
    const m = (err as Error)?.message || '';
    if (/took too long/i.test(m)) return 'Took too long.';
    return m || 'Captions failed';
  }

  private async run(job: typeof marketingVideos.$inferSelect, dir: string) {
    const cap = job.options?.captions;
    if (!cap) throw new CaptionJobError('Captions failed: missing settings');
    const [material] = await this.db
      .select()
      .from(marketingMaterials)
      .where(eq(marketingMaterials.id, cap.sourceMaterialId))
      .limit(1);
    if (!material) throw new CaptionJobError('The video file could not be loaded.');
    const [sourceRow] = await this.db
      .select({ options: marketingVideos.options })
      .from(marketingVideos)
      .where(eq(marketingVideos.id, cap.sourceVideoId))
      .limit(1);

    let lastTouch = Date.now();
    const touch = () => {
      if (Date.now() - lastTouch < PROGRESS_TOUCH_MS) return;
      lastTouch = Date.now();
      void this.db
        .update(marketingVideos)
        .set({ updatedAt: new Date() })
        .where(eq(marketingVideos.id, job.id))
        .catch(() => undefined);
    };

    // 1. The original MP4 and its facts.
    const sourceFile = join(dir, 'source.mp4');
    await this.fetchSource(material, sourceFile);
    const info = await probeVideo(sourceFile);
    if (info.duration > MAX_CAPTION_SECONDS + 0.5) {
      throw new CaptionJobError(`Captions work on videos up to ${MAX_CAPTION_SECONDS} seconds`);
    }
    if (!info.hasAudio) throw new CaptionJobError('Could not read the speech in this video.');

    // 2. When each word is spoken (saved on the row: retries and other styles skip the AI call).
    let words = cap.words;
    if (!words?.length) {
      const audioFile = join(dir, 'audio.mp3');
      await runFfmpeg(['-y', '-i', sourceFile, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '64k', audioFile]);
      const audio = await readFile(audioFile);
      const wanted = scriptWords(cap.text).length;
      words = await this.heardWords(job.organizationId, audio, cap.text, info.duration, wanted);
    }
    touch();

    // 3. Our text at those times.
    const aligned = alignCaptionWords(cap.text, words, info.duration);
    await this.db
      .update(marketingVideos)
      .set({
        options: { ...job.options, captions: { ...cap, words, matchRatio: aligned.matchRatio } },
        updatedAt: new Date(),
      })
      .where(eq(marketingVideos.id, job.id));

    // 4. Transparent captions page → video with alpha.
    const brand = await this.videos.brand(job.organizationId);
    const logoSrc = cap.logo.show && brand.logoUrl ? await this.renderer.toDataUrl(brand.logoUrl) : undefined;
    const composition = buildCaptionsComposition({
      words: aligned.words,
      style: cap.style,
      position: cap.position,
      width: info.width,
      height: info.height,
      fps: info.fps,
      durationSeconds: info.duration,
      brand: { accent: brand.accent, logoSrc },
      logo: { show: cap.logo.show, corner: cap.logo.corner },
      gsap: { src: 'gsap.min.js' },
    });
    const projectDir = join(dir, 'project');
    await mkdir(projectDir, { recursive: true });
    await this.hyperframes.writeProject(projectDir, composition.html);
    const overlayFile = join(dir, 'captions.webm');
    await this.hyperframes.render(projectDir, overlayFile, touch, 'webm');

    // 5. Over the original; audio copied, not re-encoded.
    const outFile = join(dir, 'out.mp4');
    await overlayCaptions(sourceFile, overlayFile, outFile);
    const { size } = await stat(outFile);
    if (!size) throw new CaptionJobError('Captions failed: empty video');

    // 6. Save as a new marketing material; the original stays.
    const buffer = await readFile(outFile);
    const fileName = `heygen-captions-${job.aspect.replace(':', 'x')}-${Date.now()}.mp4`;
    const key = this.storage.buildObjectKey(
      'products',
      job.organizationId,
      'marketing',
      this.storage.buildUniqueFileName(fileName, 'video/mp4'),
    );
    const uploaded = await this.storage.uploadBuffer(key, buffer, 'video/mp4');
    const title = (sourceRow?.options?.heygen?.title || material.name || 'HeyGen video').slice(0, 240);
    const tags = [...new Set([...(material.tags ?? []), 'heygen', 'captions'])];
    const [saved] = await this.db
      .insert(marketingMaterials)
      .values({
        organizationId: job.organizationId,
        name: `${title} (captions)`.slice(0, 255),
        description: material.description,
        mediaType: 'video',
        url: uploaded.publicUrl || this.storage.getPublicUrl(key),
        storageKey: uploaded.key || key,
        fileName,
        mimeType: 'video/mp4',
        fileSize: size,
        tags,
        createdBy: job.createdBy,
      })
      .returning({ id: marketingMaterials.id });
    return { materialId: saved.id, seconds: info.duration };
  }

  /** Gemini word timings, checked; one retry; then the plain-language failure. */
  private async heardWords(organizationId: string, audio: Buffer, text: string, duration: number, wanted: number) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: { words: unknown };
      try {
        res = await this.ai.transcribeWordTimings(organizationId, audio, 'audio/mpeg', { hintText: text });
      } catch (err) {
        if (err instanceof AiSpendCapExceededError) throw err;
        this.logger.warn(`Word timings call failed (attempt ${attempt + 1}): ${(err as Error).message}`);
        continue;
      }
      const ok = validateWordTimings(res.words, duration, wanted);
      if (ok.ok) return ok.words;
      this.logger.warn(`Word timings rejected (${ok.reason}), attempt ${attempt + 1}`);
    }
    throw new CaptionJobError('Could not read the speech in this video.');
  }

  /** The saved MP4 into the work folder (storage first, its public link as the fallback). */
  private async fetchSource(material: typeof marketingMaterials.$inferSelect, file: string) {
    try {
      if (material.storageKey) {
        const obj = await this.storage.readObject(material.storageKey);
        if (obj?.buffer) return void (await writeFile(file, obj.buffer));
        if (obj?.path) return void (await copyFile(obj.path, file));
      }
      const res = await fetch(material.url, { signal: AbortSignal.timeout(5 * 60 * 1000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
    } catch (err) {
      this.logger.warn(`Caption source download failed: ${(err as Error).message}`);
      throw new CaptionJobError('The video file could not be loaded.');
    }
  }
}

// ---------------------------------------------------------------- ffmpeg helpers

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Video rendering took too long'));
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} failed (${code}): ${err.split('\n').filter(Boolean).slice(-2).join(' ')}`.slice(0, 400)));
    });
  });
}

const runFfmpeg = (args: string[]) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], FFMPEG_TIMEOUT_MS);

/**
 * The transparent captions video over the original, same size; the audio stream is copied
 * (`-c:a copy`) so it stays bit-for-bit. `-c:v libvpx-vp9` before the second input is its decoder,
 * the only one that reads WebM alpha.
 */
export async function overlayCaptions(sourceFile: string, overlayFile: string, outFile: string): Promise<void> {
  await runFfmpeg([
    '-y',
    '-i', sourceFile,
    '-c:v', 'libvpx-vp9',
    '-i', overlayFile,
    '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto:eof_action=pass[v]',
    '-map', '[v]',
    '-map', '0:a?',
    '-c:a', 'copy',
    '-c:v', 'libx264',
    '-crf', '20',
    '-preset', 'veryfast',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outFile,
  ]);
}

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export async function probeVideo(file: string): Promise<VideoInfo> {
  let json: { streams?: Array<Record<string, string | number>>; format?: { duration?: string } };
  try {
    json = JSON.parse(
      await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate:format=duration', '-of', 'json', file], 60_000),
    );
  } catch {
    throw new CaptionJobError('The video file could not be loaded.');
  }
  const video = json.streams?.find((s) => s.codec_type === 'video');
  if (!video) throw new CaptionJobError('The video file could not be loaded.');
  const [a, b] = String(video.avg_frame_rate || '30/1').split('/').map(Number);
  const fps = b ? a / b : a;
  return {
    duration: Number(json.format?.duration) || 0,
    width: Number(video.width) || 1080,
    height: Number(video.height) || 1920,
    fps: Number.isFinite(fps) && fps > 0 ? Math.round(fps * 100) / 100 : 30,
    hasAudio: !!json.streams?.some((s) => s.codec_type === 'audio'),
  };
}
