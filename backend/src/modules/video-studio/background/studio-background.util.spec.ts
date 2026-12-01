import {
  BG_PRICES,
  backgroundMediaKeys,
  backgroundSegmentChains,
  blurSigma,
  borderKeyColor,
  cleanBackgroundChoice,
  cleanPolish,
  fillSignature,
  isBackgroundInstruction,
  matteUsd,
  needsServerWork,
  optionPrices,
  quoteBackground,
  rangesToMatte,
  renderBackgroundOf,
  spillType,
  takeRanges,
  withRenderBackground,
  presenterBox,
  EXPLAINER_PANEL,
  EXPLAINER_PRESENTER,
  type BgRenderInput,
  type BgSegmentInput,
  type StudioBackground,
} from './studio-background.util';
import { buildArollPieces, buildRenderPlan, type MediaInfo } from '../render/filter-graph';
import { timelineMediaKeys, type TimelineV1 } from '../render/timeline.types';

const ranges = [
  { takeKey: 'studio/o/p/t1.mp4', fromMs: 1000, toMs: 21000 },
  { takeKey: 'studio/o/p/t2.mp4', fromMs: 0, toMs: 5000 },
];

describe('background choice', () => {
  it('accepts a green screen on a backdrop with clamped key settings', () => {
    const r = cleanBackgroundChoice({
      removal: 'chroma',
      chroma: { color: '#00FF00', similarity: 9, spill: -1 },
      fill: { kind: 'library', libraryId: 'ocean' },
    });
    expect(r.error).toBeNull();
    expect(r.value).toEqual({
      removal: 'chroma',
      chroma: { color: '#00ff00', similarity: 0.6, spill: 0 },
      fill: { kind: 'library', libraryId: 'ocean' },
    });
  });

  it('refuses mixes that cannot render', () => {
    expect(cleanBackgroundChoice({ removal: 'soft', fill: { kind: 'color', color: '#000000' } }).error).toMatch(/Soft blur/);
    expect(cleanBackgroundChoice({ removal: 'chroma', fill: { kind: 'blur' } }).error).toMatch(/green screen cannot be blurred/);
    expect(cleanBackgroundChoice({ removal: 'portrait', fill: { kind: 'ai' } }).error).toMatch(/Describe/);
    expect(cleanBackgroundChoice({ removal: 'portrait', fill: { kind: 'image', mediaKey: 'https://x/y.png' } }).error).toMatch(/Upload/);
    expect(cleanBackgroundChoice({ removal: 'x', fill: { kind: 'blur' } }).error).toBeTruthy();
  });

  it('fully AI means portrait + AI picture + fine-tune', () => {
    expect(cleanBackgroundChoice({ auto: true }).value).toEqual({
      removal: 'portrait',
      fill: { kind: 'ai' },
      polish: true,
      auto: true,
    });
  });

  it('never takes a fine-tune for soft blur', () => {
    expect(cleanBackgroundChoice({ removal: 'soft', fill: { kind: 'blur' }, polish: true }).value?.polish).toBeUndefined();
  });
});

describe('background cost', () => {
  const base = { ranges, current: null, imageUsd: 0.04, dryRun: false };

  it('free choices cost nothing', () => {
    const q = quoteBackground(
      { removal: 'chroma', fill: { kind: 'color', color: '#112233' } },
      base,
    );
    expect(q).toEqual({ lines: [], totalUsd: 0, dryRun: false });
    expect(quoteBackground({ removal: 'soft', fill: { kind: 'blur' } }, base).totalUsd).toBe(0);
  });

  it('portrait is priced per second of each take used, with a minimum per take', () => {
    expect(matteUsd(20000)).toBe(0.12);
    expect(matteUsd(1000)).toBe(BG_PRICES.mattingMinUsd);
    const q = quoteBackground({ removal: 'portrait', fill: { kind: 'blur' } }, base);
    expect(q.lines).toEqual([{ item: 'matting', usd: 0.12 + 0.03, seconds: 25 }]);
    expect(q.totalUsd).toBe(0.15);
  });

  it('portrait made on our own server (0 per second) is free, yet still needs the server job', () => {
    expect(matteUsd(20000, 0)).toBe(0);
    expect(matteUsd(1000, 0)).toBe(0);
    const choice = { removal: 'portrait' as const, fill: { kind: 'library' as const, libraryId: 'studio_grey' } };
    const q = quoteBackground(choice, { ...base, mattingUsdPerSecond: 0 });
    expect(q).toEqual({ lines: [], totalUsd: 0, dryRun: false });
    expect(needsServerWork(choice, q, null, base.ranges)).toBe(true);
  });

  it('tells an instruction ("use a background according to the script") from a picture', () => {
    expect(isBackgroundInstruction('use background accoring to script , read script first')).toBe(true);
    expect(isBackgroundInstruction('Background as per the video topic')).toBe(true);
    expect(isBackgroundInstruction('स्क्रिप्ट के हिसाब से')).toBe(true);
    expect(isBackgroundInstruction('a marble showroom with warm lights')).toBe(false);
    expect(isBackgroundInstruction('')).toBe(false);
  });

  it('adds the AI picture, the fine-tune and the AI pick for fully AI', () => {
    const q = quoteBackground({ removal: 'portrait', fill: { kind: 'ai' }, polish: true, auto: true }, base);
    expect(q.lines.map((l) => l.item)).toEqual(['auto_pick', 'matting', 'ai_background', 'polish']);
    expect(q.totalUsd).toBeCloseTo(0.15 + 0.04 + BG_PRICES.polishUsd + BG_PRICES.autoPickUsd, 6);
    expect(optionPrices(base).auto).toBe(q.totalUsd);
  });

  it('reuses what is already made at no cost', () => {
    const current: StudioBackground = {
      removal: 'portrait',
      fill: { kind: 'ai', prompt: 'marble showroom', mediaKey: 'studio/o/p/background/ai.png' },
      polish: true,
      status: 'ready',
      aiPromptFor: 'marble showroom',
      polishParams: cleanPolish({}),
      polishFor: fillSignature({ kind: 'ai', prompt: 'marble showroom', mediaKey: 'studio/o/p/background/ai.png' }),
      mattes: [
        { takeKey: 'studio/o/p/t1.mp4', matteKey: 'studio/o/p/background/m1.mp4', offsetMs: 0, durMs: 30000 },
        { takeKey: 'studio/o/p/t2.mp4', matteKey: 'studio/o/p/background/m2.mp4', offsetMs: 0, durMs: 5000 },
      ],
    };
    const q = quoteBackground(
      { removal: 'portrait', fill: { kind: 'ai', prompt: 'marble showroom', mediaKey: 'studio/o/p/background/ai.png' }, polish: true },
      { ...base, current },
    );
    expect(q.totalUsd).toBe(0);
    // A new prompt pays for the picture and a new fine-tune only.
    const q2 = quoteBackground({ removal: 'portrait', fill: { kind: 'ai', prompt: 'a sunny office' }, polish: true }, { ...base, current });
    expect(q2.lines.map((l) => l.item)).toEqual(['ai_background', 'polish']);
    expect(rangesToMatte(ranges, current.mattes)).toEqual([]);
  });

  it('a longer cut needs the new part matted again', () => {
    const mattes = [{ takeKey: 'studio/o/p/t1.mp4', matteKey: 'k', offsetMs: 1000, durMs: 10000 }];
    expect(rangesToMatte(ranges, mattes).map((r) => r.takeKey)).toEqual(['studio/o/p/t1.mp4', 'studio/o/p/t2.mp4']);
  });

  it('dry run shows 0 for everything', () => {
    const q = quoteBackground({ removal: 'portrait', fill: { kind: 'ai', prompt: 'x y z' }, polish: true }, { ...base, dryRun: true });
    expect(q.totalUsd).toBe(0);
    expect(q.lines.length).toBe(3);
    expect(optionPrices({ ...base, dryRun: true }).removal.portrait).toBe(0);
  });

  it('knows when the server has work to do', () => {
    const chroma = { removal: 'chroma' as const, fill: { kind: 'library' as const, libraryId: 'ocean' } };
    expect(needsServerWork(chroma, quoteBackground(chroma, base), null, ranges)).toBe(false);
    const portrait = { removal: 'portrait' as const, fill: { kind: 'blur' as const } };
    expect(needsServerWork(portrait, quoteBackground(portrait, { ...base, dryRun: true }), null, ranges)).toBe(true);
  });

  it('merges a take used several times into one range', () => {
    expect(
      takeRanges([
        { takeKey: 'a', srcInMs: 5000, srcOutMs: 7000 },
        { takeKey: 'a', srcInMs: 1000, srcOutMs: 2000 },
        { takeKey: 'b', srcInMs: 0, srcOutMs: 0 },
      ]),
    ).toEqual([{ takeKey: 'a', fromMs: 1000, toMs: 7000 }]);
  });
});

describe('background ffmpeg chains', () => {
  const seg = (bg: BgRenderInput, media: BgSegmentInput['media'] = {}) => {
    const inputs: Array<{ opts: string[]; path: string }> = [];
    const out = backgroundSegmentChains({
      bg,
      personLabel: 'v0_cam',
      outLabel: 'v0',
      W: 1080,
      H: 1920,
      fps: 30,
      durMs: 2500,
      atMs: 4000,
      takeKey: 'take',
      srcInMs: 3000,
      crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
      face: { x: 0.4, y: 0.2, w: 0.2, h: 0.12 },
      media,
      addInput: (opts, path) => {
        inputs.push({ opts, path });
        return inputs.length;
      },
    });
    return { ...out, inputs, graph: out.chains.join(';') };
  };

  it('keys a green screen with despill over a solid colour', () => {
    const r = seg({ removal: 'chroma', chroma: { color: '#00ff00', similarity: 0.2, spill: 0.5 }, fill: { kind: 'color', color: '#112233' } });
    expect(r.graph).toContain('chromakey=color=0x00ff00:similarity=0.2:blend=0.055');
    expect(r.graph).toContain('despill=type=green:mix=0.5:expand=0.15');
    expect(r.graph).toContain('color=c=0x112233:s=1080x1920:r=30:d=2.5');
    expect(r.graph).toContain('[v0_bg][v0_fg]overlay=0:0:format=auto:shortest=1');
    expect(r.graph.endsWith('[v0]')).toBe(true);
    expect(r.inputs).toEqual([]);
  });

  it('uses blue despill for a blue screen', () => {
    expect(spillType('#1030e0')).toBe('blue');
    expect(spillType('#20d040')).toBe('green');
  });

  it('merges the person matte with the same crop and seeks it to the clip', () => {
    const r = seg(
      {
        removal: 'portrait',
        fill: { kind: 'image', mediaKey: 'bg.png' },
        mattes: [{ takeKey: 'take', matteKey: 'matte.mp4', offsetMs: 1000, durMs: 10000 }],
        polishParams: { brightness: 0.05, contrast: 1.1, saturation: 0.9, warmth: 0.1, edge: 0.5 },
      },
      {
        'matte.mp4': { path: 'm.mp4', width: 720, height: 1280, durationMs: 10000, isImage: false },
        'bg.png': { path: 'b.png', width: 1600, height: 900, durationMs: null, isImage: true },
      },
    );
    expect(r.inputs).toEqual([
      { opts: ['-ss', '2', '-t', '2.5'], path: 'm.mp4' },
      { opts: ['-loop', '1', '-framerate', '30', '-t', '2.5'], path: 'b.png' },
    ]);
    expect(r.graph).toContain('[1:v]setpts=PTS-STARTPTS,fps=30,crop=iw*0.5:ih*1:iw*0.25:ih*0');
    expect(r.graph).toContain("lut=y='clip((val-20)*255/(255-20),0,255)'");
    expect(r.graph).toContain('alphamerge');
    expect(r.graph).toContain('eq=brightness=0.05:contrast=1.1:saturation=0.9,colorbalance=rm=0.05:bm=-0.05');
    expect(r.graph).toContain('[2:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920');
    expect(r.warnings).toEqual([]);
  });

  it('falls back to soft blur when the matte is missing', () => {
    const r = seg({ removal: 'portrait', fill: { kind: 'image', mediaKey: 'bg.png' }, mattes: [] });
    expect(r.warnings[0]).toMatch(/soft blur/);
    expect(r.graph).toContain('gblur=sigma=');
    expect(r.graph).toContain("geq=lum='255*clip((1-hypot(");
  });

  it('soft blur blurs a copy of the frame behind an oval on the face', () => {
    const r = seg({ removal: 'soft', fill: { kind: 'blur', blur: 1 } });
    expect(r.graph).toContain('[v0_cam]split=2[v0_p][v0_src]');
    expect(r.graph).toContain(`[v0_src]gblur=sigma=${blurSigma(1, 1080)}[v0_bg]`);
    expect(r.graph).toContain('loop=loop=-1:size=1:start=0,trim=duration=2.5');
  });

  it('loops a background clip and starts it where the clip sits on the timeline', () => {
    const r = seg(
      { removal: 'chroma', fill: { kind: 'video', mediaKey: 'bg.mp4' } },
      { 'bg.mp4': { path: 'v.mp4', width: 1920, height: 1080, durationMs: 3000, isImage: false } },
    );
    expect(r.inputs[0]).toEqual({ opts: ['-stream_loop', '-1', '-ss', '1', '-t', '2.5'], path: 'v.mp4' });
  });

  it('draws a Studio backdrop with ffmpeg gradients', () => {
    const r = seg({ removal: 'chroma', fill: { kind: 'library', libraryId: 'sunset' } });
    expect(r.graph).toContain('gradients=s=1080x1920:r=30:d=2.5:c0=0xf6a35c:c1=0x8e3b6b');
  });

  it('lists the files a background needs', () => {
    expect(
      backgroundMediaKeys({
        removal: 'portrait',
        fill: { kind: 'ai', mediaKey: 'studio/o/p/background/ai.png' },
        mattes: [{ takeKey: 't', matteKey: 'studio/o/p/background/m.mp4', offsetMs: 0, durMs: 1 }],
      }),
    ).toEqual(['studio/o/p/background/m.mp4', 'studio/o/p/background/ai.png']);
    expect(backgroundMediaKeys({ removal: 'chroma', fill: { kind: 'color', color: '#000000' } })).toEqual([]);
  });
});

describe('background on the render', () => {
  const tl: TimelineV1 = {
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'none', intensity: 0 },
    audio: { denoise: false, targetLufs: -14 },
    aroll: [{ id: 'a1', takeKey: 'studio/o/p/take.mp4', srcInMs: 0, srcOutMs: 2000, atMs: 0 }],
    broll: [],
    overlays: [],
  };
  const media: Record<string, MediaInfo> = {
    'studio/o/p/take.mp4': { path: 'take.mp4', width: 1080, height: 1920, durationMs: 5000, isImage: false, hasVideo: true, hasAudio: true },
    'studio/o/p/bg.png': { path: 'bg.png', width: 1080, height: 1920, durationMs: null, isImage: true, hasVideo: true, hasAudio: false },
  };
  const ready: StudioBackground = {
    removal: 'chroma',
    chroma: { color: '#00ff00', similarity: 0.18, spill: 0.6 },
    fill: { kind: 'image', mediaKey: 'studio/o/p/bg.png' },
    status: 'ready',
  };

  it('only a finished background goes on the render', () => {
    expect(renderBackgroundOf({ background: { ...ready, status: 'working' } })).toBeNull();
    const t = withRenderBackground(tl, { background: ready }) as TimelineV1;
    expect(t.background).toMatchObject({ removal: 'chroma', fill: { kind: 'image' } });
    expect((withRenderBackground({ ...tl, background: { removal: 'soft' } }, {}) as TimelineV1).background).toBeUndefined();
    expect(timelineMediaKeys(t)).toEqual(['studio/o/p/take.mp4', 'studio/o/p/bg.png']);
  });

  it('the main render and the A-roll pieces both key the speaker', () => {
    const t = withRenderBackground(tl, { background: ready }) as TimelineV1;
    const plan = buildRenderPlan({ timeline: t, quality: 'preview', media, output: 'out.mp4' });
    expect(plan.filterComplex).toContain('chromakey=color=0x00ff00');
    expect(plan.args).toContain('bg.png');
    const pieces = buildArollPieces({ timeline: t, quality: 'preview', media, output: 'out.mp4' });
    const piece = pieces.pieces[0].args;
    expect(piece.filter((a) => a === '-i').length).toBe(2);
    expect(piece[piece.indexOf('-filter_complex') + 1]).toContain('[v_k_bg][v_k_fg]overlay');
    // Without a background nothing changes.
    const plain = buildArollPieces({ timeline: tl, quality: 'preview', media, output: 'out.mp4' });
    expect(plain.pieces[0].args.join(' ')).not.toContain('chromakey');
  });
});

describe('key colour from the frame', () => {
  it('finds a green screen at the border', () => {
    const W = 10;
    const H = 10;
    const buf = Buffer.alloc(W * H * 3);
    for (let i = 0; i < W * H; i++) {
      buf[i * 3] = 20;
      buf[i * 3 + 1] = 200;
      buf[i * 3 + 2] = 40;
    }
    const r = borderKeyColor(buf, W, H);
    expect(r).toEqual({ color: '#14c828', looksLikeScreen: true });
    expect(borderKeyColor(Buffer.alloc(W * H * 3, 128), W, H).looksLikeScreen).toBe(false);
  });
});

describe('explainer layout (presenter beside the panel)', () => {
  const tl: TimelineV1 = {
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'none', intensity: 0 },
    audio: { denoise: false, targetLufs: -14 },
    aroll: [{ id: 'a1', takeKey: 'studio/o/p/take.mp4', srcInMs: 0, srcOutMs: 4000, atMs: 0 }],
    broll: [
      { id: 'b1', kind: 'product_photo', mediaKey: 'studio/o/p/ph.png', atMs: 1500, durMs: 1500, layout: 'full', transition: 'fade' },
    ],
    overlays: [],
  };
  const ready: StudioBackground = {
    removal: 'chroma',
    chroma: { color: '#00ff00', similarity: 0.18, spill: 0.6 },
    fill: { kind: 'image', mediaKey: 'studio/o/p/bg.png' },
    status: 'ready',
  };
  const media: Record<string, MediaInfo> = {
    'studio/o/p/take.mp4': { path: 'take.mp4', width: 1080, height: 1920, durationMs: 5000, isImage: false, hasVideo: true, hasAudio: true },
    'studio/o/p/bg.png': { path: 'bg.png', width: 1080, height: 1920, durationMs: null, isImage: true, hasVideo: true, hasAudio: false },
    'studio/o/p/ph.png': { path: 'ph.png', width: 1000, height: 1000, durationMs: null, isImage: true, hasVideo: true, hasAudio: false },
  };

  it('places the person at 75% on the right, x 270 / y 480 on 1080x1920', () => {
    expect(presenterBox(EXPLAINER_PRESENTER, 1080, 1920)).toEqual({ w: 810, h: 1440, x: 270, y: 480 });
    expect(presenterBox(null, 1080, 1920)).toBeNull();
    expect(presenterBox({ scale: 1, x: 0, y: 0 }, 1080, 1920)).toBeNull();
  });

  it('turns on only with the explainer meta and a real cut-out', () => {
    expect(renderBackgroundOf({ background: ready, presenterLayout: 'explainer' })?.presenter).toEqual(EXPLAINER_PRESENTER);
    expect(renderBackgroundOf({ background: ready })?.presenter).toBeUndefined();
    const soft = { ...ready, removal: 'soft' as const, fill: { kind: 'blur' as const, blur: 0.6 } };
    expect(renderBackgroundOf({ background: soft, presenterLayout: 'explainer' })?.presenter).toBeUndefined();
  });

  it('moves every picture into the left panel and scales the cut-out in the graph', () => {
    const t = withRenderBackground(tl, { background: ready, presenterLayout: 'explainer' }) as TimelineV1;
    expect(t.broll[0]).toMatchObject({ layout: 'pip', pip: EXPLAINER_PANEL });
    const plan = buildRenderPlan({ timeline: t, quality: 'final', media, output: 'out.mp4' });
    expect(plan.filterComplex).toContain('scale=810:1440:flags=lanczos,format=yuva420p');
    expect(plan.filterComplex).toContain('overlay=270:480:format=auto');
  });

  it('keeps the person full frame on a wide or square video', () => {
    const t = withRenderBackground({ ...tl, aspect: '16:9' }, { background: ready, presenterLayout: 'explainer' }) as TimelineV1;
    expect(t.background?.presenter).toBeUndefined();
    expect(t.broll[0].layout).toBe('full');
  });
});
