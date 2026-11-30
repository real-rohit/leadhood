import { ClaudeProvider } from './claude.provider.js';

describe('ClaudeProvider.generateStructured — empty output is an error, not {}', () => {
  const realFetch = global.fetch;
  const quiet = jest.spyOn(console, 'log').mockImplementation(() => {});
  const quietWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  afterAll(() => {
    global.fetch = realFetch;
    quiet.mockRestore();
    quietWarn.mockRestore();
  });

  const provider = () => new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' } as any);
  const respond = (body: unknown) => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() })) as any;
  };

  it('rejects empty text with the stop reason', async () => {
    respond({ content: [{ type: 'text', text: '' }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 0 } });
    await expect(provider().generateStructured('p', { type: 'object', properties: {} })).rejects.toMatchObject({
      code: 'AI_EMPTY_RESPONSE',
      details: { reason: 'empty', stopReason: 'end_turn' },
    });
  });

  it('still parses a real answer', async () => {
    respond({ content: [{ type: 'text', text: '{"a":1}' }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 } });
    await expect(provider().generateStructured('p', { type: 'object', properties: {} })).resolves.toMatchObject({ data: { a: 1 } });
  });
});
