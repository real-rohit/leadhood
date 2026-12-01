/**
 * 2026-11-18: every Studio take failed at "Listen to the takes" because the word-timings model
 * (gemini-2.5-pro) was retired by Google (404). These specs simulate that 404 on the real Studio
 * word-timings call and check that the next live model answers, and that the usage row names it.
 */
import { AiCoreService } from './ai-core.service.js';
import { geminiModelRegistry } from '../utils/gemini-model-fallback.util.js';
import { STUDIO_OPS } from '../../video-studio/studio.types.js';

const RETIRED = (model: string) =>
  JSON.stringify({
    error: {
      code: 404,
      message: `This model models/${model} is no longer available to new users. Please update your code to use models/gemini-3.1-pro-preview instead.`,
      status: 'NOT_FOUND',
    },
  });

function service(orgSettings: Record<string, unknown>) {
  const where = jest.fn(async () => [{ settings: orgSettings }]);
  const leftJoin = jest.fn(() => ({ where }));
  const from = jest.fn(() => ({ where, leftJoin }));
  const select = jest.fn(() => ({ from }));
  const db = { db: { select } } as any;
  const svc = new AiCoreService({} as any, db, { emit: jest.fn() } as any, {} as any);
  const logged: Array<{ op: string; model: string }> = [];
  jest.spyOn(svc as any, 'assertSpendCapNotExceeded').mockResolvedValue(undefined);
  jest.spyOn(svc as any, 'resolveGeminiApiKey').mockResolvedValue('test-gemini-key');
  jest.spyOn(svc as any, 'logUsage').mockImplementation(async (...a: any[]) => {
    logged.push({ op: a[1], model: a[5] });
  });
  return { svc, logged };
}

const WORDS = [
  { w: 'Namaste', start: 0.1, end: 0.6 },
  { w: 'dosto', start: 0.7, end: 1.1 },
];

function mockGemini(dead: string[]) {
  const called: string[] = [];
  const fetchMock = jest.fn(async (url: string) => {
    if (url.includes('/models?')) {
      // models.list still names the retired model (Google keeps it for old keys).
      return new Response(
        JSON.stringify({
          models: ['gemini-2.5-pro', 'gemini-3.1-pro-preview', 'gemini-3.5-flash', 'gemini-2.5-flash-preview-tts'].map((id) => ({
            name: `models/${id}`,
            supportedGenerationMethods: ['generateContent'],
          })),
        }),
        { status: 200 },
      );
    }
    const model = decodeURIComponent(url.match(/models\/([^:]+):/)![1]);
    called.push(model);
    if (dead.includes(model)) return new Response(RETIRED(model), { status: 404 });
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(WORDS) }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
      }),
      { status: 200 },
    );
  });
  global.fetch = fetchMock as any;
  return called;
}

const realFetch = global.fetch;
beforeEach(() => geminiModelRegistry.reset());
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

describe('Studio word timings survive a retired model', () => {
  it('a 404 "no longer available" on the timing model: the next model answers', async () => {
    const called = mockGemini(['gemini-2.5-pro']);
    const { svc, logged } = service({ aiSettings: { provider: 'gemini' } });
    const out = await (svc as any).geminiWordTimings('org-1', Buffer.from('audio'), 'audio/mpeg', {
      operation: STUDIO_OPS.transcribe,
      model: 'gemini-2.5-pro',
    });
    expect(called).toEqual(['gemini-2.5-pro', 'gemini-3.1-pro-preview']);
    expect(out.model).toBe('gemini-3.1-pro-preview');
    expect(out.words.map((w: any) => w.w)).toEqual(['Namaste', 'dosto']);
    // The usage row (and its price) names the model that really answered.
    expect(logged).toEqual([{ op: STUDIO_OPS.transcribe, model: 'gemini-3.1-pro-preview' }]);

    // The dead model is skipped on the next take: no second 404.
    called.length = 0;
    await (svc as any).geminiWordTimings('org-1', Buffer.from('audio'), 'audio/mpeg', {
      operation: STUDIO_OPS.transcribe,
      model: 'gemini-2.5-pro',
    });
    expect(called).toEqual(['gemini-3.1-pro-preview']);
  });

  it("the owner's Studio pick (Settings → AI models) is used, and falls back too when it dies", async () => {
    const called = mockGemini(['gemini-3.1-pro-preview']);
    const { svc } = service({
      aiSettings: { provider: 'gemini' },
      videoStudio: { models: { timings: 'gemini-3.1-pro-preview' } },
    });
    const out = await (svc as any).geminiWordTimings('org-1', Buffer.from('audio'), 'audio/mpeg', {
      operation: STUDIO_OPS.transcribe,
      model: 'gemini-2.5-flash',
    });
    expect(called[0]).toBe('gemini-3.1-pro-preview');
    expect(out.model).not.toBe('gemini-3.1-pro-preview');
    expect(out.words).toHaveLength(2);
  });

  it('another error (rate limit) is not hidden by a model switch', async () => {
    global.fetch = jest.fn(async (url: string) =>
      url.includes('/models?')
        ? new Response(JSON.stringify({ models: [] }), { status: 200 })
        : new Response('{"error":{"code":400,"message":"API key not valid"}}', { status: 400 }),
    ) as any;
    const { svc } = service({ aiSettings: { provider: 'gemini' } });
    await expect(
      (svc as any).geminiWordTimings('org-1', Buffer.from('audio'), 'audio/mpeg', {
        operation: STUDIO_OPS.transcribe,
        model: 'gemini-3.1-pro-preview',
      }),
    ).rejects.toThrow('400');
  });
});
