import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildFfmpegArgs,
  fitScenes,
  totalSeconds,
  videoSize,
  type Scene,
  type VideoAspect,
} from './video-plan.util.js';
import { overlayHtml, type OverlayStyle } from './video-overlay.html.js';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;

// Same trick as the catalogue PDF: keep the ESM-only import out of the CJS build.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const dynamicImport = new Function('m', 'return import(m)') as (
  m: string,
) => Promise<any>;

export interface RenderResult {
  file: string;
  dir: string;
  seconds: number;
  bytes: number;
}

/** Draws overlays with headless Chromium and encodes the video with ffmpeg. */
@Injectable()
export class VideoRendererService {
  private readonly logger = new Logger(VideoRendererService.name);

  async workDir(): Promise<string> {
    return mkdtemp(join(tmpdir(), 'ventaiq-video-'));
  }

  async cleanup(dir: string): Promise<void> {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  /**
   * Fetch a photo into the work dir. Returns null (the scene falls back to a brand colour)
   * when it can't be fetched, isn't an image, or is too big — a broken photo never fails a video.
   */
  async downloadImage(
    url: string,
    dir: string,
    name: string,
  ): Promise<string | null> {
    try {
      let bytes: Buffer;
      if (url.startsWith('data:image/')) {
        // Groups: 1 = mime type, 2 = ";base64" flag, 3 = payload.
        const [, , base64, data] =
          url.match(/^data:(image\/[\w+.-]+)(;base64)?,(.*)$/s) ?? [];
        if (!data) return null;
        bytes = base64
          ? Buffer.from(data, 'base64')
          : Buffer.from(decodeURIComponent(data));
        if (url.startsWith('data:image/svg')) return null; // ffmpeg can't decode SVG
      } else if (/^https?:\/\//i.test(url)) {
        const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        const type = res.headers.get('content-type') || '';
        if (!res.ok || !type.startsWith('image/') || type.includes('svg'))
          return null;
        const length = Number(res.headers.get('content-length') || 0);
        if (length > MAX_IMAGE_BYTES) return null;
        bytes = Buffer.from(await res.arrayBuffer());
      } else {
        return null;
      }
      if (
        !bytes.length ||
        bytes.length > MAX_IMAGE_BYTES ||
        !isRasterImage(bytes)
      )
        return null;
      // A real extension, so a page loading the file (HyperFrames) gets the right type.
      const file = join(
        dir,
        /\.\w+$/.test(name) ? name : `${name}.${imageExtension(bytes)}`,
      );
      await writeFile(file, bytes);
      return file;
    } catch (err) {
      this.logger.warn(
        `Video image skipped (${url.slice(0, 80)}): ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** Small images (logos) inlined so the overlay page needs no network. */
  async toDataUrl(url: string | undefined): Promise<string | undefined> {
    if (!url) return undefined;
    if (url.startsWith('data:image/')) return url;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) return undefined;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > 15 * 1024 * 1024) return undefined;
      // Logos are often big print files (a 2 MB PNG was skipped before): videos only need ~480 px.
      if (bytes.length > 300 * 1024) {
        const small = await sharp(bytes).resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
        return `data:image/png;base64,${small.toString('base64')}`;
      }
      return `data:${type};base64,${bytes.toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  async render(
    rawScenes: Scene[],
    aspect: VideoAspect,
    style: Omit<OverlayStyle, 'onPhoto'>,
    dir: string,
  ): Promise<RenderResult> {
    const scenes = fitScenes(rawScenes);
    if (!scenes.length) throw new Error('Nothing to put in the video');
    const overlays = await this.renderOverlays(scenes, aspect, style, dir);
    const out = join(dir, 'video.mp4');
    await this.ffmpeg(buildFfmpegArgs(scenes, overlays, aspect, out));
    const { size } = await stat(out);
    return { file: out, dir, seconds: totalSeconds(scenes), bytes: size };
  }

  private async renderOverlays(
    scenes: Scene[],
    aspect: VideoAspect,
    style: Omit<OverlayStyle, 'onPhoto'>,
    dir: string,
  ): Promise<string[]> {
    const puppeteerModule = await dynamicImport('puppeteer');
    const puppeteer = puppeteerModule.default || puppeteerModule;
    const browser = await puppeteer.launch({
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--font-render-hinting=none',
      ],
    });
    try {
      const page = await browser.newPage();
      const { width, height } = videoSize(aspect);
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      const files: string[] = [];
      for (const [i, scene] of scenes.entries()) {
        const html = overlayHtml(scene.overlay, aspect, {
          ...style,
          onPhoto: Boolean(scene.backgroundFile),
        });
        await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
        await page.evaluate(
          () => (document as Document & { fonts: FontFaceSet }).fonts.ready,
        );
        const file = join(dir, `overlay-${i}.png`);
        await page.screenshot({
          path: file,
          omitBackground: true,
          type: 'png',
        });
        files.push(file);
      }
      return files;
    } finally {
      await browser.close().catch(() => undefined);
    }
  }

  private ffmpeg(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-4000);
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Video encoding took too long'));
      }, FFMPEG_TIMEOUT_MS);
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`ffmpeg could not start: ${err.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `ffmpeg failed (${code}): ${stderr.trim().split('\n').slice(-3).join(' | ')}`,
            ),
          );
      });
    });
  }
}

/** File extension for bytes that passed isRasterImage. */
export function imageExtension(bytes: Buffer): 'jpg' | 'png' | 'webp' | 'gif' {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF') return 'webp';
  return 'gif';
}

/** JPEG, PNG, WebP or GIF by magic bytes — anything else would make ffmpeg fail the whole video. */
export function isRasterImage(bytes: Buffer): boolean {
  if (bytes.length < 12) return false;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return true;
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return true;
  return bytes.subarray(0, 4).toString('latin1') === 'GIF8';
}
