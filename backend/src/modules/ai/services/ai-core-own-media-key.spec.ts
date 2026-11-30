/**
 * Voice / video vendor keys (fal, Runway, ElevenLabs, ...): a job run with a key the org saved
 * itself is billed to the org's own key ('byok', 0 credits), never as Leadhood's platform key.
 */
import { AiCoreService } from './ai-core.service.js';
import {
  DEFAULT_AI_PLATFORM,
  type AiPlatformSettings,
} from '../utils/ai-platform.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';

function service(
  aiSettings: Record<string, unknown>,
  platform: Partial<AiPlatformSettings>,
) {
  const inserted: any[] = [];
  const where = jest.fn(async () => [{ settings: { aiSettings } }]);
  const select = jest.fn(() => ({ from: () => ({ where }) }));
  const values = jest.fn((v: any) => {
    inserted.push(v);
    return Object.assign(Promise.resolve(), {
      returning: async () => [{ id: 'log-1', ...v }],
    });
  });
  const db = { db: { select, insert: () => ({ values }) } } as any;
  const redis = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    getClient: () => ({
      incrbyfloat: jest.fn(async () => '0'),
      expire: jest.fn(async () => undefined),
    }),
  } as any;
  const aiPlatform = {
    platform: jest.fn(async () => ({
      ...DEFAULT_AI_PLATFORM,
      enabled: true,
      ...platform,
    })),
    credits: jest.fn(async () => ({ mediaPrices: {}, exemptOrgIds: [] })),
  };
  const aiCredits = {
    billedBy: jest.fn(async (_o: string, source: string) =>
      source === 'byok' ? 'byok' : source === 'org' ? 'org' : 'platform',
    ),
    creditsFor: jest.fn(async (usd: number, billedBy: string) =>
      billedBy === 'byok' ? 0 : usd * 100,
    ),
    claimOnboarding: jest.fn(
      async (_o: string, _op: string, _c: number, billedBy: string) => billedBy,
    ),
    record: jest.fn(async () => undefined),
    settleReservation: jest.fn(async () => undefined),
    agentOnboardingOpen: jest.fn(async () => false),
  };
  const svc = new AiCoreService(
    redis,
    db,
    { emit: jest.fn() } as any,
    {} as any,
    aiPlatform as any,
    aiCredits as any,
  );
  return { svc, inserted, aiCredits };
}

afterEach(() => {
  delete process.env.FAL_API_KEY;
  jest.restoreAllMocks();
});

describe('AiCoreService.videoProviderKeyInfo', () => {
  it("Leadhood's platform key is not the org's own (credits are charged)", async () => {
    const { svc } = service(
      { mediaKeys: { fal: 'org-fal' } },
      { byokMode: 'off', ai: { mediaKeys: { fal: 'platform-fal' } } },
    );
    expect(await svc.videoProviderKeyInfo(ORG, 'fal')).toEqual({
      key: 'platform-fal',
      ownKey: false,
    });
  });

  it('the server env key is the platform key', async () => {
    process.env.FAL_API_KEY = 'env-fal';
    const { svc } = service({}, { byokMode: 'off', ai: {} });
    expect(await svc.videoProviderKeyInfo(ORG, 'fal')).toEqual({
      key: 'env-fal',
      ownKey: false,
    });
  });

  it("BYOK: the org's own saved key is its own", async () => {
    const { svc } = service(
      { providerKeys: { gemini: 'org-gemini' }, mediaKeys: { fal: 'org-fal' } },
      { byokMode: 'optional', ai: { mediaKeys: { fal: 'platform-fal' } } },
    );
    expect(await svc.videoProviderKeyInfo(ORG, 'fal')).toEqual({
      key: 'org-fal',
      ownKey: true,
    });
  });

  it('a key that falls back to one the org saved itself is its own, even on the platform', async () => {
    const { svc } = service(
      { providerKeys: { fal: 'org-fal' } },
      { byokMode: 'off', ai: {} },
    );
    jest.spyOn(svc, 'getVideoProviderKey').mockResolvedValue('org-fal');
    expect(await svc.videoProviderKeyInfo(ORG, 'fal')).toEqual({
      key: 'org-fal',
      ownKey: true,
    });
  });

  it('no key: null', async () => {
    const { svc } = service({}, { byokMode: 'off', ai: {} });
    expect(await svc.videoProviderKeyInfo(ORG, 'runway')).toBeNull();
  });
});

describe('AiCoreService media usage with the org own key', () => {
  it('logExternalMediaUsage({ ownKey }) is billed byok with 0 credits; without it, platform credits', async () => {
    const { svc, inserted, aiCredits } = service(
      {},
      { byokMode: 'off', ai: {} },
    );
    await svc.logExternalMediaUsage(ORG, {
      operationType: 'video_studio_ai_video',
      provider: 'fal',
      model: 'kling',
      costUsd: 0.5,
      ownKey: true,
    });
    expect(inserted[0]).toMatchObject({ billedBy: 'byok', credits: '0.0000' });
    expect(inserted[0].metadata.keySource).toBe('own');
    expect(aiCredits.record).toHaveBeenCalledTimes(0);

    await svc.logExternalMediaUsage(ORG, {
      operationType: 'video_studio_ai_video',
      provider: 'fal',
      model: 'kling',
      costUsd: 0.5,
    });
    expect(inserted[1]).toMatchObject({
      billedBy: 'platform',
      credits: '50.0000',
    });
    expect(inserted[1].metadata.keySource).toBeUndefined();
    expect(aiCredits.record).toHaveBeenCalledWith(ORG, 50, 'platform');
  });

  it('logMediaUsage({ ownKey }) is billed byok with 0 credits', async () => {
    const { svc, inserted } = service({}, { byokMode: 'off', ai: {} });
    await svc.logMediaUsage(ORG, {
      operationType: 'video_studio_translate',
      vendor: 'elevenlabs',
      model: 'dubbing',
      costUsd: 2.2,
      ownKey: true,
    });
    expect(inserted[0]).toMatchObject({ billedBy: 'byok', credits: '0.0000' });
  });

  it('assertStudioSpendAllowed({ ownKey }) asks for 0 credits', async () => {
    const { svc } = service({}, { byokMode: 'off', ai: {} });
    const credits = jest
      .spyOn(svc, 'assertCreditsFor')
      .mockResolvedValue(undefined);
    await svc.assertStudioSpendAllowed(ORG, 3, 'video_studio_ai_video', {
      ownKey: true,
    });
    expect(credits).toHaveBeenCalledWith(ORG, 0, 'video_studio_ai_video', undefined);
    await svc.assertStudioSpendAllowed(ORG, 3, 'video_studio_ai_video');
    expect(credits).toHaveBeenLastCalledWith(ORG, 3, 'video_studio_ai_video', undefined);
    await svc.assertStudioSpendAllowed(ORG, 3, 'video_studio_ai_video', { reservationId: 'hold-1' });
    expect(credits).toHaveBeenLastCalledWith(ORG, 3, 'video_studio_ai_video', 'hold-1');
  });
});
