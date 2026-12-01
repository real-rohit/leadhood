import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  GSAP_FILE,
  HyperframesRendererService,
} from '../../videos/hyperframes-renderer.service.js';
import {
  resolveCaptions,
  type CaptionTimeline,
  type ResolvedCaptionSpec,
} from './captions-core.js';
import {
  buildCaptionsOverlayHtml,
  CAPTIONS_FONT_DIR,
} from './captions-overlay.composition.js';
import { buildCompositeArgs } from './captions-ffmpeg.util.js';

const FFMPEG_TIMEOUT_MS = 10 * 60 * 1000;

export interface CaptionOverlayResult {
  /** Transparent VP9 WebM, same size and length as the video. */
  overlayFile: string;
  spec: ResolvedCaptionSpec;
  durationSeconds: number;
}

/**
 * Caption + motion render adapter for the Video Studio render engine:
 *  1. renderOverlay(timeline) → transparent WebM drawn by the shared caption runtime (HyperFrames);
 *  2. composite(base, overlay) → MP4 with punch-in zooms, the overlay and SFX (ffmpeg);
 * or call buildCompositeArgs() yourself to merge the overlay into a bigger ffmpeg graph.
 * No AI calls, no paid APIs.
 */
@Injectable()
export class CaptionsOverlayService {
  private readonly logger = new Logger(CaptionsOverlayService.name);

  constructor(private readonly hyperframes: HyperframesRendererService) {}

  /** Writes the HyperFrames project (index.html, gsap, fonts) into `projectDir`. */
  async writeProject(
    projectDir: string,
    spec: ResolvedCaptionSpec,
  ): Promise<{ durationSeconds: number }> {
    const page = buildCaptionsOverlayHtml({ spec, gsapSrc: GSAP_FILE });
    await mkdir(join(projectDir, CAPTIONS_FONT_DIR), { recursive: true });
    await this.hyperframes.writeProject(projectDir, page.html);
    for (const file of page.fontFiles) {
      await copyFile(
        require.resolve(file),
        join(projectDir, CAPTIONS_FONT_DIR, basename(file)),
      );
    }
    return { durationSeconds: page.durationSeconds };
  }

  async renderOverlay(
    timeline: CaptionTimeline,
    opts: {
      workDir: string;
      width?: number;
      height?: number;
      onProgress?: (p: number) => void;
    },
  ): Promise<CaptionOverlayResult> {
    const spec = resolveCaptions(timeline, {
      width: opts.width,
      height: opts.height,
    });
    const projectDir = join(opts.workDir, 'captions-project');
    await mkdir(projectDir, { recursive: true });
    const { durationSeconds } = await this.writeProject(projectDir, spec);
    const overlayFile = join(opts.workDir, 'captions-overlay.webm');
    const started = Date.now();
    await this.hyperframes.render(
      projectDir,
      overlayFile,
      opts.onProgress,
      'webm',
    );
    this.logger.log(
      `caption overlay ${spec.presetId} ${spec.width}x${spec.height} ${durationSeconds}s rendered in ${Date.now() - started} ms`,
    );
    return { overlayFile, spec, durationSeconds };
  }

  /** Base video + overlay (+ zooms + SFX per the spec's polish toggles) → MP4. */
  async composite(
    baseVideo: string,
    overlay: CaptionOverlayResult,
    outFile: string,
    opts: { baseHasAudio?: boolean } = {},
  ): Promise<void> {
    const args = buildCompositeArgs({
      baseVideo,
      overlay: overlay.overlayFile,
      outFile,
      width: overlay.spec.width,
      height: overlay.spec.height,
      fps: overlay.spec.fps,
      durationSeconds: overlay.durationSeconds,
      zoomCues: overlay.spec.zoomCues,
      sfxCues: overlay.spec.sfxCues,
      baseHasAudio: opts.baseHasAudio,
    });
    await runFfmpeg(args);
  }

  /** Writes the spec next to the overlay for debugging / the editor (no secrets in it). */
  async writeSpec(file: string, spec: ResolvedCaptionSpec): Promise<void> {
    await writeFile(file, JSON.stringify(spec, null, 2), 'utf8');
  }
}

export function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', ...args],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), FFMPEG_TIMEOUT_MS);
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-4000);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `ffmpeg failed (${code}): ${err.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 400)}`,
          ),
        );
    });
  });
}
