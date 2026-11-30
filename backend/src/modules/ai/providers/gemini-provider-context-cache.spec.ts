import { GeminiProvider } from './gemini.provider.js';
import { PROMPT_CACHE_BREAK } from '../utils/prompt-cache-split.util.js';

const tools: any[] = [
  { type: 'function', function: { name: 'search_products', description: 'd', parameters: { type: 'object', properties: { q: { type: 'string' } } } } },
];
const genOk = (cached = 0) => ({
  ok: true,
  status: 200,
  json: async () => ({
    candidates: [{ content: { parts: [{ text: '{"message":"hi"}' }] } }],
    usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 10, totalTokenCount: 6010, cachedContentTokenCount: cached },
  }),
  text: async () => '',
});

describe('GeminiProvider explicit context cache (§10ai)', () => {
  const realFetch = global.fetch;
  let calls: Array<{ url: string; body: any }>;
  const quiet = jest.spyOn(console, 'log').mockImplementation(() => {});
  const quietWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  afterAll(() => {
    global.fetch = realFetch;
    quiet.mockRestore();
    quietWarn.mockRestore();
  });

  const install = (handler: (url: string, body: any) => any) => {
    calls = [];
    global.fetch = jest.fn(async (url: any, init: any) => {
      const body = JSON.parse(init.body);
      calls.push({ url: String(url), body });
      return handler(String(url), body);
    }) as any;
  };

  it('sends only the dynamic part + cachedContent when the prompt has a cache break and tools', async () => {
    install((url) =>
      url.endsWith('/cachedContents')
        ? { ok: true, status: 200, json: async () => ({ name: 'cachedContents/t1', usageMetadata: { totalTokenCount: 5563 } }) }
        : genOk(5563),
    );
    const p = new GeminiProvider({ apiKey: 'key-a', model: 'gemini-3.1-flash-lite' } as any);
    const res = await p.generateText([{ role: 'user', content: 'Hi' }], `STATIC PART${PROMPT_CACHE_BREAK}Name: Ravi`, tools, true);

    const create = calls.find((c) => c.url.endsWith('/cachedContents'))!;
    expect(create.body.systemInstruction.parts[0].text).toBe('STATIC PART');
    expect(create.body.tools[0].functionDeclarations[0].name).toBe('search_products');
    const gen = calls.find((c) => c.url.includes(':generateContent'))!;
    expect(gen.body.cachedContent).toBe('cachedContents/t1');
    expect(gen.body.systemInstruction).toBeUndefined();
    expect(gen.body.tools).toBeUndefined();
    const firstUserText = gen.body.contents[0].parts[0].text;
    expect(firstUserText).toContain('Name: Ravi');
    expect(firstUserText).not.toContain('STATIC PART');
    expect(res.usage).toMatchObject({ cachedTokens: 5563, cacheCreatedTokens: 5563 });
  });

  it('R1: toolChoice none drops the tools, skips the cache and enforces JSON mode', async () => {
    install((url) =>
      url.endsWith('/cachedContents')
        ? { ok: true, status: 200, json: async () => ({ name: 'cachedContents/t9', usageMetadata: { totalTokenCount: 5563 } }) }
        : genOk(0),
    );
    const p = new GeminiProvider({ apiKey: 'key-none', model: 'gemini-3.1-flash-lite' } as any);
    await p.generateText([{ role: 'user', content: 'Hi' }], `STATIC PART${PROMPT_CACHE_BREAK}Name: Ravi`, tools, true, 'none');
    expect(calls.some((c) => c.url.endsWith('/cachedContents'))).toBe(false);
    const gen = calls.find((c) => c.url.includes(':generateContent'))!;
    expect(gen.body.tools).toBeUndefined();
    expect(gen.body.cachedContent).toBeUndefined();
    expect(gen.body.generationConfig.responseMimeType).toBe('application/json');
    expect(gen.body.systemInstruction.parts[0].text).toContain('STATIC PART');
  });

  it('falls back to an uncached request (full prompt, no marker) when the cached request fails', async () => {
    install((url, body) => {
      if (url.endsWith('/cachedContents')) return { ok: true, status: 200, json: async () => ({ name: 'cachedContents/t2' }) };
      if (body.cachedContent) return { ok: false, status: 404, text: async () => 'cache not found', json: async () => ({}) };
      return genOk();
    });
    const p = new GeminiProvider({ apiKey: 'key-b', model: 'gemini-3.1-flash-lite' } as any);
    const res = await p.generateText([{ role: 'user', content: 'Hi' }], `S2${PROMPT_CACHE_BREAK}D2`, tools, true);

    const gens = calls.filter((c) => c.url.includes(':generateContent'));
    expect(gens).toHaveLength(2);
    expect(gens[1].body.cachedContent).toBeUndefined();
    expect(gens[1].body.systemInstruction.parts[0].text).toBe('S2\nD2');
    expect(gens[1].body.tools).toBeDefined();
    expect(res.text).toContain('hi');
  });

  it('never caches a tools-free call and strips the marker from its system prompt', async () => {
    install(() => genOk());
    const p = new GeminiProvider({ apiKey: 'key-c', model: 'gemini-3.1-flash-lite' } as any);
    await p.generateText([{ role: 'user', content: 'Hi' }], `S3${PROMPT_CACHE_BREAK}D3`, undefined, true);
    expect(calls.some((c) => c.url.endsWith('/cachedContents'))).toBe(false);
    expect(calls[0].body.systemInstruction.parts[0].text).toBe('S3\nD3');
    expect(calls[0].body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('uses model sampling and thinking defaults while preserving structured output', async () => {
    install(() => genOk());
    const p = new GeminiProvider({ apiKey: 'defaults-test', model: 'gemini-3.1-flash-lite' } as any);
    await p.generateText([{ role: 'user', content: 'Hi' }], 'System', undefined, true);
    await p.generateStructured('Hi', { type: 'object', properties: { message: { type: 'string' } } });
    expect(calls).toHaveLength(2);
    for (const { body } of calls) {
      expect(body.generationConfig.responseMimeType).toBe('application/json');
      for (const key of ['temperature', 'topP', 'topK', 'thinkingConfig']) {
        expect(body.generationConfig).not.toHaveProperty(key);
      }
    }
    expect(calls[1].body.generationConfig.responseSchema).toBeDefined();
  });

});
