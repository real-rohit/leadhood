/**
 * Videos with more than one avatar: ffmpeg work. The narration is cut into one piece per scene
 * (each presenter lip-syncs its piece), and the scene clips are joined back into one presenter take
 * under the whole narration, so the voice never jumps between scenes.
 */
import { runFfmpeg } from '../render/ffmpeg-runner.js';

/** A piece of the narration (start → end, ms) as an mp3. */
export async function cutNarration(input: string, startMs: number, endMs: number, output: string, cwd: string): Promise<void> {
  const seconds = Math.max(0.3, (endMs - startMs) / 1000);
  await runFfmpeg(
    ['-y', '-v', 'error', '-ss', (startMs / 1000).toFixed(3), '-t', seconds.toFixed(3), '-i', input, '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', output],
    { cwd, durationMs: endMs - startMs, timeoutMs: 120_000 },
  );
}

/** The ffmpeg arguments that join the scene clips (each trimmed or held to its length) over the narration. */
export function joinScenesArgs(
  clips: Array<{ path: string; ms: number }>,
  narration: string,
  size: { width: number; height: number },
  output: string,
): string[] {
  const { width: w, height: h } = size;
  const inputs = clips.flatMap((c) => ['-i', c.path]);
  const parts = clips.map((c, i) => {
    const s = (Math.max(100, c.ms) / 1000).toFixed(3);
    // Fill the frame, keep 30 fps, hold the last frame if the clip is a little short, then cut to length.
    return `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=2,trim=duration=${s},setpts=PTS-STARTPTS[v${i}]`;
  });
  const join = `${clips.map((_, i) => `[v${i}]`).join('')}concat=n=${clips.length}:v=1:a=0[v]`;
  return [
    '-y', '-v', 'error',
    ...inputs,
    '-i', narration,
    '-filter_complex', [...parts, join].join(';'),
    '-map', '[v]',
    '-map', `${clips.length}:a:0`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k',
    '-shortest',
    '-movflags', '+faststart',
    output,
  ];
}

export async function joinScenes(
  clips: Array<{ path: string; ms: number }>,
  narration: string,
  size: { width: number; height: number },
  output: string,
  cwd: string,
): Promise<void> {
  const total = clips.reduce((a, c) => a + c.ms, 0);
  await runFfmpeg(joinScenesArgs(clips, narration, size, output), { cwd, durationMs: total, timeoutMs: 15 * 60_000 });
}
