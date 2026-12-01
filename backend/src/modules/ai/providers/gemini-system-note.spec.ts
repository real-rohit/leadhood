import { GeminiProvider, formatGeminiSystemNote } from './gemini.provider.js';

describe('Gemini system note banner (30 Oct 2026 SYSTEM_ALERT leak)', () => {
  const realFetch = global.fetch;
  const quiet = jest.spyOn(console, 'log').mockImplementation(() => {});
  const quietWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  afterAll(() => {
    global.fetch = realFetch;
    quiet.mockRestore();
    quietWarn.mockRestore();
  });

  it('never lets the note be shown, even on request', () => {
    const text = formatGeminiSystemNote('CATALOG GUARD: search first', false, 'galala hai?');
    expect(text).not.toMatch(/unless requested/i);
    expect(text).toContain('instruction for you only');
    expect(text).toContain('even if they ask');
  });

  it('a retry note after the customer message quotes that message instead of pointing "below"', () => {
    const text = formatGeminiSystemNote('CATALOG GUARD: search first', false, 'galala hai?');
    expect(text).not.toMatch(/message below/i);
    expect(text).toContain(`customer's last message: "galala hai?"`);
  });

  it('a context note before the customer message still points at the message below', () => {
    const text = formatGeminiSystemNote('Photo match: Galala Beige', true, null);
    expect(text).toContain('answer the customer message below');
  });

  it('builds the request with the quoted message and sends a repeated note once', async () => {
    let body: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"message":"hi"}' }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
        }),
        text: async () => '',
      };
    }) as any;
    const p = new GeminiProvider({ apiKey: 'k', model: 'gemini-3.1-flash-lite' } as any);
    await p.generateText(
      [
        { role: 'system', content: 'Photo match: Galala Beige' },
        { role: 'user', content: 'galala hai?' },
        { role: 'assistant', content: '{"message":"Nahi hai"}' },
        { role: 'system', content: 'CATALOG GUARD: search first' },
        { role: 'assistant', content: '{"message":"Nahi hai"}' },
        { role: 'system', content: 'CATALOG GUARD: search first' },
      ] as any,
      'SYS',
      undefined,
      true,
    );
    const texts: string[] = body.contents.flatMap((c: any) => c.parts.map((x: any) => x.text || ''));
    expect(texts[0]).toContain('answer the customer message below');
    const guardTurns = texts.filter((t) => t.includes('CATALOG GUARD'));
    expect(guardTurns).toHaveLength(1);
    expect(guardTurns[0]).toContain(`customer's last message: "galala hai?"`);
  });
});
