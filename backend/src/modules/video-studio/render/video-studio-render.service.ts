import { Injectable, Logger } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { prebuildAroll } from './aroll-prebuild.js';
import { probeMedia, runFfmpeg } from './ffmpeg-runner.js';
import { buildRenderPlan, type MediaInfo } from './filter-graph.js';
import type { RenderQuality } from './smart-crop.js';
import {
  isSafeStorageKey,
  parseTimeline,
  timelineMediaKeys,
} from './timeline.types.js';

export type RenderPhase =
  'preparing' | 'downloading' | 'rendering' | 'uploading' | 'done';

export interface RenderProgress {
  phase: RenderPhase;
  /** 0–100 over the whole job. */
  percent: number;
}

export interface RenderJobData {
  /** Caller's id for this render (e.g. the studio project / render row id). */
  renderId: string;
  organizationId: string;
  /** Timeline v1 JSON; validated again here. */
  timeline: unknown;
  quality: RenderQuality;
  /** Where to store the MP4. Default: products/<org>/video-studio/<renderId>-<quality>-<ts>.mp4 */
  outputKey?: string;
  /** When set, every media key must start with one of these (org scoping). */
  keyPrefixes?: string[];
}

export interface RenderResult {
  renderId: string;
  quality: RenderQuality;
  key: string;
  url: string;
  bytes: number;
  durationMs: number;
  width: number;
  height: number;
  warnings: string[];
  elapsedMs: number;
}

const env = (name: string) => process.env[name]?.trim() || undefined;

/**
 * Renders a Timeline v1 to an MP4 with ffmpeg: downloads the storage keys into a temp dir,
 * probes them, builds the filter graph, encodes, uploads the result. Call it through the
 * `video-studio-render` queue (one render at a time); calling directly is fine for tests/tools.
 */
@Injectable()
export class VideoStudioRenderService {
  private readonly logger = new Logger(VideoStudioRenderService.name);

  constructor(private readonly storage: StorageService) {}

  async render(
    data: RenderJobData,
    onProgress?: (p: RenderProgress) => void,
    signal?: AbortSignal,
  ): Promise<RenderResult> {
    const started = Date.now();
    const report = (phase: RenderPhase, percent: number) =>
      onProgress?.({
        phase,
        percent: Math.max(0, Math.min(100, Math.round(percent))),
      });
    report('preparing', 0);

    const timeline = parseTimeline(data.timeline);
    const quality: RenderQuality =
      data.quality === 'final' ? 'final' : 'preview';
    const keys = timelineMediaKeys(timeline);
    if (data.keyPrefixes?.length) {
      const bad = keys.find(
        (k) => !data.keyPrefixes!.some((p) => k.startsWith(p)),
      );
      if (bad)
        throw new Error('Timeline uses media from outside this organization');
    }
    if (data.outputKey && !isSafeStorageKey(data.outputKey))
      throw new Error('Invalid output key');

    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-'));
    const warnings: string[] = [];
    try {
      // 1. Download + probe (0–10%).
      const media: Record<string, MediaInfo> = {};
      for (const [i, key] of keys.entries()) {
        signal?.throwIfAborted();
        report('downloading', (i / Math.max(1, keys.length)) * 10);
        const file = await this.download(key, dir, `m${i}${safeExt(key)}`);
        if (!file) {
          warnings.push(`Media not found: ${key}`);
          continue;
        }
        try {
          media[key] = await probeMedia(file);
        } catch (err) {
          warnings.push(`Media unreadable: ${key} (${(err as Error).message})`);
        }
      }

      // 2. Plan + assets.
      let denoiseModel: string | undefined;
      const model = env('VIDEO_STUDIO_RNNN_MODEL');
      if (timeline.audio.denoise && model) {
        try {
          await copyFile(model, join(dir, 'denoise.rnnn'));
          denoiseModel = 'denoise.rnnn';
        } catch {
          warnings.push('Denoise model not found; using the FFT denoiser');
        }
      }
      const output = 'out.mp4';
      const options = {
        denoiseModel,
        font: env('VIDEO_STUDIO_FONT'),
        fontsDir: env('VIDEO_STUDIO_FONTS_DIR'),
        x264Preset: env('VIDEO_STUDIO_X264_PRESET'),
        threads: Number(env('VIDEO_STUDIO_FFMPEG_THREADS')) || undefined,
      };
      const deadline =
        Date.now() +
        (Number(env('VIDEO_STUDIO_RENDER_TIMEOUT_MS')) ||
          (quality === 'final' ? 45 : 15) * 60 * 1000);
      const left = () => Math.max(1000, deadline - Date.now());

      // 3. A-roll one clip at a time (10–35%), then the full encode (35–90%).
      report('rendering', 10);
      const aroll = await prebuildAroll(
        { timeline, quality, media, output, options },
        {
          cwd: dir,
          timeoutMs: left(),
          signal,
          onProgress: (f) => report('rendering', 10 + f * 25),
        },
      );
      warnings.push(...aroll.warnings);
      const plan = buildRenderPlan({
        timeline,
        quality,
        media,
        output,
        options: { ...options, prebuiltAroll: aroll.path },
      });
      warnings.push(...plan.warnings);
      for (const asset of plan.assets)
        await writeFile(join(dir, asset.name), asset.content);
      // Focused own pictures / clips: one small ffmpeg each, one after another (bounded memory).
      for (const step of plan.preRenders) {
        await runFfmpeg(step.args, {
          cwd: dir,
          durationMs: step.durationMs,
          timeoutMs: 5 * 60 * 1000,
          signal,
        });
      }

      await runFfmpeg(plan.args, {
        cwd: dir,
        durationMs: plan.durationMs,
        timeoutMs: left(),
        signal,
        onProgress: (f) => report('rendering', 35 + f * 55),
      });

      // 4. Upload (90–100%).
      report('uploading', 90);
      const outFile = join(dir, output);
      const { size } = await stat(outFile);
      const key =
        data.outputKey ||
        this.storage.buildObjectKey(
          'products',
          data.organizationId,
          'video-studio',
          `${data.renderId}-${quality}-${Date.now()}.mp4`,
        );
      const uploaded = await this.storage.uploadBuffer(
        key,
        await readFile(outFile),
        'video/mp4',
      );
      const finalKey = uploaded.key || key;
      report('done', 100);
      if (warnings.length)
        this.logger.warn(
          `Render ${data.renderId} (${quality}) warnings: ${warnings.join('; ')}`,
        );
      return {
        renderId: data.renderId,
        quality,
        key: finalKey,
        url: uploaded.publicUrl || this.storage.getPublicUrl(finalKey),
        bytes: size,
        durationMs: plan.durationMs,
        width: plan.width,
        height: plan.height,
        warnings,
        elapsedMs: Date.now() - started,
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Storage key → local file. Local-disk storage is used in place (no copy). */
  private async download(
    key: string,
    dir: string,
    name: string,
  ): Promise<string | null> {
    const obj = await this.storage.openObject(key);
    if (!obj) return null;
    if (obj.path) return obj.path;
    const file = join(dir, name);
    if (obj.buffer) await writeFile(file, obj.buffer);
    else if (obj.stream) await pipeline(obj.stream, createWriteStream(file));
    else return null;
    return file;
  }
}

function safeExt(key: string): string {
  const ext = extname(key).toLowerCase();
  return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '';
}
