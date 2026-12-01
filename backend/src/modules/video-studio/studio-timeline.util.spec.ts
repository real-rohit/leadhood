import type { StudioArollCut } from './studio-cut.util';
import {
  TIMELINE_END_CARD_MS,
  TIMELINE_HOOK_GUARD_MS,
  TIMELINE_MAX_BROLL_COVERAGE,
  applyAspect,
  buildTimelineV1,
  lineOutputTimesMs,
  retimeAroll,
  timelineDurationMs,
  timelineMediaKeys,
  stickyNoteOverlays,
  titleCardOverlays,
  validateTimelineV1,
  type BuildTimelineV1Input,
  type StudioTimelineAssetInput,
} from './studio-timeline.util';
import {
  STUDIO_DEFAULT_SETTINGS,
  type StudioBrollSlot,
  type StudioOrgSettings,
} from './studio.types';

// Four lines, 4 s each, from one take: l1 hook, l2, l3, l4 cta. 16 s of talking.
const CUTS: StudioArollCut[] = [
  { takeId: 't1', srcInMs: 1000, srcOutMs: 5000, lineId: 'l1' },
  { takeId: 't1', srcInMs: 6000, srcOutMs: 8000, lineId: 'l2' },
  { takeId: 't1', srcInMs: 8500, srcOutMs: 10500, lineId: 'l2' },
  { takeId: 't2', srcInMs: 0, srcOutMs: 4000, lineId: 'l3' },
  { takeId: 't1', srcInMs: 20000, srcOutMs: 24000, lineId: 'l4' },
];

const slot = (
  id: string,
  lineId: string,
  kind: StudioBrollSlot['kind'],
  startPct?: number,
  endPct?: number,
): StudioBrollSlot => ({
  id,
  lineId,
  kind,
  description: `show ${id}`,
  startPct,
  endPct,
});

const asset = (
  id: string,
  slotId: string,
  kind: StudioTimelineAssetInput['kind'],
  extra: Partial<StudioTimelineAssetInput> = {},
): StudioTimelineAssetInput => ({
  id,
  slotId,
  kind,
  mediaKey: `studio/o1/p1/assets/${id}.${kind.includes('video') || kind === 'showcase' ? 'mp4' : 'jpg'}`,
  durationMs: null,
  status: 'ready',
  ...extra,
});

function input(over: Partial<BuildTimelineV1Input> = {}): BuildTimelineV1Input {
  return {
    aspect: '9:16',
    cuts: CUTS,
    takeKeys: {
      t1: 'studio/o1/p1/takes/t1.mp4',
      t2: 'studio/o1/p1/takes/t2.mp4',
    },
    faceBoxes: { t1: { x: 0.3, y: 0.1, w: 0.4, h: 0.3 } },
    captionWords: [
      { text: 'Hello', startMs: 100, endMs: 500 },
      { text: 'friends', startMs: 520, endMs: 900 },
    ],
    captionStyleId: null,
    slots: [],
    lineTimesMs: lineOutputTimesMs(CUTS),
    assets: [],
    settings: STUDIO_DEFAULT_SETTINGS,
    grade: { preset: 'warm' },
    musicTrackKey: 'video-music/calm.mp3',
    brand: {
      logoKey: 'orgs/o1/logo.png',
      headline: 'Stone Shop',
      ctaText: 'Visit us today',
      contactLine: '+91 90000 00000',
    },
    ctaLineIds: ['l4'],
    ...over,
  };
}

const settings = (over: Partial<StudioOrgSettings>): StudioOrgSettings => ({
  ...STUDIO_DEFAULT_SETTINGS,
  ...over,
});

describe('lineOutputTimesMs', () => {
  it('lays cuts back to back and spans every cut of a line', () => {
    expect(lineOutputTimesMs(CUTS)).toEqual({
      l1: { startMs: 0, endMs: 4000 },
      l2: { startMs: 4000, endMs: 8000 },
      l3: { startMs: 8000, endMs: 12000 },
      l4: { startMs: 12000, endMs: 16000 },
    });
  });
});

describe('buildTimelineV1', () => {
  it('builds a valid timeline with packed A-roll, look, audio, captions and overlays', () => {
    const { timeline, meta } = buildTimelineV1(input());
    expect(validateTimelineV1(timeline)).toEqual([]);
    expect(timeline.version).toBe(1);
    expect(timeline.fps).toBe(30);
    expect(timeline.aspect).toBe('9:16');
    expect(timeline.aroll.map((c) => c.atMs)).toEqual([
      0, 4000, 6000, 8000, 12000,
    ]);
    expect(timeline.aroll.map((c) => c.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);
    expect(timeline.aroll[0].takeKey).toBe('studio/o1/p1/takes/t1.mp4');
    expect(timeline.aroll[0].faceBox).toEqual({
      x: 0.3,
      y: 0.1,
      w: 0.4,
      h: 0.3,
    });
    expect(timeline.aroll[3].faceBox).toBeUndefined();
    // defaultLook 'auto' -> the graded preset; intensity from settings.
    expect(timeline.look).toEqual({ preset: 'warm', intensity: 0.6 });
    expect(timeline.audio.denoise).toBe(true);
    expect(timeline.audio.targetLufs).toBe(-14);
    expect(timeline.audio.music).toMatchObject({
      trackKey: 'video-music/calm.mp3',
      duck: true,
    });
    expect(timeline.captions?.styleId).toBe('bold_pop');
    expect(timeline.captions?.words).toHaveLength(2);
    expect(timeline.broll).toEqual([]);
    expect(meta).toEqual({ brollAssets: {} });

    const total = 16000 + TIMELINE_END_CARD_MS;
    expect(timelineDurationMs(timeline)).toBe(total);
    expect(timeline.overlays).toEqual([
      {
        kind: 'logo',
        atMs: 0,
        durMs: total,
        props: {
          mediaKey: 'orgs/o1/logo.png',
          position: 'top_right',
          corner: 'top_right',
        },
      },
      {
        kind: 'cta',
        atMs: 16000,
        durMs: TIMELINE_END_CARD_MS,
        props: {
          title: 'Stone Shop',
          button: 'Visit us today',
          subtitle: '+91 90000 00000',
        },
      },
    ]);
  });

  it('honours the switches: look, captions, music, logo, end card', () => {
    const { timeline } = buildTimelineV1(
      input({
        settings: settings({
          defaultLook: 'cinematic',
          lookIntensity: 0.9,
          captions: false,
          music: false,
          logo: false,
          endCard: false,
        }),
      }),
    );
    expect(timeline.look).toEqual({ preset: 'cinematic', intensity: 0.9 });
    expect(timeline.captions).toBeUndefined();
    expect(timeline.audio.music).toBeUndefined();
    expect(timeline.overlays).toEqual([]);
    expect(timelineDurationMs(timeline)).toBe(16000);
    expect(validateTimelineV1(timeline)).toEqual([]);

    const noCard = buildTimelineV1(input({ endCard: false })).timeline;
    expect(noCard.overlays.map((o) => o.kind)).toEqual(['logo']);
    expect(noCard.overlays[0].durMs).toBe(16000);

    const styled = buildTimelineV1(
      input({ captionStyleId: 'karaoke' }),
    ).timeline;
    expect(styled.captions?.styleId).toBe('karaoke');
    expect(buildTimelineV1(input({ grade: null })).timeline.look.preset).toBe(
      'auto',
    );
  });

  it('places B-roll over its line by startPct / endPct', () => {
    const { timeline, meta } = buildTimelineV1(
      input({
        slots: [slot('s1', 'l2', 'product_photo', 0.25, 0.75)],
        assets: [asset('as1', 's1', 'product_photo')],
      }),
    );
    expect(timeline.broll).toEqual([
      {
        id: 'b_s1',
        kind: 'product_photo',
        mediaKey: 'studio/o1/p1/assets/as1.jpg',
        atMs: 5000,
        durMs: 2000,
        layout: 'full',
        motion: 'kenburns_in',
        transition: 'fade',
      },
    ]);
    expect(meta.brollAssets).toEqual({
      b_s1: { assetId: 'as1', slotId: 's1' },
    });
    expect(validateTimelineV1(timeline)).toEqual([]);
  });

  it('keeps the hook clear, skips the CTA line, slots with no ready asset and kind none', () => {
    const { timeline } = buildTimelineV1(
      input({
        slots: [
          slot('s1', 'l1', 'ai_image'), // whole hook line: starts after the guard
          slot('s2', 'l4', 'product_photo'), // CTA line
          slot('s3', 'l2', 'ai_video'), // still generating
          slot('s4', 'l3', 'none'),
          slot('s5', 'l9', 'product_photo'), // line not in the cut
        ],
        assets: [
          asset('as1', 's1', 'ai_image'),
          asset('as2', 's2', 'product_photo'),
          asset('as3', 's3', 'ai_video', {
            status: 'generating',
            mediaKey: null,
          }),
          asset('as5', 's5', 'product_photo'),
        ],
      }),
    );
    expect(timeline.broll).toHaveLength(1);
    expect(timeline.broll[0]).toMatchObject({
      id: 'b_s1',
      kind: 'ai_image',
      atMs: TIMELINE_HOOK_GUARD_MS,
      durMs: 4000 - TIMELINE_HOOK_GUARD_MS,
      prompt: 'show s1',
    });
  });

  it('alternates Ken Burns on images, cuts videos to their length, maps showcase and pip', () => {
    const { timeline } = buildTimelineV1(
      input({
        settings: settings({
          broll: {
            ...STUDIO_DEFAULT_SETTINGS.broll,
            defaultTransition: 'slide',
          },
        }),
        slots: [
          slot('s1', 'l1', 'product_photo', 0.5, 1),
          slot('s2', 'l2', 'showcase', 0, 1),
          slot('s3', 'l3', 'ai_image', 0, 0.5),
        ],
        assets: [
          asset('as1', 's1', 'product_photo'),
          asset('as2', 's2', 'showcase', { durationMs: 2500 }),
          asset('as3', 's3', 'ai_image'),
        ],
        pipLineIds: ['l3'],
      }),
    );
    expect(
      timeline.broll.map((b) => [
        b.id,
        b.kind,
        b.atMs,
        b.durMs,
        b.motion,
        b.layout,
      ]),
    ).toEqual([
      ['b_s1', 'product_photo', 2000, 2000, 'kenburns_in', 'full'],
      ['b_s2', 'product_video', 4000, 2500, 'none', 'full'],
      ['b_s3', 'ai_image', 8000, 2000, 'kenburns_out', 'pip'],
    ]);
    expect(timeline.broll.every((b) => b.transition === 'slide')).toBe(true);
    expect(validateTimelineV1(timeline)).toEqual([]);
  });

  it('never covers more than 60% of the talking and never overlaps', () => {
    const { timeline, meta } = buildTimelineV1(
      input({
        ctaLineIds: [],
        slots: [
          slot('s1', 'l1', 'product_photo'),
          slot('s2', 'l2', 'product_photo'),
          slot('s2b', 'l2', 'product_photo', 0.5, 1), // overlaps s2: dropped
          slot('s3', 'l3', 'product_photo'),
          slot('s4', 'l4', 'product_photo'),
        ],
        assets: ['s1', 's2', 's2b', 's3', 's4'].map((s) =>
          asset(`a_${s}`, s, 'product_photo'),
        ),
      }),
    );
    const covered = timeline.broll.reduce((n, b) => n + b.durMs, 0);
    expect(covered).toBeLessThanOrEqual(16000 * TIMELINE_MAX_BROLL_COVERAGE);
    expect(timeline.broll.map((b) => [b.id, b.atMs, b.durMs])).toEqual([
      ['b_s1', 1500, 2500],
      ['b_s2', 4000, 4000],
      ['b_s3', 8000, 3100], // trimmed to the 9.6 s budget
    ]);
    expect(Object.keys(meta.brollAssets)).toEqual(['b_s1', 'b_s2', 'b_s3']);
    expect(validateTimelineV1(timeline)).toEqual([]);
  });

  it('fails loudly when a take has no media key', () => {
    expect(() => buildTimelineV1(input({ takeKeys: { t1: 'k' } }))).toThrow(
      /t2/,
    );
  });
});

describe('retimeAroll / applyAspect / timelineMediaKeys', () => {
  it('packs the A-roll after a clip is removed and keeps the rest in step', () => {
    const { timeline } = buildTimelineV1(
      input({
        slots: [
          slot('s1', 'l2', 'product_photo'),
          slot('s3', 'l3', 'product_photo'),
        ],
        assets: [
          asset('as1', 's1', 'product_photo'),
          asset('as3', 's3', 'product_photo'),
        ],
        captionWords: [
          { text: 'early', startMs: 100, endMs: 500 },
          { text: 'late', startMs: 15000, endMs: 15500 },
        ],
      }),
    );
    // The editor deletes the 4 s l3 clip (a4) and the last clip is dragged out of order.
    const edited = {
      ...timeline,
      aroll: timeline.aroll.filter((c) => c.id !== 'a4'),
    };
    expect(validateTimelineV1(edited).length).toBeGreaterThan(0); // gap
    const out = retimeAroll(edited);
    expect(out.aroll.map((c) => [c.id, c.atMs])).toEqual([
      ['a1', 0],
      ['a2', 4000],
      ['a3', 6000],
      ['a5', 8000],
    ]);
    expect(timelineDurationMs(out)).toBe(12000 + TIMELINE_END_CARD_MS);
    expect(out.overlays.find((o) => o.kind === 'cta')?.atMs).toBe(12000);
    expect(out.overlays.find((o) => o.kind === 'logo')?.durMs).toBe(
      12000 + TIMELINE_END_CARD_MS,
    );
    // B-roll over 8-12 s still fits; nothing runs past the talking.
    expect(out.broll.every((b) => b.atMs + b.durMs <= 12000)).toBe(true);
    expect(out.captions?.words.map((w) => w.text)).toEqual(['early']);
    expect(validateTimelineV1(out)).toEqual([]);
    expect(timeline.aroll).toHaveLength(5); // input not changed
  });

  it('changes only the aspect', () => {
    const { timeline } = buildTimelineV1(input());
    const wide = applyAspect(timeline, '16:9');
    expect(wide.aspect).toBe('16:9');
    expect(wide.aroll).toEqual(timeline.aroll);
    expect(timeline.aspect).toBe('9:16');
    expect(() => applyAspect(timeline, '4:3' as never)).toThrow();
  });

  it('lists every media key once', () => {
    const { timeline } = buildTimelineV1(
      input({
        slots: [slot('s1', 'l2', 'product_photo')],
        assets: [asset('as1', 's1', 'product_photo')],
      }),
    );
    expect(timelineMediaKeys(timeline).sort()).toEqual(
      [
        'orgs/o1/logo.png',
        'studio/o1/p1/assets/as1.jpg',
        'studio/o1/p1/takes/t1.mp4',
        'studio/o1/p1/takes/t2.mp4',
        'video-music/calm.mp3',
      ].sort(),
    );
  });
});

describe('validateTimelineV1', () => {
  const good = () =>
    buildTimelineV1(
      input({
        slots: [slot('s1', 'l2', 'product_photo')],
        assets: [asset('as1', 's1', 'product_photo')],
      }),
    ).timeline;

  it('rejects a missing or wrongly shaped timeline', () => {
    expect(validateTimelineV1(null)).toEqual(['The timeline is missing.']);
    expect(validateTimelineV1([])).toEqual(['The timeline is missing.']);
    expect(validateTimelineV1({}).length).toBeGreaterThan(4);
  });

  it('names each problem', () => {
    const has = (t: unknown, re: RegExp) =>
      expect(validateTimelineV1(t).some((e) => re.test(e))).toBe(true);
    const t = good();
    has({ ...t, version: 2 }, /version/);
    has({ ...t, aspect: '4:3' }, /Aspect/);
    has({ ...t, fps: 25 }, /Frame rate/);
    has({ ...t, look: { preset: 'sepia', intensity: 2 } }, /Unknown look/);
    has({ ...t, look: { preset: 'warm', intensity: 2 } }, /strength/);
    has({ ...t, audio: { ...t.audio, targetLufs: 0 } }, /Loudness/);
    has(
      {
        ...t,
        audio: {
          ...t.audio,
          music: { trackKey: 'https://x/y.mp3', volume: 0.2, duck: true },
        },
      },
      /music track/,
    );
    has({ ...t, aroll: [] }, /no talking clips/);
    has({ ...t, aroll: [{ ...t.aroll[0], atMs: 500 }] }, /start at 0/);
    has(
      { ...t, aroll: [t.aroll[0], { ...t.aroll[1], atMs: 3000 }] },
      /overlap/,
    );
    has(
      { ...t, aroll: [{ ...t.aroll[0], srcOutMs: 1000.5 }] },
      /whole milliseconds/,
    );
    has({ ...t, aroll: [{ ...t.aroll[0], srcOutMs: 1010 }] }, /too short/);
    has(
      { ...t, aroll: [{ ...t.aroll[0], takeKey: '../other-org/take.mp4' }] },
      /valid take/,
    );
    has(
      { ...t, aroll: [t.aroll[0], { ...t.aroll[1], id: 'a1' }] },
      /used twice/,
    );
    has({ ...t, broll: [{ ...t.broll[0], kind: 'showcase' }] }, /unknown kind/);
    has({ ...t, broll: [{ ...t.broll[0], transition: 'spin' }] }, /transition/);
    has(
      { ...t, broll: [{ ...t.broll[0], atMs: 15000, durMs: 5000 }] },
      /past the end of the talking/,
    );
    has(
      {
        ...t,
        broll: [
          t.broll[0],
          { ...t.broll[0], id: 'b2', atMs: t.broll[0].atMs + 500 },
        ],
      },
      /overlap/,
    );
    has({ ...t, captions: { styleId: '', words: [] } }, /no style/);
    has(
      {
        ...t,
        captions: {
          styleId: 'bold_pop',
          words: [{ text: 'x', startMs: 5, endMs: 1 }],
        },
      },
      /Caption word 1/,
    );
    has(
      { ...t, overlays: [{ kind: 'hologram', atMs: 0, durMs: 10, props: {} }] },
      /unknown kind/,
    );
    has(
      { ...t, overlays: [{ kind: 'sticker', atMs: 0, durMs: 10, props: {} }] },
      /emoji or a picture/,
    );
    has({ ...t, aroll: [{ ...t.aroll[0], speed: 9 }] }, /speed/);
    has(
      { ...t, aroll: [{ ...t.aroll[0], transitionIn: { type: 'spin' } }] },
      /transition that is not valid/,
    );
    has({ ...t, effects: { blur: 3 } }, /video effects/);
    has(
      { ...t, audio: { ...t.audio, enhance: { preset: 'loud' } } },
      /voice enhancement/,
    );
    has(
      { ...t, overlays: [{ kind: 'logo', atMs: 0, durMs: 1000, props: {} }] },
      /valid logo/,
    );
    has(
      {
        ...t,
        overlays: [
          { kind: 'text', atMs: 0, durMs: 99000, props: { text: 'hi' } },
        ],
      },
      /past the end of the video/,
    );
  });
});

describe('caption word guard', () => {
  it('spreads a line whose words were crammed together and keeps good lines', () => {
    const { spreadCrammedCaptionWords, captionOptionsForWords } =
      jest.requireActual('./studio-timeline.util.js');
    const words = [
      { text: 'Skills', startMs: 0, endMs: 400 },
      { text: 'AI', startMs: 2000, endMs: 2006 },
      { text: 'उन्हें', startMs: 2006, endMs: 2012 },
      { text: 'फॉलो', startMs: 2012, endMs: 2018 },
      { text: 'Next', startMs: 3100, endMs: 3500 },
    ];
    const out = spreadCrammedCaptionWords(words, [
      { startMs: 0, endMs: 3000 },
      { startMs: 3000, endMs: 4000 },
    ]);
    for (const w of out.slice(0, 4))
      expect(w.endMs - w.startMs).toBeGreaterThanOrEqual(90);
    expect(out[3].endMs).toBeLessThanOrEqual(3000);
    expect(out[4]).toEqual(words[4]);
    expect(captionOptionsForWords({ font: 'montserrat' }, out).font).toBe(
      'noto',
    );
    expect(
      captionOptionsForWords({ font: 'montserrat' }, [{ text: 'Hello' }]).font,
    ).toBe('montserrat');
  });
});

describe('titleCardOverlays', () => {
  const times = { l1: { startMs: 0, endMs: 1800 }, l3: { startMs: 5000, endMs: 9000 }, l4: { startMs: 6000, endMs: 7000 } };
  it('puts each card at the top from the start of its line, never into the next card', () => {
    const out = titleCardOverlays(
      [
        { lineId: 'l3', title: 'Confuse?' },
        { lineId: 'l1', title: 'FACTORY?', kicker: 'Kal subah' },
        { lineId: 'gone', title: 'no line' },
      ],
      times,
      20000,
    );
    expect(out.map((o) => [o.kind, o.atMs, o.durMs, o.props.title, o.props.subtitle, o.props.position])).toEqual([
      ['lower_third', 0, 2800, 'FACTORY?', 'Kal subah', 'top'],
      ['lower_third', 5000, 2800, 'Confuse?', undefined, 'top'],
    ]);
  });
  it('shows none when lower thirds are off, and skips cards with no room', () => {
    expect(titleCardOverlays([{ lineId: 'l1', title: 'X' }], times, 20000, { lowerThirds: false })).toEqual([]);
    expect(titleCardOverlays([{ lineId: 'l3', title: 'A' }, { lineId: 'l4', title: 'B' }], times, 6500).map((o) => o.atMs)).toEqual([]);
  });
});

describe('stickyNoteOverlays', () => {
  it('pops the notes of a line in one by one and keeps them a little past the line', () => {
    const out = stickyNoteOverlays(
      [
        { lineId: 'l2', text: 'Production hogi?', color: 'yellow' },
        { lineId: 'l2', text: 'Payment aayegi?', tag: 'Accounts', color: 'green' },
        { lineId: 'nope', text: 'x', color: 'pink' },
      ],
      { l2: { startMs: 2000, endMs: 5000 } },
      20000,
    );
    expect(out.map((o) => [o.kind, o.atMs, o.durMs, o.props.style, o.props.slot, o.props.slots, o.props.tag])).toEqual([
      ['text', 2000, 3800, 'note', 0, 2, undefined],
      ['text', 2700, 3100, 'note', 1, 2, 'Accounts'],
    ]);
  });
});
