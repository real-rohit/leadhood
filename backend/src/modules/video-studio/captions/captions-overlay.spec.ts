import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  resolveCaptions,
  captionPresetIds,
  type CaptionTimeline,
} from './captions-core.js';
import {
  buildCaptionsOverlayHtml,
  fontFaces,
  renderSafeSpec,
  scriptJson,
} from './captions-overlay.composition.js';
import {
  buildCompositeArgs,
  sfxDir,
  SFX_FILES,
  zoomExpression,
} from './captions-ffmpeg.util.js';
import {
  CAPTIONS_RUNTIME_HASH,
  CAPTIONS_RUNTIME_JS,
} from './captions-runtime.generated.js';

const words = [
  { text: 'Italian', startMs: 0, endMs: 400 },
  { text: 'marble', startMs: 420, endMs: 800 },
  { text: 'only', startMs: 820, endMs: 1100 },
  { text: '₹450', startMs: 1120, endMs: 1600 },
  { text: '</script><img src=x onerror=alert(1)>', startMs: 1700, endMs: 2100 },
];

const timeline = (
  styleId = 'hormozi',
  options: Record<string, unknown> = {},
): CaptionTimeline => ({
  version: 1,
  aspect: '9:16',
  fps: 30,
  captions: { styleId, words, keywords: ['italian marble'], options },
  overlays: [
    {
      kind: 'lower_third',
      atMs: 0,
      durMs: 1500,
      props: { title: 'Statuario', subtitle: 'Ready stock' },
    },
    {
      kind: 'cta',
      atMs: 2200,
      durMs: 2000,
      props: { title: 'Visit us', button: 'WhatsApp us' },
    },
    {
      kind: 'logo',
      atMs: 0,
      durMs: 1000,
      props: { src: 'https://evil.example/logo.png', text: 'Shree' },
    },
  ],
});

describe('caption runtime bundle', () => {
  it('hash matches the bundle (regenerate with scripts/video-studio/build-captions-runtime.mjs)', () => {
    expect(
      createHash('sha256')
        .update(CAPTIONS_RUNTIME_JS)
        .digest('hex')
        .slice(0, 16),
    ).toBe(CAPTIONS_RUNTIME_HASH);
  });

  it('loads in a vm and exposes the style catalog (22 families × 10 looks)', () => {
    expect(captionPresetIds()).toHaveLength(220);
    expect(new Set(captionPresetIds()).size).toBe(220);
    expect(captionPresetIds()).toEqual(expect.arrayContaining(['pop__sunset', 'glitch__electric', 'outline_pop__paper']));
    expect(captionPresetIds()).toEqual(
      expect.arrayContaining([
        'pop',
        'karaoke',
        'bounce',
        'typewriter',
        'slide_lines',
        'emoji_emphasis',
        'hormozi',
        'minimal',
        'neon_glow',
        'kinetic_slam',
      ]),
    );
  });

  it('is up to date with the frontend core (rebuild with scripts/video-studio/build-captions-runtime.mjs)', () => {
    const script = join(
      __dirname,
      '../../../../../scripts/video-studio/build-captions-runtime.mjs',
    );
    expect(() =>
      execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
  });
});

describe('resolveCaptions (shared core in Node)', () => {
  it('resolves pages, emphasis, zoom cues; sfx off by default', () => {
    const spec = resolveCaptions(timeline());
    expect(spec.width).toBe(1080);
    expect(spec.height).toBe(1920);
    expect(spec.presetId).toBe('hormozi');
    const all = spec.pages.flatMap((p) => p.lines.flatMap((l) => l.words));
    expect(all.slice(0, 4).map((w) => w.emphasis)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(spec.zoomCues.length).toBeGreaterThan(0);
    expect(spec.sfxCues).toEqual([]);
    expect(spec.durationMs).toBe(4200);
  });

  it('sfx toggle plans pop / whoosh / swoosh / sting cues', () => {
    const spec = resolveCaptions(timeline('pop', { polish: { sfx: true } }));
    expect(new Set(spec.sfxCues.map((c) => c.name))).toEqual(
      new Set(['pop', 'swoosh_soft', 'whoosh', 'sting']),
    );
  });

  it('accepts old style ids and custom sizes', () => {
    const spec = resolveCaptions(
      { ...timeline('bold_pop'), aspect: '16:9' },
      { width: 1280, height: 720 },
    );
    expect(spec.presetId).toBe('pop');
    expect([spec.width, spec.height]).toEqual([1280, 720]);
  });
});

describe('buildCaptionsOverlayHtml', () => {
  const spec = resolveCaptions(timeline());
  const page = buildCaptionsOverlayHtml({ spec, gsapSrc: 'gsap.min.js' });

  it('is a transparent HyperFrames composition with the runtime and the timeline hook', () => {
    expect(page.html).toContain('data-composition-id="main"');
    expect(page.html).toContain(`data-duration="${spec.durationMs / 1000}"`);
    expect(page.html).toContain(
      'window.__timelines["main"] = mounted.timeline',
    );
    expect(page.html).toContain('background: transparent');
    expect(page.html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  it('never lets user text close the script or inject markup', () => {
    const between = page.html
      .split('id="caption-spec">')[1]
      .split('</script>')[0];
    expect(between).not.toContain('<');
    const texts = JSON.parse(between)
      .pages.flatMap((p: any) =>
        p.lines.flatMap((l: any) => l.words.map((w: any) => w.text)),
      )
      .join(' ');
    expect(texts).toContain('</SCRIPT><IMG');
    expect(scriptJson('a\u2028b</script>')).toBe(
      '"a\\u2028b\\u003c/script\\u003e"',
    );
  });

  it('drops remote logos (render pages load local files only)', () => {
    const safe = renderSafeSpec(spec);
    expect(
      safe.overlays.find((o) => o.kind === 'logo')!.props.src,
    ).toBeUndefined();
  });

  it('declares local font files for the preset font', () => {
    const faces = fontFaces(spec);
    expect(faces.files).toEqual([
      '@fontsource/anton/files/anton-latin-400-normal.woff2',
    ]);
    expect(faces.css).toContain("url('fonts/anton-latin-400-normal.woff2')");
    for (const f of faces.files) expect(() => require.resolve(f)).not.toThrow();
    for (const id of captionPresetIds()) {
      for (const f of fontFaces(resolveCaptions(timeline(id))).files)
        expect(() => require.resolve(f)).not.toThrow();
    }
  });
});

describe('ffmpeg composite', () => {
  it('zoom expression is 1 without cues and bumps per cue', () => {
    expect(zoomExpression([])).toBe('1');
    const e = zoomExpression([{ atMs: 1000, durMs: 500, scale: 1.1 }]);
    expect(e).toBe(
      '1+0.1*sin(PI/2*clip((t-1)/0.16,0,1))*sin(PI/2*clip((1.5-t)/0.3,0,1))',
    );
    expect(zoomExpression([{ atMs: 0, durMs: 500, scale: 9 }])).toBe('1');
  });

  it('builds overlay + zoom + sfx mix args', () => {
    const args = buildCompositeArgs({
      baseVideo: 'base.mp4',
      overlay: 'ov.webm',
      outFile: 'out.mp4',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSeconds: 4.2,
      zoomCues: [{ atMs: 0, durMs: 600, scale: 1.12 }],
      sfxCues: [
        { atMs: 120, name: 'pop', gain: 0.35 },
        { atMs: 99999, name: 'pop', gain: 1 },
      ],
      sfxFolder: '/sfx',
    });
    expect(args.slice(0, 7)).toEqual([
      '-y',
      '-i',
      'base.mp4',
      '-c:v',
      'libvpx-vp9',
      '-i',
      'ov.webm',
    ]);
    expect(args).toContain(join('/sfx', 'pop.wav'));
    expect(args.filter((a) => a.endsWith('.wav'))).toHaveLength(1);
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('eval=frame,crop=1080:1920[zoomed]');
    expect(graph).toContain('adelay=120|120,volume=0.35[s0]');
    expect(graph).toContain(
      '[0:a][s0]amix=inputs=2:duration=first:normalize=0[a]',
    );
    expect(args).toEqual(
      expect.arrayContaining(['-map', '[v]', '-map', '[a]', '-t', '4.2']),
    );
  });

  it('mixes sfx over silence when the base has no audio; no audio map without either', () => {
    const silent = buildCompositeArgs({
      baseVideo: 'b',
      overlay: 'o',
      outFile: 'x',
      width: 720,
      height: 720,
      fps: 30,
      durationSeconds: 2,
      sfxCues: [{ atMs: 0, name: 'sting', gain: 0.5 }],
      baseHasAudio: false,
      sfxFolder: '/s',
    });
    expect(silent[silent.indexOf('-filter_complex') + 1]).toContain(
      'anullsrc=r=44100:cl=stereo,atrim=0:2[silence]',
    );
    const none = buildCompositeArgs({
      baseVideo: 'b',
      overlay: 'o',
      outFile: 'x',
      width: 720,
      height: 720,
      fps: 30,
      durationSeconds: 2,
      baseHasAudio: false,
    });
    expect(none).not.toContain('-c:a');
  });

  it('ships the four CC0 sound files', () => {
    const dir = sfxDir();
    for (const f of Object.values(SFX_FILES))
      expect(readFileSync(join(dir, f)).subarray(0, 4).toString()).toBe('RIFF');
  });
});
