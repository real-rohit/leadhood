import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../render/ffmpeg-runner';
import { buildArollPieces, buildRenderPlan, type MediaInfo } from '../render/filter-graph';
import type { TimelineV1 } from '../render/timeline.types';
import { withRenderBackground, type StudioBackground } from './studio-background.util';

// Real ffmpeg: the background chains render and the green screen is gone. Skipped without ffmpeg.
const hasFfmpeg = spawnSync(ffmpegBin(), ['-version']).status === 0;
const describeSmoke = hasFfmpeg ? describe : describe.skip;

describeSmoke('studio background render (real ffmpeg)', () => {
  let dir: string;
  const ff = (...args: string[]) =>
    execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args], { cwd: dir });

  /** RGB of one pixel of the frame at `sec`. */
  const pixel = (file: string, sec: number, x: number, y: number): number[] => {
    const raw = execFileSync(
      ffmpegBin(),
      ['-v', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { cwd: dir },
    );
    return [...raw.subarray(0, 3)];
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'studio-bg-smoke-'));
    // A "speaker" (test pattern box) in front of a green screen, 9:16.
    ff('-f', 'lavfi', '-i', 'color=c=0x00ff00:s=360x640:r=30:d=2', '-f', 'lavfi', '-i', 'testsrc2=s=160x220:r=30:d=2',
      '-f', 'lavfi', '-i', 'sine=f=300:d=2', '-filter_complex', '[0][1]overlay=100:260[v]', '-map', '[v]', '-map', '2:a',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', 'take.mp4');
    // Person matte: white where the speaker is.
    ff('-f', 'lavfi', '-i', 'color=c=black:s=360x640:r=30:d=2', '-vf', "drawbox=x=100:y=260:w=160:h=220:color=white:t=fill",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', 'matte.mp4');
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const tl: TimelineV1 = {
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'none', intensity: 0 },
    audio: { denoise: false, targetLufs: -14 },
    aroll: [{ id: 'a1', takeKey: 'studio/o/p/take.mp4', srcInMs: 0, srcOutMs: 1500, atMs: 0 }],
    broll: [],
    overlays: [],
  };
  const media = (): Record<string, MediaInfo> => ({
    'studio/o/p/take.mp4': { path: 'take.mp4', width: 360, height: 640, durationMs: 2000, isImage: false, hasVideo: true, hasAudio: true },
    'studio/o/p/matte.mp4': { path: 'matte.mp4', width: 360, height: 640, durationMs: 2000, isImage: false, hasVideo: true, hasAudio: false },
  });

  const render = (bg: StudioBackground, out: string, pieces: boolean) => {
    const t = withRenderBackground(tl, { background: bg }) as TimelineV1;
    if (pieces) {
      const plan = buildArollPieces({ timeline: t, quality: 'preview', media: media(), output: out });
      for (const p of plan.pieces) execFileSync(ffmpegBin(), p.args, { cwd: dir });
      writeFileSync(join(dir, plan.listName), plan.list);
      execFileSync(ffmpegBin(), plan.concatArgs, { cwd: dir });
      ff('-i', plan.output, '-c:v', 'libx264', '-preset', 'ultrafast', '-an', out);
      return;
    }
    const plan = buildRenderPlan({ timeline: t, quality: 'preview', media: media(), output: out });
    execFileSync(ffmpegBin(), plan.args, { cwd: dir });
  };

  it('green screen → solid colour (main render)', () => {
    render(
      { removal: 'chroma', chroma: { color: '#00ff00', similarity: 0.2, spill: 0.6 }, fill: { kind: 'color', color: '#ff0000' }, status: 'ready' },
      'chroma.mp4',
      false,
    );
    const [r, g, b] = pixel('chroma.mp4', 0.5, 10, 10);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
  });

  it('portrait matte → backdrop (A-roll pieces), the speaker stays', () => {
    render(
      {
        removal: 'portrait',
        fill: { kind: 'library', libraryId: 'paper' },
        mattes: [{ takeKey: 'studio/o/p/take.mp4', matteKey: 'studio/o/p/matte.mp4', offsetMs: 0, durMs: 2000 }],
        status: 'ready',
      },
      'portrait.mp4',
      true,
    );
    const corner = pixel('portrait.mp4', 0.5, 10, 10);
    expect(corner[0]).toBeGreaterThan(200); // white paper, not the green screen (red 0)
    expect(Math.abs(corner[0] - corner[1])).toBeLessThan(30); // paper is grey-white
  });

  it('soft blur keeps rendering', () => {
    render({ removal: 'soft', fill: { kind: 'blur', blur: 0.8 }, status: 'ready' }, 'soft.mp4', false);
    expect(pixel('soft.mp4', 0.5, 10, 10).length).toBe(3);
  });
});
