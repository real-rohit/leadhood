/**
 * ffmpeg pieces for the caption overlay: punch-in zooms on the base video, the transparent
 * caption WebM on top, and the SFX cues mixed into the audio. Pure (builds args only) so the
 * render engine can run them or merge them into its own filter graph.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { SfxCue, SfxName, ZoomCue } from './captions-core.js';

export const SFX_FILES: Record<SfxName, string> = {
  whoosh: 'whoosh.wav',
  swoosh_soft: 'swoosh_soft.wav',
  pop: 'pop.wav',
  sting: 'sting.wav',
};

/** The SFX folder: next to this file in src/ (tests, `nest start`) or in the copied src/ in Docker. */
export function sfxDir(): string {
  const candidates = [
    join(__dirname, 'sfx'),
    join(process.cwd(), 'src/modules/video-studio/captions/sfx'),
    join(process.cwd(), 'backend/src/modules/video-studio/captions/sfx'),
  ];
  const found = candidates.find((d) => existsSync(join(d, SFX_FILES.pop)));
  if (!found) throw new Error('Caption sound effects folder not found');
  return found;
}

const MAX_ZOOMS = 40;
const MAX_SFX = 40;
const n3 = (n: number) => (Math.round(n * 1000) / 1000).toString();

/**
 * Zoom factor over time as an ffmpeg expression in `t` (seconds): 1 + each cue's bump, which
 * eases in over 0.16 s, holds, and eases out over the last 0.3 s of the cue.
 */
export function zoomExpression(cues: readonly ZoomCue[]): string {
  const parts = cues
    .filter(
      (c) =>
        Number.isFinite(c.atMs) &&
        Number.isFinite(c.durMs) &&
        c.durMs > 0 &&
        c.scale > 1 &&
        c.scale < 1.5,
    )
    .slice(0, MAX_ZOOMS)
    .map((c) => {
      const a = c.atMs / 1000;
      const end = (c.atMs + c.durMs) / 1000;
      const s = c.scale - 1;
      return `${n3(s)}*sin(PI/2*clip((t-${n3(a)})/0.16,0,1))*sin(PI/2*clip((${n3(end)}-t)/0.3,0,1))`;
    });
  return parts.length ? `1+${parts.join('+')}` : '1';
}

export interface CompositeInput {
  baseVideo: string;
  /** Transparent caption overlay (VP9 WebM with alpha). */
  overlay: string;
  outFile: string;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  zoomCues?: readonly ZoomCue[];
  sfxCues?: readonly SfxCue[];
  /** False when the base video has no audio stream (SFX then mix over silence). */
  baseHasAudio?: boolean;
  /** Override for tests; defaults to sfxDir(). */
  sfxFolder?: string;
}

/**
 * Args for: base (fit to W×H, punch-in zooms) + caption overlay + SFX → H.264/AAC MP4.
 * `-c:v libvpx-vp9` before the overlay input is its decoder, the only one that reads WebM alpha.
 */
export function buildCompositeArgs(input: CompositeInput): string[] {
  const W = Math.round(input.width / 2) * 2;
  const H = Math.round(input.height / 2) * 2;
  const fps = Math.max(1, Math.round(input.fps));
  const dur = Math.max(0.1, input.durationSeconds);
  const zoom = zoomExpression(input.zoomCues ?? []);
  const sfx = (input.sfxCues ?? [])
    .filter(
      (c) =>
        SFX_FILES[c.name] &&
        Number.isFinite(c.atMs) &&
        c.atMs >= 0 &&
        c.atMs < dur * 1000,
    )
    .slice(0, MAX_SFX);
  const folder = sfx.length ? (input.sfxFolder ?? sfxDir()) : '';

  const args: string[] = [
    '-y',
    '-i',
    input.baseVideo,
    '-c:v',
    'libvpx-vp9',
    '-i',
    input.overlay,
  ];
  sfx.forEach((c) => args.push('-i', join(folder, SFX_FILES[c.name])));

  const graph: string[] = [];
  graph.push(
    `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${fps}[base]`,
  );
  if (zoom === '1') graph.push('[base]null[zoomed]');
  else
    graph.push(
      `[base]scale=w='trunc(${W}*(${zoom})/2)*2':h='trunc(${H}*(${zoom})/2)*2':eval=frame,crop=${W}:${H}[zoomed]`,
    );
  graph.push(
    '[zoomed][1:v]overlay=0:0:format=auto:eof_action=pass,format=yuv420p[v]',
  );

  let audioMap: string | null = null;
  if (sfx.length) {
    const labels: string[] = [];
    if (input.baseHasAudio !== false) labels.push('[0:a]');
    else {
      graph.push(`anullsrc=r=44100:cl=stereo,atrim=0:${n3(dur)}[silence]`);
      labels.push('[silence]');
    }
    sfx.forEach((c, i) => {
      const ms = Math.round(c.atMs);
      const gain = Math.max(0, Math.min(1, c.gain));
      graph.push(
        `[${i + 2}:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=${ms}|${ms},volume=${n3(gain)}[s${i}]`,
      );
      labels.push(`[s${i}]`);
    });
    graph.push(
      `${labels.join('')}amix=inputs=${labels.length}:duration=first:normalize=0[a]`,
    );
    audioMap = '[a]';
  } else if (input.baseHasAudio !== false) audioMap = '0:a?';

  args.push('-filter_complex', graph.join(';'), '-map', '[v]');
  if (audioMap) args.push('-map', audioMap);
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    ...(audioMap ? ['-c:a', 'aac', '-b:a', '160k'] : []),
    '-t',
    n3(dur),
    '-movflags',
    '+faststart',
    input.outFile,
  );
  return args;
}
