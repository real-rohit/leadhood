/**
 * AiCoreService wiring of the atomic credit reservation: every paid call reserves ('call'), a job
 * estimate reserves once ('job'), a plain "is AI off?" probe never reserves, and the reservation
 * is settled with the real credits when the call is logged (0 on a cache hit).
 */
const claudeGenerate = jest.fn();
jest.mock('../providers/claude.provider.js', () => ({
  ClaudeProvider: jest
    .fn()
    .mockImplementation(() => ({ generateText: claudeGenerate })),
}));

import { AiCoreService } from './ai-core.service.js';
import { DEFAULT_AI_PLATFORM } from '../utils/ai-platform.util.js';
import { DEFAULT_AI_CREDITS } from '../utils/ai-credits.util.js';

function service(cached: string | null = null) {
  const aiSettings = {
    provider: 'claude',
    providerKeys: { claude: 'c' },
    model: 'claude-haiku-5-5',
  };
  const where = jest.fn(async () => [{ settings: { aiSettings } }]);
  const db = {
    db: {
      select: jest.fn(() => ({ from: () => ({ where }) })),
      insert: jest.fn(() => ({
        values: () => ({
          returning: async () => [{ id: 'log-1', userId: null }],
        }),
      })),
    },
  } as any;
  const redis = {
    get: jest.fn(async (k: string) =>
      k.startsWith('ai:cache:') ? cached : null,
    ),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    getClient: () => ({
      incrbyfloat: jest.fn(async () => '0'),
      expire: jest.fn(async () => 1),
      get: jest.fn(async () => null),
    }),
  } as any;
  const platform = {
    platform: jest.fn(async () => DEFAULT_AI_PLATFORM),
    credits: jest.fn(async () => DEFAULT_AI_CREDITS),
  };
  const credits = {
    assertCanSpend: jest.fn(async () => undefined),
    settleReservation: jest.fn(async () => undefined),
    billedBy: jest.fn(async () => 'platform'),
    creditsFor: jest.fn(async () => 2),
    claimOnboarding: jest.fn(
      async (_o: string, _op: string, _c: number, b: string) => b,
    ),
    record: jest.fn(async () => undefined),
    agentOnboardingOpen: jest.fn(async () => false),
  };
  const svc = new AiCoreService(
    redis,
    db,
    { emit: jest.fn() } as any,
    {} as any,
    platform as any,
    credits as any,
  );
  return { svc, credits };
}

beforeEach(() => claudeGenerate.mockReset());

describe('credit reservation wiring', () => {
  it('a paid call reserves before it runs and settles with its real credits after it is logged', async () => {
    const { svc, credits } = service();
    claudeGenerate.mockResolvedValue({
      text: 'hi',
      usage: { promptTokens: 100, completionTokens: 10, totalTokens: 110 },
    });
    await svc.generateText('org-1', 'chat_reply', 'hello', 'SYS', false);
    expect(credits.assertCanSpend).toHaveBeenCalledTimes(1);
    expect((credits.assertCanSpend.mock.calls[0] as unknown[])[5]).toBe('call');
    expect(credits.settleReservation).toHaveBeenCalledWith(
      'org-1',
      'chat_reply',
      2,
    );
  });

  it('a cache hit frees the reservation with 0 credits', async () => {
    const { svc, credits } = service(JSON.stringify({ text: 'cached' }));
    await svc.generateText('org-1', 'chat_reply', 'hello', 'SYS', true);
    expect(claudeGenerate).not.toHaveBeenCalled();
    expect(credits.settleReservation).toHaveBeenCalledWith(
      'org-1',
      'chat_reply',
      0,
    );
  });

  it('"is AI off?" only checks, never reserves', async () => {
    const { svc, credits } = service();
    expect(await svc.aiStopReason('org-1')).toBeNull();
    expect(
      (credits.assertCanSpend.mock.calls[0] as unknown[])[5],
    ).toBeUndefined();
  });

  it('a job estimate reserves once as a job (no extra call reservation)', async () => {
    const { svc, credits } = service();
    await svc.assertCreditsFor('org-1', 1.5, 'studio_render');
    expect(credits.assertCanSpend).toHaveBeenCalledTimes(1);
    const args = credits.assertCanSpend.mock.calls[0] as unknown[];
    expect(args[3]).toBeGreaterThan(0);
    expect(args[5]).toBe('job');
  });

  it('a media request with a price reserves once (job), without a price once (call)', async () => {
    const { svc, credits } = service();
    await svc.assertMediaSpend('org-1', 'studio_voiceover', 0.2);
    expect(
      credits.assertCanSpend.mock.calls.map((c) => (c as unknown[])[5]),
    ).toEqual(['job']);
    credits.assertCanSpend.mockClear();
    await svc.assertMediaSpend('org-1', 'studio_voiceover');
    expect(
      credits.assertCanSpend.mock.calls.map((c) => (c as unknown[])[5]),
    ).toEqual(['call']);
  });
});
