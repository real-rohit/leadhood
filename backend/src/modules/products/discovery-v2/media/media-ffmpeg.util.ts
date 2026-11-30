/**
 * ffmpeg helpers for package D4 (the backend image ships ffmpeg, see backend/Dockerfile): video
 * length, frames at given seconds, a short clip for direct video embedding, and a voice note as MP3
 * (WhatsApp sends OGG / Opus; the embedding model takes MP3 / WAV). Work files live in a private
 * temp folder that is always removed.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = (bin: string, args: string[], timeoutMs: number) =>
  new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) =>
        err
          ? reject(
              new Error(
                `${bin} failed: ${String(stderr || err.message).slice(-300)}`,
              ),
            )
          : resolve({ stdout, stderr }),
    );
  });

async function withTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dmedia-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const extOf = (mime: string) =>
  /quicktime|mov/i.test(mime)
    ? 'mov'
    : /webm/i.test(mime)
      ? 'webm'
      : /ogg|opus/i.test(mime)
        ? 'ogg'
        : /mpeg|mp3/i.test(mime)
          ? 'mp3'
          : /wav/i.test(mime)
            ? 'wav'
            : /m4a|aac|mp4a/i.test(mime)
              ? 'm4a'
              : 'mp4';

/** Length in seconds (null when ffprobe cannot read it). */
export async function mediaDurationSec(
  bytes: Buffer,
  mimeType: string,
): Promise<number | null> {
  return withTemp(async (dir) => {
    const p = join(dir, `in.${extOf(mimeType)}`);
    await writeFile(p, bytes);
    const { stdout } = await run(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=nw=1:nk=1',
        p,
      ],
      20000,
    );
    const n = Number(stdout.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  }).catch(() => null);
}

/** Evenly spread sample points (seconds), skipping the first and last 5 % (fades, logos). */
export function evenSamplePoints(durationSec: number, count: number): number[] {
  if (!(durationSec > 0) || count < 1) return [];
  const start = durationSec * 0.05;
  const span = durationSec * 0.9;
  if (count === 1) return [Math.round((start + span / 2) * 10) / 10];
  return Array.from(
    { length: count },
    (_, i) => Math.round((start + (span * i) / (count - 1)) * 10) / 10,
  );
}

/** JPEG frames at the given seconds (max 1280 px). A second ffmpeg cannot read is skipped. */
export async function framesAt(
  bytes: Buffer,
  mimeType: string,
  seconds: number[],
): Promise<Array<{ atSec: number; jpeg: Buffer }>> {
  if (!seconds.length) return [];
  return withTemp(async (dir) => {
    const p = join(dir, `in.${extOf(mimeType)}`);
    await writeFile(p, bytes);
    const out: Array<{ atSec: number; jpeg: Buffer }> = [];
    for (const [i, s] of seconds.entries()) {
      const f = join(dir, `f${i}.jpg`);
      try {
        await run(
          'ffmpeg',
          [
            '-v',
            'error',
            '-ss',
            String(Math.max(0, s)),
            '-i',
            p,
            '-frames:v',
            '1',
            '-vf',
            "scale='min(1280,iw)':-2",
            '-q:v',
            '3',
            '-y',
            f,
          ],
          30000,
        );
        out.push({ atSec: s, jpeg: await readFile(f) });
      } catch {
        // skip unreadable point
      }
    }
    return out;
  });
}

/** First `maxSec` seconds as an MP4 without audio (direct video embedding is visual only). */
export async function clipForEmbedding(
  bytes: Buffer,
  mimeType: string,
  maxSec: number,
): Promise<Buffer> {
  return withTemp(async (dir) => {
    const p = join(dir, `in.${extOf(mimeType)}`);
    const o = join(dir, 'out.mp4');
    await writeFile(p, bytes);
    await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        p,
        '-t',
        String(maxSec),
        '-an',
        '-vf',
        "scale='min(720,iw)':-2",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '30',
        '-y',
        o,
      ],
      120000,
    );
    return readFile(o);
  });
}

/** A voice note as MP3 (mono 16 kHz), cut to `maxSec`. */
export async function audioToMp3(
  bytes: Buffer,
  mimeType: string,
  maxSec: number,
): Promise<Buffer> {
  return withTemp(async (dir) => {
    const p = join(dir, `in.${extOf(mimeType)}`);
    const o = join(dir, 'out.mp3');
    await writeFile(p, bytes);
    await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        p,
        '-t',
        String(maxSec),
        '-ac',
        '1',
        '-ar',
        '16000',
        '-b:a',
        '48k',
        '-y',
        o,
      ],
      60000,
    );
    return readFile(o);
  });
}

/** True when ffmpeg and ffprobe can be started (the test box says so instead of failing late). */
export async function ffmpegAvailable(): Promise<boolean> {
  try {
    await run('ffmpeg', ['-version'], 5000);
    await run('ffprobe', ['-version'], 5000);
    return true;
  } catch {
    return false;
  }
}
