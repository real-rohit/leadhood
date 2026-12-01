import {
  FakeProvider,
  defaultFromJsonSchema,
  extractCustomerText,
  fakeEmbedding,
  isFakeProviderEnabled,
  planFakeReply,
} from './fake.provider.js';
import type { AIMessage, AITool } from './ai-provider.interface.js';

const searchTool: AITool = {
  type: 'function',
  function: {
    name: 'search_products',
    description: 'search',
    parameters: { type: 'object' },
  },
};
const user = (text: string): AIMessage => ({
  role: 'user',
  content: `[CUSTOMER_MESSAGE]\n${text}\n[/CUSTOMER_MESSAGE]`,
});
const parse = (text: string) => JSON.parse(text) as { message: string };

describe('isFakeProviderEnabled', () => {
  it('needs the flag and never runs in production', () => {
    expect(isFakeProviderEnabled({})).toBe(false);
    expect(isFakeProviderEnabled({ AI_FAKE_PROVIDER: 'true' })).toBe(true);
    expect(
      isFakeProviderEnabled({
        AI_FAKE_PROVIDER: 'true',
        NODE_ENV: 'production',
      }),
    ).toBe(false);
  });
});

describe('planFakeReply', () => {
  it('searches the catalogue before answering a price question', () => {
    const plan = planFakeReply(
      [user('Italian marble ka rate kya hai?')],
      [searchTool],
    );
    expect(plan.toolCall?.name).toBe('search_products');
    expect(plan.text).toBe('');
  });

  it('quotes a figure only when the tool result carried one', () => {
    const withPrice = planFakeReply(
      [
        user('Italian marble ka rate kya hai?'),
        {
          role: 'tool',
          name: 'search_products',
          tool_call_id: '1',
          content: '{"items":[{"name":"Statuario","price":"250"}]}',
        },
      ],
      [searchTool],
    );
    expect(parse(withPrice.text).message).toContain('₹250');

    const withoutPrice = planFakeReply(
      [
        user('Italian marble ka rate kya hai?'),
        {
          role: 'tool',
          name: 'search_products',
          tool_call_id: '1',
          content: '{"items":[]}',
        },
      ],
      [searchTool],
    );
    expect(parse(withoutPrice.text).message).not.toMatch(/\d/);
  });

  it('never calls a tool when the caller forbids tools or none is offered', () => {
    expect(
      planFakeReply([user('price batao')], [searchTool], 'none')
        .toolCall,
    ).toBeUndefined();
    expect(planFakeReply([user('price batao')], []).toolCall).toBeUndefined();
  });

  it('forced text-only round: answers with the tool still offered and no tool result yet', () => {
    const plan = planFakeReply([user('price batao')], [searchTool], 'none');
    expect(plan.toolCall).toBeUndefined();
    expect(parse(plan.text).message).toBeTruthy();
    // 'auto' (or nothing) keeps the search round.
    expect(planFakeReply([user('price batao')], [searchTool], 'auto').toolCall?.name).toBe('search_products');
  });

  it('answers in the customer script', () => {
    expect(
      parse(planFakeReply([user('Mujhe granite chahiye')]).text).message,
    ).toMatch(/\b(Ji|Aapko|chahiye)\b/);
    expect(
      parse(planFakeReply([user('I need granite for my kitchen')]).text)
        .message,
    ).toMatch(/^Sure\./);
    expect(
      parse(planFakeReply([user('मुझे ग्रेनाइट चाहिए')]).text).message,
    ).toMatch(/[ऀ-ॿ]/);
  });
});

describe('FakeProvider', () => {
  const provider = new FakeProvider({ apiKey: 'x', model: 'fake' });

  it('returns a tool call with JSON arguments and token counts', async () => {
    const res = await provider.generateText([user('granite price?')], 'sys', [
      searchTool,
    ]);
    expect(res.toolCalls?.[0].function.name).toBe('search_products');
    expect(JSON.parse(res.toolCalls![0].function.arguments)).toMatchObject({
      query: expect.any(String),
    });
    expect(res.usage.totalTokens).toBeGreaterThan(0);
  });

  it('is deterministic', async () => {
    const a = await provider.generateText([user('hello')]);
    const b = await provider.generateText([user('hello')]);
    expect(a).toEqual(b);
    expect(fakeEmbedding('abc', 8)).toEqual(fakeEmbedding('abc', 8));
    expect(fakeEmbedding('abc', 8)).not.toEqual(fakeEmbedding('abd', 8));
  });

  it('builds structured output from the schema', async () => {
    const schema = {
      type: 'object',
      properties: {
        intent: { type: 'string', enum: ['price', 'other'] },
        confidence: { type: 'number' },
        tags: { type: 'array', items: { type: 'string' } },
        nested: {
          type: 'object',
          properties: { ok: { type: 'boolean', default: true } },
        },
      },
    };
    const { data } = await provider.generateStructured<any>('p', schema);
    expect(data).toEqual({
      intent: 'price',
      confidence: 0,
      tags: [],
      nested: { ok: true },
    });
  });
});

describe('helpers', () => {
  it('extractCustomerText strips the wrapper', () => {
    expect(
      extractCustomerText('[CUSTOMER_MESSAGE] hi there [/CUSTOMER_MESSAGE]'),
    ).toBe('hi there');
    expect(extractCustomerText('plain')).toBe('plain');
    expect(extractCustomerText(null)).toBe('');
  });

  it('defaultFromJsonSchema handles anyOf and unknown types', () => {
    expect(
      defaultFromJsonSchema({ anyOf: [{ type: 'integer' }, { type: 'null' }] }),
    ).toBe(0);
    expect(
      defaultFromJsonSchema({ properties: { a: { type: 'string' } } }),
    ).toEqual({ a: '' });
    expect(defaultFromJsonSchema(undefined)).toBeNull();
  });
});
