import { publicModels } from './providers/price-table.js';
import {
  buildStudioTools,
  parseStudioToolId,
  suggestStudioTool,
  type StudioToolsInput,
} from './studio-tools.util.js';

const PRICE: Record<string, number> = {
  'veo-3.1-lite-generate-preview': 0.05,
  'veo-3.1-fast-generate-preview': 0.1,
  'veo-3.1-generate-preview': 0.4,
};

const input = (patch: Partial<StudioToolsInput> = {}): StudioToolsInput => ({
  aspect: '9:16',
  seconds: 8,
  settings: { aiVideo: true, aiImages: true, productMedia: true },
  providers: [
    {
      id: 'veo',
      label: 'Google Veo',
      available: true,
      unavailableReason: null,
      models: publicModels('veo'),
      builtIn: true,
    },
    {
      id: 'fal',
      label: 'fal.ai',
      available: false,
      unavailableReason: 'No fal.ai API key is saved (Settings → AI).',
      models: publicModels('fal'),
      builtIn: true,
      picker: { needs: ['api_key'] },
    },
    {
      id: 'heygen',
      label: 'HeyGen',
      available: true,
      unavailableReason: null,
      models: publicModels('heygen'),
      builtIn: true,
      picker: { broll: false },
    },
    {
      id: 'flow',
      label: 'Google Flow (your Chrome)',
      available: false,
      unavailableReason: 'The Chrome extension is not online.',
      builtIn: false,
      picker: { costKind: 'own_plan', needs: ['chrome_extension'] },
      models: [
        {
          id: 'flow-veo',
          label: 'Flow',
          family: 'veo',
          usdPerSecond: 0,
          minSeconds: 8,
          maxSeconds: 8,
          aspects: ['9:16', '16:9'],
          imageToVideo: true,
          textToVideo: true,
        },
      ],
    },
  ],
  priceOf: (p, m, s) => (PRICE[m] ?? 0.05) * s,
  creditsPerUsd: 264,
  imageUsd: 0.04,
  hasProductPhoto: true,
  hasProductMedia: true,
  hasVeoClip: false,
  ...patch,
});

describe('Generate with picker', () => {
  it('lists own media, every Veo mode x model, other providers, AI picture and import', () => {
    const tools = buildStudioTools(input());
    const ids = tools.map((t) => t.id);
    expect(ids[0]).toBe('own_media');
    expect(ids).toContain('veo:veo-3.1-fast-generate-preview:ingredients');
    expect(ids).toContain('veo:veo-3.1-generate-preview:extend');
    expect(ids).toContain('veo:veo-3.1-lite-generate-preview:text');
    expect(ids).not.toContain('veo:veo-3.1-lite-generate-preview:ingredients');
    expect(ids).toContain('ai_image');
    expect(ids[ids.length - 1]).toBe('import_file');
    // HeyGen avatars are not B-roll.
    expect(ids.some((id) => id.startsWith('heygen:'))).toBe(false);
  });

  it('prices in credits and greys out with a reason', () => {
    const tools = buildStudioTools(input());
    const ing = tools.find(
      (t) => t.id === 'veo:veo-3.1-fast-generate-preview:ingredients',
    )!;
    expect(ing.seconds).toBe(8);
    expect(ing.usd).toBeCloseTo(0.8);
    expect(ing.credits).toBe(Math.ceil(0.8 * 264));
    const ext = tools.find(
      (t) => t.id === 'veo:veo-3.1-fast-generate-preview:extend',
    )!;
    expect(ext.available).toBe(false);
    expect(ext.unavailableReason).toMatch(/Veo clip/);
    const fal = tools.find((t) => t.provider === 'fal')!;
    expect(fal.available).toBe(false);
    expect(fal.unavailableReason).toMatch(/fal.ai API key/);
    expect(tools.find((t) => t.id === 'own_media')!.costKind).toBe('free');
  });

  it("a provider on the org's own key shows its vendor price and 0 credits", () => {
    const own = buildStudioTools(
      input({
        providers: [
          {
            id: 'fal',
            label: 'fal.ai',
            available: true,
            unavailableReason: null,
            models: publicModels('fal'),
            builtIn: true,
            ownKey: true,
          },
        ],
      }),
    ).filter((t) => t.provider === 'fal');
    expect(own.length).toBeGreaterThan(0);
    for (const t of own) {
      expect(t.costKind).toBe('credits');
      expect(t.usd).toBeGreaterThan(0);
      expect(t.credits).toBe(0);
    }
    const platform = buildStudioTools(
      input({
        providers: [
          {
            id: 'fal',
            label: 'fal.ai',
            available: true,
            unavailableReason: null,
            models: publicModels('fal'),
            builtIn: true,
          },
        ],
      }),
    ).find((t) => t.provider === 'fal')!;
    expect(platform.credits).toBe(Math.ceil(platform.usd! * 264));
  });

  it('shows a registered provider (Google Flow) as external, billed by the person’s plan', () => {
    const flow = buildStudioTools(input()).find((t) => t.provider === 'flow')!;
    expect(flow.group).toBe('external');
    expect(flow.costKind).toBe('own_plan');
    expect(flow.credits).toBeNull();
    expect(flow.needs).toContain('chrome_extension');
    expect(flow.unavailableReason).toMatch(/extension/);
  });

  it('greys out Veo for 1:1 and every AI clip when AI clips are off', () => {
    expect(
      buildStudioTools(input({ aspect: '1:1' }))
        .filter((t) => t.group === 'veo')
        .every((t) => !t.available),
    ).toBe(true);
    const off = buildStudioTools(
      input({
        settings: { aiVideo: false, aiImages: true, productMedia: true },
      }),
    );
    expect(off.find((t) => t.group === 'veo')!.unavailableReason).toMatch(
      /turned off/,
    );
  });

  it('suggests own media for product slots and the cheapest AI tool for AI slots', () => {
    const tools = buildStudioTools(input());
    expect(
      suggestStudioTool(tools, { id: 's1', kind: 'product_photo' }, 'auto')
        .toolId,
    ).toBe('own_media');
    expect(
      suggestStudioTool(tools, { id: 's2', kind: 'ai_video' }, 'auto').toolId,
    ).toBe('veo:veo-3.1-lite-generate-preview:text');
    expect(
      suggestStudioTool(
        tools,
        { id: 's3', kind: 'ai_video' },
        'veo:veo-3.1-fast-generate-preview:ingredients',
      ).toolId,
    ).toBe('veo:veo-3.1-fast-generate-preview:ingredients');
    // A greyed-out default falls back to the suggestion.
    expect(
      suggestStudioTool(
        tools,
        { id: 's4', kind: 'ai_video' },
        'veo:veo-3.1-fast-generate-preview:extend',
      ).toolId,
    ).toBe('veo:veo-3.1-lite-generate-preview:text');
  });

  it('parses tool ids', () => {
    expect(parseStudioToolId('own_media')).toEqual({ kind: 'own_media' });
    expect(
      parseStudioToolId('veo:veo-3.1-fast-generate-preview:frames'),
    ).toEqual({
      kind: 'ai_video',
      provider: 'veo',
      model: 'veo-3.1-fast-generate-preview',
      mode: 'frames',
    });
    expect(parseStudioToolId('fal:fal-ai/kling-video/v2.1/standard')).toEqual({
      kind: 'ai_video',
      provider: 'fal',
      model: 'fal-ai/kling-video/v2.1/standard',
    });
    expect(parseStudioToolId('veo:x:dance')).toBeNull();
    expect(parseStudioToolId('<script>')).toBeNull();
  });
});
