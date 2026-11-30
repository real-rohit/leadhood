import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { runFfmpeg } from './ffmpeg-runner.js';

/** Where the poster frame of a finished Studio video lives: next to the video file. */
export function studioThumbKey(videoKey: string): string {
  return `${videoKey.replace(/^\/+/, '')}.thumb.jpg`;
}

/** ffmpeg arguments: one frame at 1 s, 480 px wide, as a JPEG. */
export function studioThumbArgs(input: string, output: string): string[] {
  return ['-y', '-ss', '1', '-i', input, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', output];
}

/**
 * Saves the poster frame of a finished video (the list shows it on the video's card). `videoPath`
 * is a local copy of the video; without one it is downloaded from storage first.
 */
export async function saveStudioThumb(
  storage: StorageService,
  videoKey: string,
  videoPath?: string | null,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-thumb-'));
  try {
    let input = videoPath ?? null;
    if (!input) {
      input = join(dir, 'video.mp4');
      if (!(await storage.downloadToFile(videoKey, input))) throw new Error('video file not found');
    }
    const out = join(dir, 'thumb.jpg');
    await runFfmpeg(studioThumbArgs(input, out), { cwd: dir, durationMs: 1000, timeoutMs: 60_000 });
    const key = studioThumbKey(videoKey);
    await storage.uploadFile(key, out, 'image/jpeg');
    return key;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
