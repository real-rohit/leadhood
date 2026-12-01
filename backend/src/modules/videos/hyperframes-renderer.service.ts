import { Injectable, Logger } from '@nestjs/common';
import { copyFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RENDER_TIMEOUT_MS = 8 * 60 * 1000;
export const GSAP_FILE = 'gsap.min.js';

// Same trick as the catalogue PDF: keep the ESM-only import out of the CJS build.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const dynamicImport = new Function('m', 'return import(m)') as (
  m: string,
) => Promise<any>;

export type VideoEngine = 'hyperframes' | 'ffmpeg';

/** VIDEO_ENGINE=ffmpeg switches back to the overlay + ffmpeg renderer; default HyperFrames. */
export function videoEngine(): VideoEngine {
  return process.env.VIDEO_ENGINE?.trim().toLowerCase() === 'ffmpeg'
    ? 'ffmpeg'
    : 'hyperframes';
}

/** GSAP's minified build from node_modules: bundled into each render folder, never a CDN. */
export function gsapPath(): string {
  return require.resolve('gsap/dist/gsap.min.js');
}

export interface HyperframesResult {
  file: string;
  bytes: number;
  /** Length the producer measured, when it reports one. */
  seconds?: number;
}

/**
 * Renders a HyperFrames project folder (index.html + gsap + photos) to MP4 with
 * @hyperframes/producer: headless Chromium seeks the GSAP timeline frame by frame (BeginFrame
 * when the browser supports it, screenshots otherwise) and ffmpeg encodes. One worker, so a
 * 2-CPU server keeps answering requests while a video renders.
 */
@Injectable()
export class HyperframesRendererService {
  private readonly logger = new Logger(HyperframesRendererService.name);

  /** Writes index.html and copies GSAP next to it. */
  async writeProject(projectDir: string, html: string): Promise<void> {
    await writeFile(join(projectDir, 'index.html'), html, 'utf8');
    await copyFile(gsapPath(), join(projectDir, GSAP_FILE));
  }

  /**
   * `format` defaults to mp4; 'webm' renders a transparent VP9 video (captions drawn over another
   * video afterwards). Alpha formats need a page with no painted background.
   */
  async render(
    projectDir: string,
    outFile: string,
    onProgress?: (progress: number) => void,
    format: 'mp4' | 'webm' | 'mov' = 'mp4',
  ): Promise<HyperframesResult> {
    const producer = await dynamicImport('@hyperframes/producer');
    // Docker: Debian Chromium (/usr/bin/chromium). Never download a browser at runtime.
    const chromePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;
    const producerConfig = producer.resolveConfig({
      ...(chromePath ? { chromePath } : {}),
      concurrency: 1,
    });
    const job = producer.createRenderJob({
      fps: 30,
      format,
      quality: 'standard',
      workers: 1,
      hdrMode: 'force-sdr',
      maxRenderMs: RENDER_TIMEOUT_MS,
      producerConfig,
      logger: this.producerLogger(),
    });
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), RENDER_TIMEOUT_MS + 30_000);
    try {
      await producer.executeRenderJob(
        job,
        projectDir,
        outFile,
        (current: { progress?: number }) => {
          if (typeof current?.progress === 'number')
            onProgress?.(current.progress);
        },
        abort.signal,
      );
    } catch (err) {
      if (abort.signal.aborted)
        throw new Error('Video rendering took too long');
      throw new Error(
        `Video rendering failed: ${shortError(job?.error || (err as Error).message)}`,
      );
    } finally {
      clearTimeout(timer);
    }
    if (job.status === 'failed')
      throw new Error(
        `Video rendering failed: ${shortError(job.error || 'unknown error')}`,
      );
    const { size } = await stat(outFile);
    if (!size) throw new Error('Video rendering produced an empty file');
    return {
      file: outFile,
      bytes: size,
      seconds: typeof job.duration === 'number' ? job.duration : undefined,
    };
  }

  /** Producer logs go to the Nest logger; its info lines are per-stage noise, so debug. */
  private producerLogger() {
    const log = this.logger;
    const line = (message: string) => `[hyperframes] ${message}`;
    return {
      error: (message: string) => log.error(line(message)),
      warn: (message: string) => log.warn(line(message)),
      info: (message: string) => log.debug(line(message)),
      debug: (message: string) => log.verbose(line(message)),
      isLevelEnabled: (level: string) => level !== 'debug',
    };
  }
}

function shortError(message: string): string {
  return String(message).split('\n')[0].slice(0, 300);
}
