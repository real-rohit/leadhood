/**
 * Costing audit 2026-11-12: calls that bypassed metering. Providers are mocked; the database
 * returns one organizations row with the given aiSettings and records every inserted log row.
 */
const claudeGenerate = jest.fn();
const openaiGenerate = jest.fn();

jest.mock('../providers/claude.provider.js', () => ({
  ClaudeProvider: jest.fn().mockImplementation(() => ({ generateText: claudeGenerate })),
}));
jest.mock('../providers/openai.provider.js', () => ({
  OpenAIProvider: jest.fn().mockImplementation(() => ({ generateText: openaiGenerate })),
}));

import { AiCoreService } from './ai-core.service.js';
import { claudeCallCostUsd } from '../utils/claude-pricing.util.js';

function service(aiSettings: Record<string, unknown>) {
  const inserted: any[] = [];
  const where = jest.fn(async () => [{ settings: { aiSettings } }]);
  const from = jest.fn(() => ({ where }));
  const select = jest.fn(() => ({ from }));
  const returning = jest.fn(async () => [{ id: 'log-1' }]);
  const values = jest.fn((v: any) => {
    inserted.push(v);
    return Object.assign(Promise.resolve(), { returning });
  });
  const insert = jest.fn(() => ({ values }));
  const db = { db: { select, insert } } as any;
  const redis = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    getClient: () => ({ incrbyfloat: jest.fn(async () => undefined), expire: jest.fn(async () => undefined) }),
  } as any;
  const svc = new AiCoreService(redis, db, { emit: jest.fn() } as any, {} as any);
  return { svc, inserted };
}

beforeEach(() => {
  claudeGenerate.mockReset();
  openaiGenerate.mockReset();
});

describe('AiCoreService costing', () => {
  it('a Groq call is priced (it was logged at $0)', async () => {
    openaiGenerate.mockResolvedValue({ text: 'ok', usage: { promptTokens: 1_000_000, completionTokens: 0, totalTokens: 1_000_000 } });
    const { svc, inserted } = service({ provider: 'groq', model: 'llama-3.3-70b-versatile', apiKey: 'gsk' });
    await svc.generateText('org-1', 'general_chat', 'hi', undefined, false);
    expect(inserted).toHaveLength(1);
    expect(Number(inserted[0].costEstimate)).toBeCloseTo(0.59, 6);
  });

  it('an OpenAI call uses the per-model price (gpt-4o was a flat $5 / $15 guess)', async () => {
    openaiGenerate.mockResolvedValue({ text: 'ok', usage: { promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 } });
    const { svc, inserted } = service({ provider: 'openai', model: 'gpt-4o', apiKey: 'sk' });
    await svc.generateText('org-1', 'general_chat', 'hi', undefined, false);
    expect(Number(inserted[0].costEstimate)).toBeCloseTo(12.5, 6);
  });

  it('a refused Claude answer is logged at its real cost, with 0 credits (never charged)', async () => {
    claudeGenerate.mockRejectedValue(
      Object.assign(new Error('Claude Error: refusal (cyber)'), { usage: { promptTokens: 100_000, completionTokens: 0, totalTokens: 100_000 } }),
    );
    const { svc, inserted } = service({ provider: 'claude', model: 'claude-sonnet-5', apiKey: 'sk-ant' });
    await expect(svc.generateText('org-1', 'general_chat', 'hi', undefined, false)).rejects.toThrow(/refusal/);
    const row = inserted.find((r) => r.metadata?.failed);
    expect(row).toBeDefined();
    expect(row.provider).toBe('claude');
    expect(Number(row.costEstimate)).toBeCloseTo(claudeCallCostUsd(row.model, { promptTokens: 100_000 }), 6);
    expect(Number(row.costEstimate)).toBeGreaterThan(0);
    expect(row.credits).toBe('0');
    expect(row.metadata.billedNotCharged).toBe(true);
  });

  it('Whisper is billed by audio length from verbose_json (it was logged at $0)', async () => {
    const realFetch = global.fetch;
    let form: FormData | null = null;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      form = init.body;
      return { ok: true, status: 200, json: async () => ({ text: 'namaste', duration: 120 }) };
    }) as any;
    try {
      const { svc, inserted } = service({});
      await (svc as any).transcribeWithWhisper('org-1', { provider: 'openai', apiKey: 'sk' }, Buffer.from('x'), 'a.ogg', 'audio/ogg');
      expect(form!.get('response_format')).toBe('verbose_json');
      expect(Number(inserted[0].costEstimate)).toBeCloseTo(0.012, 6);
      expect(inserted[0].metadata.audioSeconds).toBe(120);
    } finally {
      global.fetch = realFetch;
    }
  });
});
