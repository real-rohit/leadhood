import { fromGemini, geminiLlm, geminiSchema, resetGeminiModelMemory, toGeminiBody } from './gemini-llm.js';
import { aiProvider } from './ai-provider.js';
import { buyerQueryOf, mapsQueryOf, roleHintOf, templateOpener } from './hunt.fallback.js';
import { HUNT_TOOLS } from './hunt.tools.js';

describe('Gemini adapter', () => {
  it('turns a tool-use conversation into generateContent contents, keeping thought signatures', () => {
    const first = fromGemini(
      {
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: 'Collecting brands.' }, { functionCall: { name: 'google_maps_search', args: { query: 'q', page: 0 } }, thoughtSignature: 'SIG1' }] },
          },
        ],
      },
      'gemini-3.5-flash',
    );
    expect(first.stop_reason).toBe('tool_use');
    const use = first.content.find((b: any) => b.type === 'tool_use') as any;
    expect(use).toMatchObject({ name: 'google_maps_search', input: { query: 'q', page: 0 } });

    const body = toGeminiBody({
      model: 'x',
      max_tokens: 16000,
      system: [{ type: 'text', text: 'You are Leadhood.' }],
      tools: HUNT_TOOLS as any,
      messages: [
        { role: 'user', content: 'Hunt: skincare Jaipur' },
        { role: 'assistant', content: first.content as any },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content: '{"companies":[]}' }] },
      ],
    } as any);
    expect(body.systemInstruction.parts[0].text).toBe('You are Leadhood.');
    expect(body.contents.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
    // The model turn is sent back exactly as Gemini gave it (signature included).
    expect(body.contents[1].parts[1]).toMatchObject({ thoughtSignature: 'SIG1' });
    expect(body.contents[2].parts[0]).toEqual({ functionResponse: { name: 'google_maps_search', response: { companies: [] } } });
    expect(body.tools[0].functionDeclarations).toHaveLength(HUNT_TOOLS.length);
    expect(JSON.stringify(body.tools)).not.toContain('additionalProperties');
  });

  it('maps a JSON output schema and Gemini stop reasons', () => {
    const body = toGeminiBody({ model: 'x', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }], output_config: { format: { type: 'json_schema', schema: { type: 'object', properties: { a: { type: 'integer', enum: [1, 2] } }, required: ['a'], additionalProperties: false } } } } as any);
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', responseSchema: { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] } });
    expect(geminiSchema({ type: 'string', enum: ['x'] })).toEqual({ type: 'string', enum: ['x'] });
    expect(fromGemini({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }, 'm').stop_reason).toBe('refusal');
    expect(fromGemini({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'x' }] } }] }, 'm').stop_reason).toBe('max_tokens');
    expect(fromGemini({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'done' }] } }] }, 'm').stop_reason).toBe('end_turn');
  });

  it('sends the key in a header (never the URL) and falls back from a retired model', async () => {
    const env = { ...process.env };
    process.env.GEMINI_API_KEY = 'gk-secret';
    delete process.env.GEMINI_MODEL;
    const calls: Array<{ url: string; key: string }> = [];
    const fetchFn = (async (url: string, init: any) => {
      calls.push({ url, key: init.headers['x-goog-api-key'] });
      if (url.includes('gemini-3-flash-preview')) return new Response('{"error":"not found"}', { status: 404 });
      if (url.includes('gemini-3.5-flash-lite')) return new Response('{"error":"high demand"}', { status: 503 });
      return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'ok' }] } }] }), { status: 200 });
    }) as any;
    resetGeminiModelMemory();
    try {
      const out = await geminiLlm(fetchFn).create({ model: 'x', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] } as any);
      expect((out.content[0] as any).text).toBe('ok');
      expect(out.model).toBe('gemini-3.8-flash');
      // The model that answered is tried first next time (no waiting on overloaded ones).
      calls.length = 0;
      await geminiLlm(fetchFn).create({ model: 'x', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] } as any);
      expect(calls.map((c) => c.url.split('/models/')[1].split(':')[0])).toEqual(['gemini-3.8-flash']);
      expect(calls.every((c) => !c.url.includes('gk-secret') && c.key === 'gk-secret')).toBe(true);
    } finally {
      process.env = env;
    }
  });
});

describe('AI provider choice', () => {
  it('prefers Claude, then Gemini, then the fixed plan, and honours LEADHOOD_AI_PROVIDER', () => {
    expect(aiProvider({})).toBe('none');
    expect(aiProvider({ GEMINI_API_KEY: 'g' })).toBe('gemini');
    expect(aiProvider({ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' })).toBe('claude');
    expect(aiProvider({ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', LEADHOOD_AI_PROVIDER: 'gemini' })).toBe('gemini');
    expect(aiProvider({ GEMINI_API_KEY: 'g', LEADHOOD_AI_PROVIDER: 'none' })).toBe('none');
    expect(aiProvider({ LEADHOOD_AI_PROVIDER: 'gemini' })).toBe('none');
  });
});

describe('fixed plan helpers', () => {
  it('splits a hunt into the Maps query, the buyer search and the role', () => {
    expect(mapsQueryOf('D2C skincare brands in Jaipur hiring marketers')).toBe('D2C skincare brands in Jaipur');
    expect(mapsQueryOf('Dental clinics in Pune with weak websites and low Google ratings')).toBe('Dental clinics in Pune');
    expect(buyerQueryOf('Specialty coffee roasters in Bengaluru that recently raised funding')).toBe('best Specialty coffee roasters in Bengaluru');
    expect(roleHintOf('D2C skincare brands in Jaipur hiring marketers')).toBe('marketing');
    expect(roleHintOf('Dental clinics in Pune')).toBe('');
  });

  it('writes a template opener that names the signal', () => {
    expect(templateOpener({ type: 'hiring', text: 'Hiring: Digital Marketing Manager (Jaipur)' }, 'Glow Co', 'Acme Growth')).toContain('Digital Marketing Manager');
    expect(templateOpener({ type: 'funding', text: 'Glow Co raises ₹8 crore seed round (Inc42)' }, 'Glow Co', null)).toContain('Glow Co raises ₹8 crore seed round');
    expect(templateOpener({ type: 'no_website', text: 'No website on its Google Maps listing' }, 'Pink City', null)).toContain('no website');
  });
});
