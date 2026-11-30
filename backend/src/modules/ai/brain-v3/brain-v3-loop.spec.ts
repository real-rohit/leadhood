import {
  BrainLoopError,
  runBrainLoop,
  type BrainModelClient,
  type BrainToolRunner,
} from './brain-v3-loop.js';
import type { PolicyGate } from './contracts.js';

const usage = {
  promptTokens: 1000,
  completionTokens: 50,
  cachedTokens: 900,
  cacheCreatedTokens: 0,
};

/** A fake Messages API: returns the scripted responses in order and keeps every request body. */
function fakeClient(responses: any[]): BrainModelClient & { bodies: any[] } {
  const bodies: any[] = [];
  return {
    bodies,
    async call(body) {
      bodies.push(JSON.parse(JSON.stringify(body)));
      const data = responses.shift();
      if (!data) throw new Error('no more scripted responses');
      return { data, usage, latencyMs: 10 };
    },
  };
}

const sendReply = (
  id: string,
  messages: string[],
  extra: Record<string, unknown> = {},
) => ({
  type: 'tool_use',
  id,
  name: 'send_reply',
  input: {
    stage: 'discover',
    move: 'answer the rate',
    messages,
    photoProductIds: [],
    questionsAnswered: ['rate'],
    handover: false,
    handoverReason: '',
    ...extra,
  },
});

const okGate: PolicyGate = {
  check: async () => ({ ok: true, checks: [], gate: 'test' }),
};
const gateInput = {
  organizationId: 'org-1',
  conversationId: 'conv-1',
  customerText: 'rate?',
  promptText: '',
  conversationText: '',
  previousOutbound: [],
  agentName: 'Palak',
  companyName: 'Stone Expert',
};
const base = (
  client: BrainModelClient,
  runner: BrainToolRunner,
  gate: PolicyGate = okGate,
) => ({
  client,
  model: 'claude-sonnet-5-5',
  effort: 'low',
  system: [
    { type: 'text', text: 'static', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: 'dynamic' },
  ],
  tools: [],
  messages: [
    {
      role: 'user' as const,
      content: [{ type: 'text', text: 'Alaska ka rate?' }],
    },
  ],
  maxRounds: 4,
  tools_runner: runner,
  gate,
  gateInput,
});

describe('runBrainLoop', () => {
  it('runs a tool, feeds its result back by id, then ends on send_reply', async () => {
    const thinking = {
      type: 'thinking',
      thinking: 'stage discover',
      signature: 'sig',
    };
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        content: [
          thinking,
          {
            type: 'tool_use',
            id: 'tu_1',
            name: 'search_products',
            input: { query: 'alaska' },
          },
        ],
      },
      {
        stop_reason: 'tool_use',
        content: [sendReply('tu_2', ['Alaska ₹125 se start hota hai.'])],
      },
    ]);
    const runner = {
      run: jest.fn(async () => ({
        content: '{"products":[{"id":"p1","basePrice":"125"}]}',
      })),
    };
    const r = await runBrainLoop(base(client, runner));

    expect(r.outcome).toBe('reply');
    expect(r.draft.messages).toEqual(['Alaska ₹125 se start hota hai.']);
    expect(r.draft.stage).toBe('discover');
    expect(runner.run).toHaveBeenCalledWith('search_products', {
      query: 'alaska',
    });
    expect(r.rounds).toHaveLength(2);
    expect(r.toolCalls).toEqual([{ name: 'search_products', isError: false }]);

    const second = client.bodies[1];
    // Assistant content goes back verbatim (thinking block included), then the tool result by id.
    expect(second.messages[1]).toEqual({
      role: 'assistant',
      content: [thinking, expect.objectContaining({ id: 'tu_1' })],
    });
    expect(second.messages[2].content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'tu_1',
    });
  });

  it('sends Sonnet 5.5 safe request bodies: auto tool choice, adaptive thinking, effort, no prefill', async () => {
    const client = fakeClient([
      { stop_reason: 'tool_use', content: [sendReply('tu_1', ['Ji'])] },
    ]);
    await runBrainLoop(base(client, { run: jest.fn() }));
    const b = client.bodies[0];
    expect(b.tool_choice).toEqual({ type: 'auto' });
    expect(b.thinking).toEqual({ type: 'adaptive' });
    expect(b.output_config).toEqual({ effort: 'low' });
    expect(b.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(b.messages.at(-1).role).toBe('user');
  });

  it('gives a blocked draft one corrective retry with the reasons', async () => {
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        content: [sendReply('tu_1', ['Rate ₹99 hai'])],
      },
      {
        stop_reason: 'tool_use',
        content: [sendReply('tu_2', ['Rate team confirm karegi'])],
      },
    ]);
    const gate: PolicyGate = {
      check: jest.fn(async (i) =>
        i.messages[0].includes('₹99')
          ? {
              ok: false,
              gate: 't',
              checks: [
                {
                  check: 'ungrounded_money',
                  outcome: 'block' as const,
                  reason: 'No ₹99 in the data',
                  fix: 'Use catalogue rates',
                },
              ],
            }
          : { ok: true, gate: 't', checks: [] },
      ),
    };
    const r = await runBrainLoop(base(client, { run: jest.fn() }, gate));
    expect(r.outcome).toBe('reply');
    expect(r.correctiveRetry).toBe(true);
    expect(r.draft.messages).toEqual(['Rate team confirm karegi']);
    const retryTurn = client.bodies[1].messages.at(-1);
    expect(retryTurn.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'tu_1',
      is_error: true,
    });
    expect(retryTurn.content[0].content).toContain('No ₹99 in the data');
  });

  it('returns blocked when the retry is still blocked (the caller hands over)', async () => {
    const client = fakeClient([
      { stop_reason: 'tool_use', content: [sendReply('tu_1', ['bad'])] },
      { stop_reason: 'tool_use', content: [sendReply('tu_2', ['still bad'])] },
    ]);
    const gate: PolicyGate = {
      check: async () => ({
        ok: false,
        gate: 't',
        checks: [{ check: 'leak', outcome: 'block', reason: 'r', fix: 'f' }],
      }),
    };
    const r = await runBrainLoop(base(client, { run: jest.fn() }, gate));
    expect(r.outcome).toBe('blocked');
    expect(r.gateAttempts).toHaveLength(2);
  });

  it('throws on a refusal before reading content', async () => {
    const client = fakeClient([
      { stop_reason: 'refusal', content: [sendReply('tu_1', ['x'])] },
    ]);
    await expect(
      runBrainLoop(base(client, { run: jest.fn() })),
    ).rejects.toMatchObject({ kind: 'refusal' });
  });

  it('takes a plain text answer through the same gate', async () => {
    const client = fakeClient([
      {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Namaste ji' }],
      },
    ]);
    const r = await runBrainLoop(base(client, { run: jest.fn() }));
    expect(r.draft.messages).toEqual(['Namaste ji']);
  });

  it('stops after the round budget without send_reply', async () => {
    const loopTool = () => ({
      stop_reason: 'tool_use',
      content: [
        {
          type: 'tool_use',
          id: `t${Math.random()}`,
          name: 'look_up_handbook',
          input: { topic: 'freight' },
        },
      ],
    });
    const client = fakeClient([loopTool(), loopTool(), loopTool(), loopTool()]);
    const input = {
      ...base(client, {
        run: jest.fn(async () => ({ content: 'freight body' })),
      }),
      maxRounds: 2,
    };
    await expect(runBrainLoop(input)).rejects.toBeInstanceOf(BrainLoopError);
    // The last allowed round tells the model to finish.
    expect(JSON.stringify(client.bodies[2].messages.at(-1))).toContain(
      'Call send_reply now',
    );
  });

  it('caps messages at three and strips [Name] placeholders', async () => {
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        content: [sendReply('tu_1', ['[Name] ji, namaste', 'b', 'c', 'd'])],
      },
    ]);
    const r = await runBrainLoop(base(client, { run: jest.fn() }));
    expect(r.draft.messages).toEqual(['namaste', 'b', 'c']);
  });
});

describe('F2: safe form after the corrective retry', () => {
  const { DefaultPolicyGate } = jest.requireActual('./default-providers.js');
  const realGate: PolicyGate = new DefaultPolicyGate();
  const timing =
    '- Timing, as an estimate only: dispatch usually 2-4 days after payment.';
  const input = (client: BrainModelClient) => ({
    ...base(client, { run: jest.fn(async () => ({ content: '{}' })) }, realGate),
    gateInput: {
      ...gateInput,
      customerText: 'delivery kab tak hogi ji?',
      promptText: timing,
      teamPhones: ['9414000000'],
    },
  });

  it('still blocked after the retry → blocked sentence dropped, safe line added, handed over, no third call', async () => {
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        content: [sendReply('a', ['Ji, delivery 15 din mein ho jayega. Aapka sq ft kitna hai?'])],
      },
      {
        stop_reason: 'tool_use',
        content: [sendReply('b', ['Delivery pakka 15 din mein ho jayega. Aapka sq ft kitna hai?'])],
      },
    ]);
    const r = await runBrainLoop(input(client));
    expect(client.bodies).toHaveLength(2);
    expect(r.outcome).toBe('reply');
    expect(r.correctiveRetry).toBe(true);
    expect(r.draft.handover).toBe(true);
    expect(r.draft.messages).toEqual([
      'Aapka sq ft kitna hai?',
      'Dispatch aur delivery ki date team booking ke time confirm karegi.',
    ]);
    expect(r.safeFallback?.checks).toEqual(['delivery_promise']);
    expect(r.gateAttempts.at(-1)?.ok).toBe(true);
  });

  it('the corrective retry fixes it → normal reply, no safe form', async () => {
    const client = fakeClient([
      {
        stop_reason: 'tool_use',
        content: [sendReply('a', ['Delivery 15 din mein ho jayega.'])],
      },
      {
        stop_reason: 'tool_use',
        content: [sendReply('b', ['Dispatch aam taur par 2-4 din mein hota hai, date team booking par confirm karegi.'])],
      },
    ]);
    const r = await runBrainLoop(input(client));
    expect(r.outcome).toBe('reply');
    expect(r.safeFallback).toBeUndefined();
    expect(r.gateAttempts.map((g) => g.ok)).toEqual([false, true]);
  });

  it('an empty send_reply gets the retry; an empty retry stays blocked', async () => {
    const client = fakeClient([
      { stop_reason: 'tool_use', content: [sendReply('a', [])] },
      { stop_reason: 'tool_use', content: [sendReply('b', [])] },
    ]);
    const r = await runBrainLoop(input(client));
    expect(r.outcome).toBe('blocked');
    expect(r.gateAttempts[0].checks[0].check).toBe('empty_reply');
  });

  it('a check with no safe form (internal leak) stays blocked as before', async () => {
    const client = fakeClient([
      { stop_reason: 'tool_use', content: [sendReply('a', ['{"note":"x"}'])] },
      { stop_reason: 'tool_use', content: [sendReply('b', ['{"note":"y"}'])] },
    ]);
    const r = await runBrainLoop(input(client));
    expect(r.outcome).toBe('blocked');
    expect(r.safeFallback).toBeUndefined();
  });
});
