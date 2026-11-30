import { spawn } from 'node:child_process';
import type { MediaInfo } from './filter-graph.js';

export const ffmpegBin = () => process.env.FFMPEG_PATH || 'ffmpeg';
export const ffprobeBin = () => process.env.FFPROBE_PATH || 'ffprobe';

/** Parses ffmpeg `-progress pipe:1` output; returns the newest out_time in ms, if any. */
export function parseProgressChunk(text: string): number | null {
  let latest: number | null = null;
  for (const line of text.split('\n')) {
    const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
    // Both keys are microseconds (out_time_ms is misnamed in ffmpeg).
    if (m) latest = Math.floor(Number(m[1]) / 1000);
  }
  return latest;
}

export interface RunOptions {
  cwd: string;
  durationMs: number;
  timeoutMs: number;
  /** 0–1 share of the encode done. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** Runs ffmpeg; resolves on exit 0, rejects with the last stderr lines otherwise. */
export function runFfmpeg(args: string[], opts: RunOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin(), args, {
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let buffer = '';
    let last = -1;
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const cut = buffer.lastIndexOf('\n');
      if (cut < 0) return;
      const ms = parseProgressChunk(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 1);
      if (ms == null || !opts.onProgress || opts.durationMs <= 0) return;
      const fraction = Math.max(0, Math.min(1, ms / opts.durationMs));
      if (fraction - last >= 0.01) {
        last = fraction;
        opts.onProgress(fraction);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-6000);
    });
    const kill = () => child.kill('SIGKILL');
    const timer = setTimeout(() => {
      kill();
      reject(new Error('Video render took too long'));
    }, opts.timeoutMs);
    const onAbort = () => {
      kill();
      reject(new Error('Video render was cancelled'));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`ffmpeg could not start: ${err.message}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve();
      else
        reject(
          Object.assign(
            new Error(
              `ffmpeg failed (${code ?? signal}): ${stderr.trim().split('\n').slice(-4).join(' | ')}`,
            ),
            // Killed from outside (the kernel's OOM killer while a deploy builds on the same
            // server): worth one more try a little later. Our own timeout / cancel reject first.
            signal ? { killedBySignal: signal } : {},
          ),
        );
    });
  });
}

interface ProbeJson {
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    tags?: Record<string, string>;
    side_data_list?: { rotation?: number | string }[];
  }[];
  format?: { duration?: string; format_name?: string };
}

const IMAGE_CODECS = new Set(['mjpeg', 'png', 'webp', 'bmp', 'tiff', 'jpegls']);

/** ffprobe JSON → MediaInfo (dimensions after rotation, still images flagged). */
export function mediaInfoFromProbe(path: string, json: ProbeJson): MediaInfo {
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const format = json.format?.format_name ?? '';
  const isImage =
    !!video &&
    !audio &&
    (/(^|,)image2|_pipe$/.test(format) ||
      IMAGE_CODECS.has(video.codec_name ?? '')) &&
    !/^(mov|mp4|matroska|webm)/.test(format);
  let width = video?.width ?? 0;
  let height = video?.height ?? 0;
  const rotation = Number(
    video?.side_data_list?.find((d) => d.rotation != null)?.rotation ??
      video?.tags?.rotate ??
      0,
  );
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  const seconds = Number(json.format?.duration);
  return {
    path,
    width,
    height,
    durationMs:
      isImage || !Number.isFinite(seconds) ? null : Math.round(seconds * 1000),
    isImage,
    hasVideo: !!video && width > 0 && height > 0,
    hasAudio: !!audio,
  };
}

export function probeMedia(
  path: string,
  timeoutMs = 30_000,
): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffprobeBin(),
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,width,height:stream_tags=rotate:stream_side_data=rotation:format=duration,format_name',
        '-of',
        'json',
        path,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on(
      'data',
      (c: Buffer) => (err = (err + c.toString()).slice(-2000)),
    );
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`ffprobe could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0)
        return reject(
          new Error(`Could not read media file: ${err.trim().slice(-300)}`),
        );
      try {
        resolve(mediaInfoFromProbe(path, JSON.parse(out) as ProbeJson));
      } catch (e) {
        reject(new Error(`Could not read media file: ${(e as Error).message}`));
      }
    });
  });
}
