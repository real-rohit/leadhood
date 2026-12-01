import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin, ffprobeBin } from '../video-studio/render/ffmpeg-runner.js';

/**
 * HeyGen takes a digital-twin footage *link* only up to 32 MB (direct upload allows 200 MB):
 * https://developers.heygen.com/docs/avatar-from-video.md. A normal 2-minute phone video is far
 * bigger, so before the link goes to HeyGen the footage is re-encoded to fit (H.264 + AAC, at most
 * 1080p, bitrate from the length), with a little headroom under the limit.
 */
export const HEYGEN_FOOTAGE_LINK_MAX_BYTES = 32 * 1024 * 1024;
export const TWIN_FOOTAGE_TARGET_BYTES = 29 * 1024 * 1024;
const AUDIO_KBPS = 96;
const MIN_VIDEO_KBPS = 250;
const MAX_VIDEO_KBPS = 8000;

export interface TwinShrinkPlan {
  videoKbps: number;
  audioKbps: number;
  /** Long edge in px: 1080 when the bitrate allows, else 720 (HeyGen needs at least 640). */
  longEdge: 1080 | 720;
}

/** null = the file already fits the link limit. */
export function planTwinShrink(sizeBytes: number, durationSec: number): TwinShrinkPlan | null {
  if (sizeBytes > 0 && sizeBytes <= HEYGEN_FOOTAGE_LINK_MAX_BYTES) return null;
  const secs = Math.max(1, Number(durationSec) || 0);
  const totalKbps = (TWIN_FOOTAGE_TARGET_BYTES * 8) / 1000 / secs;
  const videoKbps = Math.floor(Math.min(MAX_VIDEO_KBPS, Math.max(MIN_VIDEO_KBPS, totalKbps - AUDIO_KBPS)));
  return { videoKbps, audioKbps: AUDIO_KBPS, longEdge: videoKbps >= 2500 ? 1080 : 720 };
}

/** ffmpeg arguments for a plan (two-pass is not worth the time here: capped one-pass VBR). */
export function twinShrinkArgs(input: string, output: string, plan: TwinShrinkPlan): string[] {
  const e = plan.longEdge;
  // Fit the long edge, keep the shape, even sizes; never upscale.
  const scale = `scale='if(gte(iw,ih),min(${e},iw),-2)':'if(gte(iw,ih),-2,min(${e},ih))'`;
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input,
    '-vf', scale,
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-b:v', `${plan.videoKbps}k`, '-maxrate', `${plan.videoKbps}k`, '-bufsize', `${plan.videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${plan.audioKbps}k`, '-ac', '1',
    '-movflags', '+faststart',
    output,
  ];
}

function run(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-4000)));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${bin} exited with ${code}: ${err.slice(-400)}`));
    });
  });
}

/** HeyGen's footage limits (developers.heygen.com/docs/avatar-from-video: 15–600 s). */
export const TWIN_FOOTAGE_MIN_SEC = 15;
export const TWIN_FOOTAGE_MAX_SEC = 600;

export type TwinFootageProblem = 'noVideo' | 'noSound' | 'length';

/**
 * Why HeyGen cannot train from this footage (the service turns it into a fixed sentence), or null
 * when it looks fine.
 */
export function twinFootageProblem(info: { durationSec: number; hasAudio: boolean; hasVideo: boolean }): TwinFootageProblem | null {
  if (!info.hasVideo) return 'noVideo';
  if (!info.hasAudio) return 'noSound';
  if (info.durationSec > 0 && (info.durationSec < TWIN_FOOTAGE_MIN_SEC || info.durationSec > TWIN_FOOTAGE_MAX_SEC + 5)) {
    return 'length';
  }
  return null;
}

/** Streams and length of a video (a file path or a link). Throws when ffprobe cannot read it. */
export async function probeTwinFootage(input: string): Promise<{ durationSec: number; hasAudio: boolean; hasVideo: boolean }> {
  const out = await run(
    ffprobeBin(),
    ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', input],
    60_000,
  );
  const j = JSON.parse(out || '{}');
  const types = new Set<string>((j.streams ?? []).map((s: { codec_type?: string }) => String(s.codec_type)));
  const d = Number(j.format?.duration);
  return { durationSec: Number.isFinite(d) ? d : 0, hasAudio: types.has('audio'), hasVideo: types.has('video') };
}

export async function probeDurationSec(path: string): Promise<number> {
  const out = await run(
    ffprobeBin(),
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path],
    60_000,
  );
  const n = Number(String(out).trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

interface FootageStorage {
  downloadToFile(key: string, filePath: string): Promise<boolean>;
  uploadFile(key: string, filePath: string, mimeType?: string): Promise<unknown>;
}

/**
 * Makes a copy of the stored footage that fits HeyGen's link limit and returns its storage key
 * (the same key when it already fits). Throws when the copy still does not fit.
 */
export async function fitTwinFootage(
  storage: FootageStorage,
  key: string,
  sizeBytes: number,
): Promise<string> {
  if (sizeBytes > 0 && sizeBytes <= HEYGEN_FOOTAGE_LINK_MAX_BYTES) return key;
  const dir = await mkdtemp(join(tmpdir(), 'twin-'));
  try {
    const src = join(dir, 'in');
    const dst = join(dir, 'out.mp4');
    if (!(await storage.downloadToFile(key, src))) throw new Error('footage download failed');
    const plan = planTwinShrink(sizeBytes, await probeDurationSec(src));
    if (!plan) return key;
    await run(ffmpegBin(), twinShrinkArgs(src, dst, plan), 15 * 60_000);
    const size = (await stat(dst)).size;
    if (size > HEYGEN_FOOTAGE_LINK_MAX_BYTES) throw new Error(`shrunk footage is still ${size} bytes`);
    const outKey = `${key.replace(/\.[a-z0-9]+$/i, '')}-heygen.mp4`;
    await storage.uploadFile(outKey, dst, 'video/mp4');
    return outKey;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
