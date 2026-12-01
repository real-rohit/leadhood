import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VideoRendererService } from './video-renderer.service.js';
import type { Scene } from './video-plan.util.js';

// Real Chromium + ffmpeg render. Opt in: VIDEO_RENDER_TEST=1 NODE_OPTIONS=--experimental-vm-modules
// (Jest needs it for Puppeteer's dynamic import), plus PUPPETEER_EXECUTABLE_PATH if
// Chromium isn't where Puppeteer expects it).
const describeRender =
  process.env.VIDEO_RENDER_TEST === '1' ? describe : describe.skip;

function probe(file: string) {
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,codec_name,width,height,pix_fmt:format=duration',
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
      pix_fmt?: string;
    }[];
    format: { duration: string };
  };
}

describeRender('VideoRendererService (real render)', () => {
  const renderer = new VideoRendererService();
  const assets = mkdtempSync(join(tmpdir(), 'video-assets-'));
  const photo = join(assets, 'photo.jpg');

  beforeAll(() => {
    // A real JPEG "product photo" (landscape, so cover-cropping is exercised).
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=1600x1000',
      '-frames:v',
      '1',
      photo,
    ]);
  });
  afterAll(() => rmSync(assets, { recursive: true, force: true }));

  const scenes = (): Scene[] => [
    {
      backgroundFile: photo,
      backgroundColor: '#111827',
      seconds: 3,
      overlay: {
        layout: 'product',
        title: 'Statuario Marble 18mm',
        price: 'INR 450 / sqft',
        badge: 'Marble',
        subtitle: 'Italian white marble, polished',
        footer: 'Stone Studio',
      },
    },
    {
      backgroundColor: '#111827',
      seconds: 3.5,
      overlay: {
        layout: 'quote',
        title: 'फिनिश एकदम परफेक्ट है, दो दिन में लग गया।',
        subtitle: 'मेहता परिवार, जयपुर',
      },
    },
    {
      backgroundColor: '#4f46e5',
      seconds: 3,
      overlay: {
        layout: 'outro',
        title: 'Stone Studio',
        subtitle: 'Chat with us on WhatsApp',
        footer: 'WhatsApp +919829012345',
      },
    },
  ];

  it.each([
    ['9:16', 1080, 1920],
    ['1:1', 1080, 1080],
  ] as const)(
    'renders an Instagram-ready %s MP4',
    async (aspect, width, height) => {
      const dir = await renderer.workDir();
      try {
        const result = await renderer.render(
          scenes(),
          aspect,
          { primary: '#4f46e5', accent: '#f59e0b' },
          dir,
        );
        expect(result.seconds).toBe(8.5); // 3 + 3.5 + 3 − 2 × 0.5 crossfade
        expect(result.bytes).toBeGreaterThan(50_000);
        const info = probe(result.file);
        const video = info.streams.find((s) => s.codec_type === 'video')!;
        const audio = info.streams.find((s) => s.codec_type === 'audio')!;
        expect(video).toMatchObject({
          codec_name: 'h264',
          width,
          height,
          pix_fmt: 'yuv420p',
        });
        expect(audio.codec_name).toBe('aac');
        expect(Math.abs(Number(info.format.duration) - 8.5)).toBeLessThan(0.15);
        // Keep a frame for eyeballing when VIDEO_RENDER_KEEP is set.
        if (process.env.VIDEO_RENDER_KEEP) {
          for (const t of ['1.5', '4.2', '7.5']) {
            execFileSync('ffmpeg', [
              '-y',
              '-loglevel',
              'error',
              '-ss',
              t,
              '-i',
              result.file,
              '-frames:v',
              '1',
              join(
                process.env.VIDEO_RENDER_KEEP,
                `frame-${aspect.replace(':', 'x')}-${t}.png`,
              ),
            ]);
          }
        }
      } finally {
        await renderer.cleanup(dir);
      }
    },
    120_000,
  );

  it('drops photos it cannot use instead of failing', async () => {
    const dir = await renderer.workDir();
    try {
      expect(
        await renderer.downloadImage(
          'data:image/svg+xml;utf8,<svg/>',
          dir,
          'a',
        ),
      ).toBeNull();
      expect(
        await renderer.downloadImage('ftp://example.com/x.jpg', dir, 'b'),
      ).toBeNull();
      expect(
        await renderer.downloadImage(
          'http://127.0.0.1:9/nothing.jpg',
          dir,
          'c',
        ),
      ).toBeNull();
      const b64 = execFileSync('base64', ['-w0', photo]).toString();
      const file = await renderer.downloadImage(
        `data:image/jpeg;base64,${b64}`,
        dir,
        'd',
      );
      expect(file).toMatch(/d\.jpg$/); // extension from the magic bytes
      // The decoded file is the original JPEG, byte for byte.
      expect(readFileSync(file!).equals(readFileSync(photo))).toBe(true);
      // Not an image (e.g. an HTML error page labelled image/jpeg) → skipped, never given to ffmpeg.
      const html = Buffer.from('<html>not found</html>').toString('base64');
      expect(
        await renderer.downloadImage(
          `data:image/jpeg;base64,${html}`,
          dir,
          'e',
        ),
      ).toBeNull();
    } finally {
      await renderer.cleanup(dir);
    }
  });
});
