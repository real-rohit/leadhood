import { GeminiProvider } from './gemini.provider.js';

describe('GeminiProvider.generateStructured — empty output is an error, not {}', () => {
  const realFetch = global.fetch;
  const quiet = jest.spyOn(console, 'log').mockImplementation(() => {});
  const quietWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  afterAll(() => {
    global.fetch = realFetch;
    quiet.mockRestore();
    quietWarn.mockRestore();
  });

  const provider = () => new GeminiProvider({ apiKey: 'k', model: 'gemini-3.1-flash-lite' } as any);
  const respond = (body: unknown) => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })) as any;
  };

  it('rejects with AI_EMPTY_RESPONSE when there is no candidate text', async () => {
    respond({ candidates: [], usageMetadata: { promptTokenCount: 5 } });
    await expect(provider().generateStructured('p', { type: 'object' })).rejects.toMatchObject({ code: 'AI_EMPTY_RESPONSE' });
  });

  it('names the block reason of a blocked prompt', async () => {
    respond({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }], promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } });
    await expect(provider().generateStructured('p', { type: 'object' })).rejects.toThrow(/blockReason=PROHIBITED_CONTENT/);
  });

  it('rejects non-JSON text as not_json', async () => {
    respond({ candidates: [{ content: { parts: [{ text: 'sorry, cannot' }] } }] });
    await expect(provider().generateStructured('p', { type: 'object' })).rejects.toMatchObject({
      code: 'AI_EMPTY_RESPONSE',
      details: { reason: 'not_json' },
    });
  });

  it('still parses a real answer', async () => {
    respond({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } });
    await expect(provider().generateStructured('p', { type: 'object' })).resolves.toMatchObject({ data: { a: 1 } });
  });
});
