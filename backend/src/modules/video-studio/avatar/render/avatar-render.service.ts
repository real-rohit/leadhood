import { Injectable, Logger } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AVATAR_RENDER_BUNDLE } from './avatar-render.bundle.js';
import type { VisemeKey, WordTiming } from '../avatar-speech.util.js';
import type { AvatarAspect, FaceBox } from '../avatar-take.util.js';

// Same trick as the template videos: keep the ESM-only import out of the CJS build.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const dynamicImport = new Function('m', 'return import(m)') as (
  m: string,
) => Promise<any>;

export const AVATAR_RENDER_FPS = 30;
const BATCH = 15;
const JPEG_QUALITY = 0.9;
const RENDER_TIMEOUT_MS = 10 * 60 * 1000;

export interface AvatarRenderSpec {
  aspect: AvatarAspect;
  quality: 'hd' | 'fullhd';
  avatarId: string;
  backgroundId?: string;
  durationMs: number;
  words: WordTiming[];
  visemes?: VisemeKey[];
}

export interface AvatarRenderOutput {
  mp4: Buffer;
  durationMs: number;
  faceBox: FaceBox;
  width: number;
  height: number;
}

/** ffmpeg: JPEG frames on stdin (+ the voice) → H.264/AAC MP4 that starts playing at once. */
export function avatarFfmpegArgs(
  audioFile: string | null,
  out: string,
): string[] {
  return [
    '-y',
    '-f',
    'image2pipe',
    '-framerate',
    String(AVATAR_RENDER_FPS),
    '-c:v',
    'mjpeg',
    '-i',
    '-',
    ...(audioFile ? ['-i', audioFile] : []),
    '-map',
    '0:v',
    ...(audioFile ? ['-map', '1:a', '-c:a', 'aac', '-b:a', '128k'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(AVATAR_RENDER_FPS),
    '-movflags',
    '+faststart',
    out,
  ];
}

/**
 * Server side of Avatar mode: the same Canvas 2D renderer as the web (bundled from the frontend), run
 * in headless Chromium on the CPU, frame by frame, piped into ffmpeg. Stock avatars only (a selfie or a
 * VRM model stays in the browser). Used by MCP and the /renders API.
 */
async function launchBrowser() {
  const puppeteerModule = await dynamicImport('puppeteer');
  const puppeteer = puppeteerModule.default || puppeteerModule;
  return puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
    ],
  });
}

@Injectable()
export class AvatarRenderService {
  private readonly logger = new Logger(AvatarRenderService.name);

  async render(
    spec: AvatarRenderSpec,
    audio: Buffer | null,
  ): Promise<AvatarRenderOutput> {
    const dir = await mkdtemp(join(tmpdir(), 'avatar-render-'));
    let browser: Awaited<ReturnType<typeof launchBrowser>>;
    try {
      browser = await launchBrowser();
    } catch (err) {
      // Chromium did not start: the work folder goes too.
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
    const started = Date.now();
    try {
      const audioFile = audio ? join(dir, 'voice.wav') : null;
      if (audioFile && audio) await writeFile(audioFile, audio);
      const out = join(dir, 'avatar.mp4');
      const page = await browser.newPage();
      await page.setContent(
        `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><script>${AVATAR_RENDER_BUNDLE}</script></body></html>`,
        { waitUntil: 'load', timeout: 20_000 },
      );
      const info = (await page.evaluate(
        (s: unknown) => (globalThis as any).__avatarRender.setup(s),
        { ...spec, fps: AVATAR_RENDER_FPS },
      )) as {
        width: number;
        height: number;
        frames: number;
        durationMs: number;
        faceBox: FaceBox;
      };

      const child = spawn(
        process.env.FFMPEG_PATH || 'ffmpeg',
        avatarFfmpegArgs(audioFile, out),
        {
          stdio: ['pipe', 'ignore', 'pipe'],
        },
      );
      let stderr = '';
      child.stderr.on('data', (c: Buffer) => {
        stderr = (stderr + c.toString()).slice(-4000);
      });
      const done = new Promise<void>((resolve, reject) => {
        child.on('error', (e) =>
          reject(new Error(`ffmpeg could not start: ${e.message}`)),
        );
        child.on('close', (code) =>
          code === 0
            ? resolve()
            : reject(
                new Error(`ffmpeg failed (${code}): ${stderr.slice(-600)}`),
              ),
        );
      });
      done.catch(() => undefined); // surfaced below
      let pipeError: Error | null = null;
      child.stdin.on('error', (e) => (pipeError = e));
      const write = async (buf: Buffer) => {
        if (pipeError)
          throw new Error(
            `ffmpeg stopped reading frames: ${stderr.slice(-600)}`,
          );
        // If ffmpeg dies, `done` rejects and the wait ends instead of hanging on drain.
        if (!child.stdin.write(buf))
          await Promise.race([
            new Promise<void>((resolve) => child.stdin.once('drain', resolve)),
            done,
          ]);
      };
      for (let i = 0; i < info.frames; i += BATCH) {
        if (Date.now() - started > RENDER_TIMEOUT_MS) {
          child.kill('SIGKILL');
          throw new Error('The avatar render took too long.');
        }
        const n = Math.min(BATCH, info.frames - i);
        const frames = (await page.evaluate(
          (from: number, count: number, q: number) =>
            (globalThis as any).__avatarRender.frames(from, count, q),
          i,
          n,
          JPEG_QUALITY,
        )) as string[];
        for (const f of frames) await write(Buffer.from(f, 'base64'));
      }
      child.stdin.end();
      await done;
      const mp4 = await readFile(out);
      this.logger.log(
        `avatar render ${spec.aspect} ${info.frames} frames in ${Math.round((Date.now() - started) / 1000)}s (${mp4.length} bytes)`,
      );
      return {
        mp4,
        durationMs: info.durationMs,
        faceBox: info.faceBox,
        width: info.width,
        height: info.height,
      };
    } finally {
      await browser.close().catch(() => undefined);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
