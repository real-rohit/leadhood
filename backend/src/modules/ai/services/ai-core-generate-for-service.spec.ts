/**
 * generateForService route resolution (owner request 2026-11-03: the AI Agent on Claude Haiku
 * when the org chooses it, Gemini exactly as before otherwise). Providers are mocked; the
 * database returns one organizations row with the given aiSettings.
 */
const geminiGenerate = jest.fn();
const claudeGenerate = jest.fn();
const openaiGenerate = jest.fn();
const geminiConfigs: any[] = [];
const claudeConfigs: any[] = [];
const openaiConfigs: any[] = [];

jest.mock('../providers/gemini.provider.js', () => ({
  GeminiProvider: jest.fn().mockImplementation((config: any) => {
    geminiConfigs.push(config);
    return { generateText: geminiGenerate };
  }),
}));
jest.mock('../providers/claude.provider.js', () => ({
  ClaudeProvider: jest.fn().mockImplementation((config: any) => {
    claudeConfigs.push(config);
    return { generateText: claudeGenerate };
  }),
}));
jest.mock('../providers/openai.provider.js', () => ({
  OpenAIProvider: jest.fn().mockImplementation((config: any) => {
    openaiConfigs.push(config);
    return { generateText: openaiGenerate };
  }),
}));

import { AiCoreService } from './ai-core.service.js';
import { abortSignalContext } from './abort-context.js';
import { PROMPT_CACHE_BREAK } from '../utils/prompt-cache-split.util.js';

const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };
const ok = (text: string) => ({ text, usage });

function service(aiSettings: Record<string, unknown>) {
  const inserted: any[] = [];
  const where = jest.fn(async () => [{ settings: { aiSettings } }]);
  const from = jest.fn(() => ({ where }));
  const select = jest.fn(() => ({ from }));
  const returning = jest.fn(async () => [{ id: 'log-1' }]);
  const values = jest.fn((v: any) => {
    inserted.push(v);
    return { returning };
  });
  const insert = jest.fn(() => ({ values }));
  const db = { db: { select, insert } } as any;
  const redis = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    getClient: () => ({ incrbyfloat: jest.fn(async () => undefined), expire: jest.fn(async () => undefined) }),
  } as any;
  const events = { emit: jest.fn() } as any;
  const svc = new AiCoreService(redis, db, events, {} as any);
  return { svc, inserted };
}

beforeEach(() => {
  geminiGenerate.mockReset();
  claudeGenerate.mockReset();
  openaiGenerate.mockReset();
  geminiConfigs.length = 0;
  claudeConfigs.length = 0;
  openaiConfigs.length = 0;
  delete process.env.ANTHROPIC_API_KEY;
});

const messages = [{ role: 'user' as const, content: 'hi', raw: true }];

describe('generateForService — AI Agent routing', () => {
  it('no assistant route but a Claude key: Claude Haiku by default (owner rule: text on Claude)', async () => {
    const { svc, inserted } = service({
      provider: 'gemini',
      providerKeys: { claude: 'sk-ant', gemini: 'g-key' },
      serviceModels: { replies: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    claudeGenerate.mockResolvedValue(ok('claude says'));
    const res = await svc.generateForService('org-1', 'staff_assistant', messages, 'SYS', {
      tools: [],
      userId: 'user-1',
    });
    expect(res).toMatchObject({ text: 'claude says', provider: 'claude', model: 'claude-haiku-5-5' });
    expect(geminiGenerate).not.toHaveBeenCalled();
    expect(claudeConfigs[0]).toMatchObject({ apiKey: 'sk-ant', model: 'claude-haiku-5-5', effort: 'low' });
    expect(inserted[0]).toMatchObject({ userId: 'user-1', operationType: 'staff_assistant', provider: 'claude' });
  });

  it('no assistant route and no Claude key: the Gemini shim with assistantModel()', async () => {
    const { svc, inserted } = service({ provider: 'gemini', providerKeys: { gemini: 'g-key' } });
    geminiGenerate.mockResolvedValue(ok('gemini says'));
    const res = await svc.generateForService('org-1', 'staff_assistant', messages, 'SYS', { tools: [], userId: 'user-1' });
    expect(res).toMatchObject({ text: 'gemini says', provider: 'gemini', model: 'gemini-3.1-flash-lite' });
    expect(claudeGenerate).not.toHaveBeenCalled();
    expect(geminiConfigs).toEqual([{ apiKey: 'g-key', model: 'gemini-3.1-flash-lite' }]);
    // Exactly the old call: (prompt, system, tools), no forceJson.
    expect(geminiGenerate).toHaveBeenCalledWith(messages, 'SYS', []);
    expect(inserted[0]).toMatchObject({ userId: 'user-1', operationType: 'staff_assistant', provider: 'gemini' });
    expect(inserted[0].metadata.prompt).toBeDefined();
  });

  it('no assistant route but assistantModel saved: that Gemini model', async () => {
    const { svc } = service({ provider: 'gemini', apiKey: 'g-old', assistantModel: 'gemini-3.5-flash' });
    geminiGenerate.mockResolvedValue(ok('x'));
    const res = await svc.generateForService('org-1', 'staff_assistant_draft', messages, 'SYS');
    expect(res.model).toBe('gemini-3.5-flash');
    expect(geminiConfigs[0]).toEqual({ apiKey: 'g-old', model: 'gemini-3.5-flash' });
  });

  it('a plain string prompt reaches the shim as one raw user turn', async () => {
    const { svc } = service({ providerKeys: { gemini: 'g' } });
    geminiGenerate.mockResolvedValue(ok('x'));
    await svc.generateForService('org-1', 'staff_assistant_restate', 'say it again', 'SYS');
    expect(geminiGenerate).toHaveBeenCalledWith([{ role: 'user', content: 'say it again', raw: true }], 'SYS', undefined);
  });

  it('no Gemini key, no Claude key and no route: the old error, no Claude call', async () => {
    const { svc } = service({ provider: 'claude' });
    await expect(svc.generateForService('org-1', 'staff_assistant', messages, 'SYS')).rejects.toThrow(
      /Gemini API key is needed for the AI Agent/,
    );
    expect(claudeGenerate).not.toHaveBeenCalled();
  });

  it('saved assistant route: Claude with its key, model, effort and forceJson; no bodies logged', async () => {
    const { svc, inserted } = service({
      provider: 'gemini',
      providerKeys: { gemini: 'g', claude: 'sk-ant' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5', effort: 'medium' } },
    });
    claudeGenerate.mockResolvedValue({ text: '{"drafts":[]}', usage: { ...usage, cachedTokens: 4 } });
    const tools = [{ type: 'function' as const, function: { name: 't', description: '', parameters: {} } }];
    const system = `A${PROMPT_CACHE_BREAK}B`;
    const res = await svc.generateForService('org-1', 'staff_assistant_autopilot', messages, system, {
      tools,
      forceJson: true,
      userId: 'user-2',
    });
    expect(res).toMatchObject({ text: '{"drafts":[]}', provider: 'claude', model: 'claude-haiku-5-5' });
    expect(geminiGenerate).not.toHaveBeenCalled();
    expect(claudeConfigs[0]).toMatchObject({ apiKey: 'sk-ant', model: 'claude-haiku-5-5', effort: 'medium' });
    // The cache-break marker is kept for Claude (its prompt cache splits on it).
    expect(claudeGenerate).toHaveBeenCalledWith(messages, system, tools, true, undefined);
    expect(inserted[0]).toMatchObject({ userId: 'user-2', provider: 'claude', model: 'claude-haiku-5-5', cachedTokens: 4 });
    expect(inserted[0].metadata.prompt).toBeUndefined();
    expect(inserted[0].metadata.response).toBeUndefined();
    expect(inserted[0].metadata).toMatchObject({ service: 'assistant', promptChars: expect.any(Number), promptSha256: expect.any(String) });
  });

  it('saved route whose Claude key is gone: the main provider instead of a 401', async () => {
    const { svc } = service({
      provider: 'openai',
      apiKey: 'o-key',
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    openaiGenerate.mockResolvedValue(ok('openai'));
    const res = await svc.generateForService('org-1', 'staff_assistant', messages, 'S');
    expect(res.provider).toBe('openai');
    expect(claudeGenerate).not.toHaveBeenCalled();
    expect(geminiGenerate).not.toHaveBeenCalled();
  });

  it('photos never route: staff_assistant_photo is no assistant job', async () => {
    const { svc } = service({
      provider: 'openai',
      apiKey: 'o',
      providerKeys: { claude: 'c' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    openaiGenerate.mockResolvedValue(ok('main'));
    const res = await svc.generateForService('org-1', 'staff_assistant_photo', messages, 'S');
    expect(res.provider).toBe('openai');
  });

  it('runs the provider call under a signal that combines the timeout with the turn signal', async () => {
    const { svc } = service({
      providerKeys: { claude: 'c' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    let seen: AbortSignal | undefined;
    claudeGenerate.mockImplementation(async () => {
      seen = abortSignalContext.getStore();
      return ok('x');
    });
    const turn = new AbortController();
    await abortSignalContext.run(turn.signal, () =>
      svc.generateForService('org-1', 'staff_assistant', messages, 'S', { timeoutMs: 5000 }),
    );
    expect(seen).toBeInstanceOf(AbortSignal);
    expect(seen?.aborted).toBe(false);
    turn.abort();
    expect(seen?.aborted).toBe(true);
  });

  it('a timed-out call throws "took too long" and never tries the fallback provider', async () => {
    const { svc } = service({
      fallbackEnabled: true,
      fallbackProvider: 'openai',
      providerKeys: { claude: 'c', openai: 'o' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    claudeGenerate.mockImplementation(
      () =>
        new Promise((_, reject) => {
          const s = abortSignalContext.getStore()!;
          s.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    await expect(
      svc.generateForService('org-1', 'staff_assistant', messages, 'S', { timeoutMs: 20 }),
    ).rejects.toThrow(/took too long/);
    expect(openaiGenerate).not.toHaveBeenCalled();
  });

  it('the fallback try runs under its own fresh per-call timeout, not the first attempt\'s', async () => {
    const { svc } = service({
      provider: 'gemini',
      fallbackEnabled: true,
      fallbackProvider: 'openai',
      providerKeys: { claude: 'c', openai: 'o', gemini: 'g' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    let first: AbortSignal | undefined;
    let second: AbortSignal | undefined;
    claudeGenerate.mockImplementation(async () => {
      first = abortSignalContext.getStore();
      throw new Error('Claude Error 529: overloaded');
    });
    openaiGenerate.mockImplementation(async () => {
      second = abortSignalContext.getStore();
      return ok('fallback');
    });
    const res = await svc.generateForService('org-1', 'staff_assistant', messages, 'S', { timeoutMs: 5000 });
    expect(res.provider).toBe('openai');
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).toBeInstanceOf(AbortSignal);
    expect(second).not.toBe(first);
    expect(second?.aborted).toBe(false);
  });

  it('an aborted turn signal is final: no fallback try', async () => {
    const { svc } = service({
      fallbackEnabled: true,
      fallbackProvider: 'openai',
      providerKeys: { claude: 'c', openai: 'o' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    const turn = new AbortController();
    claudeGenerate.mockImplementation(async () => {
      turn.abort();
      throw new Error('aborted');
    });
    await expect(
      abortSignalContext.run(turn.signal, () =>
        svc.generateForService('org-1', 'staff_assistant', messages, 'S', { timeoutMs: 5000 }),
      ),
    ).rejects.toThrow(/took too long/);
    expect(openaiGenerate).not.toHaveBeenCalled();
  });

  it('a provider error with fallbackEnabled: one try on the fallback provider, then the answer', async () => {
    const { svc, inserted } = service({
      provider: 'gemini',
      fallbackEnabled: true,
      fallbackProvider: 'openai',
      providerKeys: { claude: 'c', openai: 'o', gemini: 'g' },
      serviceModels: { assistant: { provider: 'claude', model: 'claude-haiku-5-5' } },
    });
    claudeGenerate.mockRejectedValue(new Error('Claude Error 529: overloaded'));
    openaiGenerate.mockResolvedValue(ok('fallback'));
    const res = await svc.generateForService('org-1', 'staff_assistant', messages, 'S');
    expect(res).toMatchObject({ text: 'fallback', provider: 'openai' });
    expect(claudeGenerate).toHaveBeenCalledTimes(1);
    expect(inserted[0].metadata.fallback).toBe(true);
  });
});
