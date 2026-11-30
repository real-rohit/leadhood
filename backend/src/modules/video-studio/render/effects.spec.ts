import {
  atempoChain,
  cutTransitionFor,
  effectsFilters,
  hasEffects,
  keyframeExpr,
  normalizeZoom,
  resolveEnhance,
  transitionGraph,
  voiceEnhanceFilters,
  XFADE_OF,
  zoomFilter,
} from './effects.js';
import { CUT_TRANSITIONS } from './timeline.types.js';

/** Evaluates an ffmpeg expression subset (if, lt, clip, + - * /) in JS for the tests. */
function evalExpr(expr: string, T: number): number {
  const js = expr
    .replace(/\(on\/30\+[\d.-]+\)/g, String(T))
    .replace(/\bT\b/g, String(T));
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- test-only evaluator of our own expression strings
  const fn = new Function(
    'if_',
    'lt',
    'clip',
    `return ${js.replace(/\bif\(/g, 'if_(')};`,
  ) as (
    a: (c: number, x: number, y: number) => number,
    b: (x: number, y: number) => number,
    c: (x: number, lo: number, hi: number) => number,
  ) => number;
  return fn(
    (c, x, y) => (c ? x : y),
    (x, y) => (x < y ? 1 : 0),
    (x, lo, hi) => Math.max(lo, Math.min(hi, x)),
  );
}

describe('picture effects', () => {
  it('is empty when nothing changes', () => {
    expect(hasEffects(undefined)).toBe(false);
    expect(hasEffects({ brightness: 0, blur: 0 })).toBe(false);
    expect(effectsFilters({}, 1080, 1920)).toBe('');
    expect(effectsFilters({ look: 'natural' }, 1080, 1920)).toBe('');
  });

  it('maps every slider to a 5.1 filter', () => {
    const f = effectsFilters(
      {
        brightness: 0.4,
        contrast: -0.5,
        saturation: 0.5,
        temperature: 1,
        fade: 1,
        blur: 0.5,
        sharpen: 0.5,
        vignette: 1,
        grain: 1,
        look: 'cinematic',
      },
      1080,
      1920,
    );
    expect(f).toContain('lut3d=file=look-cinematic.cube');
    expect(f).toContain('eq=brightness=0.1:contrast=0.75:saturation=1.5');
    expect(f).toContain('colorbalance=rs=0.12:bs=-0.12');
    expect(f).toContain("curves=all='0/0.14 1/0.92'");
    expect(f).toContain('gblur=sigma=9');
    expect(f).toContain('unsharp=5:5:0.8');
    expect(f).toContain('vignette=angle=1');
    expect(f).toContain('noise=alls=26:allf=t');
    expect(f.endsWith('format=yuv420p')).toBe(true);
  });

  it('black and white wins over saturation; a missing LUT is left out', () => {
    const f = effectsFilters(
      { mono: true, saturation: 1, look: 'warm' },
      1080,
      1080,
      false,
    );
    expect(f).toContain('saturation=0');
    expect(f).not.toContain('lut3d');
  });
});

describe('speed', () => {
  it('chains atempo inside 0.5..2', () => {
    expect(atempoChain(1)).toBe('');
    expect(atempoChain(1.5)).toBe('atempo=1.5');
    expect(atempoChain(4)).toBe('atempo=2,atempo=2');
    expect(atempoChain(0.25)).toBe('atempo=0.5,atempo=0.5');
    expect(atempoChain(3)).toBe('atempo=2,atempo=1.5');
  });
});

describe('keyframed zoom', () => {
  it('ignores keyframes that never zoom', () => {
    expect(normalizeZoom([{ tMs: 0, scale: 1 }])).toEqual([]);
    expect(zoomFilter(undefined, 1080, 1920)).toBe('');
  });

  it('holds, eases between keyframes and holds again', () => {
    const kfs = normalizeZoom([
      { tMs: 2000, scale: 1.5 },
      { tMs: 1000, scale: 1 },
    ]);
    const z = keyframeExpr(kfs, (k) => k.scale, 'T');
    expect(evalExpr(z, 0)).toBeCloseTo(1);
    expect(evalExpr(z, 1.5)).toBeCloseTo(1.25);
    expect(evalExpr(z, 1.25)).toBeLessThan(1.125); // eased, not linear
    expect(evalExpr(z, 3)).toBeCloseTo(1.5);
  });

  it('builds a zoompan straight to the frame size with the piece offset', () => {
    const f = zoomFilter(
      [
        { tMs: 0, scale: 1.2, x: 0.4, y: 0.3 },
        { tMs: 500, scale: 1.2 },
      ],
      720,
      1280,
      1500,
    );
    expect(f).toMatch(
      /^zoompan=z='.*':x='clip\(iw\*\(.*\)-iw\/zoom\/2,0,iw-iw\/zoom\)':y='.*':d=1:s=720x1280:fps=30$/,
    );
    expect(f).toContain('(on/30+1.5)');
  });
});

describe('cut transitions', () => {
  it('has an xfade for every transition but cut', () => {
    for (const t of CUT_TRANSITIONS) {
      if (t === 'cut') continue;
      expect(XFADE_OF[t]).toBeTruthy();
    }
  });

  it('picks the clip transition, then the default; cut means none', () => {
    const tl = {
      transitions: { default: { type: 'crossfade' as const, durMs: 600 } },
    };
    expect(cutTransitionFor(tl, undefined)).toEqual({
      type: 'crossfade',
      durMs: 600,
    });
    expect(cutTransitionFor(tl, { type: 'cut' })).toBeNull();
    expect(cutTransitionFor({}, { type: 'whip' })).toEqual({
      type: 'whip',
      durMs: 250,
    });
    expect(cutTransitionFor({}, undefined)).toBeNull();
  });

  it('adds the motion blur for whip and blur', () => {
    expect(transitionGraph('dip_black', 400, 1080, 1920, 'a', 'b', 'o')).toBe(
      '[a][b]xfade=transition=fadeblack:duration=0.4:offset=0,format=yuv420p[o]',
    );
    expect(transitionGraph('whip', 300, 1080, 1920, 'a', 'b', 'o')).toContain(
      'avgblur=sizeX=65:sizeY=1',
    );
    expect(transitionGraph('blur', 500, 1080, 1920, 'a', 'b', 'o')).toContain(
      "gblur=sigma=18:enable='between(t,0.1,0.4)'",
    );
  });
});

describe('voice enhancement', () => {
  it('is off without settings or with preset off', () => {
    expect(voiceEnhanceFilters(undefined)).toBe('');
    expect(voiceEnhanceFilters({ preset: 'off', level: true })).toBe('');
    expect(voiceEnhanceFilters({ preset: 'custom' })).toBe('');
  });

  it('clear voice lifts quiet speech, cleans, de-esses and compresses', () => {
    const f = voiceEnhanceFilters({ preset: 'clear' });
    expect(f.split(',')[0]).toBe('highpass=f=75');
    expect(f).toContain('afftdn=nr=12');
    expect(f).toContain('dynaudnorm=');
    expect(f).toContain('equalizer=f=3200');
    expect(f).toContain('deesser=');
    expect(f).toMatch(/acompressor=threshold=0\.\d+:ratio=3\.35/);
    expect(f.endsWith('alimiter=limit=0.95:level=disabled')).toBe(true);
    expect(f).not.toContain('rubberband');
  });

  it('own switches win over the preset; pitch uses rubberband', () => {
    const v = resolveEnhance({ preset: 'warm', deess: false, pitch: -2 });
    expect(v?.deess).toBe(false);
    expect(v?.warmth).toBe(0.6);
    const f = voiceEnhanceFilters({ preset: 'warm', deess: false, pitch: -2 });
    expect(f).not.toContain('deesser');
    expect(f).toContain('rubberband=pitch=0.891');
    expect(f).toContain('equalizer=f=380'); // mud cut with warmth
  });
});
