import {
  agentVersionIdOf,
  BrainV3Ports,
  IntegratedBrainConfigProvider,
  IntegratedCustomerFileProvider,
  IntegratedPlaybook,
  IntegratedPolicyGate,
  brainConfigFromVersion,
  lookupNotStocked,
  notStockedBlock,
  policyHitsToChecks,
  productsFromToolResults,
  runNegotiation,
} from './brain-v3-integrations.js';
import { BrainV3ToolRunner } from './brain-v3-tool-runner.js';
import { buildBrainTools } from './brain-v3-tools.js';
import type { BrainConfig, PolicyGateInput } from './contracts.js';

const seed: BrainConfig = {
  versionId: 'seed:2026-11-24',
  model: 'claude-sonnet-5-5',
  effort: 'low',
  briefing: 'Seed briefing.',
  hardPolicySummary: 'Seed limits.',
  handbook: [{ topic: 'freight', title: 'Freight', body: 'Seed freight.' }],
  examples: [],
  maxConversationTokens: 60000,
  maxRounds: 6,
};
const fallbackConfig = { load: jest.fn(async () => ({ ...seed })) } as any;

const version = {
  versionId: 'v-1',
  versionNo: 3,
  status: 'live' as const,
  servedAs: 'live' as const,
  briefing: 'Version briefing.',
  handbook: [{ topic: 'payment', title: 'Payment', body: '50% advance.' }],
  businessFacts: [{ key: 'delivery.days', value: 'Dispatch in 3 days.' }],
  examples: [
    {
      id: 'ex-1',
      kind: 'example_chat',
      when: { customerType: 'builder' },
      doText: 'Customer: rate?\nUs: ₹145 per sq ft.',
    } as any,
  ],
  activeItemIds: [],
  policyVersionIds: [],
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  rolloutPercent: 100,
};

describe('brain config wire (P9 → P2 seed)', () => {
  it('maps an agent version, keeps the owner model / effort', () => {
    const c = brainConfigFromVersion(version, seed);
    expect(c.versionId).toBe('agent_version:v-1');
    expect(c.briefing).toContain('Version briefing.');
    expect(c.briefing).toContain('Dispatch in 3 days.');
    expect(c.handbook.map((t) => t.topic)).toEqual(['payment']);
    expect(c.examples[0].title).toBe('Example (builder)');
    expect(c.effort).toBe('low');
  });

  it('uses the version when there is one, with the conversation id', async () => {
    const getConfig = jest.fn(async () => version);
    const p = new IntegratedBrainConfigProvider(
      fallbackConfig,
      BrainV3Ports.of({ learningConfig: { getConfig } }),
    );
    const c = await p.load('org-1', { conversationId: 'conv-9' });
    expect(getConfig).toHaveBeenCalledWith('org-1', {
      conversationId: 'conv-9',
      mode: 'live',
    });
    expect(c.configSource).toBe('agent_version');
  });

  it('falls back to the seed: no version, a failing read, or no learning module', async () => {
    for (const port of [
      { getConfig: async () => null },
      {
        getConfig: async () => {
          throw new Error('db down');
        },
      },
      null,
    ]) {
      const c = await new IntegratedBrainConfigProvider(
        fallbackConfig,
        BrainV3Ports.of({ learningConfig: port }),
      ).load('org-1');
      expect(c.briefing).toBe('Seed briefing.');
      expect(c.configSource).toBe('seed');
    }
  });

  it('takes the limits text from the policy store when present', async () => {
    const c = await new IntegratedBrainConfigProvider(
      fallbackConfig,
      BrainV3Ports.of({
        policy: {
          snapshot: async () =>
            ({ promptSummary: 'Discount up to 5%.' }) as any,
        } as any,
      }),
    ).load('org-1');
    expect(c.hardPolicySummary).toBe('Discount up to 5%.');
  });
});

describe('customer file wire (P5 → lead profile)', () => {
  const fallback = {
    build: jest.fn(async () => ({
      text: 'Name: Rahul',
      source: 'lead_profile',
    })),
  } as any;
  const input = {
    organizationId: 'org-1',
    leadId: 'lead-1',
    conversationId: 'c',
  };

  it('uses the P5 file and counts its facts after a send', async () => {
    const markUsed = jest.fn(async () => 2);
    const p = new IntegratedCustomerFileProvider(
      fallback,
      BrainV3Ports.of({
        customerFile: {
          getForPrompt: async () =>
            ({
              text: '<customer_file>Builder, Jaipur</customer_file>',
              factIds: ['f1', 'f2'],
            }) as any,
          markUsed,
        },
      }),
    );
    const f = await p.build(input);
    expect(f.source).toBe('customer_file');
    await p.markUsed('org-1', 'lead-1', f);
    expect(markUsed).toHaveBeenCalledWith('org-1', 'lead-1', ['f1', 'f2']);
  });

  it('falls back when the file is off, empty, failing or missing', async () => {
    for (const port of [
      { getForPrompt: async () => ({ text: '', empty: 'off', factIds: [] }) },
      {
        getForPrompt: async () => {
          throw new Error('x');
        },
      },
      null,
    ]) {
      const f = await new IntegratedCustomerFileProvider(
        fallback,
        BrainV3Ports.of({ customerFile: port as any }),
      ).build(input);
      expect(f.source).toBe('lead_profile');
    }
  });
});

describe('policy gate wire (default + P3 enforce)', () => {
  const input: PolicyGateInput = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    leadId: 'lead-1',
    turnId: 't-1',
    messages: ['Alaska Gold ₹100 mein de denge.'],
    customerText: 'kam karo',
    promptText: '',
    toolResults: [
      '{"products":[{"id":"p1","name":"Alaska Gold","basePrice":"145"},{"id":"p2","name":"No Price","basePrice":"Price on Request"}]}',
      'not json',
    ],
    conversationText: '',
    previousOutbound: [],
    agentName: 'Palak',
    companyName: 'Stone Expert',
  };
  const okDefault = {
    check: async () => ({ ok: true, checks: [], gate: 'default' }),
  } as any;

  it('reads products with a list price from search results', () => {
    expect(productsFromToolResults(input.toolResults)).toEqual([
      {
        name: 'Alaska Gold',
        listPrice: 145,
        productId: 'p1',
        productFamily: null,
      },
    ]);
  });

  it('blocks on a P3 hit, on enforce, with the products of this turn', async () => {
    const checkReply = jest.fn(async () => ({
      verdict: 'block' as const,
      mode: 'enforce' as const,
      allowed: [],
      hits: [
        {
          check: 'price_below_allowed' as const,
          evidence: '₹100',
          product: 'Alaska Gold',
          lowestAllowed: 138,
          fix: 'Offer no less than ₹138.',
        },
      ],
    }));
    const r = await new IntegratedPolicyGate(
      okDefault,
      BrainV3Ports.of({ policy: { checkReply } as any }),
    ).check(input);
    expect(r.ok).toBe(false);
    expect(r.gate).toBe('default+policy');
    expect(r.checks[0]).toMatchObject({
      check: 'policy_price_below_allowed',
      outcome: 'block',
      fix: 'Offer no less than ₹138.',
    });
    expect(checkReply).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'enforce',
        leadId: 'lead-1',
        turnId: 't-1',
        products: [expect.objectContaining({ name: 'Alaska Gold' })],
      }),
    );
  });

  it('eval drafts send no conversation id to the policy store', async () => {
    const checkReply = jest.fn(async () => ({
      verdict: 'pass' as const,
      mode: 'enforce' as const,
      hits: [],
      allowed: [],
    }));
    await new IntegratedPolicyGate(
      okDefault,
      BrainV3Ports.of({ policy: { checkReply } as any }),
    ).check({ ...input, conversationId: 'eval' });
    expect((checkReply.mock.calls[0] as any)[0].conversationId).toBeNull();
  });

  it('keeps the default result without the policy store or when it fails', async () => {
    const blocked = {
      check: async () => ({
        ok: false,
        checks: [{ check: 'repeat', outcome: 'block', reason: '', fix: '' }],
        gate: 'default',
      }),
    } as any;
    expect(
      (
        await new IntegratedPolicyGate(blocked, BrainV3Ports.of({})).check(
          input,
        )
      ).gate,
    ).toBe('default');
    const failing = BrainV3Ports.of({
      policy: {
        checkReply: async () => {
          throw new Error('x');
        },
      } as any,
    });
    const r = await new IntegratedPolicyGate(blocked, failing).check(input);
    expect(r.ok).toBe(false);
    expect(r.gate).toBe('default');
  });

  it('a pass verdict adds no check', () => {
    expect(
      policyHitsToChecks({
        verdict: 'pass',
        mode: 'enforce',
        hits: [],
        allowed: [],
      }),
    ).toEqual([]);
  });
});

describe('playbook wire (P9)', () => {
  it('maps approved items and counts their use', async () => {
    const forSituation = jest.fn(async () => [
      {
        id: 'i1',
        doText: 'Ask the site size before quoting.',
        standing: 'approved',
      } as any,
    ]);
    const markUsed = jest.fn(async () => undefined);
    const p = new IntegratedPlaybook(
      BrainV3Ports.of({
        learningPlaybook: { forSituation },
        playbookUse: { markUsed },
      }),
    );
    const items = await p.pick({
      organizationId: 'org-1',
      leadId: 'l',
      conversationId: 'conv-1',
    });
    expect(items).toEqual([
      {
        id: 'i1',
        text: 'Ask the site size before quoting.',
        standing: 'approved',
      },
    ]);
    expect((forSituation.mock.calls[0] as any)[2]).toMatchObject({
      conversationId: 'conv-1',
      limit: 16,
    });
    await p.markUsed('org-1', items);
    expect(markUsed).toHaveBeenCalledWith('org-1', ['i1']);
  });

  it('none without the learning module or on error', async () => {
    expect(
      await new IntegratedPlaybook(BrainV3Ports.of({})).pick({
        organizationId: 'o',
        leadId: 'l',
      }),
    ).toEqual([]);
    expect(
      await new IntegratedPlaybook(
        BrainV3Ports.of({
          learningPlaybook: {
            forSituation: async () => {
              throw new Error('x');
            },
          },
        }),
      ).pick({ organizationId: 'o', leadId: 'l' }),
    ).toEqual([]);
  });
});

describe('move chooser wire (P13)', () => {
  const views = [
    { id: 'a1', doText: 'Open with the site question.', standing: 'approved' },
    { id: 'a2', doText: 'Open with a photo.', standing: 'approved' },
    { id: 'b', doText: 'One question at a time.', standing: 'approved' },
  ] as any[];
  const input = {
    organizationId: 'org-1',
    leadId: 'lead-1',
    conversationId: 'conv-1',
    turnId: 'turn-1',
    agentVersionId: 'ver-1',
    stageName: 'Qualified',
    customerType: 'builder',
  };

  it('keeps the chosen arm, marks it, passes the turn and situation, asks P9 for 16', async () => {
    const forSituation = jest.fn(async () => views);
    const applyToTurn = jest.fn(async (_org: string, turn: any) => ({
      items: turn.items.filter((i: any) => i.id !== 'a2'),
      choices: [
        {
          id: 'c1',
          groupId: 'g1',
          conversationId: 'conv-1',
          chosenItemId: 'a1',
          bucketKey: 'builder|qualified',
          bucketLevel: 2,
          probabilities: { a1: 0.6, a2: 0.4 },
          explored: false,
          sticky: true,
        },
      ],
    }));
    const items = await new IntegratedPlaybook(
      BrainV3Ports.of({
        learningPlaybook: { forSituation },
        moveChooser: { applyToTurn },
      }),
    ).pick(input);
    expect(items.map((i) => i.id)).toEqual(['a1', 'b']);
    expect(items[0].moveChoice).toEqual({
      choiceId: 'c1',
      groupId: 'g1',
      explored: false,
      sticky: true,
      bucketKey: 'builder|qualified',
    });
    expect(items[1].moveChoice).toBeUndefined();
    expect((forSituation.mock.calls[0] as any)[2].limit).toBe(16);
    expect((applyToTurn.mock.calls[0] as any)[1]).toMatchObject({
      conversationId: 'conv-1',
      leadId: 'lead-1',
      turnId: 'turn-1',
      agentVersionId: 'ver-1',
      situation: {
        customerType: 'builder',
        stage: 'Qualified',
        channel: 'whatsapp',
      },
    });
  });

  it("chooser off (same array back), failing or missing: every item, today's behaviour", async () => {
    for (const chooser of [
      {
        applyToTurn: async (_o: string, t: any) => ({
          items: t.items,
          choices: [],
        }),
      },
      {
        applyToTurn: async () => {
          throw new Error('db down');
        },
      },
      null,
    ]) {
      const items = await new IntegratedPlaybook(
        BrainV3Ports.of({
          learningPlaybook: { forSituation: async () => views },
          moveChooser: chooser,
        }),
      ).pick(input);
      expect(items.map((i) => i.id)).toEqual(['a1', 'a2', 'b']);
      expect(items.some((i) => i.moveChoice)).toBe(false);
    }
  });

  it('agent version id comes from the served config only', async () => {
    expect(agentVersionIdOf('agent_version:ver-7')).toBe('ver-7');
    expect(agentVersionIdOf('p2-seed-v1:2026-11-24')).toBeNull();
  });
});

const kota = {
  phrase: 'kota stone hai?',
  kind: 'not_stocked' as const,
  aliases: [],
  preview: 'We do not have Kota.',
  includesDrafts: false,
  notStocked: [
    {
      entryId: 'e1',
      name: 'Kota',
      matchedText: 'kota',
      level: 'exact',
      matchedBy: 'name',
      alias: null,
      standing: 'approved',
      parts: {
        statement: 'We do not have Kota stone.',
        whatItIs: 'A grey limestone from Rajasthan.',
        effectiveMode: 'say_only',
        substitute: null,
        sourcing: null,
        rules: ['Do not show granite as Kota.'],
      },
    } as any,
  ],
};

describe('catalog knowledge wire (D2)', () => {
  it('turns a not-stocked hit into an honest prompt block', async () => {
    const notes = await lookupNotStocked(
      { lookup: async () => kota },
      'org-1',
      'kota stone hai?',
    );
    expect(notes).toHaveLength(1);
    const block = notStockedBlock(notes);
    expect(block).toContain('We do not have Kota stone.');
    expect(block).toContain('Do not show granite as Kota.');
    expect(notStockedBlock([])).toBe('');
  });

  it('nothing when the module is missing or the lookup fails', async () => {
    expect(await lookupNotStocked(null, 'o', 'kota')).toEqual([]);
    expect(
      await lookupNotStocked(
        {
          lookup: async () => {
            throw new Error('x');
          },
        },
        'o',
        'kota',
      ),
    ).toEqual([]);
  });

  it('search_products answers "we do not have it" before searching', async () => {
    const products: any = { aiLookup: jest.fn() };
    const runner = new BrainV3ToolRunner(
      {
        db: {} as any,
        products,
        stageProgression: {} as any,
        proformas: {} as any,
        tasks: {} as any,
        commerce: {} as any,
        followups: {} as any,
        logger: { warn: jest.fn(), error: jest.fn(), log: jest.fn() },
        catalogKnowledge: { lookup: async () => kota },
      },
      runnerCtx(),
    );
    const r = await runner.run('search_products', { query: 'Kota' });
    const body = JSON.parse(r.content);
    expect(body.products).toEqual([]);
    expect(body.notStocked[0].statement).toBe('We do not have Kota stone.');
    expect(products.aiLookup).not.toHaveBeenCalled();
    expect(runner.effects.notStocked).toEqual(['Kota']);
  });
});

function runnerCtx(extra: Record<string, unknown> = {}) {
  return {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    leadId: 'lead-1',
    leadName: null,
    assignedUserId: null,
    shadow: true,
    handbook: [],
    requiredFields: [],
    leadFieldProperties: {},
    catalogAvailable: false,
    preferredProductIds: [],
    inboundCustomerImages: [],
    marketingCandidates: [],
    leadState: {},
    ...extra,
  };
}

describe('negotiation wire (P3)', () => {
  const decision = (action: string, extra: Record<string, unknown> = {}) =>
    ({
      action,
      price: 138,
      percentOff: 4.8,
      lowestAllowed: 138,
      standingPrice: 145,
      askPrice: 120,
      askNumber: 2,
      pastLimit: action === 'hand_over',
      pushesPastLimit: 2,
      needsTrade: false,
      explanation: 'Second ask past the limit.',
      reason: 'step',
      handover:
        action === 'hand_over'
          ? { lines: ['Asked 120.', 'We offered 138.', 'Gap 18.'] }
          : null,
      historyFrom: 'ledger',
      ...extra,
    }) as any;

  it('code picks the number; shadow never records', async () => {
    const nextOffer = jest.fn(async () => decision('offer'));
    const r = await runNegotiation(
      { nextOffer } as any,
      {
        organizationId: 'o',
        leadId: 'l',
        conversationId: 'c',
        turnId: 't',
        record: false,
        noHistory: false,
      },
      { id: 'p1', name: 'Alaska Gold', basePrice: '145', unit: 'sq ft' },
      { price: 120 },
    );
    expect(r.result).toMatchObject({ action: 'offer', price: 138 });
    expect(r.handover).toBeNull();
    const call = (nextOffer.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      listPrice: 145,
      record: false,
      ask: { price: 120 },
    });
    expect(call.history).toBeUndefined();
  });

  it('eval passes an empty history; a product without a price never reaches P3', async () => {
    const nextOffer = jest.fn(async () => decision('hold'));
    await runNegotiation(
      { nextOffer } as any,
      {
        organizationId: 'o',
        leadId: null,
        conversationId: null,
        turnId: null,
        record: false,
        noHistory: true,
      },
      { id: 'p1', name: 'A', basePrice: 145 },
      {},
    );
    expect((nextOffer.mock.calls[0] as any)[0].history).toEqual([]);
    const r = await runNegotiation(
      { nextOffer } as any,
      {
        organizationId: 'o',
        leadId: null,
        conversationId: null,
        turnId: null,
        record: false,
        noHistory: true,
      },
      { id: 'p2', name: 'B', basePrice: 'Price on Request' },
      {},
    );
    expect(r.result.action).toBe('hold');
    expect(nextOffer).toHaveBeenCalledTimes(1);
  });

  it('hand_over becomes the turn escalation in the tool runner', async () => {
    const runner = new BrainV3ToolRunner(
      {
        db: {} as any,
        products: {} as any,
        stageProgression: {} as any,
        proformas: {} as any,
        tasks: {} as any,
        commerce: {} as any,
        followups: {} as any,
        logger: { warn: jest.fn(), error: jest.fn(), log: jest.fn() },
        policy: { nextOffer: async () => decision('hand_over') } as any,
      },
      runnerCtx({ shadow: false, turnId: 't-1' }),
    );
    const unknown = await runner.run('work_out_price_offer', {
      productId: 'x',
    });
    expect(unknown.isError).toBe(true);
    runner.effects.productsById.set('p1', {
      id: 'p1',
      name: 'Alaska Gold',
      basePrice: '145',
    } as any);
    const r = await runner.run('work_out_price_offer', {
      productId: 'p1',
      askPrice: 120,
      askPercent: 0,
      tradeOffered: false,
    });
    expect(JSON.parse(r.content).action).toBe('hand_over');
    expect(runner.effects.escalation?.reason).toContain('Asked 120.');
    expect(runner.effects.offers).toEqual([
      { productId: 'p1', action: 'hand_over', price: 138 },
    ]);
  });

  it('the tool is offered only with the policy store', () => {
    const names = (negotiation: boolean) =>
      buildBrainTools({
        config: seed,
        draftProforma: false,
        catalogCards: false,
        marketing: false,
        categories: [],
        colors: [],
        negotiation,
      }).map((t) => t.name);
    expect(names(true)).toContain('work_out_price_offer');
    expect(names(false)).not.toContain('work_out_price_offer');
  });
});

describe('BrainV3Ports', () => {
  it('finds the services through ModuleRef and tolerates missing ones', async () => {
    const found = new Map<any, any>();
    const moduleRef: any = {
      get: (token: any) => {
        if (found.has(token)) return found.get(token);
        throw new Error('not found');
      },
    };
    const policyToken = Symbol('policy');
    const policy = { nextOffer: jest.fn() };
    found.set(policyToken, policy);
    const fail = async () => {
      throw new Error('module not loaded');
    };
    const ports = new BrainV3Ports(moduleRef, {
      policy: async () => policyToken,
      customerFile: async () => Symbol('absent'),
      learningConfig: fail,
      learningPlaybook: fail,
      playbookUse: fail,
      catalogKnowledge: fail,
    });
    await ports.onModuleInit();
    expect(ports.policy).toBe(policy);
    expect(ports.customerFile).toBeNull();
    expect(ports.catalogKnowledge).toBeNull();
  });
});
