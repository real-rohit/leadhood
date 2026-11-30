import {
  geminiModelChain,
  geminiModelKind,
  geminiModelRegistry,
  isGeminiModelGoneError,
  listedModelsOfKind,
  runWithGeminiModelFallback,
  suggestedGeminiModel,
} from './gemini-model-fallback.util.js';

/** The answer Google gave on prod on 2026-11-18 for every Studio take. */
const RETIRED_404 =
  'Gemini word timings (gemini-2.5-pro) failed: 404 {"error":{"code":404,"message":"This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3.1-pro-preview instead.","status":"NOT_FOUND"}}';

beforeEach(() => geminiModelRegistry.reset());

describe('isGeminiModelGoneError', () => {
  it('knows a retired / unknown model', () => {
    expect(isGeminiModelGoneError(new Error(RETIRED_404))).toBe(true);
    expect(isGeminiModelGoneError('models/gemini-9-pro is not found for API version v1beta, or is not supported for generateContent')).toBe(true);
    expect(isGeminiModelGoneError('Gemini Error: {"error":{"code":404,"message":"models/x is not found","status":"NOT_FOUND"}}')).toBe(true);
  });

  it('a busy server, a bad key or a missing file is not a dead model', () => {
    expect(isGeminiModelGoneError('Gemini word timings (gemini-3.1-pro-preview) failed: 429 RESOURCE_EXHAUSTED')).toBe(false);
    expect(isGeminiModelGoneError('failed: 400 API key not valid')).toBe(false);
    expect(isGeminiModelGoneError('Gemini transcription (gemini-3.5-flash) failed: 404 {"error":{"message":"File abc not found","status":"NOT_FOUND"}}')).toBe(false);
    expect(isGeminiModelGoneError(new Error('timeout'))).toBe(false);
  });

  it("reads Google's suggested replacement", () => {
    expect(suggestedGeminiModel(RETIRED_404)).toBe('gemini-3.1-pro-preview');
    expect(suggestedGeminiModel('nothing here')).toBeNull();
  });
});

describe('geminiModelChain', () => {
  it('the wanted model first, then same-kind replacements', () => {
    const chain = geminiModelChain('gemini-2.5-pro');
    expect(chain[0]).toBe('gemini-2.5-pro');
    expect(chain).toContain('gemini-3.1-pro-preview');
    expect(geminiModelChain('gemini-2.5-flash-image').every((m) => m.includes('image'))).toBe(true);
    expect(geminiModelChain('gemini-2.5-flash-preview-tts').every((m) => m.includes('tts'))).toBe(true);
  });

  it('Veo, Imagen and embeddings never fall back', () => {
    expect(geminiModelKind('veo-3.1-fast-generate-preview')).toBeNull();
    expect(geminiModelChain('veo-3.1-fast-generate-preview')).toEqual(['veo-3.1-fast-generate-preview']);
    expect(geminiModelChain('gemini-embedding-2')).toEqual(['gemini-embedding-2']);
  });

  it('skips dead models and models the key does not list', () => {
    geminiModelRegistry.markDead('gemini-2.5-pro');
    const listed = {
      ids: new Set(['gemini-3.1-pro-preview', 'gemini-3.5-flash', 'gemini-4-pro']),
      raw: [
        { name: 'models/gemini-3.1-pro-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4-pro', supportedGenerationMethods: ['generateContent'] },
      ],
    };
    const chain = geminiModelChain('gemini-2.5-pro', { listed });
    expect(chain[0]).toBe('gemini-3.1-pro-preview');
    expect(chain).not.toContain('gemini-2.5-pro');
    expect(chain).not.toContain('gemini-3-pro-preview'); // not on this key
    expect(chain).toContain('gemini-4-pro'); // a newer listed Pro joins the chain
    expect(listedModelsOfKind(listed, 'pro')).toEqual(['gemini-4-pro', 'gemini-3.1-pro-preview']);
  });

  it('still tries the wanted model when every model is filtered out', () => {
    const listed = { ids: new Set(['something-else']), raw: [] };
    expect(geminiModelChain('gemini-3.1-pro-preview', { listed })).toEqual(['gemini-3.1-pro-preview']);
  });
});

describe('runWithGeminiModelFallback', () => {
  it('a 404 for a retired model switches to the next model and remembers the dead one', async () => {
    const calls: string[] = [];
    const out = await runWithGeminiModelFallback(['gemini-2.5-pro', 'gemini-3-pro-preview'], async (m) => {
      calls.push(m);
      if (m === 'gemini-2.5-pro') throw new Error(RETIRED_404);
      return `answer from ${m}`;
    });
    // Google's own suggestion goes first.
    expect(calls).toEqual(['gemini-2.5-pro', 'gemini-3.1-pro-preview']);
    expect(out).toEqual({ value: 'answer from gemini-3.1-pro-preview', model: 'gemini-3.1-pro-preview' });
    expect(geminiModelRegistry.isDead('gemini-2.5-pro')).toBe(true);
    expect(geminiModelChain('gemini-2.5-pro')[0]).not.toBe('gemini-2.5-pro');
  });

  it('any other error is thrown at once (no model switch)', async () => {
    const attempt = jest.fn(async () => {
      throw new Error('failed: 429 RESOURCE_EXHAUSTED');
    });
    await expect(runWithGeminiModelFallback(['a', 'b'], attempt)).rejects.toThrow('429');
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('every model gone: the last error is thrown', async () => {
    await expect(
      runWithGeminiModelFallback(['gemini-x-pro', 'gemini-y-pro'], async (m) => {
        throw new Error(`failed: 404 models/${m} is not found for API version v1beta`);
      }),
    ).rejects.toThrow('gemini-y-pro');
  });
});

describe('geminiModelRegistry.listed', () => {
  it('reads the key model list once and caches it', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({ models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }] }),
    })) as unknown as typeof fetch;
    const a = await geminiModelRegistry.listed('key-1', fetchImpl);
    const b = await geminiModelRegistry.listed('key-1', fetchImpl);
    expect(a?.ids.has('gemini-3.5-flash')).toBe(true);
    expect(b).toBe(a);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('a failed list filters nothing', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: false, status: 403, json: async () => ({}) })) as unknown as typeof fetch;
    expect(await geminiModelRegistry.listed('key-2', fetchImpl)).toBeNull();
  });
});

describe('wordTimingsTimeoutFallback', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { wordTimingsTimeoutFallback, WORD_TIMINGS_FAST_MODEL } = require('./gemini-model-fallback.util');
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

  it('sends a timed-out Pro call to the Flash model', () => {
    expect(wordTimingsTimeoutFallback('gemini-3.1-pro-preview', timeout)).toBe(WORD_TIMINGS_FAST_MODEL);
  });

  it('does not retry a Flash call or a non-timeout error', () => {
    expect(wordTimingsTimeoutFallback('gemini-3.5-flash', timeout)).toBeNull();
    expect(wordTimingsTimeoutFallback('gemini-3.1-pro-preview', new Error('400 bad audio'))).toBeNull();
  });
});
