import {
  FACELESS_SLOT_PREFIX,
  addTtsCost,
  estimateCosts,
  facelessSlots,
  planBroll,
  resolveBrollSettings,
  type BrollProduct,
} from './studio-broll-plan.util';
import { resolveSettings, validateSettingsPatch } from './studio-settings.util';
import {
  buildTimelineV1,
  lineOutputTimesMs,
  TIMELINE_MAX_BROLL_COVERAGE,
  validateTimelineV1,
  type BuildTimelineV1Input,
} from './studio-timeline.util';
import { buildArollCuts } from './studio-cut.util';
import { STUDIO_DEFAULT_SETTINGS, type StudioScriptLine } from './studio.types';
import { syntheticTakePlan } from './tts/tts.util';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

const LINES: StudioScriptLine[] = [
  {
    id: 'l1',
    text: 'New Italian marble is here.',
    role: 'hook',
    estSeconds: 2,
  },
  {
    id: 'l2',
    text: 'Statuario with soft grey veins.',
    role: 'body',
    estSeconds: 3,
  },
  {
    id: 'l3',
    text: 'Perfect for living room floors.',
    role: 'body',
    estSeconds: 3,
  },
  { id: 'l4', text: 'Visit our showroom today.', role: 'cta', estSeconds: 2 },
];

const product = (id: string, photos: number): BrollProduct => ({
  id,
  name: `Marble ${id.slice(0, 2)}`,
  media: Array.from({ length: photos }, (_, i) => ({
    url: `products/o1/${id}/photo-${i}.jpg`,
    mediaType: 'image' as const,
    kind: 'product',
  })),
});

describe('facelessSlots', () => {
  const settings = { productMedia: true, aiImages: true };

  it('gives every line a slot, products in turn, and keeps the script slots', () => {
    const slots = facelessSlots({
      lines: LINES,
      slots: [
        { id: 's1', lineId: 'l2', kind: 'ai_image', description: 'veins' },
      ],
      productIds: [P1, P2],
      settings,
    });
    expect(slots.map((s) => s.lineId).sort()).toEqual(['l1', 'l2', 'l3', 'l4']);
    expect(slots.find((s) => s.lineId === 'l2')?.id).toBe('s1');
    const added = slots.filter((s) => s.id.startsWith(FACELESS_SLOT_PREFIX));
    expect(added.map((s) => [s.id, s.kind, s.productId])).toEqual([
      ['f_l1', 'product_photo', P1],
      ['f_l3', 'product_photo', P2],
      ['f_l4', 'product_photo', P1],
    ]);
    expect(added[0]).toMatchObject({ startPct: 0, endPct: 1 });
  });

  it('replaces a "none" slot (there is no presenter to show)', () => {
    const slots = facelessSlots({
      lines: LINES.slice(0, 1),
      slots: [{ id: 's1', lineId: 'l1', kind: 'none', description: '' }],
      productIds: [P1],
      settings,
    });
    expect(slots).toEqual([
      expect.objectContaining({ id: 'f_l1', kind: 'product_photo' }),
    ]);
  });

  it('uses AI pictures of the line without products, and nothing when they are off', () => {
    const ai = facelessSlots({
      lines: LINES.slice(0, 2),
      slots: [],
      productIds: [],
      settings,
    });
    expect(ai.map((s) => s.kind)).toEqual(['ai_image', 'ai_image']);
    expect(ai[0].description).toBe('New Italian marble is here.');
    expect(
      facelessSlots({
        lines: LINES,
        slots: [],
        productIds: [],
        settings: { productMedia: true, aiImages: false },
      }),
    ).toEqual([]);
  });

  it('is stable: a second run gives the same ids (made clips are kept)', () => {
    const a = facelessSlots({
      lines: LINES,
      slots: [],
      productIds: [P1],
      settings,
    });
    const b = facelessSlots({
      lines: LINES,
      slots: a,
      productIds: [P1],
      settings,
    });
    expect(b).toEqual(a);
  });

  it('plans product photos (a different one each line) with no AI cost', () => {
    const settingsOn = resolveBrollSettings({}, {}, 'faceless');
    expect(settingsOn.aiVideo).toBe(false);
    const slots = facelessSlots({
      lines: LINES,
      slots: [],
      productIds: [P1],
      settings: settingsOn,
    });
    const plan = planBroll({
      slots,
      lines: LINES,
      products: [product(P1, 3)],
      settings: settingsOn,
      aspect: '9:16',
      pricing: {
        provider: 'veo',
        model: null,
        providerAvailable: false,
        imageUsd: 0.04,
      },
    });
    expect(plan.items.map((i) => i.kind)).toEqual([
      'product_photo',
      'product_photo',
      'product_photo',
      'product_photo',
    ]);
    expect(new Set(plan.items.slice(0, 3).map((i) => i.mediaUrl)).size).toBe(3);
    expect(plan.items.every((i) => i.estimatedCostUsd === 0)).toBe(true);
  });

  it('keeps AI clips off for faceless unless the faceless setting allows them', () => {
    const org = { broll: { aiVideo: true }, faceless: { aiVideo: false } };
    expect(resolveBrollSettings(org, {}, 'faceless').aiVideo).toBe(false);
    expect(resolveBrollSettings(org, {}, 'on_camera').aiVideo).toBe(true);
    expect(
      resolveBrollSettings(
        { ...org, faceless: { aiVideo: true } },
        {},
        'faceless',
      ).aiVideo,
    ).toBe(true);
  });
});

describe('TTS cost in the estimate', () => {
  const base = estimateCosts({
    provider: 'veo',
    model: 'm',
    aiVideoClipUsd: [],
    aiImages: 2,
    imageUsd: 0.04,
    capUsd: 1.5,
  });

  it('starts at zero and is added to the total', () => {
    expect(base).toMatchObject({ ttsUsd: 0, ttsChars: 0, totalUsd: 0.08 });
    const out = addTtsCost(base, { usd: 0.05, chars: 500 });
    expect(out).toMatchObject({ ttsUsd: 0.05, ttsChars: 500, totalUsd: 0.13 });
  });

  it('costs nothing in a dry run', () => {
    expect(
      addTtsCost(base, { usd: 0.05, chars: 500, dryRun: true }),
    ).toMatchObject({
      ttsUsd: 0,
      ttsChars: 500,
      totalUsd: 0.08,
    });
  });
});

describe('faceless timeline', () => {
  // A 12 s narration: one synthetic take, lines touching each other.
  const words = [
    { w: 'New', start: 0.1, end: 0.4 },
    { w: 'Italian', start: 0.45, end: 0.9 },
    { w: 'marble', start: 0.95, end: 1.3 },
    { w: 'is', start: 1.35, end: 1.5 },
    { w: 'here.', start: 1.55, end: 2.2 },
    { w: 'Statuario', start: 2.8, end: 3.5 },
    { w: 'with', start: 3.55, end: 3.8 },
    { w: 'soft', start: 3.85, end: 4.2 },
    { w: 'grey', start: 4.25, end: 4.6 },
    { w: 'veins.', start: 4.65, end: 5.4 },
    { w: 'Perfect', start: 6, end: 6.5 },
    { w: 'for', start: 6.55, end: 6.8 },
    { w: 'living', start: 6.85, end: 7.3 },
    { w: 'room', start: 7.35, end: 7.7 },
    { w: 'floors.', start: 7.75, end: 8.6 },
    { w: 'Visit', start: 9.2, end: 9.6 },
    { w: 'our', start: 9.65, end: 9.9 },
    { w: 'showroom', start: 9.95, end: 10.6 },
    { w: 'today.', start: 10.65, end: 11.4 },
  ];
  const plan = syntheticTakePlan({ lines: LINES }, words, 'tts1', 12);
  const cuts = buildArollCuts(
    plan,
    { tts1: words },
    { ...STUDIO_DEFAULT_SETTINGS.autoCut, fillers: false, silences: false },
  );
  const slots = facelessSlots({
    lines: LINES,
    slots: [],
    productIds: [P1],
    settings: { productMedia: true, aiImages: true },
  });
  const input = (
    over: Partial<BuildTimelineV1Input> = {},
  ): BuildTimelineV1Input => ({
    aspect: '9:16',
    cuts,
    takeKeys: { tts1: 'studio/o1/p1/narration-1.mp4' },
    captionWords: [],
    captionStyleId: null,
    slots,
    lineTimesMs: lineOutputTimesMs(cuts),
    assets: slots.map((s, i) => ({
      id: `a${i}`,
      slotId: s.id,
      kind: 'product_photo' as const,
      mediaKey: `products/o1/${P1}/photo-${i}.jpg`,
      durationMs: null,
      status: 'ready' as const,
    })),
    settings: STUDIO_DEFAULT_SETTINGS,
    musicTrackKey: null,
    brand: {
      logoKey: null,
      headline: 'Stone Shop',
      ctaText: 'Visit',
      contactLine: '',
    },
    ctaLineIds: ['l4'],
    mode: 'faceless',
    ...over,
  });

  it('uses the whole narration as one A-roll run', () => {
    expect(plan.lines.map((l) => [l.start, l.end])).toEqual([
      [0, 2.5],
      [2.5, 5.7],
      [5.7, 8.9],
      [8.9, 12],
    ]);
    expect(cuts.reduce((sum, c) => sum + c.srcOutMs - c.srcInMs, 0)).toBe(
      12000,
    );
  });

  it('covers the whole talk with full-screen B-roll, also the hook and the CTA line', () => {
    const { timeline } = buildTimelineV1(input());
    expect(validateTimelineV1(timeline)).toEqual([]);
    expect(timeline.broll).toHaveLength(4);
    expect(timeline.broll[0].atMs).toBe(0);
    expect(timeline.broll.every((b) => b.layout === 'full')).toBe(true);
    const covered = timeline.broll.reduce((sum, b) => sum + b.durMs, 0);
    expect(covered).toBe(12000);
    // No gap between pictures.
    for (let i = 1; i < timeline.broll.length; i += 1) {
      const prev = timeline.broll[i - 1];
      expect(timeline.broll[i].atMs).toBe(prev.atMs + prev.durMs);
    }
    // The end card still follows the talking.
    expect(timeline.overlays.find((o) => o.kind === 'cta')?.atMs).toBe(12000);
  });

  it('Pure AI: AI clip scenes keep their own sound for Veo audio, music alone plays loud and un-ducked', () => {
    const clips = input({
      assets: slots.map((s, i) => ({
        id: `a${i}`,
        slotId: s.id,
        kind: 'ai_video' as const,
        mediaKey: `studio/o1/p1/clip-${i}.mp4`,
        durationMs: 4000,
        status: 'ready' as const,
      })),
    });
    const veo = buildTimelineV1({ ...clips, brollAudio: 1 }).timeline;
    expect(validateTimelineV1(veo)).toEqual([]);
    expect(veo.broll.length).toBe(4);
    expect(veo.broll.every((b) => b.kind === 'ai_video' && b.audio === 1)).toBe(
      true,
    );
    const muted = buildTimelineV1(clips).timeline;
    expect(muted.broll.some((b) => 'audio' in b)).toBe(false);
    const music = buildTimelineV1({
      ...clips,
      settings: { ...STUDIO_DEFAULT_SETTINGS, music: false },
      musicTrackKey: 'products/o1/music.mp3',
      musicOnly: true,
    }).timeline;
    expect(music.audio.music).toMatchObject({ duck: false });
    expect(music.audio.music?.volume).toBeGreaterThan(0.5);
  });

  it('keeps the on-camera rules without the faceless mode', () => {
    const { timeline } = buildTimelineV1(input({ mode: 'on_camera' }));
    const covered = timeline.broll.reduce((sum, b) => sum + b.durMs, 0);
    expect(covered).toBeLessThanOrEqual(12000 * TIMELINE_MAX_BROLL_COVERAGE);
    expect(timeline.broll[0].atMs).toBeGreaterThanOrEqual(1500);
  });
});

describe('faceless settings', () => {
  const tts = [
    {
      id: 'gemini',
      models: [{ id: 'gemini-2.5-flash-preview-tts' }, { id: 'gemini-2.5-pro-preview-tts' }],
    },
    {
      id: 'elevenlabs',
      models: [{ id: 'eleven_multilingual_v2' }, { id: 'eleven_flash_v2_5' }],
    },
  ];

  it('accepts a known TTS model and refuses an unknown one', () => {
    expect(
      validateSettingsPatch(
        { faceless: { ttsProvider: 'elevenlabs', ttsModel: 'eleven_flash_v2_5' } },
        { ttsProviders: tts },
      ).errors,
    ).toEqual([]);
    expect(
      validateSettingsPatch(
        { faceless: { ttsProvider: 'elevenlabs', ttsModel: 'tts-1' } },
        { ttsProviders: tts },
      ).errors[0],
    ).toMatch(/not a model of elevenlabs/);
    // A model alone is checked against the saved (here: Gemini) voice provider.
    expect(
      validateSettingsPatch(
        { faceless: { ttsProvider: 'gemini', ttsModel: 'gemini-2.5-pro-preview-tts' } },
        { ttsProviders: tts },
      ).errors,
    ).toEqual([]);
    expect(
      validateSettingsPatch(
        { faceless: { ttsProvider: 'mock' } },
        { ttsProviders: tts },
      ).errors[0],
    ).toMatch(/ttsProvider must be one of: gemini, elevenlabs/);
  });

  it('reads saved faceless settings with defaults and drops bad values', () => {
    const s = resolveSettings({
      faceless: {
        stockVoiceId: 'abc',
        voiceSampleMinSeconds: 'x',
        aiVideo: true,
      },
    });
    expect(s.faceless).toMatchObject({
      stockVoiceId: 'abc',
      voiceSampleMinSeconds: 60,
      aiVideo: true,
      // No saved pick: the Basic voice tier.
      ttsProvider: 'tier',
      ttsModel: 'basic',
    });
  });
});
