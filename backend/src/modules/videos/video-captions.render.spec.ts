import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GSAP_FILE, HyperframesRendererService } from './hyperframes-renderer.service.js';
import { overlayCaptions, probeVideo } from './video-captions.service.js';
import { buildCaptionsComposition } from './captions-composition.util.js';
import { alignCaptionWords, CAPTION_STYLES } from './captions-align.util.js';

// Real captions render (Chromium + ffmpeg). Opt in: VIDEO_RENDER_TEST=1
// NODE_OPTIONS=--experimental-vm-modules (the producer is ESM-only), plus
// PUPPETEER_EXECUTABLE_PATH when Chromium isn't where Puppeteer expects it.
const describeRender = process.env.VIDEO_RENDER_TEST === '1' ? describe : describe.skip;

const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 28 });
const audioHash = (file: string) =>
  execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-']).toString().trim();
/** One gray frame at t seconds, as raw bytes. */
const frame = (file: string, t: number) =>
  execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=270:480', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
const changedShare = (a: Buffer, b: Buffer) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 40) n++;
  return n / a.length;
};

describeRender('Animated captions (real render)', () => {
  const renderer = new HyperframesRendererService();
  const dir = mkdtempSync(join(tmpdir(), 'captions-render-'));
  const source = join(dir, 'source.mp4');
  const script = 'Namaste ji, yeh Makrana tile sirf 500 rupaye mein hai. Aaj hi showroom aaiye. नमस्ते दोस्तो';
  const spoken = script.split(' ').map((w, i) => ({ w, start: 0.3 + i * 0.4, end: 0.3 + i * 0.4 + 0.35 }));

  beforeAll(() => {
    ff([
      '-f', 'lavfi', '-i', 'color=c=white:s=1080x1920:r=30:d=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
    ]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(CAPTION_STYLES)('draws %s captions over the video and keeps the audio untouched', async (style) => {
    const info = await probeVideo(source);
    const aligned = alignCaptionWords(script, spoken, info.duration);
    const composition = buildCaptionsComposition({
      words: aligned.words,
      style,
      position: 'bottom',
      width: info.width,
      height: info.height,
      fps: info.fps,
      durationSeconds: info.duration,
      brand: { accent: '#e0a526' },
      logo: { show: false, corner: 'top_right' },
      gsap: { src: GSAP_FILE },
    });
    const project = join(dir, `project-${style}`);
    mkdirSync(project);
    await renderer.writeProject(project, composition.html);
    const overlay = join(dir, `${style}.webm`);
    await renderer.render(project, overlay, undefined, 'webm');
    const out = join(dir, `${style}.mp4`);
    await overlayCaptions(source, overlay, out);

    const after = await probeVideo(out);
    expect(after.width).toBe(info.width);
    expect(after.height).toBe(info.height);
    expect(after.duration).toBeCloseTo(info.duration, 1);
    expect(after.hasAudio).toBe(true);
    expect(audioHash(out)).toBe(audioHash(source));
    // The page is transparent, so on a white video the captions are the only change: seen at 3 times.
    for (const t of [1.2, 2.8, 4.4]) {
      expect(changedShare(frame(source, t), frame(out, t))).toBeGreaterThan(0.004);
    }
  }, 400_000);
});
