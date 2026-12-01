import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  StudioVsRenderEngine,
  toEngineTimeline,
} from './studio-render-engine.vs.js';
import type { TimelineV1 } from './studio.types.js';

const base = (): TimelineV1 => ({
  version: 1,
  aspect: '9:16',
  fps: 30,
  look: { preset: 'cool', intensity: 0.6 },
  audio: { denoise: true, targetLufs: -14 },
  aroll: [
    {
      id: 'a1',
      takeKey: 'studio/o1/p1/takes/take-1.mp4',
      srcInMs: 0,
      srcOutMs: 1500,
      atMs: 0,
    },
  ],
  broll: [],
  captions: {
    styleId: 'bold_pop',
    words: [{ text: 'Hello', startMs: 0, endMs: 600 }],
  },
  overlays: [
    {
      kind: 'logo',
      atMs: 0,
      durMs: 2500,
      props: { key: 'products/o1/logo.png', corner: 'top_left' },
    },
    {
      kind: 'cta',
      atMs: 1500,
      durMs: 1000,
      props: {
        headline: 'Stone Shop',
        ctaText: 'Visit us',
        contactLine: '+91',
      },
    },
  ],
});

describe('toEngineTimeline', () => {
  it('fills the older logo and CTA spellings', () => {
    const t = toEngineTimeline(base());
    expect(t.overlays[0].props).toMatchObject({
      mediaKey: 'products/o1/logo.png',
      position: 'top_left',
    });
    expect(t.overlays[1].props).toMatchObject({
      title: 'Stone Shop',
      button: 'Visit us',
      subtitle: '+91',
    });
    expect(t.captions?.words).toHaveLength(1);
  });

  it('drops captions when another layer draws them', () => {
    expect(toEngineTimeline(base(), { withoutCaptions: true }).captions).toBe(
      undefined,
    );
  });
});

const hasFfmpeg =
  spawnSync('ffmpeg', ['-version']).status === 0 &&
  spawnSync('ffprobe', ['-version']).status === 0;

(hasFfmpeg ? describe : describe.skip)(
  'StudioVsRenderEngine (real ffmpeg)',
  () => {
    let dir = '';
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'vs-engine-'));
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=640x360:rate=30:duration=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-shortest',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        join(dir, 'take.mp4'),
      ]);
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('renders a preview with the take, end card and captions', async () => {
      const t = base();
      t.overlays = t.overlays.filter((o) => o.kind !== 'logo');
      const out = join(dir, 'out.mp4');
      const result = await new StudioVsRenderEngine().render({
        timeline: t,
        resolveMedia: (key) =>
          key.includes('take-1')
            ? Promise.resolve(join(dir, 'take.mp4'))
            : Promise.reject(new Error('missing')),
        outPath: out,
        quality: 'preview',
        workDir: dir,
      });
      expect(result.durationMs).toBe(2500);
      expect(statSync(out).size).toBeGreaterThan(1000);
    }, 120_000);
  },
);
