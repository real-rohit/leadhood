import { readFile, rm } from 'node:fs/promises';
import { silentSpeech } from './studio-narrate.service.js';
import {
  STUDIO_BUILD_PRESETS,
  applySlotTool,
  brollAudioVolume,
  buildScriptRules,
  checkStudioBuild,
  customSceneSlots,
  musicIsTheSound,
  pipelineModeOf,
  projectPipeline,
  resolveStudioBuild,
  silentNarration,
  toolKindOf,
} from './studio-build.util.js';
import { studioSlotsFor, planBroll } from './studio-broll-plan.util.js';
import type { StudioBrollSlot, StudioScriptLine } from './studio.types.js';
import { STUDIO_DEFAULT_SETTINGS } from './studio.types.js';

const lines: StudioScriptLine[] = [
  {
    id: 'l1',
    text: 'A marble floor that glows at sunset',
    role: 'hook',
    estSeconds: 3,
  },
  {
    id: 'l2',
    text: 'Cut from one block in Rajasthan',
    role: 'body',
    estSeconds: 3,
  },
  { id: 'l3', text: 'Send us a WhatsApp message', role: 'cta', estSeconds: 2 },
];

describe('resolveStudioBuild', () => {
  it('keeps the old modes as their fixed presets, whatever build JSON is saved', () => {
    expect(resolveStudioBuild('on_camera')).toEqual(
      STUDIO_BUILD_PRESETS.on_camera,
    );
    expect(
      resolveStudioBuild('faceless', {
        build: { presenter: 'camera', voice: 'music' },
      }),
    ).toEqual(STUDIO_BUILD_PRESETS.faceless);
    expect(resolveStudioBuild('avatar').voice).toBe('ai_voice');
    // An old row without a mode is on camera.
    expect(resolveStudioBuild(null)).toEqual(STUDIO_BUILD_PRESETS.on_camera);
  });

  it('reads a custom build key by key and labels the Pure AI choices', () => {
    const pure = resolveStudioBuild('custom', {
      build: { ...STUDIO_BUILD_PRESETS.pure_ai },
    });
    expect(pure.preset).toBe('pure_ai');
    const music = resolveStudioBuild('custom', {
      build: {
        presenter: 'none',
        voice: 'music',
        scenes: 'ai_video',
        sceneTool: 'flow:flow-veo-3.1-fast',
      },
    });
    expect(music).toEqual({
      preset: 'custom',
      presenter: 'none',
      voice: 'music',
      scenes: 'ai_video',
      sceneTool: 'flow:flow-veo-3.1-fast',
    });
  });

  it('falls back on bad values and makes the voice fit the presenter', () => {
    const b = resolveStudioBuild('custom', {
      build: {
        presenter: 'camera',
        voice: 'music',
        scenes: 'lasers',
        sceneTool: 'bad tool!',
      },
    });
    expect(b.presenter).toBe('camera');
    expect(b.voice).toBe('take');
    expect(b.scenes).toBe('auto');
    expect(b.sceneTool).toBe('auto');
  });
});

describe('pipeline of a build', () => {
  it('runs the pipeline the presenter needs', () => {
    expect(pipelineModeOf({ presenter: 'camera' })).toBe('on_camera');
    expect(pipelineModeOf({ presenter: 'avatar' })).toBe('avatar');
    expect(pipelineModeOf({ presenter: 'none' })).toBe('faceless');
    expect(projectPipeline({ mode: 'faceless' })).toMatchObject({
      pipeline: 'faceless',
      custom: false,
    });
    expect(
      projectPipeline({
        mode: 'custom',
        settings: { build: STUDIO_BUILD_PRESETS.pure_ai },
      }),
    ).toMatchObject({ pipeline: 'faceless', custom: true });
  });

  it('is silent without an AI voice, keeps clip sound for Veo audio and plays music for music only', () => {
    const base = { ...STUDIO_BUILD_PRESETS.pure_ai };
    expect(silentNarration(base)).toBe(false);
    expect(silentNarration({ ...base, voice: 'veo_audio' })).toBe(true);
    expect(silentNarration({ ...base, voice: 'none' })).toBe(true);
    expect(silentNarration(STUDIO_BUILD_PRESETS.on_camera)).toBe(false);
    expect(brollAudioVolume({ ...base, voice: 'veo_audio' })).toBe(1);
    expect(brollAudioVolume(base)).toBe(0);
    expect(musicIsTheSound({ ...base, voice: 'music' })).toBe(true);
  });

  it('gives the script writer rules for the build', () => {
    const rules = buildScriptRules({
      ...STUDIO_BUILD_PRESETS.pure_ai,
      voice: 'music',
    }).join(' ');
    expect(rules).toMatch(/Nobody is on screen/);
    expect(rules).toMatch(/on-screen text/);
    expect(rules).toMatch(/ai_video/);
  });
});

describe('checkStudioBuild', () => {
  it('keeps an old preset as its own mode when nothing else changes', () => {
    expect(checkStudioBuild({ preset: 'faceless' })).toMatchObject({
      errors: [],
      mode: 'faceless',
    });
    expect(
      checkStudioBuild({ preset: 'on_camera', presenter: 'camera' }).mode,
    ).toBe('on_camera');
  });

  it('makes any other choice custom, over the current build', () => {
    const now = STUDIO_BUILD_PRESETS.faceless;
    const r = checkStudioBuild({ voice: 'music' }, now);
    expect(r.mode).toBe('custom');
    expect(r.build).toMatchObject({
      presenter: 'none',
      voice: 'music',
      preset: 'custom',
    });
    expect(checkStudioBuild({ preset: 'pure_ai' }).build?.preset).toBe(
      'pure_ai',
    );
    expect(
      checkStudioBuild({ preset: 'faceless', scenes: 'ai_video' }).mode,
    ).toBe('custom');
  });

  it('moves the voice with the presenter and refuses ones that do not fit', () => {
    expect(
      checkStudioBuild({ presenter: 'camera' }, STUDIO_BUILD_PRESETS.pure_ai)
        .build?.voice,
    ).toBe('take');
    expect(
      checkStudioBuild({ presenter: 'camera', voice: 'music' }).errors[0],
    ).toMatch(/camera take/);
    expect(
      checkStudioBuild({ presenter: 'avatar', voice: 'veo_audio' }).errors[0],
    ).toMatch(/avatar/);
    expect(checkStudioBuild({ presenter: 'robot' }).errors[0]).toMatch(
      /presenter must be/,
    );
    expect(
      checkStudioBuild({ sceneTool: 'no spaces allowed' }).errors[0],
    ).toMatch(/sceneTool/);
    expect(checkStudioBuild('pure_ai').errors[0]).toMatch(/object/);
  });
});

describe('per-scene choices', () => {
  it('reads the kind a "Generate with" tool means', () => {
    expect(toolKindOf('own_media')).toBe('product_photo');
    expect(toolKindOf('ai_image')).toBe('ai_image');
    expect(toolKindOf('flow:flow-veo-3.1-fast')).toBe('ai_video');
    expect(toolKindOf('veo:veo-3.1-fast-generate-preview:text')).toBe(
      'ai_video',
    );
    expect(toolKindOf('import_file')).toBeNull();
    expect(toolKindOf('auto')).toBeNull();
  });

  it('applies a scene pick, else the default tool on AI clips', () => {
    const slot: StudioBrollSlot = {
      id: 's1',
      lineId: 'l1',
      kind: 'product_photo',
      description: 'x',
    };
    expect(
      applySlotTool(
        { ...slot, tool: 'flow:flow-veo-3.1-fast' },
        { sceneTool: 'auto' },
      ),
    ).toMatchObject({
      kind: 'ai_video',
      tool: 'flow:flow-veo-3.1-fast',
    });
    expect(
      applySlotTool({ ...slot, kind: 'ai_video' }, { sceneTool: 'flow:m' })
        .tool,
    ).toBe('flow:m');
    // The default tool never turns a product scene into a paid clip.
    expect(applySlotTool(slot, { sceneTool: 'flow:m' })).toEqual(slot);
  });

  it('gives every line an AI clip scene for Pure AI and keeps the person’s own picks', () => {
    const slots = customSceneSlots({
      lines,
      slots: [
        {
          id: 's1',
          lineId: 'l2',
          kind: 'product_photo',
          description: 'The block',
          productId: 'p1',
        },
        { id: 's2', lineId: 'l3', kind: 'none', description: '' },
      ],
      productIds: [],
      build: {
        ...STUDIO_BUILD_PRESETS.pure_ai,
        sceneTool: 'flow:flow-veo-3.1-fast',
      },
      everyLine: true,
    });
    expect(slots.map((s) => [s.id, s.kind, s.tool ?? null])).toEqual([
      ['c_l1', 'ai_video', 'flow:flow-veo-3.1-fast'],
      ['s1', 'product_photo', null],
    ]);
  });

  it('adds no scene slots when a presenter is on screen', () => {
    const slots = customSceneSlots({
      lines,
      slots: [
        { id: 's1', lineId: 'l2', kind: 'ai_video', description: 'Quarry' },
      ],
      productIds: [],
      build: {
        ...STUDIO_BUILD_PRESETS.on_camera,
        preset: 'custom',
        sceneTool: 'flow:m',
      },
      everyLine: false,
    });
    expect(slots).toEqual([
      {
        id: 's1',
        lineId: 'l2',
        kind: 'ai_video',
        description: 'Quarry',
        tool: 'flow:m',
      },
    ]);
  });

  it('studioSlotsFor keeps old faceless and on-camera projects as they were', () => {
    const own: StudioBrollSlot[] = [
      { id: 's1', lineId: 'l2', kind: 'ai_image', description: 'Quarry' },
    ];
    const settings = { productMedia: true, aiImages: true };
    expect(
      studioSlotsFor({
        project: { mode: 'on_camera' },
        lines,
        slots: own,
        settings,
      }),
    ).toEqual(own);
    const faceless = studioSlotsFor({
      project: { mode: 'faceless' },
      lines,
      slots: own,
      settings,
    });
    expect(faceless.map((s) => s.id)).toEqual(['s1', 'f_l1', 'f_l3']);
    const pure = studioSlotsFor({
      project: {
        mode: 'custom',
        settings: { build: STUDIO_BUILD_PRESETS.pure_ai },
      },
      lines,
      slots: own,
      settings,
    });
    expect(pure.map((s) => [s.id, s.kind])).toEqual([
      ['c_l1', 'ai_video'],
      ['s1', 'ai_image'],
      ['c_l3', 'ai_video'],
    ]);
  });
});

describe('planBroll with per-scene tools', () => {
  const model = {
    id: 'flow-veo-3.1-fast',
    label: 'Veo 3.1 Fast (Flow)',
    family: 'veo',
    usdPerSecond: 0,
    minSeconds: 8,
    maxSeconds: 8,
    aspects: ['9:16' as const, '16:9' as const],
    imageToVideo: true,
    textToVideo: true,
  };
  const settingsOff = { ...STUDIO_DEFAULT_SETTINGS.broll, aiVideo: false };
  const paid = {
    provider: 'veo' as const,
    model: null,
    providerAvailable: false,
    imageUsd: 0.04,
  };

  it('makes a Flow scene with paid AI clips off, at no cost, and steps the rest down', () => {
    const slots: StudioBrollSlot[] = [
      {
        id: 'c_l1',
        lineId: 'l1',
        kind: 'ai_video',
        description: 'Sunset floor',
        tool: 'flow:flow-veo-3.1-fast',
      },
      {
        id: 'c_l2',
        lineId: 'l2',
        kind: 'ai_video',
        description: 'Quarry block',
      },
    ];
    const { items } = planBroll({
      slots,
      lines,
      products: [],
      settings: settingsOff,
      aspect: '9:16',
      pricing: paid,
      slotPricing: {
        c_l1: {
          provider: 'flow',
          model,
          providerAvailable: true,
          imageUsd: 0.04,
          ownPlan: true,
          clipUsd: () => 0,
          allowedSeconds: [8],
        },
      },
    });
    expect(items[0]).toMatchObject({
      kind: 'ai_video',
      provider: 'flow',
      model: 'flow-veo-3.1-fast',
      seconds: 8,
      estimatedCostUsd: 0,
    });
    expect(items[1].kind).toBe('ai_image');
    expect(items[1].note).toMatch(/AI clips are off/);
  });

  it('keeps the per-video clip cap for picked scenes too', () => {
    const slots: StudioBrollSlot[] = ['l1', 'l2', 'l3'].map((l) => ({
      id: `c_${l}`,
      lineId: l,
      kind: 'ai_video' as const,
      description: `Scene ${l}`,
      tool: 'flow:flow-veo-3.1-fast',
    }));
    const flow = {
      provider: 'flow' as const,
      model,
      providerAvailable: true,
      imageUsd: 0.04,
      ownPlan: true,
      clipUsd: () => 0,
    };
    const { items } = planBroll({
      slots,
      lines,
      products: [],
      settings: { ...settingsOff, maxAiVideoClips: 2 },
      aspect: '9:16',
      pricing: paid,
      slotPricing: { c_l1: flow, c_l2: flow, c_l3: flow },
    });
    expect(items.filter((i) => i.kind === 'ai_video')).toHaveLength(2);
  });

  it('does not let a paid pick through while AI clips are off', () => {
    const { items } = planBroll({
      slots: [
        {
          id: 'c_l1',
          lineId: 'l1',
          kind: 'ai_video',
          description: 'Sunset',
          tool: 'veo:veo-3.1-fast-generate-preview:text',
        },
      ],
      lines,
      products: [],
      settings: settingsOff,
      aspect: '9:16',
      pricing: paid,
      slotPricing: {
        c_l1: {
          provider: 'veo',
          model: null,
          providerAvailable: false,
          imageUsd: 0.04,
          ownPlan: false,
        },
      },
    });
    expect(items[0].kind).toBe('ai_image');
  });
});

describe('silent narration track', () => {
  it('times the words over silence, at no cost and without a TTS call', async () => {
    const speech = await silentSpeech(
      'Glowing floor at sunset. Cut from one block.',
    );
    try {
      expect(speech.costUsd).toBe(0);
      expect(speech.chars).toBe(0);
      expect(speech.words.map((w) => w.text)).toHaveLength(8);
      expect(speech.durationMs).toBeGreaterThan(speech.words[7].endMs);
      const wav = await readFile(speech.audioPath);
      // Every sample after the 44-byte header is zero: nothing is heard.
      expect(wav.subarray(44).every((b) => b === 0)).toBe(true);
    } finally {
      await rm(speech.audioPath, { force: true });
    }
  });
});
