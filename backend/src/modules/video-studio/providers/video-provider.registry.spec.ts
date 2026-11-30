/* eslint-disable @typescript-eslint/unbound-method */
jest.mock('../../ai/services/ai-core.service.js', () => ({
  AiCoreService: class AiCoreService {},
}));
jest.mock('../../connected-apps/mcp-app.client.js', () => ({
  McpAppClient: class McpAppClient {},
}));

import { MockVideoProvider } from './mock.provider';
import { publicModels } from './price-table';
import type { StudioVideoProviderId } from '../studio.types';
import type { StudioVideoProvider } from './video-provider.interface';
import { StudioVideoProviderRegistry } from './video-provider.registry';

type Fake = StudioVideoProvider & {
  start: jest.Mock;
  poll: jest.Mock;
  isAvailable: jest.Mock;
};

function fake(id: StudioVideoProviderId, available: boolean): Fake {
  return {
    id,
    label: id,
    models: () => publicModels(id),
    estimateUsd: () => 1,
    isAvailable: jest.fn(async () => available),
    start: jest.fn(async () => ({ jobId: `s5.real-${id}`, dryRun: false })),
    poll: jest.fn(async () => ({ done: false })),
  };
}

function build(
  available: Partial<Record<StudioVideoProviderId, boolean>> = {},
  flowOnline = false,
) {
  const fakes = {
    veo: fake('veo', available.veo ?? false),
    fal: fake('fal', available.fal ?? false),
    replicate: fake('replicate', available.replicate ?? false),
    runway: fake('runway', available.runway ?? false),
    heygen: fake('heygen', available.heygen ?? false),
    flow: Object.assign(fake('flow', available.flow ?? false), {
      isOnline: jest.fn(async () => flowOnline),
    }),
  };
  const mock = new MockVideoProvider();
  const registry = new StudioVideoProviderRegistry(
    fakes.veo as any,
    fakes.fal as any,
    fakes.replicate as any,
    fakes.runway as any,
    fakes.heygen as any,
    mock,
    fakes.flow as any,
  );
  return { registry, fakes, mock };
}

const ORG = 'org-1';
const clip = {
  modelId: 'fal-ai/kling-video/v2.5-turbo/pro',
  prompt: 'slow pan over white marble',
  aspect: '9:16' as const,
  seconds: 6,
};

describe('StudioVideoProviderRegistry', () => {
  const envBefore = process.env.VIDEO_STUDIO_AI_DRY_RUN;
  afterEach(() => {
    if (envBefore === undefined) delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
    else process.env.VIDEO_STUDIO_AI_DRY_RUN = envBefore;
  });

  describe('real mode', () => {
    beforeEach(() => {
      process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    });

    it('refuses an unknown provider id', () => {
      expect(() => build().registry.get('sora')).toThrow(
        /not an AI video provider/,
      );
    });

    it('lists the providers with their real availability, without the mock', async () => {
      const list = await build({ veo: true, fal: true }).registry.list(ORG);
      expect(list.map((p) => p.id)).toEqual([
        'flow',
        'veo',
        'fal',
        'replicate',
        'runway',
        'heygen',
      ]);
      expect(list.filter((p) => p.available).map((p) => p.id)).toEqual([
        'veo',
        'fal',
      ]);
      expect(list.every((p) => p.models.length > 0)).toBe(true);
    });

    it('Google Flow: never a silent fallback, Veo after it only when asked', async () => {
      // Flow not available, Veo is: a saved Flow choice does not quietly spend on Veo.
      const off = build({ veo: true, flow: false });
      await expect(
        off.registry.resolve(ORG, { videoProvider: 'flow' }, { aspect: '9:16', userId: 'u1' }),
      ).rejects.toThrow(/Google Flow cannot make this clip/);
      const withVeo = await off.registry.resolve(
        ORG,
        { videoProvider: 'flow', flowFallbackToVeo: true },
        { aspect: '9:16', userId: 'u1' },
      );
      expect(withVeo.provider.id).toBe('veo');
      expect(withVeo.fallback).toBe(true);
      // Veo saved but not available: the fallback list never reaches Flow.
      const noVeo = build({ fal: true, flow: true });
      const picked = await noVeo.registry.resolve(ORG, { videoProvider: 'veo' }, { aspect: '9:16', hasReferenceImage: true });
      expect(picked.provider.id).toBe('fal');
    });

    it('Google Flow: preferred while the member\'s Chrome is online, with 0 cost', async () => {
      const { registry, fakes } = build({ veo: true, flow: true }, true);
      const r = await registry.resolve(
        ORG,
        { videoProvider: 'veo', videoModel: 'veo-3.1-fast-generate-preview', flowPreferWhenOnline: true },
        { aspect: '9:16', userId: 'u1' },
      );
      expect(r.provider.id).toBe('flow');
      expect(r.model.usdPerSecond).toBe(0);
      expect(fakes.flow.isOnline).toHaveBeenCalledWith(ORG, 'u1');
      expect(fakes.flow.isAvailable).toHaveBeenCalledWith(ORG, 'u1');
      // Offline Chrome or the preference off: the saved provider.
      const offline = build({ veo: true, flow: true }, false);
      expect(
        (await offline.registry.resolve(ORG, { videoProvider: 'veo', flowPreferWhenOnline: true }, { aspect: '9:16', userId: 'u1' })).provider.id,
      ).toBe('veo');
      expect(
        (await registry.resolve(ORG, { videoProvider: 'veo', flowPreferWhenOnline: false }, { aspect: '9:16', userId: 'u1' })).provider.id,
      ).toBe('veo');
    });

    it('counts a provider whose check throws as not available', async () => {
      const { registry, fakes } = build({ veo: true });
      fakes.veo.isAvailable.mockRejectedValueOnce(new Error('db down'));
      const list = await registry.list(ORG);
      expect(list.find((p) => p.id === 'veo')!.available).toBe(false);
    });

    it('sends start and poll to the real provider', async () => {
      const { registry, fakes } = build({ fal: true });
      const started = await registry.get('fal').start(ORG, clip);
      expect(started).toEqual({ jobId: 's5.real-fal', dryRun: false });
      await registry.get('fal').poll(ORG, clip.modelId, started.jobId);
      expect(fakes.fal.start).toHaveBeenCalledTimes(1);
      expect(fakes.fal.poll).toHaveBeenCalledWith(
        ORG,
        clip.modelId,
        's5.real-fal',
      );
    });

    it('never lets the placeholder provider make a real clip', async () => {
      const { registry } = build();
      expect(await registry.get('mock').isAvailable(ORG)).toBe(false);
      await expect(
        registry.get('mock').start(ORG, { ...clip, modelId: 'mock-clip' }),
      ).rejects.toThrow(/dry run only/);
    });

    it('answers a dry-run job locally even when dry run is off', async () => {
      const { registry, fakes, mock } = build({ fal: true });
      const spy = jest.spyOn(mock, 'poll').mockResolvedValue({
        done: true,
        video: { path: '/tmp/x.mp4' },
        costUsd: 0,
      });
      const jobId = (await mock.startAs('fal', clip, 5)).jobId;
      const result = await registry.get('fal').poll(ORG, clip.modelId, jobId);
      expect(result.done).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(fakes.fal.poll).not.toHaveBeenCalled();
      // An unknown dry-run name is not sent to a provider either (Veo's own names go to AiCore).
      expect(
        await registry
          .get('fal')
          .poll(ORG, clip.modelId, 'dry-run/veo/9x16/6/abc'),
      ).toEqual({
        done: true,
        error: 'Unknown dry-run clip',
        costUsd: 0,
      });
      await registry
        .get('veo')
        .poll(ORG, 'veo-3.1-fast-generate-preview', 'dry-run/veo/9x16/6/abc');
      expect(fakes.veo.poll).toHaveBeenCalledTimes(1);
    });

    it('resolves the saved provider and model when they fit', async () => {
      const { registry } = build({ fal: true, veo: true });
      const r = await registry.resolve(
        ORG,
        { videoProvider: 'fal', videoModel: clip.modelId },
        { aspect: '9:16' },
      );
      expect(r.provider.id).toBe('fal');
      expect(r.model.id).toBe(clip.modelId);
      expect(r.fallback).toBe(false);
    });

    it('moves to the cheapest fitting model of the same provider', async () => {
      const { registry } = build({ fal: true });
      // Kling 2.1 Standard needs an image; none is given.
      const r = await registry.resolve(
        ORG,
        {
          videoProvider: 'fal',
          videoModel: 'fal-ai/kling-video/v2.1/standard',
        },
        { aspect: '9:16' },
      );
      expect(r.provider.id).toBe('fal');
      expect(r.model.id).toBe('fal-ai/bytedance/seedance/v1/lite');
      expect(r.fallback).toBe(true);
      expect(r.reason).toMatch(/reference image/);
    });

    it('falls back to another provider with a key, never to HeyGen', async () => {
      const { registry } = build({ replicate: true, heygen: true });
      const r = await registry.resolve(
        ORG,
        { videoProvider: 'veo', videoModel: 'veo-3.1-fast-generate-preview' },
        { aspect: '9:16' },
      );
      expect(r.provider.id).toBe('replicate');
      expect(r.fallback).toBe(true);
      expect(r.reason).toMatch(/Veo|veo/);
    });

    it('keeps the avatar look of a saved HeyGen model', async () => {
      const { registry } = build({ heygen: true });
      const r = await registry.resolve(ORG, {
        videoProvider: 'heygen',
        videoModel: 'heygen-avatar:look_1',
      });
      expect(r.provider.id).toBe('heygen');
      expect(r.model.id).toBe('heygen-avatar:look_1');
      expect(r.fallback).toBe(false);
    });

    it('skips a provider that has no model for the clip', async () => {
      // Veo makes no square clips; Runway needs an image.
      const { registry } = build({ veo: true, runway: true, fal: true });
      const r = await registry.resolve(
        ORG,
        { videoProvider: 'veo', videoModel: 'veo-3.1-fast-generate-preview' },
        { aspect: '1:1' },
      );
      expect(r.provider.id).toBe('fal');
    });

    it('says why nothing can make the clip', async () => {
      await expect(
        build().registry.resolve(
          ORG,
          { videoProvider: 'veo', videoModel: 'x' },
          { aspect: '9:16' },
        ),
      ).rejects.toThrow(
        /No AI video provider can make this clip.*no key saved/,
      );
    });
  });

  describe('dry run', () => {
    beforeEach(() => {
      process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
    });

    it('counts every provider as available and adds the mock to the list', async () => {
      const { registry, fakes } = build();
      const list = await registry.list(ORG);
      expect(list.map((p) => p.id)).toContain('mock');
      expect(list.every((p) => p.available)).toBe(true);
      expect(fakes.veo.isAvailable).not.toHaveBeenCalled();
    });

    it('starts a placeholder of the snapped length without calling the provider', async () => {
      const { registry, fakes } = build();
      const started = await registry.get('fal').start(ORG, clip);
      expect(started.dryRun).toBe(true);
      // 6 s is snapped to a length Kling accepts (5 or 10).
      expect(started.jobId).toMatch(/^dry-run\/clip\/fal\/9x16\/5\//);
      expect(fakes.fal.start).not.toHaveBeenCalled();
    });

    it('still checks the request like a real start', async () => {
      const { registry } = build();
      await expect(
        registry.get('runway').start(ORG, { ...clip, modelId: 'gen4_turbo' }),
      ).rejects.toThrow(/reference image/);
      await expect(
        registry.get('fal').start(ORG, { ...clip, modelId: 'nope' }),
      ).rejects.toThrow(/not a fal\.ai video model/);
    });

    it('does not check a real job with the provider', async () => {
      const { registry, fakes } = build({ fal: true });
      const result = await registry
        .get('fal')
        .poll(ORG, clip.modelId, 's5.real-fal');
      expect(result).toEqual({
        done: true,
        error: 'Dry run is on: this clip was not checked with the provider.',
        costUsd: 0,
      });
      expect(fakes.fal.poll).not.toHaveBeenCalled();
    });

    it('resolves the saved provider without a key', async () => {
      const { registry } = build();
      const r = await registry.resolve(
        ORG,
        { videoProvider: 'veo', videoModel: 'veo-3.1-fast-generate-preview' },
        { aspect: '9:16' },
      );
      expect(r.provider.id).toBe('veo');
      expect(r.fallback).toBe(false);
    });
  });
});

describe('StudioVideoProviderRegistry: Generate with', () => {
  const envBefore = process.env.VIDEO_STUDIO_AI_DRY_RUN;
  afterEach(() => {
    if (envBefore === undefined) delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
    else process.env.VIDEO_STUDIO_AI_DRY_RUN = envBefore;
  });

  it('lists Google Flow as a built-in provider and refuses to register it twice', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const { registry } = build();
    const flow = {
      ...fake('veo', true),
      id: 'flow' as StudioVideoProviderId,
      label: 'Google Flow',
      models: () => publicModels('mock'),
    };
    expect(registry.ids()).toContain('flow');
    expect((await registry.list(ORG)).map((p) => p.id)).toContain('flow');
    expect(() => registry.register(flow)).toThrow(/cannot be registered/);
    // Never a silent fallback: an unknown saved provider still goes to the fallback order.
    await expect(
      registry.resolve(ORG, { videoProvider: 'sora' }, { aspect: '9:16' }),
    ).rejects.toThrow(/No AI video provider/);
  });

  it('quotes with the provider price lookup (System Console) and falls back to the table', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const veoFake = {
      ...fake('veo', true),
      quoteUsd: jest.fn(async () => 0.8),
    };
    const other = (id: StudioVideoProviderId) => fake(id, false) as any;
    const registry = new StudioVideoProviderRegistry(
      veoFake as any,
      other('fal'),
      other('replicate'),
      other('runway'),
      other('heygen'),
      new MockVideoProvider(),
      other('flow'),
    );
    const { registry: r2 } = build({ veo: true });
    expect(
      await registry.quote(
        registry.get('veo'),
        'veo-3.1-fast-generate-preview',
        8,
        'ingredients',
      ),
    ).toBe(0.8);
    expect(veoFake.quoteUsd).toHaveBeenCalledWith(
      'veo-3.1-fast-generate-preview',
      8,
      'ingredients',
    );
    expect(
      await r2.quote(r2.get('veo'), 'veo-3.1-fast-generate-preview', 8),
    ).toBe(1);
    expect(await registry.unavailableReason(registry.get('fal'), ORG)).toMatch(
      /not set up/,
    );
  });

  it('checks Veo modes in a dry run and gives a stand-in file uri for extend', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
    const { registry, fakes } = build();
    const veo = registry.get('veo');
    await expect(
      veo.start(ORG, {
        modelId: 'veo-3.1-lite-generate-preview',
        prompt: 'marble floor',
        aspect: '9:16',
        seconds: 8,
        veo: {
          mode: 'ingredients',
          referenceImages: [{ url: 'https://x.test/a.jpg' }],
        },
      }),
    ).rejects.toThrow(/does not work with this Veo model/);
    const started = await veo.start(ORG, {
      modelId: 'veo-3.1-fast-generate-preview',
      prompt: 'marble floor',
      aspect: '9:16',
      seconds: 4,
      veo: {
        mode: 'ingredients',
        referenceImages: [{ url: 'https://x.test/a.jpg' }],
      },
    });
    expect(started.dryRun).toBe(true);
    expect(fakes.veo.start).not.toHaveBeenCalled();
    const done = await veo.poll(
      ORG,
      'veo-3.1-fast-generate-preview',
      started.jobId,
    );
    expect(done.done).toBe(true);
    expect(done.videoUri).toMatch(
      /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/files\/dry-run-/,
    );
  }, 60_000);
});

describe("StudioVideoProviderRegistry.ownKey (the org's own key: 0 credits)", () => {
  const DRY_ENV = process.env.VIDEO_STUDIO_AI_DRY_RUN;
  afterEach(() => {
    if (DRY_ENV === undefined) delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
    else process.env.VIDEO_STUDIO_AI_DRY_RUN = DRY_ENV;
  });

  it("passes the provider's answer through the guard; false without the method or in a dry run", async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const { registry, fakes } = build({ fal: true });
    (fakes.fal as any).ownKey = jest.fn(async () => true);
    expect(await registry.ownKey(registry.get('fal'), ORG)).toBe(true);
    expect((fakes.fal as any).ownKey).toHaveBeenCalledWith(ORG);
    expect(await registry.ownKey(registry.get('runway'), ORG)).toBe(false);
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
    expect(await registry.ownKey(registry.get('fal'), ORG)).toBe(false);
  });

  it('a failed check counts as the platform key (credits are charged, never too little)', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const { registry, fakes } = build({ fal: true });
    (fakes.fal as any).ownKey = jest.fn(async () => {
      throw new Error('db down');
    });
    expect(await registry.ownKey(registry.get('fal'), ORG)).toBe(false);
  });
});
