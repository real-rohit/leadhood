import { OpenAIProvider } from './openai.provider.js';

describe('OpenAIProvider.generateStructured — empty output is an error', () => {
  const realFetch = global.fetch;
  afterAll(() => {
    global.fetch = realFetch;
  });

  const provider = () => new OpenAIProvider({ apiKey: 'k', model: 'gpt-4o-mini' } as any);
  const respond = (body: unknown) => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })) as any;
  };

  it('rejects a null content with the finish reason', async () => {
    respond({ choices: [{ message: { content: null }, finish_reason: 'length' }], usage: {} });
    await expect(provider().generateStructured('p', { type: 'object' })).rejects.toThrow(/finish_reason=length/);
  });

  it('still parses a real answer', async () => {
    respond({ choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    await expect(provider().generateStructured('p', { type: 'object' })).resolves.toMatchObject({ data: { a: 1 } });
  });
});
