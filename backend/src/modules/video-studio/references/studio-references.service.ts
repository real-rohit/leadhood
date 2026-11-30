import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { studioReferences } from '../../../core/database/schema/video_studio.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { safeHttpsUrl } from '../providers/video-provider.util.js';
import { probeMedia } from '../render/ffmpeg-runner.js';
import { videoMimeOf } from '../assets/studio-assets.util.js';

export { videoMimeOf };
import { imageMimeOf } from '../skills/studio-skill-zip.util.js';
import { STUDIO_JOBS, STUDIO_OPS, STUDIO_QUEUE, studioAiDryRun } from '../studio.types.js';
import { canEditStudioSettings, resolveSettings } from '../studio-settings.util.js';
import { libraryPlanOf, studioLibraryLimits } from '../studio-library.util.js';
import { VideoStudioService, type StudioActor } from '../video-studio.service.js';
import {
  buildReferenceStats,
  readMonoSamples,
  runFfmpegCapture,
  type ReferenceStats,
} from './studio-reference-stats.util.js';
import {
  CLAUDE_PROFILE_SCHEMA,
  GEMINI_WATCH_SCHEMA,
  buildStyleProfile,
  claudeProfilePrompt,
  photoProfilePrompt,
  type ClaudeProfileDecision,
  type GeminiWatchNotes,
  type StyleProfile,
} from './studio-style-profile.util.js';

type RefRow = typeof studioReferences.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Gemini takes inline video up to ~20 MB; the proxy stays under this. */
const PROXY_MAX_BYTES = 18 * 1024 * 1024;
const KEY_FRAMES = 8;
/** Rough cost of one analysis (Gemini watch + Claude decide), checked before it starts. */
export const REFERENCE_ANALYSIS_ESTIMATE_USD = 0.2;

export interface StudioReferenceJobData {
  orgId: string;
  referenceId: string;
}

/** The container from the first bytes, or null when it is not a video we take. */

const EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
/** A photo reference can be at most this big. */
const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
const isPhoto = (mime: string | null | undefined) => String(mime ?? '').startsWith('image/');

/**
 * Reference videos (docs/video-studio/skills-references-review.md §2): upload or a direct link,
 * then an analysis job on the studio queue (concurrency 1). ffmpeg gives the numbers, Gemini
 * watches (video + sound, timed notes), Claude decides the style profile from the notes, numbers
 * and key frames. Dry run / no keys: a profile from the numbers alone.
 */
@Injectable()
export class StudioReferencesService {
  private readonly logger = new Logger(StudioReferencesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly studio: VideoStudioService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    @InjectQueue(STUDIO_QUEUE) private readonly queue: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  async limits(orgId: string) {
    const settings = await this.studio.assertEnabled(orgId);
    return studioLibraryLimits(libraryPlanOf(settings), resolveSettings(settings.videoStudio).library);
  }

  async list(orgId: string) {
    const limits = await this.limits(orgId);
    const rows = await this.db
      .select()
      .from(studioReferences)
      .where(and(eq(studioReferences.organizationId, orgId), isNull(studioReferences.deletedAt)))
      .orderBy(desc(studioReferences.createdAt));
    return { references: rows.map((r) => this.view(r)), limits };
  }

  async get(orgId: string, id: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.row(orgId, id);
    return {
      ...this.view(row),
      url: row.storageKey ? await this.studio.orgFileLink(orgId, row.storageKey).catch(() => null) : null,
    };
  }

  /** Profiles of ready references, by id (for the guidance). */
  async profiles(orgId: string, ids: string[]): Promise<Array<{ id: string; title: string; profile: StyleProfile }>> {
    const own = ids.filter((id) => UUID.test(id));
    if (!own.length) return [];
    const rows = await this.db
      .select()
      .from(studioReferences)
      .where(
        and(
          eq(studioReferences.organizationId, orgId),
          inArray(studioReferences.id, own),
          isNull(studioReferences.deletedAt),
        ),
      );
    return rows
      .filter((r) => r.status === 'ready' && r.profile)
      .map((r) => ({ id: r.id, title: r.title, profile: r.profile as StyleProfile }));
  }

  // ---------------------------------------------------------------- add

  async upload(orgId: string, actor: StudioActor, body: unknown, title?: string | null) {
    const limits = await this.limits(orgId);
    const buf = Buffer.isBuffer(body) ? body : null;
    if (!buf?.length) throw new BadRequestException('Send the video file as the request body.');
    return this.store(orgId, actor, buf, limits, { title, source: 'upload', sourceUrl: null });
  }

  /** A direct https link to a video file (not a YouTube / Instagram page). */
  async addFromLink(orgId: string, actor: StudioActor, link: string, title?: string | null) {
    const limits = await this.limits(orgId);
    const max = limits.maxReferenceMb * 1024 * 1024;
    let url = safeHttpsUrl(String(link ?? '').trim());
    if (!url) throw new BadRequestException('Give a public https link to the video file.');
    if (/(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com)$/i.test(url.hostname))
      throw new BadRequestException(
        'Page links (YouTube, Instagram, TikTok, Facebook) are not downloaded. Save the video and upload the file.',
      );
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const next = safeHttpsUrl(new URL(res.headers.get('location')!, url).toString());
        if (!next) throw new BadRequestException('The link redirects somewhere we do not download from.');
        url = next;
        continue;
      }
      break;
    }
    if (!res || !res.ok || !res.body) throw new BadRequestException('The video could not be downloaded from that link.');
    const type = String(res.headers.get('content-type') ?? '').toLowerCase();
    if (!/^(video\/|image\/(png|jpeg|webp)|application\/octet-stream)/.test(type))
      throw new BadRequestException('That link is not a video or photo file.');
    if (Number(res.headers.get('content-length')) > max)
      throw new BadRequestException(`The video is larger than ${limits.maxReferenceMb} MB.`);
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel().catch(() => undefined);
        throw new BadRequestException(`The video is larger than ${limits.maxReferenceMb} MB.`);
      }
      chunks.push(Buffer.from(value));
    }
    return this.store(orgId, actor, Buffer.concat(chunks), limits, {
      title,
      source: 'link',
      sourceUrl: url.toString().slice(0, 2000),
    });
  }

  private async store(
    orgId: string,
    actor: StudioActor,
    buf: Buffer,
    limits: Awaited<ReturnType<StudioReferencesService['limits']>>,
    meta: { title?: string | null; source: 'upload' | 'link'; sourceUrl: string | null },
  ) {
    const mime = videoMimeOf(buf) ?? imageMimeOf(buf);
    if (!mime) throw new BadRequestException('Upload an MP4, MOV or WebM video, or a PNG, JPG or WebP photo.');
    if (isPhoto(mime) && buf.length > PHOTO_MAX_BYTES)
      throw new BadRequestException('The photo is larger than 15 MB.');
    if (buf.length > limits.maxReferenceMb * 1024 * 1024)
      throw new BadRequestException(`The video is larger than ${limits.maxReferenceMb} MB.`);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(studioReferences)
      .where(and(eq(studioReferences.organizationId, orgId), isNull(studioReferences.deletedAt)));
    if (n >= limits.maxReferences)
      throw new BadRequestException(`Your organization can keep ${limits.maxReferences} reference videos. Delete one first.`);
    const title =
      String(meta.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) ||
      (isPhoto(mime) ? 'Reference photo' : 'Reference video');
    const [row] = await this.db
      .insert(studioReferences)
      .values({
        organizationId: orgId,
        createdBy: actor.userId,
        title,
        source: meta.source,
        sourceUrl: meta.sourceUrl,
        mimeType: mime,
        sizeBytes: buf.length,
        status: 'uploaded',
      })
      .returning();
    const key = `studio/${orgId}/references/${row.id}.${EXT[mime]}`;
    await this.storage.uploadBuffer(key, buf, mime);
    const [saved] = await this.db
      .update(studioReferences)
      .set({ storageKey: key, updatedAt: new Date() })
      .where(eq(studioReferences.id, row.id))
      .returning();
    return this.view(saved);
  }

  async rename(orgId: string, actor: StudioActor, id: string, title: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.row(orgId, id);
    this.assertCanEdit(row, actor);
    const clean = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!clean) throw new BadRequestException('Give the reference a name.');
    const [saved] = await this.db
      .update(studioReferences)
      .set({ title: clean, updatedAt: new Date() })
      .where(eq(studioReferences.id, row.id))
      .returning();
    return this.view(saved);
  }

  async remove(orgId: string, actor: StudioActor, id: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.row(orgId, id);
    this.assertCanEdit(row, actor);
    await this.db
      .update(studioReferences)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(studioReferences.id, row.id));
    if (row.storageKey) await this.storage.delete(row.storageKey).catch(() => undefined);
    return { deleted: true };
  }

  // ---------------------------------------------------------------- analysis

  /** Queues the analysis (the studio queue runs one job at a time). */
  async analyze(orgId: string, actor: StudioActor, id: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.row(orgId, id);
    if (row.status === 'queued' || row.status === 'analyzing')
      throw new ConflictException('This reference is already being analysed.');
    if (!row.storageKey) throw new BadRequestException('The video file is missing. Upload it again.');
    // Spend is checked before anything is queued (credits per plan; dry run passes).
    await this.ai.assertStudioSpendAllowed(orgId, REFERENCE_ANALYSIS_ESTIMATE_USD, STUDIO_OPS.referenceWatch);
    const [saved] = await this.db
      .update(studioReferences)
      .set({ status: 'queued', error: null, updatedAt: new Date() })
      .where(eq(studioReferences.id, row.id))
      .returning();
    try {
      await this.queue.add(
        STUDIO_JOBS.analyzeReference,
        { orgId, referenceId: row.id } satisfies StudioReferenceJobData,
        { jobId: `studio-ref-${row.id}-${Date.now()}`, removeOnComplete: 100, removeOnFail: 100 },
      );
    } catch (err) {
      await this.db
        .update(studioReferences)
        .set({ status: row.status, updatedAt: new Date() })
        .where(eq(studioReferences.id, row.id));
      this.logger.error(`Reference analysis not queued for ${row.id}: ${(err as Error).message}`);
      throw new BadRequestException('The analysis could not be started. Try again in a moment.');
    }
    this.logger.log(`Reference ${row.id} analysis queued by ${actor.userId ?? 'unknown'}`);
    return this.view(saved);
  }

  /** The queue job (also callable inline in local tests). */
  async runAnalysis(data: StudioReferenceJobData): Promise<{ status: string }> {
    const { orgId, referenceId } = data;
    if (!(await this.studio.isEnabled(orgId))) return { status: 'skipped' };
    const [row] = await this.db
      .select()
      .from(studioReferences)
      .where(and(eq(studioReferences.id, referenceId), eq(studioReferences.organizationId, orgId)))
      .limit(1);
    if (!row || row.deletedAt || !row.storageKey) return { status: 'missing' };
    await this.db
      .update(studioReferences)
      .set({ status: 'analyzing', updatedAt: new Date() })
      .where(eq(studioReferences.id, row.id));
    const dir = await mkdtemp(join(tmpdir(), 'studio-ref-'));
    try {
      const limits = await this.limits(orgId);
      const src = join(dir, `src.${EXT[row.mimeType ?? 'video/mp4'] ?? 'mp4'}`);
      if (!(await this.storage.downloadToFile(row.storageKey, src)))
        throw new Error('The video file could not be read from storage.');
      if (isPhoto(row.mimeType)) {
        // A photo: no numbers to measure and nothing to watch; Claude reads its look.
        const data = await readFile(src);
        const meta = await (await import('sharp')).default(data).metadata().catch(() => ({ width: 0, height: 0 }));
        const stats = buildReferenceStats({
          durationMs: 0,
          width: meta.width ?? 0,
          height: meta.height ?? 0,
          hasAudio: false,
          sceneStderr: '',
          audioStderr: '',
        });
        stats.warnings = [];
        const small = await (await import('sharp')).default(data).resize({ width: 1024, height: 1024, fit: 'inside' }).jpeg({ quality: 80 }).toBuffer();
        const decision = studioAiDryRun()
          ? null
          : await this.claudeDecide(orgId, stats, null, [{ atSec: 0, mimeType: 'image/jpeg', base64: small.toString('base64') }], true).catch((err) => {
              this.logger.warn(`Reference photo ${row.id}: no AI profile (${(err as Error).message}).`);
              return null;
            });
        const profile = buildStyleProfile(stats, null, decision);
        await this.db
          .update(studioReferences)
          .set({ status: 'ready', stats, profile, error: null, analyzedAt: new Date(), updatedAt: new Date() })
          .where(eq(studioReferences.id, row.id));
        return { status: 'ready' };
      }
      const info = await probeMedia(src);
      if (!info.hasVideo || !info.durationMs) throw new Error('This file has no video picture.');
      if (info.durationMs > limits.maxReferenceSeconds * 1000 + 500)
        throw new Error(`The video is longer than ${limits.maxReferenceSeconds} seconds. Trim it and upload again.`);
      const stats = await this.measure(src, info);
      const frames = await this.keyFrames(src, dir, stats);
      let notes: GeminiWatchNotes | null = null;
      let decision: ClaudeProfileDecision | null = null;
      if (!studioAiDryRun()) {
        notes = await this.geminiWatch(orgId, src, dir, stats).catch((err) => {
          this.logger.warn(`Reference ${row.id}: Gemini did not watch it (${(err as Error).message}); Claude uses frames only.`);
          return null;
        });
        decision = await this.claudeDecide(orgId, stats, notes, frames).catch((err) => {
          this.logger.warn(`Reference ${row.id}: no AI profile (${(err as Error).message}).`);
          return null;
        });
      }
      const profile = buildStyleProfile(stats, notes, decision);
      await this.db
        .update(studioReferences)
        .set({
          status: 'ready',
          stats,
          profile,
          durationSec: String(Math.round(info.durationMs) / 1000),
          error: null,
          analyzedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studioReferences.id, row.id));
      return { status: 'ready' };
    } catch (err) {
      this.logger.warn(`Reference ${row.id} analysis failed: ${(err as Error).message}`);
      await this.db
        .update(studioReferences)
        .set({
          status: 'failed',
          error: String((err as Error).message || 'The analysis failed.').slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(studioReferences.id, row.id));
      return { status: 'failed' };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async measure(
    src: string,
    info: { durationMs: number | null; width: number; height: number; hasAudio: boolean },
  ): Promise<ReferenceStats> {
    const durationMs = info.durationMs ?? 0;
    const sceneStderr = await runFfmpegCapture([
      '-hide_banner', '-nostats', '-i', src, '-an',
      '-vf', "scale=320:-2,select='gt(scene,0.3)',showinfo", '-f', 'null', '-',
    ]);
    const audioStderr = info.hasAudio
      ? await runFfmpegCapture([
          '-hide_banner', '-nostats', '-i', src, '-vn',
          '-af', 'silencedetect=noise=-35dB:d=0.4,ebur128', '-f', 'null', '-',
        ]).catch(() => '')
      : '';
    let beats: ReferenceStats['beats'] | null = null;
    if (info.hasAudio) {
      try {
        const samples = await readMonoSamples(src);
        // Lazy: an ESM package, loaded only when a reference is analysed.
        const { detect } = await import('@audio/beat');
        const r = detect(samples, { fs: 22050 });
        beats = {
          bpm: Number.isFinite(r.bpm) ? Math.round(r.bpm * 10) / 10 : null,
          confidence: Number.isFinite(r.confidence) ? Math.round(r.confidence * 100) / 100 : null,
          beatsMs: Array.from(r.beats ?? []).slice(0, 600).map((s) => Math.round(Number(s) * 1000)),
        };
      } catch (err) {
        this.logger.debug(`Beat detection skipped: ${(err as Error).message}`);
      }
    }
    return buildReferenceStats({
      durationMs,
      width: info.width,
      height: info.height,
      hasAudio: info.hasAudio,
      sceneStderr,
      audioStderr,
      beats,
    });
  }

  /** ~8 key frames at shot middles, 512 px, for Claude (it reads pictures, not video). */
  private async keyFrames(src: string, dir: string, stats: ReferenceStats) {
    const shots = stats.shots.length ? stats.shots : [{ startMs: 0, endMs: stats.durationMs }];
    const step = Math.max(1, Math.ceil(shots.length / KEY_FRAMES));
    const picks = shots.filter((_, i) => i % step === 0).slice(0, KEY_FRAMES);
    const out: Array<{ atSec: number; mimeType: string; base64: string }> = [];
    for (let i = 0; i < picks.length; i++) {
      const atMs = Math.round((picks[i].startMs + picks[i].endMs) / 2);
      const file = join(dir, `frame-${i}.jpg`);
      try {
        await runFfmpegCapture(['-hide_banner', '-ss', String(atMs / 1000), '-i', src, '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '5', '-y', file], 30_000);
        out.push({ atSec: Math.round(atMs / 100) / 10, mimeType: 'image/jpeg', base64: (await readFile(file)).toString('base64') });
      } catch {
        /* a frame that cannot be read is skipped */
      }
    }
    return out;
  }

  /** Gemini watches a small proxy with sound and writes timed notes. */
  private async geminiWatch(orgId: string, src: string, dir: string, stats: ReferenceStats): Promise<GeminiWatchNotes> {
    const proxy = join(dir, 'proxy.mp4');
    await runFfmpegCapture([
      '-hide_banner', '-i', src, '-vf', 'scale=-2:360,fps=12', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '32',
      '-c:a', 'aac', '-b:a', '48k', '-ac', '1', '-movflags', '+faststart', '-y', proxy,
    ], 240_000);
    const size = (await stat(proxy)).size;
    if (size > PROXY_MAX_BYTES) throw new Error('the small copy is still too big for Gemini');
    const { data } = await this.ai.generateJsonFromMedia<GeminiWatchNotes>(
      orgId,
      STUDIO_OPS.referenceWatch,
      `Watch this ${Math.round(stats.durationMs / 1000)}-second social video with its sound. Note its STYLE with times in seconds: the hook, the structure beats, how captions look, transitions, how much is scenes vs the speaker, text cards, music energy and mood, the call to action, camera moves and the colour grade. Describe in general words; do not quote brand names, people or words said.`,
      [{ mimeType: 'video/mp4', base64: (await readFile(proxy)).toString('base64') }],
      GEMINI_WATCH_SCHEMA,
      'You are a video editor who studies the style of short social videos. You report only what you see and hear, with times.',
    );
    return data;
  }

  /** Claude decides the profile from the notes, the numbers and the key frames. */
  private async claudeDecide(
    orgId: string,
    stats: ReferenceStats,
    notes: GeminiWatchNotes | null,
    frames: Array<{ atSec: number; mimeType: string; base64: string }>,
    photo = false,
  ): Promise<ClaudeProfileDecision> {
    const { data } = await this.ai.generateStructuredWithImages<ClaudeProfileDecision>(
      orgId,
      STUDIO_OPS.referenceProfile,
      photo
        ? photoProfilePrompt()
        : claudeProfilePrompt(stats, notes, frames.map((f) => f.atSec)),
      frames.map((f) => ({ mimeType: f.mimeType, base64: f.base64 })),
      CLAUDE_PROFILE_SCHEMA,
      'You turn video analysis into a precise, honest style profile for an AI video planner. Strict JSON.',
    );
    return data;
  }

  // ---------------------------------------------------------------- helpers

  private assertCanEdit(row: RefRow, actor: StudioActor) {
    if (row.createdBy && row.createdBy === actor.userId) return;
    if (canEditStudioSettings(actor.role)) return;
    throw new ForbiddenException('Only the person who added this video, an owner or an admin can change it.');
  }

  private async row(orgId: string, id: string): Promise<RefRow> {
    if (!UUID.test(String(id))) throw new NotFoundException('Reference video not found');
    const [row] = await this.db
      .select()
      .from(studioReferences)
      .where(and(eq(studioReferences.id, id), eq(studioReferences.organizationId, orgId), isNull(studioReferences.deletedAt)))
      .limit(1);
    if (!row) throw new NotFoundException('Reference video not found');
    return row;
  }

  view(row: RefRow) {
    return {
      id: row.id,
      title: row.title,
      kind: isPhoto(row.mimeType) ? ('photo' as const) : ('video' as const),
      source: row.source,
      sourceUrl: row.sourceUrl,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      durationSec: row.durationSec == null ? null : Number(row.durationSec),
      status: row.status,
      error: row.error,
      stats: row.stats ?? null,
      profile: (row.profile as StyleProfile | null) ?? null,
      createdBy: row.createdBy,
      analyzedAt: row.analyzedAt?.toISOString?.() ?? null,
      createdAt: row.createdAt?.toISOString?.() ?? null,
    };
  }
}
