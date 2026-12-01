import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin, ffprobeBin } from './ffmpeg-runner.js';
import { buildRenderPlan, cameraLayout, focusLayout, type MediaInfo } from './filter-graph.js';
import { parseTimeline } from './timeline.types.js';

const hasFfmpeg =
  spawnSync(ffmpegBin(), ['-version']).status === 0 && spawnSync(ffprobeBin(), ['-version']).status === 0;
const describeSmoke = hasFfmpeg ? describe : describe.skip;

describe('focusLayout (own pictures: zoom into a part, cursor click)', () => {
  it('fits the focus whole in the box and maps the click point', () => {
    const L = focusLayout(1440, 900, { x: 0.5, y: 0.25, w: 0.3, h: 0.2 }, { x: 0.65, y: 0.35 }, 1080, 1920, 3000);
    expect(L.fg.w).toBeLessThanOrEqual(Math.round(1080 * 0.92) + 2);
    expect(L.fg.x).toBeGreaterThanOrEqual(0);
    expect(L.fg.x + L.fg.w).toBeLessThanOrEqual(1080);
    // A wide focus is grown in height so it is never a thin band.
    expect(L.fg.w / L.fg.h).toBeLessThanOrEqual((1080 * 0.92) / (1920 * 0.34) + 0.01);
    expect(L.zoom).toBeGreaterThan(1);
    expect(L.point).not.toBeNull();
    expect(L.point!.x).toBeGreaterThan(L.fg.x);
    expect(L.point!.x).toBeLessThan(L.fg.x + L.fg.w);
    expect(L.t.zoomFrom).toBeLessThan(L.t.zoomTo);
    expect(L.t.cursorIn).toBeLessThan(L.t.click);
  });

  it('keeps every crop inside an odd-sized picture (825 x 541, full-width focus)', () => {
    for (const focus of [
      { x: 0, y: 0.1, w: 1, h: 0.35 },
      { x: 0, y: 0.28, w: 1, h: 0.18 },
      { x: 0.55, y: 0.25, w: 0.45, h: 0.3 },
      { x: 0, y: 0, w: 1, h: 1 },
    ]) {
      const L = focusLayout(825, 541, focus, null, 1080, 1920, 3000);
      expect(L.pre.w % 2).toBe(0);
      expect(L.pre.h % 2).toBe(0);
      expect(L.pre.x + L.pre.w).toBeLessThanOrEqual(825);
      expect(L.pre.y + L.pre.h).toBeLessThanOrEqual(541);
      expect(L.end.x + L.end.w).toBeLessThanOrEqual(L.preScaled.w);
      expect(L.end.y + L.end.h).toBeLessThanOrEqual(L.preScaled.h);
    }
  });

  it('grows a thin whole-width strip so it stays readable, and shows a whole picture as is', () => {
    const strip = focusLayout(1440, 900, { x: 0, y: 0.28, w: 1, h: 0.18 }, null, 1080, 1920, 3000);
    expect(strip.fg.h).toBeGreaterThanOrEqual(Math.round(1920 * 0.3));
    const whole = focusLayout(1074, 350, { x: 0, y: 0, w: 1, h: 1 }, null, 1080, 1920, 3000);
    expect(whole.zoom).toBeCloseTo(1, 2);
    expect(whole.fg.w).toBeGreaterThan(900);
  });

  it('drops a click point outside the focus and squeezes times for a short item', () => {
    const L = focusLayout(1000, 1000, { x: 0, y: 0, w: 0.4, h: 0.4 }, { x: 0.9, y: 0.9 }, 1080, 1080, 1600);
    expect(L.point).toBeNull();
    expect(L.t.click).toBeLessThan(1.6);
  });
});

describe('cameraLayout (landscape: screen-recording style camera)', () => {
  it('starts on the whole screen, ends on the focus, at most 2.2x in, and maps the click', () => {
    const L = cameraLayout(1440, 900, { x: 0.5, y: 0.25, w: 0.1, h: 0.08 }, { x: 0.55, y: 0.29 }, 1920, 1080, 3500);
    expect(L.from.w).toBe(1440);
    expect(1440 / L.to.w).toBeLessThanOrEqual(2.2 + 1e-6);
    expect(L.to.w / L.to.h).toBeCloseTo(16 / 9, 1);
    expect(L.point).not.toBeNull();
    expect(L.point!.x).toBeGreaterThan(0);
    expect(L.point!.x).toBeLessThan(1920);
  });

  it('pads a picture wider than the frame and continues from a previous window', () => {
    const wide = cameraLayout(1074, 350, { x: 0, y: 0, w: 1, h: 1 }, null, 1920, 1080, 3000);
    expect(wide.canvas.h).toBeGreaterThan(350);
    expect(wide.canvas.padY).toBeGreaterThan(0);
    const from = { x: 100, y: 100, w: 700, h: 394 };
    const next = cameraLayout(1440, 900, { x: 0.6, y: 0.5, w: 0.2, h: 0.2 }, null, 1920, 1080, 3000, from);
    expect(next.from).toEqual(from);
  });

  it('keeps the canvas frame-shaped for a tall screenshot (no stretch) with windows on the picture', () => {
    for (const [w, h] of [[1440, 2070], [1440, 1179], [1440, 900]]) {
      const L = cameraLayout(w, h, { x: 0.1, y: 0.4, w: 0.3, h: 0.1 }, null, 1920, 1080, 3000);
      expect(Math.abs(L.canvas.w / L.canvas.h - 16 / 9)).toBeLessThan(0.005);
      for (const win of [L.from, L.to]) {
        expect(win.x).toBeGreaterThanOrEqual(L.canvas.padX);
        expect(win.x + win.w).toBeLessThanOrEqual(L.canvas.padX + w + 1);
        expect(win.w / win.h).toBeCloseTo(16 / 9, 1);
      }
      // Continuing from this layout's end window does not move it.
      const next = cameraLayout(w, h, { x: 0.1, y: 0.4, w: 0.3, h: 0.1 }, null, 1920, 1080, 3000, L.to);
      expect(next.from).toEqual(L.to);
    }
  });
});

describeSmoke('focus render (real ffmpeg)', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'studio-focus-'));
    const ff = (...args: string[]) => execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args]);
    // A fake "app screen": a 1440x900 picture with a coloured panel where the focus is.
    ff('-f', 'lavfi', '-i', 'color=c=0xf4f1ea:s=1440x900:d=1', '-vf',
      'drawbox=x=720:y=225:w=432:h=180:color=0x1d4ed8:t=fill,drawbox=x=900:y=300:w=120:h=50:color=0xffc83c:t=fill',
      '-frames:v', '1', join(dir, 'screen.png'));
    ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', join(dir, 'clip.mp4'));
    ff('-f', 'lavfi', '-i', 'sine=f=220:d=6', '-c:a', 'aac', join(dir, 'voice.m4a'));
  });
  afterAll(() => {
    // Keep the output when asked (to look at the frames by hand).
    if (!process.env.STUDIO_FOCUS_KEEP) rmSync(dir, { recursive: true, force: true });
  });

  it('renders a picture zooming into its focus with a cursor click, and a focused clip', () => {
    const timeline = parseTimeline({
      version: 1,
      aspect: '9:16',
      fps: 30,
      look: { preset: 'none', intensity: 0 },
      audio: { denoise: false, targetLufs: -14 },
      aroll: [],
      broll: [
        {
          id: 'b1', kind: 'product_photo', mediaKey: 'studio/org/assets/p/screen.png', atMs: 0, durMs: 3500,
          layout: 'full', transition: 'cut', motion: 'none',
          focus: { x: 0.5, y: 0.25, w: 0.3, h: 0.2 }, pointer: { x: 0.66, y: 0.36 },
        },
        {
          id: 'b2', kind: 'product_video', mediaKey: 'studio/org/assets/p/clip.mp4', atMs: 3500, durMs: 2000,
          layout: 'full', transition: 'fade', focus: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
        },
      ],
      overlays: [],
    });
    const media: Record<string, MediaInfo> = {
      'studio/org/assets/p/screen.png': { path: 'screen.png', width: 1440, height: 900, durationMs: null, isImage: true, hasVideo: true, hasAudio: false },
      'studio/org/assets/p/clip.mp4': { path: 'clip.mp4', width: 640, height: 360, durationMs: 3000, isImage: false, hasVideo: true, hasAudio: false },
    };
    const plan = buildRenderPlan({ timeline, quality: 'preview', media, output: 'out.mp4' });
    for (const a of plan.assets) writeFileSync(join(dir, a.name), a.content);
    expect(plan.assets.map((a) => a.name)).toEqual(expect.arrayContaining(['cursor.png', 'ring.png']));
    expect(plan.preRenders.map((p) => p.output)).toEqual(['focus-0.mp4', 'focus-1.mp4', 'broll-track.mp4']);
    for (const step of plan.preRenders) execFileSync(ffmpegBin(), step.args, { cwd: dir });
    execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...plan.args], { cwd: dir });
    expect(existsSync(join(dir, 'out.mp4'))).toBe(true);
    const dur = Number(
      execFileSync(ffprobeBin(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(dir, 'out.mp4')]).toString(),
    );
    expect(dur).toBeGreaterThan(5);
    if (process.env.STUDIO_FOCUS_KEEP) {
      mkdirSync(process.env.STUDIO_FOCUS_KEEP, { recursive: true });
      for (const t of ['0.1', '0.8', '1.6', '2.2', '3.0', '4.5'])
        execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-ss', t, '-i', join(dir, 'out.mp4'), '-frames:v', '1', join(process.env.STUDIO_FOCUS_KEEP, `f-${t}.png`)]);
    }
  }, 120_000);

  it('joins full-frame scenes into one B-roll track and mixes the sound first (bounded memory)', () => {
    const ff = (...args: string[]) => execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args], { cwd: dir });
    // A red A-roll with a tone: where no scene is on screen, red must show through.
    ff('-f', 'lavfi', '-i', 'color=c=red:s=1280x720:r=30:d=9', '-f', 'lavfi', '-i', 'sine=f=300:d=9',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', 'aroll.mp4');
    // Six scenes of one screen: three back to back, a 1 s gap, three more (fades and cuts).
    const starts = [0, 1200, 2400, 4600, 5800, 7000];
    const broll = starts.map((atMs, i) => ({
      id: `s${i}`, kind: 'product_photo', mediaKey: 'studio/org/assets/p/screen.png', atMs, durMs: 1200,
      layout: 'full', transition: i % 2 ? 'fade' : 'cut', motion: 'none',
      focus: { x: 0.1 + 0.1 * i, y: 0.2, w: 0.3, h: 0.2 }, pointer: { x: 0.2 + 0.1 * i, y: 0.3 },
    }));
    const timeline = parseTimeline({
      version: 1, aspect: '16:9', fps: 30, look: { preset: 'none', intensity: 0 },
      audio: { denoise: false, targetLufs: -14 }, aroll: [], broll, overlays: [],
    });
    const media: Record<string, MediaInfo> = {
      'studio/org/assets/p/screen.png': { path: 'screen.png', width: 1440, height: 900, durationMs: null, isImage: true, hasVideo: true, hasAudio: false },
    };
    const plan = buildRenderPlan({ timeline, quality: 'preview', media, output: 'track.mp4', options: { prebuiltAroll: 'aroll.mp4' } });
    for (const a of plan.assets) writeFileSync(join(dir, a.name), a.content);
    expect(plan.preRenders.map((p) => p.output)).toEqual([
      ...starts.map((_, i) => `focus-${i}.mp4`), 'track-gap.mp4', 'broll-track.mp4', 'audio-mix.m4a',
    ]);
    // Main pass: the A-roll, the one B-roll track and the mixed sound; no scene file of its own.
    const mainInputs = plan.args.filter((_, i) => plan.args[i - 1] === '-i');
    expect(mainInputs).toEqual(['aroll.mp4', 'broll-track.mp4', 'audio-mix.m4a']);
    expect(plan.filterComplex).not.toContain('loudnorm');
    for (const step of plan.preRenders) execFileSync(ffmpegBin(), step.args, { cwd: dir });
    execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...plan.args], { cwd: dir });
    const probe = execFileSync(ffprobeBin(), [
      '-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames',
      '-of', 'csv=p=0', join(dir, 'track.mp4'),
    ]).toString().trim();
    const [w, h, frames] = probe.split(',').map(Number);
    expect([w, h]).toEqual([1280, 720]);
    expect(Math.abs(frames - Math.round((8200 * 30) / 1000))).toBeLessThanOrEqual(1);
    const hasAudio = execFileSync(ffprobeBin(), ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', join(dir, 'track.mp4')]).toString().trim();
    expect(hasAudio).toBe('aac');
    // Mean colour of one frame: in the gap the red A-roll shows, inside a scene the screen does.
    const rgbAt = (t: string) => {
      const raw = execFileSync(ffmpegBin(), ['-v', 'error', '-ss', t, '-i', join(dir, 'track.mp4'), '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      return [raw[0], raw[1], raw[2]];
    };
    const gap = rgbAt('4.0');
    expect(gap[0]).toBeGreaterThan(200);
    expect(gap[1]).toBeLessThan(60);
    const scene = rgbAt('1.8');
    // The screen (light, with a blue panel), not the red A-roll: far more blue than the gap.
    expect(scene[2]).toBeGreaterThan(gap[2] + 60);
  }, 180_000);
});
