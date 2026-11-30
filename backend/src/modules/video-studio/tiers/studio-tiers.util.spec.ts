import {
  DEFAULT_TIER_CREDITS,
  STUDIO_CLIP_TIER_IDS,
  TIER_UNAVAILABLE_MESSAGE,
  TierExhaustedError,
  defaultTiersConfig,
  engineSpec,
  fallbackRates,
  normalizeTiersConfig,
  publicTiers,
  routeTierStart,
  tierCandidates,
  tierCredits,
  tierVisibleFor,
  type StudioClipTierConfig,
} from './studio-tiers.util';

const PROVIDER_NAMES = /\b(veo|flow|heygen|gemini|elevenlabs|fal|replicate|runway|higgsfield|kling)\b/i;

const tier = (over: Partial<StudioClipTierConfig> = {}): StudioClipTierConfig => ({
  id: 'good',
  enabled: true,
  creditsPer5s: 70,
  plans: [],
  engines: [
    { provider: 'veo', model: 'veo-3.1-fast-generate-preview', enabled: true },
    { provider: 'fal', model: 'fal-ai/kling-video/v2.5-turbo/pro', enabled: true },
    { provider: 'fal', model: 'fal-ai/bytedance/seedance/v1/pro', enabled: true },
    { provider: 'replicate', model: 'bytedance/seedance-1-pro', enabled: true },
  ],
  ...over,
});
const ok = () => ({ available: true, healthy: true });

describe('studio tiers config', () => {
  it('has the four contract tiers with the default prices', () => {
    const c = defaultTiersConfig();
    expect(c.tiers.map((t) => t.id)).toEqual(['smart_mix', 'budget', 'good', 'best']);
    expect(DEFAULT_TIER_CREDITS).toEqual({ smart_mix: 45, budget: 20, good: 70, best: 135 });
    // Every seeded engine is a real price-table model.
    for (const t of c.tiers) {
      expect(t.engines.length).toBeGreaterThan(0);
      for (const e of t.engines) expect(engineSpec(e)).not.toBeNull();
    }
  });

  it('normalizes a saved config: keeps order, fills missing tiers, drops bad engines', () => {
    const c = normalizeTiersConfig({
      tiers: [
        { id: 'best', creditsPer5s: 150.4, enabled: false, plans: ['Growth', 'bad plan!'] },
        { id: 'budget', engines: [{ provider: 'fal', model: 'x' }, { provider: 'BAD', model: 'y' }, { provider: 'tier', model: 'good' }] },
      ],
    });
    expect(c.tiers.map((t) => t.id)).toEqual([...STUDIO_CLIP_TIER_IDS]);
    const best = c.tiers.find((t) => t.id === 'best')!;
    expect(best).toMatchObject({ creditsPer5s: 150, enabled: false, plans: ['growth'] });
    expect(c.tiers.find((t) => t.id === 'budget')!.engines).toEqual([{ provider: 'fal', model: 'x', enabled: true }]);
    expect(c.tiers.find((t) => t.id === 'good')!.creditsPer5s).toBe(70);
  });

  it('strict save refuses a bad price or engine', () => {
    expect(() => normalizeTiersConfig({ tiers: [{ id: 'good', creditsPer5s: -1 }] }, true)).toThrow(/credits/);
    expect(() => normalizeTiersConfig({ tiers: [{ id: 'good', engines: [{ provider: '', model: '' }] }] }, true)).toThrow(/engine/);
    expect(() => normalizeTiersConfig({ tiers: [{ id: 'gold' }] }, true)).toThrow(/id/);
  });

  it('prices per started 5 seconds', () => {
    expect(tierCredits({ creditsPer5s: 70 }, 5)).toBe(70);
    expect(tierCredits({ creditsPer5s: 70 }, 4)).toBe(70);
    expect(tierCredits({ creditsPer5s: 70 }, 6)).toBe(140);
    expect(tierCredits({ creditsPer5s: 70 }, 10)).toBe(140);
  });

  it('plan visibility and the public list carry no provider names', () => {
    expect(tierVisibleFor(tier({ plans: ['business'] }), 'starter')).toBe(false);
    expect(tierVisibleFor(tier({ plans: ['business'] }), 'business')).toBe(true);
    expect(tierVisibleFor(tier({ enabled: false }), 'business')).toBe(false);
    const list = publicTiers(defaultTiersConfig(), 'growth', (t) => t.id !== 'best');
    expect(list).toEqual([
      { id: 'smart_mix', label: 'Smart Mix', creditsPer5s: 45, available: true },
      { id: 'budget', label: 'Low price', creditsPer5s: 20, available: true },
      { id: 'good', label: 'Good quality', creditsPer5s: 70, available: true },
      { id: 'best', label: 'Best quality', creditsPer5s: 135, available: false },
    ]);
    expect(JSON.stringify(list)).not.toMatch(PROVIDER_NAMES);
    expect(TIER_UNAVAILABLE_MESSAGE).not.toMatch(PROVIDER_NAMES);
  });
});

describe('FR-22 routing', () => {
  it('skips offline, unhealthy, disabled and unfitting engines; at most 2 fallbacks', () => {
    const t = tier();
    t.engines[1].enabled = false;
    const c = tierCandidates(t, { aspect: '9:16' }, (e) =>
      e.provider === 'veo' ? { available: false, healthy: true } : ok(),
    );
    expect(c.map((e) => e.model)).toEqual(['fal-ai/bytedance/seedance/v1/pro', 'bytedance/seedance-1-pro']);
    expect(tierCandidates(tier(), {}, ok)).toHaveLength(3);
    expect(tierCandidates(tier(), {}, (e) => ({ available: true, healthy: e.provider !== 'fal' })).map((e) => e.provider)).toEqual(['veo', 'replicate']);
    // Veo makes no 1:1 clips.
    expect(tierCandidates(tier(), { aspect: '1:1' }, ok)[0].provider).toBe('fal');
  });

  it('counts engines already tried against the limit', () => {
    const tried = [
      { provider: 'veo', model: 'veo-3.1-fast-generate-preview' },
      { provider: 'fal', model: 'fal-ai/kling-video/v2.5-turbo/pro' },
    ];
    const c = tierCandidates(tier(), {}, ok, tried);
    expect(c.map((e) => e.model)).toEqual(['fal-ai/bytedance/seedance/v1/pro']);
    expect(tierCandidates(tier(), {}, ok, [...tried, { provider: 'x', model: 'y' }])).toEqual([]);
  });

  it('falls back to the next engine and logs every attempt', async () => {
    const log: any[] = [];
    const out = await routeTierStart(
      tierCandidates(tier(), {}, ok),
      async (e) => {
        if (e.provider === 'veo') throw new Error('prompt refused by safety filter');
        return { jobId: `${e.provider}-job` };
      },
      (entry) => {
        log.push(entry);
      },
    );
    expect(out.engine.provider).toBe('fal');
    expect(out.fallbacks).toBe(1);
    expect(out.result.jobId).toBe('fal-job');
    expect(log).toEqual([
      { provider: 'veo', model: 'veo-3.1-fast-generate-preview', ok: false, reason: 'prompt refused by safety filter' },
      { provider: 'fal', model: 'fal-ai/kling-video/v2.5-turbo/pro', ok: true },
    ]);
  });

  it('throws a customer-safe error when every engine fails', async () => {
    const err = await routeTierStart(
      tierCandidates(tier(), {}, ok),
      async () => {
        throw new Error('Veo quota exceeded');
      },
      () => undefined,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(TierExhaustedError);
    expect(err.message).toBe(TIER_UNAVAILABLE_MESSAGE);
    expect(err.reasons).toHaveLength(3);
  });

  it('fallback rate per provider', () => {
    expect(
      fallbackRates([
        { provider: 'veo', attempts: 10, failures: 1 },
        { provider: 'fal', attempts: 4, failures: 2 },
        { provider: 'runway', attempts: 0, failures: 0 },
      ]),
    ).toEqual([
      { provider: 'fal', attempts: 4, failures: 2, fallbackRate: 0.5 },
      { provider: 'veo', attempts: 10, failures: 1, fallbackRate: 0.1 },
      { provider: 'runway', attempts: 0, failures: 0, fallbackRate: 0 },
    ]);
  });
});
