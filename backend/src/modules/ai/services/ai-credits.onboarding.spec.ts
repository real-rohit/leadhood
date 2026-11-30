import { AiCreditsService } from './ai-credits.service.js';
import { DEFAULT_AI_CREDITS, type AiCreditsSettings } from '../utils/ai-credits.util.js';

/** Onboarding paid by Leadhood (§9.1): claim under the cap, then normal credits. */
function setup(opts: { createdAt?: Date; completedAt?: string; used?: number; settings?: Partial<AiCreditsSettings> } = {}) {
  const store = new Map<string, number>();
  if (opts.used !== undefined) store.set('ai:credits:onboarding:org1', opts.used);
  const client = {
    exists: jest.fn(async (k: string) => (store.has(k) ? 1 : 0)),
    set: jest.fn(async (k: string, v: string) => {
      if (!store.has(k)) store.set(k, parseFloat(v));
      return 'OK';
    }),
    incrbyfloat: jest.fn(async (k: string, n: number) => {
      store.set(k, (store.get(k) ?? 0) + n);
      return String(store.get(k));
    }),
  };
  const redis = {
    getClient: () => client,
    get: jest.fn(async (k: string) => (store.has(k) ? String(store.get(k)) : null)),
    set: jest.fn(async (k: string, v: string) => store.set(k, parseFloat(v))),
    del: jest.fn(async () => 1),
  };
  const org = { createdAt: opts.createdAt ?? new Date(Date.now() - 2 * 24 * 3600 * 1000), settings: { onboarding: { completedAt: opts.completedAt } } };
  // select().from().where() → [org] (onboarding info); the sum query → [{ n: '0' }].
  const db = {
    db: {
      select: jest.fn((fields: Record<string, unknown>) => ({
        from: () => ({ where: async () => ('createdAt' in fields ? [org] : [{ n: '0' }]) }),
      })),
    },
  };
  const settings: AiCreditsSettings = { ...DEFAULT_AI_CREDITS, ...(opts.settings || {}) };
  const platform = { credits: jest.fn(async () => settings) };
  const svc = new AiCreditsService(db as any, redis as any, platform as any, {} as any);
  return { svc, store };
}

describe('claimOnboarding', () => {
  it('a tagged call in the window is billed to onboarding and counted separately', async () => {
    const { svc, store } = setup();
    expect(await svc.claimOnboarding('org1', 'product_profile', 10, 'platform')).toBe('onboarding');
    expect(store.get('ai:credits:onboarding:org1')).toBe(10);
  });

  it('untagged operations, BYOK, exempt and zero-credit calls are left as they are', async () => {
    const { svc } = setup();
    expect(await svc.claimOnboarding('org1', 'chat_reply', 10, 'platform')).toBe('platform');
    expect(await svc.claimOnboarding('org1', 'product_profile', 10, 'byok')).toBe('byok');
    expect(await svc.claimOnboarding('org1', 'product_profile', 10, 'exempt')).toBe('exempt');
    expect(await svc.claimOnboarding('org1', 'product_profile', 0, 'platform')).toBe('platform');
  });

  it('after the cap the org pays (a call that would cross the cap is the org\'s)', async () => {
    const { svc, store } = setup({ used: 995 });
    expect(await svc.claimOnboarding('org1', 'embedding', 10, 'platform')).toBe('platform');
    expect(store.get('ai:credits:onboarding:org1')).toBe(995);
    expect(await svc.claimOnboarding('org1', 'embedding', 5, 'platform')).toBe('onboarding');
    expect(await svc.claimOnboarding('org1', 'embedding', 0.1, 'platform')).toBe('platform');
  });

  it('outside the window (days passed, or onboarding done) the org pays', async () => {
    const old = setup({ createdAt: new Date(Date.now() - 20 * 24 * 3600 * 1000) });
    expect(await old.svc.claimOnboarding('org1', 'product_profile', 10, 'platform')).toBe('platform');
    const done = setup({ completedAt: new Date(Date.now() - 3600 * 1000).toISOString() });
    expect(await done.svc.claimOnboarding('org1', 'product_profile', 10, 'platform')).toBe('platform');
  });

  it('switched off in Super Admin: nothing is claimed', async () => {
    const { svc } = setup({ settings: { onboarding: { ...DEFAULT_AI_CREDITS.onboarding, enabled: false } } });
    expect(await svc.claimOnboarding('org1', 'product_profile', 10, 'platform')).toBe('platform');
  });
});

describe('onboardingCovers (before the call)', () => {
  it('covers a tagged call under the cap, even when the org has no credits left', async () => {
    const { svc } = setup({ used: 100 });
    expect(await svc.onboardingCovers('org1', 'marketing_site_copy')).toBe(true);
    expect(await svc.onboardingCovers('org1', 'chat_reply')).toBe(false);
  });

  it('not at the cap', async () => {
    const { svc } = setup({ used: 1000 });
    expect(await svc.onboardingCovers('org1', 'product_profile')).toBe(false);
  });
});
