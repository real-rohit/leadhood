import {
  ClaudeProvider,
  CLAUDE_JSON_INSTRUCTION,
  ClaudeStreamAccumulator,
  buildClaudeMessages,
  buildClaudeSystem,
  closeObjectSchemas,
  extractJsonText,
  readClaudeContent,
  readClaudeUsage,
} from './claude.provider.js';
import { PROMPT_CACHE_BREAK } from '../utils/prompt-cache-split.util.js';
import { claudeCallCostUsd } from '../utils/claude-pricing.util.js';
import type { AIMessage } from './ai-provider.interface.js';

describe('buildClaudeMessages', () => {
  it('sends the whole conversation, wrapped like Gemini, with tool calls paired by id', () => {
    const turns: AIMessage[] = [
      { role: 'system', content: 'Lead is from Jaipur' },
      { role: 'user', content: 'price of white marble?' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'toolu_1', type: 'function', function: { name: 'search_products', arguments: '{"q":"white marble"}' } },
        ],
      },
      { role: 'tool', name: 'search_products', tool_call_id: 'toolu_1', content: '{"items":2}' },
    ];
    const out = buildClaudeMessages(turns);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(out[0].content[0].text).toContain('[SYSTEM_ALERT: Internal CRM Event]');
    expect(out[0].content[1].text).toBe('[CUSTOMER_MESSAGE]\n"price of white marble?"');
    expect(out[1].content[0]).toEqual({
      type: 'tool_use',
      id: 'toolu_1',
      name: 'search_products',
      input: { q: 'white marble' },
    });
    expect(out[2].content[0]).toEqual({ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"items":2}' });
  });

  it('turns an unanswered tool call and an orphan result into text', () => {
    const out = buildClaudeMessages([
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: 'checking',
        tool_calls: [{ id: 'a', type: 'function', function: { name: 'x', arguments: '{}' } }],
      },
      { role: 'user', content: 'hello?' },
      { role: 'tool', tool_call_id: 'zzz', content: 'late' },
    ]);
    const blocks = out.flatMap((m) => m.content);
    expect(blocks.some((b: any) => b.type === 'tool_use' || b.type === 'tool_result')).toBe(false);
  });

  it('sends each system note once and keeps raw staff text as it is', () => {
    const out = buildClaudeMessages([
      { role: 'system', content: 'note' },
      { role: 'system', content: 'note' },
      { role: 'user', content: 'list my tasks', raw: true } as any,
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].content).toHaveLength(2);
    expect(out[0].content[1].text).toBe('list my tasks');
  });

  it('never sends thinking blocks back (Claude rejects them once the prefix changes)', () => {
    const thinking = [{ type: 'thinking', thinking: '', signature: 'sig' }];
    const out = buildClaudeMessages([
      { role: 'user', content: 'q' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 't1', type: 'function', function: { name: 'f', arguments: '{}' }, providerMetadata: { claudeThinking: thinking } },
        ],
      },
      { role: 'tool', tool_call_id: 't1', content: 'ok' },
    ]);
    expect(out[1].content.map((b: any) => b.type)).toEqual(['tool_use']);
  });
});

describe('buildClaudeSystem', () => {
  it('marks the static part of a cache-split prompt for the prompt cache', () => {
    const blocks = buildClaudeSystem(`persona${PROMPT_CACHE_BREAK}lead facts`, false)!;
    expect(blocks).toEqual([
      { type: 'text', text: 'persona', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'lead facts' },
    ]);
  });

  it('adds the JSON instruction when JSON is wanted', () => {
    const blocks = buildClaudeSystem('do it', true)!;
    expect(blocks[1].text).toMatch(/valid JSON/);
  });
});

describe('readClaudeContent / readClaudeUsage', () => {
  it('skips thinking blocks for the text and keeps them on the first tool call', () => {
    const { text, toolCalls } = readClaudeContent([
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text: 'Hello' },
      { type: 'tool_use', id: 'toolu_9', name: 'send', input: { a: 1 } },
    ]);
    expect(text).toBe('Hello');
    expect(toolCalls[0].function).toEqual({ name: 'send', arguments: '{"a":1}' });
    expect(toolCalls[0].providerMetadata?.claudeThinking).toHaveLength(1);
  });

  it('counts cache reads and writes inside promptTokens', () => {
    expect(
      readClaudeUsage({ input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 20 }),
    ).toEqual({ promptTokens: 1050, completionTokens: 20, totalTokens: 1070, cachedTokens: 900, cacheCreatedTokens: 50 });
  });
});

describe('extractJsonText / closeObjectSchemas', () => {
  it('pulls the JSON out of fences or a sentence', () => {
    expect(extractJsonText('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJsonText('Here you go: {"a":1} thanks')).toBe('{"a":1}');
  });

  it('closes every object schema', () => {
    const out = closeObjectSchemas({
      type: 'object',
      properties: { tags: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } } },
    });
    expect(out.additionalProperties).toBe(false);
    expect(out.properties.tags.items.additionalProperties).toBe(false);
  });

  it('turns Gemini nullable into a null type and leaves free-form objects open', () => {
    const out = closeObjectSchemas({
      type: 'object',
      properties: {
        segmentSlug: { type: 'string', nullable: true, enum: ['a', 'b'] },
        extractedData: { type: 'object' },
      },
    });
    expect(out.properties.segmentSlug).toEqual({ type: ['string', 'null'], enum: ['a', 'b', null] });
    expect(out.properties.extractedData.additionalProperties).toBeUndefined();
  });
});

describe('claudeCallCostUsd', () => {
  it('bills Haiku 5.5 at $0.10 / $0.50 with cheap cache reads', () => {
    const cost = claudeCallCostUsd('claude-haiku-5-5', {
      promptTokens: 50_000,
      cachedTokens: 25_000,
      completionTokens: 10_000,
    });
    // 25k uncached × 0.10 + 25k cached × 0.01 + 10k out × 0.50, per 1M
    expect(cost).toBeCloseTo(0.00775, 8);
  });

  it('uses the long-prompt rate over 100k prompt tokens', () => {
    expect(claudeCallCostUsd('claude-haiku-5-5', { promptTokens: 200_000 })).toBeCloseTo(0.1, 6);
  });
});

describe('ClaudeProvider.generateText', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('sends tools and the conversation, and returns text + tool calls', async () => {
    let sent: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      sent = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          content: [
            { type: 'text', text: 'One sec' },
            { type: 'tool_use', id: 'toolu_2', name: 'search', input: { q: 'x' } },
          ],
          stop_reason: 'tool_use',
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200 },
      );
    }) as any;
    const p = new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' });
    const res = await p.generateText(
      [{ role: 'user', content: 'hi' }],
      'sys',
      [{ type: 'function', function: { name: 'search', description: 'd', parameters: { type: 'object', properties: { q: { type: 'string' } } } } }],
    );
    expect(sent.tools[0]).toEqual({
      name: 'search',
      description: 'd',
      input_schema: { type: 'object', properties: { q: { type: 'string' } } },
    });
    expect(sent.tool_choice).toBeUndefined();
    expect(sent.output_config).toBeUndefined();
    expect(sent.messages[0].role).toBe('user');
    expect(res.text).toBe('One sec');
    expect(res.toolCalls?.[0].id).toBe('toolu_2');
  });

  it('R1: toolChoice none keeps the same tools + static system block, adds tool_choice none and the JSON block after the cache break', async () => {
    const sentBodies: any[] = [];
    global.fetch = jest.fn(async (_u: any, init: any) => {
      sentBodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"message":"ok"}' }], usage: {} }), { status: 200 });
    }) as any;
    const p = new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' });
    const tools: any[] = [{ type: 'function', function: { name: 'search', description: 'd', parameters: { type: 'object' } } }];
    const system = `STATIC${PROMPT_CACHE_BREAK}Name: Ravi`;
    await p.generateText([{ role: 'user', content: 'hi' }], system, tools, true);
    await p.generateText([{ role: 'user', content: 'hi' }], system, tools, true, 'none');
    const [toolRound, textRound] = sentBodies;
    expect(toolRound.tool_choice).toBeUndefined();
    expect(textRound.tool_choice).toEqual({ type: 'none' });
    expect(textRound.tools).toEqual(toolRound.tools);
    expect(textRound.system[0]).toEqual(toolRound.system[0]);
    expect(toolRound.system.map((b: any) => b.text)).toEqual(['STATIC', 'Name: Ravi']);
    expect(textRound.system.map((b: any) => b.text)).toEqual(['STATIC', 'Name: Ravi', CLAUDE_JSON_INSTRUCTION]);
  });

  it('sends the effort when one is set', async () => {
    let sent: any;
    global.fetch = jest.fn(async (_u: any, init: any) => {
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: {} }), { status: 200 });
    }) as any;
    await new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5', effort: 'low' }).generateText('hi');
    expect(sent.output_config).toEqual({ effort: 'low' });
  });

  it('throws on a refusal so the fallback provider answers', async () => {
    global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ content: [], stop_reason: 'refusal', usage: {} }), { status: 200 }),
    ) as any;
    const p = new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' });
    await expect(p.generateText('hi')).rejects.toThrow(/refusal/);
  });
});

describe('ClaudeProvider.generateTextStream', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  function sse(events: Array<[string, any]>, split = 7): Response {
    const wire = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
    // Odd chunk sizes: frames arrive cut in the middle.
    const chunks: Uint8Array[] = [];
    const bytes = new TextEncoder().encode(wire);
    for (let i = 0; i < bytes.length; i += split) chunks.push(bytes.slice(i, i + split));
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        chunks.forEach((x) => c.enqueue(x));
        c.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }

  const finalReply: Array<[string, any]> = [
    ['message_start', { type: 'message_start', message: { usage: { input_tokens: 12, cache_read_input_tokens: 3 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Two leads ' } }],
    ['ping', { type: 'ping' }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'waiting.' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } }],
    ['message_stop', { type: 'message_stop' }],
  ];

  it('streams text deltas in order and returns the whole reply with usage', async () => {
    let sent: any;
    global.fetch = jest.fn(async (_u: any, init: any) => {
      sent = JSON.parse(init.body);
      return sse(finalReply);
    }) as any;
    const deltas: string[] = [];
    const res = await new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' }).generateTextStream(
      [{ role: 'user', content: 'hi', raw: true }],
      'sys',
      undefined,
      { onText: (d) => deltas.push(d) },
    );
    expect(sent.stream).toBe(true);
    expect(deltas).toEqual(['Two leads ', 'waiting.']);
    expect(res.text).toBe('Two leads waiting.');
    expect(res.stopReason).toBe('end_turn');
    expect(res.toolCalls).toBeUndefined();
    expect(res.usage).toMatchObject({ promptTokens: 15, completionTokens: 4, cachedTokens: 3 });
  });

  it('rebuilds tool calls from partial JSON and reports tool_use', async () => {
    global.fetch = jest.fn(async () =>
      sse([
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me look.' } }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_9', name: 'search_leads', input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"q":"Sha' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'rma"}' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } }],
      ], 5),
    ) as any;
    const res = await new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' }).generateTextStream('hi', undefined, undefined, {});
    expect(res.stopReason).toBe('tool_use');
    expect(res.toolCalls?.[0]).toMatchObject({ id: 'toolu_9', function: { name: 'search_leads', arguments: '{"q":"Sharma"}' } });
  });

  it('throws on a stream error event and on a refusal', async () => {
    global.fetch = jest.fn(async () => sse([['error', { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }]])) as any;
    const p = new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' });
    await expect(p.generateTextStream('hi', undefined, undefined, {})).rejects.toThrow(/overloaded_error/);
    global.fetch = jest.fn(async () =>
      sse([['message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal' } }]]),
    ) as any;
    await expect(p.generateTextStream('hi', undefined, undefined, {})).rejects.toThrow(/refusal/);
  });

  it('a throwing listener does not break the call', async () => {
    global.fetch = jest.fn(async () => sse(finalReply)) as any;
    const res = await new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' }).generateTextStream('hi', undefined, undefined, {
      onText: () => {
        throw new Error('gone');
      },
    });
    expect(res.text).toBe('Two leads waiting.');
  });
});

describe('ClaudeStreamAccumulator', () => {
  it('ignores bad JSON and unknown events', () => {
    const acc = new ClaudeStreamAccumulator();
    expect(acc.push('content_block_delta', 'not json')).toBeNull();
    expect(acc.push('whatever', '{"type":"whatever"}')).toBeNull();
    expect(acc.result()).toEqual({ content: [], usage: {}, stopReason: null });
  });

  it('a broken tool JSON becomes empty input', () => {
    const acc = new ClaudeStreamAccumulator();
    acc.push('content_block_start', JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'x' } }));
    acc.push('content_block_delta', JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"a":' } }));
    acc.push('content_block_stop', JSON.stringify({ type: 'content_block_stop', index: 0 }));
    expect(acc.result().content[0].input).toEqual({});
  });
});
