/**
 * FALLBACK render engine. It stands in for the real engine from the vs-render branch
 * (`video-studio/render/`) until that branch is merged, so the studio can be tested end to end.
 *
 * What it does (plain ffmpeg, files on disk, one ffmpeg at a time):
 *   1. cuts each A-roll clip, fits it to the frame (scale + crop around the face) -> segment files
 *   2. joins the segments
 *   3. puts B-roll on top (full frame or small window, with a fade), the logo, a dark end card
 *      with the call-to-action text, cleans and levels the voice (loudnorm) and mixes the music.
 *
 * What it leaves out: looks (LUTs), Ken Burns, slide / zoom transitions, word captions, lower
 * thirds, text overlays, punch-ins and sound effects. Those come with the real engine.
 */
import { Injectable, Logger, type Provider } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TimelineOverlay, TimelineV1 } from './studio.types.js';
import {
  STUDIO_RENDER_ENGINE,
  type StudioRenderEngine,
  type StudioRenderEngineInput,
  type StudioRenderEngineResult,
} from './studio-render-engine.port.js';
import {
  STUDIO_RENDER_TIMEOUT_MS,
  arollSegmentArgs,
  composeArgs,
  concatArgs,
  concatListFile,
  isStillMedia,
  parseFfmpegProgress,
  renderOutputSize,
  wrapText,
  type FallbackBrollInput,
  type FallbackComposeInput,
  type FallbackEndCard,
} from './studio-render.util.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import { logoKeyOf } from './studio-timeline.util.js';

const STEP_TIMEOUT_MS = 10 * 60 * 1000;
const PROBE_TIMEOUT_MS = 60 * 1000;
/** Share of the progress bar used by step 1 + 2 (cutting and joining). */
const CUT_PROGRESS = 50;

interface MediaInfo {
  durationMs: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

@Injectable()
export class StudioFallbackRenderEngine implements StudioRenderEngine {
  private readonly logger = new Logger(StudioFallbackRenderEngine.name);

  async render(
    input: StudioRenderEngineInput,
  ): Promise<StudioRenderEngineResult> {
    const { timeline, workDir, quality } = input;
    const deadline = Date.now() + STUDIO_RENDER_TIMEOUT_MS;
    const size = renderOutputSize(timeline.aspect, quality);
    const progress = (pct: number) =>
      input.onProgress?.(Math.max(0, Math.min(100, Math.round(pct))));
    const run = (args: string[], onOut?: (text: string) => void) =>
      runFfmpeg(args, {
        timeoutMs: Math.max(
          1000,
          Math.min(STEP_TIMEOUT_MS, deadline - Date.now()),
        ),
        signal: input.signal,
        onOut,
      });

    const aroll = [...(timeline.aroll ?? [])]
      .filter((c) => c.srcOutMs > c.srcInMs)
      .sort((a, b) => a.atMs - b.atMs);
    if (!aroll.length) {
      throw new Error('The timeline has no talking clips to render.');
    }
    progress(1);

    // Step 1: one segment file per A-roll clip.
    const infoByFile = new Map<string, MediaInfo>();
    const segments: string[] = [];
    for (let i = 0; i < aroll.length; i++) {
      const clip = aroll[i];
      const file = await input.resolveMedia(clip.takeKey);
      let info = infoByFile.get(file);
      if (!info) {
        info = await probeMedia(file);
        infoByFile.set(file, info);
      }
      if (!info.hasVideo && !info.hasAudio) {
        throw new Error('A take has no picture and no sound.');
      }
      const outPath = join(workDir, `segment-${i}.mp4`);
      await run(
        arollSegmentArgs({
          file,
          srcInMs: clip.srcInMs,
          srcOutMs: clip.srcOutMs,
          hasVideo: info.hasVideo,
          hasAudio: info.hasAudio,
          faceBox: clip.faceBox ?? null,
          width: size.width,
          height: size.height,
          outPath,
        }),
      );
      segments.push(outPath);
      progress(((i + 1) / aroll.length) * (CUT_PROGRESS - 5));
    }

    // Step 2: join them.
    const listFile = join(workDir, 'segments.txt');
    const baseFile = join(workDir, 'base.mp4');
    await writeFile(listFile, concatListFile(segments), 'utf8');
    await run(concatArgs(listFile, baseFile));
    const base = await probeMedia(baseFile);
    const talkMs = base.durationMs;
    if (talkMs <= 0) throw new Error('The talking track came out empty.');
    progress(CUT_PROGRESS);

    // Step 3: B-roll, logo, end card, sound.
    const compose: FallbackComposeInput = {
      baseFile,
      talkMs,
      width: size.width,
      height: size.height,
      quality,
      broll: await this.broll(timeline, input, talkMs),
      logo: await this.logo(timeline, input),
      endCard: await this.endCard(timeline, workDir, talkMs),
      audio: {
        denoise: timeline.audio?.denoise === true,
        targetLufs: Number(timeline.audio?.targetLufs) || -14,
      },
      music: await this.music(timeline, input),
      outPath: input.outPath,
    };
    const totalMs = talkMs + (compose.endCard?.durMs ?? 0);
    const onOut = (text: string) => {
      const pct = parseFfmpegProgress(text, totalMs);
      if (pct !== null) {
        progress(CUT_PROGRESS + (pct / 100) * (99 - CUT_PROGRESS));
      }
    };
    try {
      await run(composeArgs(compose), onOut);
    } catch (err) {
      // An ffmpeg build without drawtext (no freetype) still makes the video: plain end card.
      if (!compose.endCard?.lines.length || input.signal?.aborted) throw err;
      this.logger.warn(
        `Fallback render: retry without end-card text (${(err as Error).message})`,
      );
      await run(
        composeArgs({
          ...compose,
          endCard: { ...compose.endCard, lines: [] },
        }),
        onOut,
      );
    }

    const out = await probeMedia(input.outPath);
    if (!out.hasVideo || out.durationMs <= 0) {
      throw new Error('The render did not produce a video.');
    }
    progress(100);
    return {
      durationMs: out.durationMs,
      width: out.width || size.width,
      height: out.height || size.height,
    };
  }

  /** B-roll files; one that cannot be loaded is left out (the talking track shows instead). */
  private async broll(
    timeline: TimelineV1,
    input: StudioRenderEngineInput,
    talkMs: number,
  ): Promise<FallbackBrollInput[]> {
    const out: FallbackBrollInput[] = [];
    for (const b of timeline.broll ?? []) {
      if (!b.mediaKey || b.durMs <= 0 || b.atMs >= talkMs) continue;
      const file = await this.optional(input, b.mediaKey, `B-roll ${b.id}`);
      if (!file) continue;
      out.push({
        file,
        isImage: isStillMedia(file, b.kind),
        atMs: Math.max(0, b.atMs),
        durMs: b.durMs,
        layout: b.layout === 'pip' ? 'pip' : 'full',
        transition: b.transition ?? 'fade',
      });
    }
    return out;
  }

  private async logo(
    timeline: TimelineV1,
    input: StudioRenderEngineInput,
  ): Promise<FallbackComposeInput['logo']> {
    const overlay = (timeline.overlays ?? []).find((o) => o.kind === 'logo');
    const key = logoKeyOf(overlay?.props);
    if (!overlay || typeof key !== 'string' || !key) return null;
    const file = await this.optional(input, key, 'Logo');
    // SVG logos are not read by ffmpeg in every build: leave them to the real engine.
    if (!file || !isStillMedia(file) || /\.gif$/i.test(file)) return null;
    return {
      file,
      corner:
        textOf(overlay.props.position ?? overlay.props.corner) || 'top_right',
      atMs: Math.max(0, overlay.atMs),
      durMs: overlay.durMs,
    };
  }

  private async music(
    timeline: TimelineV1,
    input: StudioRenderEngineInput,
  ): Promise<FallbackComposeInput['music']> {
    const music = timeline.audio?.music;
    if (!music?.trackKey || !(music.volume > 0)) return null;
    const file = await this.optional(input, music.trackKey, 'Music');
    if (!file) return null;
    const info = await probeMedia(file).catch(() => null);
    if (!info?.hasAudio) return null;
    return { file, volume: music.volume, duck: music.duck !== false };
  }

  /** The end card: the `cta` overlay that starts where the talking ends. */
  private async endCard(
    timeline: TimelineV1,
    workDir: string,
    talkMs: number,
  ): Promise<FallbackEndCard | null> {
    const cta = (timeline.overlays ?? [])
      .filter((o: TimelineOverlay) => o.kind === 'cta' && o.durMs > 0)
      .sort((a, b) => b.atMs - a.atMs)[0];
    // One frame of slack: the joined segments can be a few ms shorter than the timeline says.
    if (!cta || cta.atMs + cta.durMs <= talkMs + 34) return null;
    const durMs = Math.min(cta.durMs, 10_000);
    const landscape = timeline.aspect === '16:9';
    const texts: Array<{ text: unknown; sizePct: number; chars: number }> = [
      {
        text: cta.props?.title ?? cta.props?.headline,
        sizePct: landscape ? 7 : 4.6,
        chars: landscape ? 34 : 20,
      },
      {
        text: cta.props?.button ?? cta.props?.ctaText,
        sizePct: landscape ? 5.2 : 3.4,
        chars: landscape ? 44 : 26,
      },
      {
        text: cta.props?.subtitle ?? cta.props?.contactLine,
        sizePct: landscape ? 4.2 : 2.8,
        chars: landscape ? 54 : 32,
      },
    ];
    const lines: FallbackEndCard['lines'] = [];
    for (const t of texts) {
      const text = wrapText(typeof t.text === 'string' ? t.text : '', t.chars);
      if (!text) continue;
      const textFile = join(workDir, `end-card-${lines.length}.txt`);
      await writeFile(textFile, text, 'utf8');
      lines.push({ textFile, sizePct: t.sizePct });
    }
    return {
      durMs,
      lines,
      fontFile: process.env.STUDIO_FALLBACK_FONT_FILE || null,
    };
  }

  private async optional(
    input: StudioRenderEngineInput,
    key: string,
    what: string,
  ): Promise<string | null> {
    try {
      return await input.resolveMedia(key);
    } catch (err) {
      this.logger.warn(
        `Fallback render: ${what} left out (${(err as Error).message})`,
      );
      return null;
    }
  }
}

/** Module wiring until the vs-render engine replaces it. */
export const STUDIO_FALLBACK_RENDER_ENGINE_PROVIDER: Provider = {
  provide: STUDIO_RENDER_ENGINE,
  useClass: StudioFallbackRenderEngine,
};

// ---------------------------------------------------------------- ffmpeg helpers

function runProcess(
  bin: string,
  args: string[],
  opts: {
    timeoutMs: number;
    signal?: AbortSignal;
    onOut?: (text: string) => void;
    keepOut?: boolean;
  },
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error('The render was stopped.'));
      return;
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill('SIGKILL');
      finish(() => reject(new Error('The render was stopped.')));
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() => reject(new Error('Rendering this video took too long.')));
    }, opts.timeoutMs);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d: Buffer) => {
      const text = d.toString();
      if (opts.keepOut) out += text;
      opts.onOut?.(text);
    });
    child.stderr.on(
      'data',
      (d: Buffer) => (err = (err + d.toString()).slice(-4000)),
    );
    child.on('error', (e) => finish(() => reject(e)));
    child.on('close', (code) =>
      finish(() => {
        if (code === 0) resolve(out);
        else
          reject(
            new Error(
              `${bin} failed (${code}): ${err.split('\n').filter(Boolean).slice(-2).join(' ')}`.slice(
                0,
                400,
              ),
            ),
          );
      }),
    );
  });
}

function runFfmpeg(
  args: string[],
  opts: {
    timeoutMs: number;
    signal?: AbortSignal;
    onOut?: (text: string) => void;
  },
): Promise<string> {
  return runProcess(
    process.env.FFMPEG_PATH || 'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args],
    opts,
  );
}

/** Length, size and streams of a media file (a voice-only file is fine). */
async function probeMedia(file: string): Promise<MediaInfo> {
  const text = await runProcess(
    process.env.FFPROBE_PATH || 'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,width,height:format=duration',
      '-of',
      'json',
      file,
    ],
    { timeoutMs: PROBE_TIMEOUT_MS, keepOut: true },
  );
  let json: {
    streams?: Array<Record<string, string | number>>;
    format?: { duration?: string };
  };
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('A media file could not be read.');
  }
  const video = json.streams?.find((s) => s.codec_type === 'video');
  return {
    durationMs: Math.round((Number(json.format?.duration) || 0) * 1000),
    width: Number(video?.width) || 0,
    height: Number(video?.height) || 0,
    hasVideo: !!video,
    hasAudio: !!json.streams?.some((s) => s.codec_type === 'audio'),
  };
}
