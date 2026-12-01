/**
 * A call that times out / aborts after the request went out may still be billed by the vendor:
 * it is logged in ai_usage_logs with an ESTIMATED Leadhood-paid cost (credits 0, metadata
 * { timedOut, estimated }), so our logs match the vendor bill. Providers are mocked.
 */
const geminiGenerate = jest.fn();
const claudeGenerate = jest.fn();

jest.mock('../providers/gemini.provider.js', () => ({
  GeminiProvider: jest
    .fn()
    .mockImplementation(() => ({ generateText: geminiGenerate })),
}));
jest.mock('../providers/claude.provider.js', () => ({
  ClaudeProvider: jest
    .fn()
    .mockImplementation(() => ({ generateText: claudeGenerate })),
}));

import { AiCoreService } from './ai-core.service.js';
import { abortSignalContext } from './abort-context.js';

function service(
  aiSettings: Record<string, unknown>,
  billedBy: string | null = 'platform',
) {
  const inserted: any[] = [];
  const where = jest.fn(async () => [{ settings: { aiSettings } }]);
  const select = jest.fn(() => ({ from: () => ({ where }) }));
  const values = jest.fn((v: any) => {
    inserted.push(v);
    return { returning: async () => [{ id: 'log-1' }] };
  });
  const db = { db: { select, insert: jest.fn(() => ({ values })) } } as any;
  const redis = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    getClient: () => ({
      incrbyfloat: jest.fn(async () => undefined),
      expire: jest.fn(async () => undefined),
    }),
  } as any;
  const credits = billedBy
    ? {
        billedBy: jest.fn(async () => billedBy),
        settleReservation: jest.fn(async () => undefined),
        assertCanSpend: jest.fn(async () => undefined),
        creditsFor: jest.fn(async () => 0),
        claimOnboarding: jest.fn(
          async (_o: string, _op: string, _c: number, b: string) => b,
        ),
        record: jest.fn(async () => undefined),
        agentOnboardingOpen: jest.fn(async () => false),
      }
    : undefined;
  const svc = new AiCoreService(
    redis,
    db,
    { emit: jest.fn() } as any,
    {} as any,
    undefined,
    credits as any,
  );
  return { svc, inserted, credits };
}

const hang = () =>
  new Promise((_, reject) => {
    const s = abortSignalContext.getStore()!;
    s.addEventListener('abort', () =>
      reject(new DOMException('This operation was aborted', 'AbortError')),
    );
  });

const messages = [
  { role: 'user' as const, content: 'x'.repeat(40_000), raw: true },
];

beforeEach(() => {
  geminiGenerate.mockReset();
  claudeGenerate.mockReset();
});

describe('timed-out AI calls are logged with an estimated Leadhood-paid cost', () => {
  it('generateForService: the per-call timeout fires → estimated row, 0 credits, still throws "took too long"', async () => {
    const { svc, inserted, credits } = service({
      providerKeys: { claude: 'c' },
      serviceModels: {
        assistant: { provider: 'claude', model: 'claude-haiku-5-5' },
      },
    });
    claudeGenerate.mockImplementation(hang);
    await expect(
      svc.generateForService('org-1', 'staff_assistant', messages, 'SYS', {
        timeoutMs: 20,
      }),
    ).rejects.toThrow(/took too long/);
    expect(inserted).toHaveLength(1);
    const row = inserted[0];
    expect(row).toMatchObject({
      operationType: 'staff_assistant',
      provider: 'claude',
      credits: '0',
      billedBy: 'platform',
    });
    expect(parseFloat(row.costEstimate)).toBeGreaterThan(0);
    expect(row.metadata).toMatchObject({
      failed: true,
      timedOut: true,
      estimated: true,
      billedNotCharged: true,
      code: 'TIMEOUT',
    });
    expect(row.metadata.estimate.promptChars).toBeGreaterThanOrEqual(40_000);
    // The call's credit reservation is freed with 0 credits.
    expect(credits!.settleReservation).toHaveBeenCalledWith(
      'org-1',
      'staff_assistant',
      0,
    );
  });

  it('the Gemini shim (no route): the aborted call is logged too', async () => {
    const { svc, inserted } = service({ providerKeys: { gemini: 'g' } });
    geminiGenerate.mockImplementation(hang);
    await expect(
      svc.generateForService('org-1', 'staff_assistant', messages, 'SYS', {
        timeoutMs: 20,
      }),
    ).rejects.toThrow(/took too long/);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ provider: 'gemini', credits: '0' });
    expect(inserted[0].metadata).toMatchObject({
      timedOut: true,
      estimated: true,
    });
    expect(parseFloat(inserted[0].costEstimate)).toBeGreaterThan(0);
  });

  it('generateText: an SDK timeout error is logged with an estimate', async () => {
    const { svc, inserted } = service({
      provider: 'claude',
      providerKeys: { claude: 'c' },
      model: 'claude-haiku-5-5',
    });
    const err = Object.assign(new Error('Request timed out.'), {
      name: 'APIConnectionTimeoutError',
    });
    claudeGenerate.mockRejectedValue(err);
    await expect(
      svc.generateText('org-1', 'chat_reply', 'y'.repeat(8000), 'SYS', false),
    ).rejects.toThrow(/timed out/);
    const row = inserted.find((r) => r.metadata?.timedOut);
    expect(row).toBeDefined();
    expect(row).toMatchObject({ operationType: 'chat_reply', credits: '0' });
    expect(parseFloat(row.costEstimate)).toBeGreaterThan(0);
  });

  it("BYOK: the vendor bills the org's own key, so the row costs Leadhood nothing", async () => {
    const { svc, inserted } = service(
      {
        providerKeys: { claude: 'c' },
        serviceModels: {
          assistant: { provider: 'claude', model: 'claude-haiku-5-5' },
        },
      },
      'byok',
    );
    claudeGenerate.mockImplementation(hang);
    await expect(
      svc.generateForService('org-1', 'staff_assistant', messages, 'SYS', {
        timeoutMs: 20,
      }),
    ).rejects.toThrow();
    expect(inserted[0]).toMatchObject({
      billedBy: 'byok',
      credits: '0',
      costEstimate: '0.000000',
    });
    expect(inserted[0].metadata).toMatchObject({
      timedOut: true,
      estimated: true,
    });
    expect(inserted[0].metadata.billedNotCharged).toBeUndefined();
  });

  it('an ordinary provider error is not a timeout row', async () => {
    const { svc, inserted } = service({
      providerKeys: { claude: 'c' },
      serviceModels: {
        assistant: { provider: 'claude', model: 'claude-haiku-5-5' },
      },
    });
    claudeGenerate.mockRejectedValue(
      new Error('Claude Error 400: bad request'),
    );
    await expect(
      svc.generateForService('org-1', 'staff_assistant', messages, 'SYS', {
        timeoutMs: 5000,
      }),
    ).rejects.toThrow(/400/);
    expect(inserted.filter((r) => r.metadata?.timedOut)).toHaveLength(0);
  });
});
