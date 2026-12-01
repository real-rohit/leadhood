import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GSAP_FILE,
  HyperframesRendererService,
} from './hyperframes-renderer.service.js';
import { buildComposition } from './video-composition.util.js';

// Real HyperFrames render (Chromium + ffmpeg). Opt in: VIDEO_RENDER_TEST=1
// NODE_OPTIONS=--experimental-vm-modules (the producer is ESM-only), plus
// PUPPETEER_EXECUTABLE_PATH when Chromium isn't where Puppeteer expects it.
const describeRender =
  process.env.VIDEO_RENDER_TEST === '1' ? describe : describe.skip;

function probe(file: string) {
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,codec_name,width,height:format=duration',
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
    }[];
    format: { duration: string };
  };
}

describeRender('HyperframesRendererService (real render)', () => {
  const renderer = new HyperframesRendererService();
  const dir = mkdtempSync(join(tmpdir(), 'hf-render-'));
  const project = join(dir, 'project');

  beforeAll(() => {
    mkdirSync(project);
    for (const [name, src] of [
      ['a.jpg', 'testsrc2=s=1600x1000'],
      ['b.jpg', 'smptebars=s=1200x1200'],
    ]) {
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        src,
        '-frames:v',
        '1',
        join(project, name),
      ]);
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('renders a 4:5 catalogue with Devanagari text to H.264', async () => {
    const product = (title: string, image: string) => ({
      kind: 'cell' as const,
      image,
      backgroundColor: '#111827',
      overlay: {
        layout: 'product' as const,
        title,
        price: '₹220 / sq ft',
        subtitle: 'मकराना मार्बल, 18 mm',
        footer: 'Stone Studio',
      },
      seconds: 2.5,
    });
    const composition = buildComposition({
      template: 'catalogue',
      aspect: '4:5',
      style: 'elegant',
      transition: 'mix',
      brand: { name: 'Stone Studio', primary: '#1f3a5f', accent: '#e0a526' },
      scenes: [
        {
          kind: 'grid',
          images: ['a.jpg', 'b.jpg'],
          backgroundColor: '#1f3a5f',
          overlay: { layout: 'intro', title: 'Our collection' },
          seconds: 2,
        },
        product('Statuario', 'a.jpg'),
        product('Black Galaxy', 'b.jpg'),
        {
          backgroundColor: '#1f3a5f',
          overlay: {
            layout: 'outro',
            title: 'Stone Studio',
            subtitle: 'Chat with us on WhatsApp',
          },
          seconds: 2.5,
        },
      ],
      gsap: { src: GSAP_FILE },
    });
    await renderer.writeProject(project, composition.html);
    const progress: number[] = [];
    const out = join(dir, 'video.mp4');
    const result = await renderer.render(project, out, (p) => progress.push(p));

    expect(result.bytes).toBeGreaterThan(10_000);
    const info = probe(out);
    const video = info.streams.find((s) => s.codec_type === 'video');
    expect(video).toMatchObject({
      codec_name: 'h264',
      width: 1080,
      height: 1350,
    });
    expect(Number(info.format.duration)).toBeCloseTo(
      composition.durationSeconds,
      0,
    );
    expect(progress.length).toBeGreaterThan(0);
  }, 300_000);
});
