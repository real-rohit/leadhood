import {
  STUDIO_DEFAULT_SETTINGS,
  type StudioBrollSlot,
  type StudioScriptLine,
  type StudioTimelineMeta,
  type StudioVideoModel,
  type TimelineV1,
} from './studio.types';
import {
  BROLL_MAX_AI_IMAGES,
  BROLL_MAX_PROMPT_CHARS,
  applyAssetToTimeline,
  buildAiVideoPrompt,
  buildImagePrompt,
  capAiSlots,
  clipCostUsd,
  clipSecondsForSlot,
  costConfirmed,
  estimateCosts,
  estimatePlan,
  matchProductMedia,
  pickKindForSlot,
  planBroll,
  resolveBrollSettings,
  timelineKindOf,
  wantsPeople,
  type BrollMediaItem,
  type BrollPricing,
  type BrollProduct,
  type StudioBrollSettings,
  steppedDownWhileAiClipsOff,
} from './studio-broll-plan.util';

const settings = (
  patch: Partial<StudioBrollSettings> = {},
): StudioBrollSettings => ({ ...STUDIO_DEFAULT_SETTINGS.broll, ...patch });

const model: StudioVideoModel = {
  id: 'veo-3.1-fast-generate-preview',
  label: 'Veo 3.1 Fast',
  family: 'veo',
  usdPerSecond: 0.15,
  minSeconds: 4,
  maxSeconds: 8,
  aspects: ['9:16', '16:9'],
  imageToVideo: true,
  textToVideo: true,
};

const pricing = (patch: Partial<BrollPricing> = {}): BrollPricing => ({
  provider: 'veo',
  model,
  providerAvailable: true,
  imageUsd: 0.04,
  ...patch,
});

const slot = (patch: Partial<StudioBrollSlot> = {}): StudioBrollSlot => ({
  id: 's1',
  lineId: 'l1',
  kind: 'product_photo',
  description: 'Close view of the polished slab',
  productId: 'p1',
  startPct: 0,
  endPct: 1,
  ...patch,
});

const line = (id: string, estSeconds = 5): StudioScriptLine => ({
  id,
  text: 'A line',
  estSeconds,
});

const image = (url: string, patch: Partial<BrollMediaItem> = {}) =>
  ({ url, mediaType: 'image', kind: 'product', ...patch }) as BrollMediaItem;
const video = (url: string, patch: Partial<BrollMediaItem> = {}) =>
  ({ url, mediaType: 'video', kind: 'product', ...patch }) as BrollMediaItem;

const product = (media: BrollMediaItem[], id = 'p1'): BrollProduct => ({
  id,
  name: 'Statuario White',
  category: 'Italian Marble',
  media,
});

describe('resolveBrollSettings', () => {
  it('gives the defaults when nothing is saved', () => {
    expect(resolveBrollSettings(null, undefined)).toEqual(
      STUDIO_DEFAULT_SETTINGS.broll,
    );
  });

  it('lays the org settings and then the project overrides on the defaults', () => {
    const out = resolveBrollSettings(
      { broll: { aiVideo: true, maxAiVideoClips: 3, videoProvider: 'fal' } },
      { broll: { maxAiVideoClips: 1, videoModel: ' kling-2 ' } },
    );
    expect(out.aiVideo).toBe(true);
    expect(out.videoProvider).toBe('fal');
    expect(out.maxAiVideoClips).toBe(1);
    expect(out.videoModel).toBe('kling-2');
    expect(out.productMedia).toBe(true);
  });

  it('ignores bad values and keeps numbers inside their range', () => {
    const out = resolveBrollSettings({
      broll: {
        aiVideo: 'yes',
        videoProvider: 'sora',
        maxAiVideoClips: 99,
        maxAiVideoUsdPerVideo: -4,
        defaultTransition: 'spin',
        unknownKey: true,
      },
    });
    expect(out.aiVideo).toBe(false);
    // No valid saved pick: the Smart Mix quality tier.
    expect(out.videoProvider).toBe('tier');
    expect(out.maxAiVideoClips).toBe(6);
    expect(out.maxAiVideoUsdPerVideo).toBe(0);
    expect(out.defaultTransition).toBe('fade');
    expect(out).not.toHaveProperty('unknownKey');
  });

  it('keeps AI clips off for a faceless video unless faceless AI clips are on', () => {
    const org = { broll: { aiVideo: true } };
    expect(resolveBrollSettings(org, {}, 'faceless').aiVideo).toBe(false);
    expect(
      resolveBrollSettings(
        { ...org, faceless: { aiVideo: true } },
        {},
        'faceless',
      ).aiVideo,
    ).toBe(true);
    // The project itself can still turn them on.
    expect(
      resolveBrollSettings(org, { broll: { aiVideo: true } }, 'faceless')
        .aiVideo,
    ).toBe(true);
    expect(resolveBrollSettings(org, {}, 'on_camera').aiVideo).toBe(true);
  });
});

describe('pickKindForSlot', () => {
  const ctx = (patch: Partial<Parameters<typeof pickKindForSlot>[1]> = {}) => ({
    settings: settings({ aiVideo: true }),
    hasPhoto: true,
    hasVideo: true,
    aiVideoReady: true,
    ...patch,
  });

  it('keeps what the script asked for when it is possible', () => {
    for (const kind of [
      'product_photo',
      'product_video',
      'showcase',
      'ai_image',
      'ai_video',
      'none',
    ] as const) {
      expect(pickKindForSlot(slot({ kind }), ctx())).toBe(kind);
    }
  });

  it('steps an AI clip down when AI clips are off or the provider is not ready', () => {
    expect(
      pickKindForSlot(
        slot({ kind: 'ai_video' }),
        ctx({ settings: settings({ aiVideo: false }) }),
      ),
    ).toBe('ai_image');
    expect(
      pickKindForSlot(slot({ kind: 'ai_video' }), ctx({ aiVideoReady: false })),
    ).toBe('ai_image');
    expect(
      pickKindForSlot(
        slot({ kind: 'ai_video' }),
        ctx({ settings: settings({ aiVideo: false, aiImages: false }) }),
      ),
    ).toBe('product_photo');
  });

  it('uses the other product media when the wanted kind is missing', () => {
    expect(
      pickKindForSlot(
        slot({ kind: 'product_video' }),
        ctx({ hasVideo: false }),
      ),
    ).toBe('showcase');
    expect(
      pickKindForSlot(
        slot({ kind: 'product_video' }),
        ctx({ hasVideo: false, settings: settings({ showcase: false }) }),
      ),
    ).toBe('product_photo');
    expect(
      pickKindForSlot(
        slot({ kind: 'product_photo' }),
        ctx({ hasPhoto: false }),
      ),
    ).toBe('product_video');
  });

  it('respects the product media and showcase switches', () => {
    expect(
      pickKindForSlot(
        slot({ kind: 'product_photo' }),
        ctx({ settings: settings({ productMedia: false }) }),
      ),
    ).toBe('showcase');
    expect(
      pickKindForSlot(
        slot({ kind: 'showcase' }),
        ctx({ settings: settings({ showcase: false, productMedia: false }) }),
      ),
    ).toBe('ai_image');
  });

  it('gives nothing when every source is off or empty', () => {
    expect(
      pickKindForSlot(
        slot({ kind: 'product_photo', description: '' }),
        ctx({
          hasPhoto: false,
          hasVideo: false,
          settings: settings({ aiImages: true }),
        }),
      ),
    ).toBe('none');
    expect(
      pickKindForSlot(
        slot({ kind: 'ai_image' }),
        ctx({
          settings: settings({
            aiImages: false,
            productMedia: false,
            showcase: false,
          }),
        }),
      ),
    ).toBe('none');
  });

  it('turns a stock slot into the closest thing the org has', () => {
    expect(pickKindForSlot(slot({ kind: 'stock' }), ctx())).toBe(
      'product_photo',
    );
    expect(
      pickKindForSlot(
        slot({ kind: 'stock' }),
        ctx({ hasPhoto: false, hasVideo: false }),
      ),
    ).toBe('ai_image');
  });
});

describe('matchProductMedia', () => {
  it('returns null without media of the wanted type', () => {
    expect(matchProductMedia(slot(), [], [])).toBeNull();
    expect(matchProductMedia(slot(), null)).toBeNull();
    expect(matchProductMedia(slot(), [image('a.jpg')], [], 'video')).toBeNull();
  });

  it('prefers media that was not shown yet', () => {
    const media = [image('a.jpg', { isCover: true }), image('b.jpg')];
    expect(matchProductMedia(slot(), media, [])?.url).toBe('a.jpg');
    expect(matchProductMedia(slot(), media, ['a.jpg'])?.url).toBe('b.jpg');
    expect(matchProductMedia(slot(), media, new Set(['a.jpg']))?.url).toBe(
      'b.jpg',
    );
  });

  it('matches the slot words against tags, caption and photo type', () => {
    const media = [
      image('cover.jpg', { isCover: true }),
      image('kitchen.jpg', { tags: ['kitchen', 'countertop'] }),
      image('floor.jpg', { kind: 'application', caption: 'Living room floor' }),
    ];
    expect(
      matchProductMedia(
        slot({ description: 'A kitchen countertop in this marble' }),
        media,
      )?.url,
    ).toBe('kitchen.jpg');
    expect(
      matchProductMedia(slot({ description: 'Wide floor shot' }), media)?.url,
    ).toBe('floor.jpg');
  });

  it('prefers real photos to AI-made ones', () => {
    const media = [image('ai.jpg', { aiGenerated: true }), image('real.jpg')];
    expect(matchProductMedia(slot({ description: '' }), media)?.url).toBe(
      'real.jpg',
    );
  });

  it('takes the least recently shown item again when all were shown', () => {
    const media = [image('a.jpg'), image('b.jpg')];
    expect(matchProductMedia(slot(), media, ['b.jpg', 'a.jpg'])?.url).toBe(
      'b.jpg',
    );
  });

  it('filters by type', () => {
    const media = [image('a.jpg'), video('v.mp4')];
    expect(matchProductMedia(slot(), media, [], 'video')?.url).toBe('v.mp4');
    expect(matchProductMedia(slot(), media, [], 'image')?.url).toBe('a.jpg');
  });
});

describe('prompts', () => {
  const base = {
    description: 'Slow reveal of a kitchen island',
    productName: 'Statuario White',
    category: 'Italian Marble',
    aspect: '9:16' as const,
    seed: 's1',
  };

  it('builds a photoreal, product-faithful clip prompt with one camera move', () => {
    const p = buildAiVideoPrompt({ ...base, seconds: 6, hasReference: true });
    expect(p).toContain('6-second');
    expect(p).toContain('Slow reveal of a kitchen island.');
    expect(p).toContain('Statuario White (Italian Marble)');
    expect(p).toMatch(/Photorealistic/);
    expect(p).toMatch(/faithful to the reference photo/);
    expect(p).toMatch(/showroom/);
    expect(p).toMatch(/Camera: one /);
    expect(p).toMatch(/No text/);
    expect(p).toMatch(/No people/);
    expect(p).toContain('vertical 9:16');
    expect(p.length).toBeLessThanOrEqual(BROLL_MAX_PROMPT_CHARS);
  });

  it('is the same for the same slot and differs in framing by aspect', () => {
    expect(buildAiVideoPrompt(base)).toBe(buildAiVideoPrompt(base));
    expect(buildAiVideoPrompt({ ...base, aspect: '16:9' })).toContain(
      'wide 16:9',
    );
    expect(buildImagePrompt({ ...base, aspect: '1:1' })).toContain(
      'square 1:1',
    );
  });

  it('allows people only when the slot asks for them', () => {
    expect(wantsPeople('A couple choosing slabs')).toBe(true);
    expect(wantsPeople('Polished slab close-up')).toBe(false);
    const p = buildAiVideoPrompt({
      ...base,
      description: 'A mason laying the tiles',
    });
    expect(p).not.toMatch(/No people/);
    expect(p).toMatch(/People appear only as described/);
  });

  it('does not repeat a product name the description already has', () => {
    const p = buildImagePrompt({
      ...base,
      description: 'Statuario White slab under warm light',
    });
    expect(p.match(/Statuario White/g)).toHaveLength(1);
  });

  it('still makes a usable prompt with nothing but an aspect', () => {
    const p = buildImagePrompt({ aspect: '9:16' });
    // No product: neutral wording, never a stone company's (every business uses the Studio).
    expect(p).not.toMatch(/stone/i);
    expect(p).toMatch(/business's social video/);
    expect(p).toMatch(/No text/);
    expect(p).toMatch(/still photograph/);
  });

  it('cuts very long descriptions', () => {
    const p = buildAiVideoPrompt({ ...base, description: 'x'.repeat(5000) });
    expect(p.length).toBeLessThanOrEqual(BROLL_MAX_PROMPT_CHARS);
  });
});

describe('clipSecondsForSlot', () => {
  it('follows the slot length inside the model range', () => {
    expect(clipSecondsForSlot(slot(), line('l1', 5), model)).toBe(5);
    expect(clipSecondsForSlot(slot(), line('l1', 2), model)).toBe(4);
    expect(clipSecondsForSlot(slot(), line('l1', 30), model)).toBe(8);
    expect(
      clipSecondsForSlot(
        slot({ startPct: 0.5, endPct: 1 }),
        line('l1', 12),
        model,
      ),
    ).toBe(6);
  });

  it('snaps to the lengths a provider accepts', () => {
    expect(clipSecondsForSlot(slot(), line('l1', 5), model, [4, 6, 8])).toBe(4);
    expect(clipSecondsForSlot(slot(), line('l1', 7), model, [4, 6, 8])).toBe(6);
    expect(clipSecondsForSlot(slot(), line('l1', 7.5), model, [4, 6, 8])).toBe(
      8,
    );
  });

  it('has safe defaults without a line or a model', () => {
    expect(clipSecondsForSlot(slot(), null, null)).toBe(6);
  });
});

describe('capAiSlots', () => {
  const c = (id: string, estimatedCostUsd: number) => ({
    id,
    estimatedCostUsd,
  });

  it('keeps clips in order up to the count limit', () => {
    const out = capAiSlots([c('a', 0.6), c('b', 0.6), c('c', 0.6)], {
      maxClips: 2,
      maxUsd: 10,
    });
    expect(out.kept.map((k) => k.id)).toEqual(['a', 'b']);
    expect(out.dropped.map((k) => k.id)).toEqual(['c']);
    expect(out.usd).toBe(1.2);
  });

  it('keeps clips inside the dollar limit and lets a cheaper later clip in', () => {
    const out = capAiSlots([c('a', 0.9), c('b', 1.2), c('c', 0.6)], {
      maxClips: 5,
      maxUsd: 1.5,
    });
    expect(out.kept.map((k) => k.id)).toEqual(['a', 'c']);
    expect(out.dropped.map((k) => k.id)).toEqual(['b']);
  });

  it('allows a total that is exactly the limit', () => {
    const out = capAiSlots([c('a', 0.9), c('b', 0.6)], {
      maxClips: 2,
      maxUsd: 1.5,
    });
    expect(out.kept).toHaveLength(2);
  });

  it('counts clips the video already has', () => {
    const out = capAiSlots([c('a', 0.6), c('b', 0.6)], {
      maxClips: 2,
      maxUsd: 1.5,
      usedClips: 1,
      usedUsd: 0.9,
    });
    expect(out.kept.map((k) => k.id)).toEqual(['a']);
  });

  it('keeps nothing with a limit of zero', () => {
    expect(
      capAiSlots([c('a', 0.1)], { maxClips: 0, maxUsd: 5 }).kept,
    ).toHaveLength(0);
    expect(
      capAiSlots([c('a', 0.1)], { maxClips: 2, maxUsd: 0 }).kept,
    ).toHaveLength(0);
  });
});

describe('clipCostUsd', () => {
  it('multiplies seconds by the price per second', () => {
    expect(clipCostUsd(pricing(), 6)).toBe(0.9);
  });

  it("uses the provider's own price when given", () => {
    expect(clipCostUsd(pricing({ clipUsd: () => 1.23456 }), 6)).toBe(1.2346);
  });

  it('is zero without a model', () => {
    expect(clipCostUsd(pricing({ model: null }), 6)).toBe(0);
  });
});

describe('estimateCosts', () => {
  const base = {
    provider: 'veo' as const,
    model: model.id,
    aiVideoClipUsd: [0.9, 0.6],
    aiImages: 2,
    imageUsd: 0.04,
    capUsd: 1.5,
  };

  it('adds clips and pictures', () => {
    const e = estimateCosts(base);
    expect(e).toMatchObject({
      provider: 'veo',
      model: model.id,
      aiVideoUsd: 1.5,
      imageUsd: 0.08,
      totalUsd: 1.58,
      aiVideoClips: 2,
      aiImages: 2,
      capUsd: 1.5,
      withinCap: true,
    });
    expect(e.notes.join(' ')).toMatch(/estimates/);
  });

  it('flags a video whose AI clips go past the per-video limit', () => {
    expect(estimateCosts({ ...base, capUsd: 1 }).withinCap).toBe(false);
    expect(estimateCosts({ ...base, spentAiVideoUsd: 0.5 }).withinCap).toBe(
      false,
    );
  });

  it('is free in a dry run and says so', () => {
    const e = estimateCosts({ ...base, dryRun: true });
    expect(e.totalUsd).toBe(0);
    expect(e.aiVideoClips).toBe(2);
    expect(e.withinCap).toBe(true);
    expect(e.notes[0]).toMatch(/Test mode/);
  });

  it('has no price note when nothing is paid for, and no repeated notes', () => {
    const e = estimateCosts({
      ...base,
      aiVideoClipUsd: [],
      aiImages: 0,
      notes: ['One', 'One'],
    });
    expect(e.totalUsd).toBe(0);
    expect(e.notes).toEqual(['One']);
  });
});

describe('planBroll', () => {
  const lines = [line('l1', 4), line('l2', 6), line('l3', 6), line('l4', 5)];
  const products = [
    product([
      image('a.jpg', { isCover: true }),
      image('b.jpg'),
      video('v.mp4'),
    ]),
  ];
  const plan = (
    slots: StudioBrollSlot[],
    patch: Partial<Parameters<typeof planBroll>[0]> = {},
  ) =>
    planBroll({
      slots,
      lines,
      products,
      settings: settings(),
      aspect: '9:16',
      pricing: pricing(),
      ...patch,
    });

  it('picks a different product photo for each slot', () => {
    const { items } = plan([
      slot({ id: 's1', lineId: 'l1' }),
      slot({ id: 's2', lineId: 'l2' }),
      slot({ id: 's3', lineId: 'l3', kind: 'product_video' }),
    ]);
    expect(items.map((i) => [i.kind, i.mediaUrl])).toEqual([
      ['product_photo', 'a.jpg'],
      ['product_photo', 'b.jpg'],
      ['product_video', 'v.mp4'],
    ]);
    expect(items.every((i) => i.estimatedCostUsd === 0)).toBe(true);
    expect(items.every((i) => i.note === null)).toBe(true);
  });

  it('plans slots in script order whatever order they come in', () => {
    const { items } = plan([
      slot({ id: 's2', lineId: 'l3' }),
      slot({ id: 's1', lineId: 'l1' }),
    ]);
    expect(items.map((i) => i.slotId)).toEqual(['s1', 's2']);
  });

  it('downgrades AI clips while AI clips are off and says why', () => {
    const { items } = plan([
      slot({ id: 's1', kind: 'ai_video', description: 'Quarry at sunrise' }),
    ]);
    expect(items[0].kind).toBe('ai_image');
    expect(items[0].wantedKind).toBe('ai_video');
    expect(items[0].note).toMatch(/AI clips are off/);
    expect(items[0].prompt).toMatch(/Quarry at sunrise/);
    expect(items[0].estimatedCostUsd).toBe(0.04);
    // The product photo goes along as the reference but is not marked as shown.
    expect(items[0].mediaUrl).toBe('a.jpg');
  });

  it('keeps AI clips inside the count and dollar limits', () => {
    const slots = [
      slot({ id: 's1', lineId: 'l1', kind: 'ai_video' }),
      slot({ id: 's2', lineId: 'l2', kind: 'ai_video' }),
      slot({ id: 's3', lineId: 'l3', kind: 'ai_video' }),
    ];
    const out = plan(slots, {
      settings: settings({
        aiVideo: true,
        maxAiVideoClips: 2,
        maxAiVideoUsdPerVideo: 1.5,
      }),
    });
    // l1: 4 s = $0.60; l2: 6 s = $0.90 (total $1.50); l3 would be a third clip.
    expect(out.items.map((i) => i.kind)).toEqual([
      'ai_video',
      'ai_video',
      'ai_image',
    ]);
    expect(out.items[0]).toMatchObject({ seconds: 4, estimatedCostUsd: 0.6 });
    expect(out.items[1]).toMatchObject({ seconds: 6, estimatedCostUsd: 0.9 });
    expect(out.items[2].note).toMatch(/AI clip limit/);
    expect(out.notes.join(' ')).toMatch(/1 AI clip left out/);
    expect(out.items[0].prompt).toMatch(/4-second/);
  });

  it('downgrades AI clips when the provider is not connected', () => {
    const out = plan([slot({ kind: 'ai_video' })], {
      settings: settings({ aiVideo: true }),
      pricing: pricing({ providerAvailable: false }),
    });
    expect(out.items[0].kind).toBe('ai_image');
    expect(out.notes.join(' ')).toMatch(/not connected/);
  });

  it('downgrades AI clips when the model is unknown', () => {
    const out = plan([slot({ kind: 'ai_video' })], {
      settings: settings({ aiVideo: true }),
      pricing: pricing({ model: null }),
    });
    expect(out.items[0].kind).toBe('ai_image');
    expect(out.notes.join(' ')).toMatch(/model is not available/);
  });

  it('counts existing clips toward the limits and skips their slots', () => {
    const out = plan(
      [
        slot({ id: 's1', lineId: 'l1', kind: 'ai_video' }),
        slot({ id: 's2', lineId: 'l2', kind: 'ai_video' }),
        slot({ id: 's3', lineId: 'l3' }),
      ],
      {
        settings: settings({ aiVideo: true, maxAiVideoClips: 1 }),
        existing: [
          { slotId: 's1', kind: 'ai_video', costUsd: 0.6 },
          { slotId: 's9', kind: 'product_photo', mediaUrl: 'a.jpg' },
        ],
      },
    );
    expect(out.items.map((i) => i.slotId)).toEqual(['s2', 's3']);
    expect(out.items[0].kind).toBe('ai_image');
    // a.jpg is already on screen in another slot.
    expect(out.items[1].mediaUrl).toBe('b.jpg');
  });

  it('counts money already spent on replaced AI clips', () => {
    const out = plan([slot({ id: 's1', lineId: 'l1', kind: 'ai_video' })], {
      settings: settings({ aiVideo: true, maxAiVideoUsdPerVideo: 1.5 }),
      spentAiVideoUsd: 1.2,
    });
    expect(out.items[0].kind).toBe('ai_image');
  });

  it('uses the only product for a slot without a product', () => {
    const { items } = plan([slot({ productId: null })]);
    expect(items[0]).toMatchObject({
      kind: 'product_photo',
      productId: 'p1',
      mediaUrl: 'a.jpg',
    });
  });

  it('gives a showcase its product photo and a length', () => {
    const { items } = plan([slot({ kind: 'showcase' })]);
    expect(items[0]).toMatchObject({
      kind: 'showcase',
      mediaUrl: 'a.jpg',
      seconds: 4,
    });
  });

  it('leaves a slot empty when nothing can fill it', () => {
    const { items } = plan([slot({ description: '' })], {
      products: [product([])],
      settings: settings({ aiImages: false }),
    });
    expect(items[0].kind).toBe('none');
    expect(items[0].note).toMatch(/No B-roll here/);
  });

  it('limits the number of AI pictures', () => {
    const many = Array.from({ length: BROLL_MAX_AI_IMAGES + 2 }, (_, i) =>
      slot({
        id: `s${i + 1}`,
        lineId: `m${i + 1}`,
        kind: 'ai_image',
        productId: null,
      }),
    );
    const { items } = plan(many, {
      lines: many.map((s) => line(s.lineId)),
      products: [],
    });
    expect(items.filter((i) => i.kind === 'ai_image')).toHaveLength(
      BROLL_MAX_AI_IMAGES,
    );
    expect(items.filter((i) => i.kind === 'none')).toHaveLength(2);
  });

  it('feeds the cost estimate', () => {
    const s = settings({ aiVideo: true });
    const out = plan(
      [
        slot({ id: 's1', lineId: 'l1', kind: 'ai_video' }),
        slot({ id: 's2', lineId: 'l2', kind: 'ai_image' }),
        slot({ id: 's3', lineId: 'l3' }),
      ],
      { settings: s },
    );
    const e = estimatePlan(out.items, {
      settings: s,
      pricing: pricing(),
      notes: out.notes,
    });
    expect(e).toMatchObject({
      aiVideoClips: 1,
      aiImages: 1,
      aiVideoUsd: 0.6,
      imageUsd: 0.04,
      totalUsd: 0.64,
      capUsd: 1.5,
      withinCap: true,
      provider: 'tier',
      model: model.id,
    });
  });
});

describe('costConfirmed', () => {
  it('needs no confirm for a free job', () => {
    expect(costConfirmed(undefined, 0)).toBe(true);
  });

  it('needs a confirmed amount that covers the estimate', () => {
    expect(costConfirmed(undefined, 0.9)).toBe(false);
    expect(costConfirmed(0.5, 0.9)).toBe(false);
    expect(costConfirmed('0.9', 0.9)).toBe(false);
    expect(costConfirmed(0.9, 0.9)).toBe(true);
    expect(costConfirmed(0.9, 0.9004)).toBe(true);
    expect(costConfirmed(2, 0.9)).toBe(true);
  });
});

describe('applyAssetToTimeline', () => {
  const timeline = (): TimelineV1 => ({
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'natural', intensity: 0.6 },
    audio: { denoise: true, targetLufs: -14 },
    aroll: [],
    broll: [
      {
        id: 'b_s1',
        kind: 'product_photo',
        mediaKey: 'products/o/a.jpg',
        atMs: 2000,
        durMs: 4000,
        layout: 'full',
        motion: 'kenburns_out',
        transition: 'fade',
      },
      {
        id: 'b_s2',
        kind: 'ai_video',
        mediaKey: 'studio/o/p/old.mp4',
        atMs: 8000,
        durMs: 5000,
        layout: 'pip',
        motion: 'none',
        transition: 'cut',
        prompt: 'Old prompt',
      },
    ],
    overlays: [],
  });
  const meta = (): StudioTimelineMeta => ({
    brollAssets: {
      b_s1: { assetId: 'a1', slotId: 's1' },
      b_s2: { assetId: 'a2', slotId: 's2' },
    },
  });

  it('maps a showcase to a product video on the timeline', () => {
    expect(timelineKindOf('showcase')).toBe('product_video');
    expect(timelineKindOf('ai_image')).toBe('ai_image');
  });

  it('returns null without a timeline or without an entry for the slot', () => {
    const change = {
      slotId: 's9',
      assetId: 'x',
      kind: 'ai_image' as const,
      mediaKey: 'studio/o/p/x.png',
    };
    expect(applyAssetToTimeline(null, meta(), change)).toBeNull();
    expect(applyAssetToTimeline(timeline(), meta(), change)).toBeNull();
  });

  it('puts a new clip on the slot and keeps timing and layout', () => {
    const before = timeline();
    const out = applyAssetToTimeline(before, meta(), {
      slotId: 's2',
      assetId: 'a9',
      kind: 'ai_video',
      mediaKey: 'studio/o/p/new.mp4',
      durationMs: 4000,
      prompt: 'New prompt',
    });
    expect(out).not.toBeNull();
    const entry = out!.timeline.broll[1];
    expect(entry).toMatchObject({
      id: 'b_s2',
      kind: 'ai_video',
      mediaKey: 'studio/o/p/new.mp4',
      atMs: 8000,
      durMs: 4000,
      layout: 'pip',
      transition: 'cut',
      motion: 'none',
      prompt: 'New prompt',
    });
    expect(out!.meta.brollAssets.b_s2).toEqual({ assetId: 'a9', slotId: 's2' });
    expect(out!.timeline.broll[0]).toEqual(before.broll[0]);
    // The input is not changed.
    expect(before.broll[1].mediaKey).toBe('studio/o/p/old.mp4');
  });

  it('gives a still a slow zoom and drops an AI prompt for product media', () => {
    const out = applyAssetToTimeline(timeline(), meta(), {
      slotId: 's2',
      assetId: 'a9',
      kind: 'product_photo',
      mediaKey: 'products/o/b.jpg',
      durationMs: 1000,
    });
    const entry = out!.timeline.broll[1];
    expect(entry.motion).toBe('kenburns_in');
    expect(entry.durMs).toBe(5000);
    expect(entry).not.toHaveProperty('prompt');
  });

  it('keeps the zoom direction a still already had', () => {
    const out = applyAssetToTimeline(timeline(), meta(), {
      slotId: 's1',
      assetId: 'a9',
      kind: 'ai_image',
      mediaKey: 'studio/o/p/x.png',
      prompt: 'A quarry',
    });
    expect(out!.timeline.broll[0]).toMatchObject({
      motion: 'kenburns_out',
      kind: 'ai_image',
      prompt: 'A quarry',
    });
  });

  it('turns a showcase into a product video entry without motion', () => {
    const out = applyAssetToTimeline(timeline(), meta(), {
      slotId: 's1',
      assetId: 'a9',
      kind: 'showcase',
      mediaKey: 'studio/o/p/showcase.mp4',
      durationMs: 5000,
    });
    expect(out!.timeline.broll[0]).toMatchObject({
      kind: 'product_video',
      motion: 'none',
      durMs: 4000,
    });
  });

  it("removes the slot's B-roll for kind none", () => {
    const out = applyAssetToTimeline(timeline(), meta(), {
      slotId: 's1',
      assetId: null,
      kind: 'none',
      mediaKey: null,
    });
    expect(out!.timeline.broll.map((b) => b.id)).toEqual(['b_s2']);
    expect(out!.meta.brollAssets).not.toHaveProperty('b_s1');
  });

  it('finds the entry by its built id when the link table is empty', () => {
    const out = applyAssetToTimeline(
      timeline(),
      { brollAssets: {} },
      {
        slotId: 's1',
        assetId: 'a9',
        kind: 'product_photo',
        mediaKey: 'products/o/c.jpg',
      },
    );
    expect(out!.timeline.broll[0].mediaKey).toBe('products/o/c.jpg');
    expect(out!.meta.brollAssets.b_s1).toEqual({ assetId: 'a9', slotId: 's1' });
  });
});

describe('steppedDownWhileAiClipsOff', () => {
  const picture = (meta: Record<string, unknown>) => ({ kind: 'ai_image', meta: { wantedKind: 'ai_video', ...meta } });

  it('plans an AI clip slot again once AI clips are on (e.g. High quality picked after the first edit)', () => {
    expect(steppedDownWhileAiClipsOff(picture({ aiVideoOn: false }), true)).toBe(true);
    // Rows saved before aiVideoOn existed: the note says why.
    expect(
      steppedDownWhileAiClipsOff(picture({ note: 'Uses an AI picture instead of an AI clip (AI clips are off).' }), true),
    ).toBe(true);
  });

  it('keeps the clip while AI clips stay off, or when the stand-in had another reason', () => {
    expect(steppedDownWhileAiClipsOff(picture({ aiVideoOn: false }), false)).toBe(false);
    expect(steppedDownWhileAiClipsOff(picture({ aiVideoOn: true }), true)).toBe(false);
    expect(steppedDownWhileAiClipsOff(picture({ note: 'Uses an AI picture instead of an AI clip (AI clip limit for one video).' }), true)).toBe(false);
  });

  it('never replaces a real AI clip, a person pick or an own file', () => {
    expect(steppedDownWhileAiClipsOff({ kind: 'ai_video', meta: { wantedKind: 'ai_video', aiVideoOn: false } }, true)).toBe(false);
    expect(steppedDownWhileAiClipsOff(picture({ aiVideoOn: false, pinned: true }), true)).toBe(false);
    expect(steppedDownWhileAiClipsOff(picture({ aiVideoOn: false, own: true }), true)).toBe(false);
    expect(steppedDownWhileAiClipsOff({ kind: 'ai_image', meta: { wantedKind: 'ai_image', aiVideoOn: false } }, true)).toBe(false);
  });
});
