import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HyperframesRendererService } from '../../videos/hyperframes-renderer.service.js';
import { CaptionsOverlayService } from './captions-overlay.service.js';
import type { CaptionTimeline } from './captions-core.js';

// Real render: shared caption runtime → transparent WebM (HyperFrames + Chromium) → ffmpeg
// composite with zooms + SFX. Opt in like the other render specs:
//   VIDEO_RENDER_TEST=1 NODE_OPTIONS=--experimental-vm-modules npx jest captions-overlay.render
// (+ PUPPETEER_EXECUTABLE_PATH when Chromium is not where Puppeteer expects it).
const describeRender =
  process.env.VIDEO_RENDER_TEST === '1' ? describe : describe.skip;

function probe(file: string) {
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,codec_name,width,height:stream_tags=alpha_mode:format=duration',
    '-of',
    'json',
    file,
  ]);
  return JSON.parse(out.toString()) as {
    streams: {
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      tags?: Record<string, string>;
    }[];
    format: { duration: string };
  };
}

describeRender('CaptionsOverlayService (real render)', () => {
  const service = new CaptionsOverlayService(new HyperframesRendererService());
  const dir = mkdtempSync(join(tmpdir(), 'captions-render-'));
  afterAll(() => {
    if (!process.env.KEEP_RENDER) rmSync(dir, { recursive: true, force: true });
  });

  it('renders the overlay with alpha and composites it with zooms and SFX', async () => {
    const timeline: CaptionTimeline = {
      version: 1,
      aspect: '9:16',
      fps: 30,
      captions: {
        styleId: 'hormozi',
        words: [
          { text: 'Real', startMs: 100, endMs: 400 },
          { text: 'Italian', startMs: 420, endMs: 800 },
          { text: 'marble', startMs: 820, endMs: 1200 },
          { text: 'only', startMs: 1300, endMs: 1600 },
          { text: '₹450', startMs: 1620, endMs: 2200 },
        ],
        keywords: ['italian marble'],
        options: { polish: { sfx: true } },
      },
      overlays: [
        {
          kind: 'cta',
          atMs: 2400,
          durMs: 1600,
          props: { title: 'Visit us', button: 'WhatsApp us' },
        },
      ],
    };
    const base = join(dir, 'base.mp4');
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=720x1280:r=30:d=4',
      '-f',
      'lavfi',
      '-i',
      'sine=f=220:d=4',
      '-shortest',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      base,
    ]);

    const overlay = await service.renderOverlay(timeline, { workDir: dir });
    const ov = probe(overlay.overlayFile);
    expect(ov.streams[0]).toMatchObject({
      codec_name: 'vp9',
      width: 1080,
      height: 1920,
    });
    expect(Number(ov.format.duration)).toBeGreaterThan(3.5);

    const out = join(dir, 'out.mp4');
    await service.composite(base, overlay, out);
    const res = probe(out);
    expect(res.streams.find((s) => s.codec_type === 'video')).toMatchObject({
      codec_name: 'h264',
      width: 1080,
      height: 1920,
    });
    expect(res.streams.find((s) => s.codec_type === 'audio')).toBeTruthy();
    expect(Math.abs(Number(res.format.duration) - 4)).toBeLessThan(0.3);
  }, 240_000);
});
