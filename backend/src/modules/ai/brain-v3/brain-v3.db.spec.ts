import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { BrainV3Service } from './brain-v3.service.js';
import { BrainV3SettingsService } from './brain-v3-settings.service.js';
import {
  DefaultBrainConfigProvider,
  DefaultCustomerFileProvider,
  DefaultPolicyGate,
  NoApplicablePlaybook,
} from './default-providers.js';
import {
  BrainV3Ports,
  IntegratedBrainConfigProvider,
  IntegratedCustomerFileProvider,
  IntegratedPlaybook,
  IntegratedPolicyGate,
} from './brain-v3-integrations.js';

// Needs a DB with migration 0450 (BRAIN_V3_TEST_DATABASE_URL, LEDGER_TEST_DATABASE_URL or
// MEMORY_TEST_DATABASE_URL, e.g. the local one on :5433). Writes only its own test orgs and deletes
// them at the end. The model is a scripted fake: no real AI call, no cost.
const url =
  process.env.BRAIN_V3_TEST_DATABASE_URL ||
  process.env.LEDGER_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

const usage = {
  promptTokens: 4000,
  completionTokens: 80,
  totalTokens: 4080,
  cachedTokens: 3500,
};
const sendReply = (
  messages: string[],
  extra: Record<string, unknown> = {},
) => ({
  stop_reason: 'tool_use',
  content: [
    {
      type: 'tool_use',
      id: `tu_${Math.random().toString(36).slice(2, 8)}`,
      name: 'send_reply',
      input: {
        stage: 'discover',
        move: 'answer',
        messages,
        photoProductIds: [],
        questionsAnswered: [],
        handover: false,
        handoverReason: '',
        ...extra,
      },
    },
  ],
});

describeDb('chat brain v3 turn (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;

  const orgOff = randomUUID();
  const orgShadow = randomUUID();
  const orgLive = randomUUID();
  const orgOther = randomUUID();
  const ids = {
    conv: {} as Record<string, string>,
    lead: {} as Record<string, string>,
  };

  const brain = {
    briefing: 'You are Palak from Stone Expert. Answer first.',
    hardPolicySummary: 'Never below the catalogue rate.',
    handbook: [
      {
        topic: 'freight',
        title: 'Freight',
        body: 'Within 300 km: ₹10 per sq ft.',
      },
    ],
    seededAt: '2026-11-24',
    source: 'test',
  };
  const settingsFor = (mode: string, moduleOn = true) =>
    JSON.stringify({
      enabledModules: { chatBrainV3: moduleOn },
      chatBrainV3: { mode, rolloutPercent: 100 },
      chatBrainV3Brain: brain,
    });

  let script: any[] = [];
  const bodies: any[] = [];
  const aiCore = {
    callClaudeMessages: jest.fn(
      async (_org: string, _op: string, body: any) => {
        bodies.push(JSON.parse(JSON.stringify(body)));
        const next = script.shift();
        if (!next) throw new Error('scripted model: no response left');
        if (next instanceof Error) throw next;
        return { data: next, usage, model: body.model, latencyMs: 5 };
      },
    ),
  };
  const inbox = {
    sendMessage: jest.fn(async () => [{ id: randomUUID() }]),
    pauseAi: jest.fn(async () => undefined),
  };
  const products: any = {
    getExportPricing: jest.fn(async () => ({ enabled: false })),
    getProductSharingSettings: jest.fn(async () => ({
      productsPerReply: 3,
      lotsPerVariety: 2,
      maxPhotosPerProduct: 2,
      maxVideosPerProduct: 1,
      sendVideos: false,
      skipAlreadySent: false,
      resendAfterDays: 30,
    })),
    recentlySentMediaUrls: jest.fn(async () => new Set<string>()),
    aiLookup: jest.fn(),
  };
  const commerce = {
    availability: jest.fn(async () => ({ available: false })),
  };
  const service = new BrainV3Service(
    database,
    aiCore as any,
    new DefaultBrainConfigProvider(database),
    new DefaultCustomerFileProvider(database),
    new DefaultPolicyGate(database),
    new NoApplicablePlaybook(),
    inbox as any,
    products,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    commerce as any,
  );
  const settings = new BrainV3SettingsService(database);

  const rowsFor = (org: string) =>
    client`SELECT mode, status, draft, trace, reply_message_id, real_message_id, customer_message_id, version_id FROM brain_v3_turns WHERE organization_id = ${org} ORDER BY created_at`;

  async function seedChat(
    org: string,
    key: string,
    lines: Array<[string, string]>,
  ) {
    const conv = randomUUID();
    const lead = randomUUID();
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${conv}, ${org}, ${'+9198' + Math.floor(Math.random() * 1e8)})`;
    await client`INSERT INTO leads (id, organization_id, name, conversation_id) VALUES (${lead}, ${org}, 'Rahul Sharma', ${conv})`;
    let t = Date.now() - 60_000 * lines.length;
    for (const [sender, text] of lines) {
      await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at)
        VALUES (${org}, ${conv}, ${sender}, ${text}, ${new Date((t += 60_000)).toISOString()}::timestamptz)`;
    }
    ids.conv[key] = conv;
    ids.lead[key] = lead;
    return { conv, lead };
  }

  async function ctxFor(org: string, key: string) {
    const [lead] =
      await client`SELECT id, name, phone, tags, segment_id AS "segmentId", stage_id AS "stageId", ai_memory AS "aiMemory",
      customer_data AS "customerData", assigned_user_id AS "assignedUserId", segment_classification_status AS "segmentClassificationStatus"
      FROM leads WHERE id = ${ids.lead[key]}`;
    return {
      event: {
        organizationId: org,
        conversationId: ids.conv[key],
        content: 'rate?',
        channel: 'whatsapp',
      },
      lead: lead as any,
      leadState: {},
      conversation: { customerPhone: null },
      isPlayground: false,
      suppressOutboundToCustomer: false,
      handoffUnconfirmed: false,
      inboundCustomerImages: [],
    };
  }

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgOff}, ${'bv3-' + orgOff}, ${settingsFor('live', false)}::text::jsonb),
      (${orgShadow}, ${'bv3-' + orgShadow}, ${settingsFor('shadow')}::text::jsonb),
      (${orgLive}, ${'bv3-' + orgLive}, ${settingsFor('live')}::text::jsonb),
      (${orgOther}, ${'bv3-' + orgOther}, '{}'::jsonb)`;
    clearOrgModulesCache();
  });

  beforeEach(() => {
    script = [];
    bodies.length = 0;
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgOff}, ${orgShadow}, ${orgLive}, ${orgOther})`;
    await client.end();
  });

  it('flag off: nothing happens (no model call, no row, no send)', async () => {
    await seedChat(orgOff, 'off', [['customer', 'Alaska ka rate?']]);
    const r = await service.handleTurn(await ctxFor(orgOff, 'off'));
    expect(r).toEqual({ handled: false, mode: 'off', reason: 'module_off' });
    expect(aiCore.callClaudeMessages).not.toHaveBeenCalled();
    expect(products.getExportPricing).not.toHaveBeenCalled();
    expect(inbox.sendMessage).not.toHaveBeenCalled();
    expect(await rowsFor(orgOff)).toHaveLength(0);
  });

  it('shadow: saves the draft beside the real reply and never sends or hands over', async () => {
    const { conv } = await seedChat(orgShadow, 'shadow', [
      ['customer', 'Namaste'],
      ['ai', 'Namaste ji, kaise madad karun?'],
      ['customer', 'Alaska ka rate? Gorakhpur delivery?'],
    ]);
    // The old path's real reply is already in the chat when the draft is saved.
    const [real] =
      await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at)
      VALUES (${orgShadow}, ${conv}, 'ai', 'Alaska 125 se start hai', now()) RETURNING id`;
    script = [
      {
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'tu_e',
            name: 'escalate_to_human',
            input: { reason: 'wants to pay' },
          },
        ],
      },
      sendReply(['Team aapse abhi baat karegi.'], {
        handover: true,
        handoverReason: 'pay',
      }),
    ];
    const r = await service.handleTurn(await ctxFor(orgShadow, 'shadow'));
    expect(r).toEqual({ handled: false, mode: 'shadow' });
    for (let i = 0; i < 50 && !(await rowsFor(orgShadow)).length; i++)
      await new Promise((res) => setTimeout(res, 100));

    const rows = await rowsFor(orgShadow);
    expect(rows).toHaveLength(1);
    expect(rows[0].mode).toBe('shadow');
    expect(rows[0].status).toBe('handover');
    expect(rows[0].draft.messages).toEqual(['Team aapse abhi baat karegi.']);
    expect(rows[0].real_message_id).toBe(real.id);
    expect(rows[0].version_id).toBe('test:2026-11-24');
    expect(rows[0].trace.prompt.conversation.included).toBe(4);
    expect(rows[0].trace.roundCount).toBe(2);
    expect(inbox.sendMessage).not.toHaveBeenCalled();
    expect(inbox.pauseAi).not.toHaveBeenCalled();
    expect(aiCore.callClaudeMessages.mock.calls[0][1]).toBe('brain_v3_shadow');
  });

  it('live: sends the reply and records it', async () => {
    await seedChat(orgLive, 'live', [['customer', 'Freight Jaipur ka kitna?']]);
    script = [
      {
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'tu_h',
            name: 'look_up_handbook',
            input: { topic: 'freight' },
          },
        ],
      },
      sendReply(['300 km tak ₹10 per sq ft freight lagta hai.']),
    ];
    const r = await service.handleTurn(await ctxFor(orgLive, 'live'));
    expect(r).toMatchObject({ handled: true, mode: 'live', reason: 'sent' });
    expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
    const [org, sender, conv, content] = inbox.sendMessage.mock
      .calls[0] as unknown as [string, string, string, string];
    expect([org, sender, conv]).toEqual([
      orgLive,
      'system_agent',
      ids.conv.live,
    ]);
    expect(JSON.parse(content).message).toBe(
      '300 km tak ₹10 per sq ft freight lagta hai.',
    );
    // The tool result came back to the model by id.
    expect(JSON.stringify(bodies[1].messages.at(-1))).toContain(
      '₹10 per sq ft',
    );
    const rows =
      await client`SELECT status, reply_message_id FROM brain_v3_turns WHERE conversation_id = ${ids.conv.live}`;
    expect(rows[0].status).toBe('sent');
    expect(rows[0].reply_message_id).toBeTruthy();
    expect(aiCore.callClaudeMessages.mock.calls[0][1]).toBe('brain_v3_reply');
  });

  it('live: a model failure is not handled, so the old path answers', async () => {
    await seedChat(orgLive, 'liveErr', [['customer', 'rate?']]);
    script = [new Error('Claude Error 529: overloaded')];
    const r = await service.handleTurn(await ctxFor(orgLive, 'liveErr'));
    expect(r.handled).toBe(false);
    expect(inbox.sendMessage).not.toHaveBeenCalled();
    const rows =
      await client`SELECT status, error FROM brain_v3_turns WHERE conversation_id = ${ids.conv.liveErr}`;
    expect(rows[0].status).toBe('error');
    expect(rows[0].error).toContain('529');
  });

  it('live: still blocked after the one retry → the safe form (no figure) is sent, chat handed to a person', async () => {
    // F2: a draft still blocked after the retry is rewritten in code (the unsourced price dropped,
    // a "the team will confirm" line added), sent, and the chat goes to a person.
    await seedChat(orgLive, 'liveBlock', [['customer', 'best price?']]);
    script = [
      sendReply(['Aapke liye ₹77 per sq ft.']),
      sendReply(['Chaliye ₹66 per sq ft.']),
    ];
    const r = await service.handleTurn(await ctxFor(orgLive, 'liveBlock'));
    expect(r).toMatchObject({ handled: true, reason: 'handover' });
    const sent = (inbox.sendMessage.mock.calls as any[])
      .map((c) => String(c[3]))
      .join(' ');
    expect(sent).not.toContain('₹66');
    expect(sent).not.toContain('₹77');
    expect(inbox.pauseAi).toHaveBeenCalledTimes(1);
    expect((inbox.pauseAi.mock.calls[0] as any[])[5]).toMatchObject({
      createHumanTask: true,
      escalationCategory: 'handoff',
    });
  });

  describe('with the real providers wired (P6)', () => {
    const port = {
      getConfig: jest.fn(async () => ({
        versionId: 'ver-7',
        versionNo: 7,
        status: 'live',
        servedAs: 'live',
        briefing: 'You are Palak (agent version 7).',
        handbook: [],
        businessFacts: [],
        examples: [],
        activeItemIds: [],
        policyVersionIds: [],
        model: 'claude-sonnet-5-5',
        effort: 'low',
        rolloutPercent: 100,
      })),
      forSituation: jest.fn(async () => [
        {
          id: 'pb-1',
          doText: 'Ask the site size first.',
          standing: 'approved',
        },
      ]),
      playbookMarkUsed: jest.fn(async () => undefined),
      getForPrompt: jest.fn(async () => ({
        text: '<customer_file>Builder in Jaipur</customer_file>',
        factIds: ['fact-1'],
      })),
      fileMarkUsed: jest.fn(async () => 1),
      snapshot: jest.fn(async () => ({ promptSummary: 'Discount up to 3%.' })),
      checkReply: jest.fn(async ({ reply }: any) =>
        /₹99/.test(reply)
          ? {
              verdict: 'block',
              mode: 'enforce',
              allowed: [],
              hits: [
                {
                  check: 'price_below_allowed',
                  evidence: '₹99',
                  fix: 'Offer no less than ₹140.',
                },
              ],
            }
          : { verdict: 'pass', mode: 'enforce', allowed: [], hits: [] },
      ),
      nextOffer: jest.fn(),
      applyToTurn: jest.fn(async (_org: string, turn: any) => ({
        items: turn.items,
        choices: [
          {
            id: 'mc-1',
            groupId: 'g-1',
            conversationId: turn.conversationId,
            chosenItemId: 'pb-1',
            bucketKey: 'all',
            bucketLevel: 0,
            probabilities: { 'pb-1': 1 },
            explored: true,
            sticky: false,
          },
        ],
      })),
      lookup: jest.fn(async () => ({
        phrase: '',
        kind: 'none',
        notStocked: [],
        aliases: [],
        preview: null,
        includesDrafts: false,
      })),
    };
    const ports = BrainV3Ports.of({
      learningConfig: { getConfig: port.getConfig } as any,
      learningPlaybook: { forSituation: port.forSituation } as any,
      playbookUse: { markUsed: port.playbookMarkUsed },
      customerFile: {
        getForPrompt: port.getForPrompt as any,
        markUsed: port.fileMarkUsed,
      },
      policy: {
        snapshot: port.snapshot,
        checkReply: port.checkReply,
        nextOffer: port.nextOffer,
      } as any,
      catalogKnowledge: { lookup: port.lookup as any },
      moveChooser: { applyToTurn: port.applyToTurn as any },
    });
    const wired = new BrainV3Service(
      database,
      aiCore as any,
      new IntegratedBrainConfigProvider(
        new DefaultBrainConfigProvider(database),
        ports,
      ),
      new IntegratedCustomerFileProvider(
        new DefaultCustomerFileProvider(database),
        ports,
      ),
      new IntegratedPolicyGate(new DefaultPolicyGate(database), ports),
      new IntegratedPlaybook(ports),
      inbox as any,
      products,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      commerce as any,
      undefined,
      undefined,
      undefined,
      ports,
    );

    it('flag off: no outside service is touched (old path unchanged)', async () => {
      await seedChat(orgOff, 'off-wired', [['customer', 'Kota stone hai?']]);
      const r = await wired.handleTurn(await ctxFor(orgOff, 'off-wired'));
      expect(r).toEqual({ handled: false, mode: 'off', reason: 'module_off' });
      for (const fn of Object.values(port)) expect(fn).not.toHaveBeenCalled();
      expect(aiCore.callClaudeMessages).not.toHaveBeenCalled();
    });

    it('live: agent version, customer file, playbook, policy block then pass, use counted', async () => {
      await seedChat(orgLive, 'live-wired', [
        ['customer', 'Alaska Gold ka best rate?'],
      ]);
      script = [
        sendReply(['Aapke liye ₹99 kar denge.']),
        sendReply(['Alaska Gold ka rate team confirm karegi.']),
      ];
      const before = (await rowsFor(orgLive)).length;
      const r = await wired.handleTurn(await ctxFor(orgLive, 'live-wired'));
      expect(r).toMatchObject({ handled: true, mode: 'live', reason: 'sent' });
      const row = (await rowsFor(orgLive)).slice(before)[0];
      expect(row.version_id).toBe('agent_version:ver-7');
      expect(row.trace.configSource).toBe('agent_version');
      expect(row.trace.prompt.customerFileSource).toBe('customer_file');
      expect(row.trace.prompt.playbookItems).toEqual(['pb-1']);
      expect(row.trace.prompt.moveChoices).toEqual([
        expect.objectContaining({
          itemId: 'pb-1',
          choiceId: 'mc-1',
          explored: true,
        }),
      ]);
      const system = JSON.stringify(bodies[0].system);
      expect(system).toContain('agent version 7');
      expect(system).toContain('Discount up to 3%.');
      expect(system).toContain('Builder in Jaipur');
      expect(system).toContain('Ask the site size first.');
      expect(bodies[0].tools.map((t: any) => t.name)).toContain(
        'work_out_price_offer',
      );
      expect(port.checkReply).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'enforce' }),
      );
      expect(row.draft.messages).toEqual([
        'Alaska Gold ka rate team confirm karegi.',
      ]);
      await new Promise((res) => setTimeout(res, 50));
      expect(port.fileMarkUsed).toHaveBeenCalledWith(
        orgLive,
        ids.lead['live-wired'],
        ['fact-1'],
      );
      expect(port.playbookMarkUsed).toHaveBeenCalledWith(orgLive, ['pb-1']);
    });
  });

  describe('F7: the turns the old path used to keep', () => {
    const vendors = {
      recordOfferingsFromAi: jest.fn(async () => ({
        vendorId: 'v1',
        company: 'Shiv Marbles',
        recorded: ['Makrana white'],
        skipped: [],
      })),
      ensureProfileForLead: jest.fn(async () => ({ id: 'v1' })),
    };
    const vendorMedia = {
      ingestInboundMessage: jest.fn(async () => ({
        vendorId: 'v1',
        photos: 0,
        catalogues: 0,
      })),
    };
    const f7 = new BrainV3Service(
      database,
      aiCore as any,
      new DefaultBrainConfigProvider(database),
      new DefaultCustomerFileProvider(database),
      new DefaultPolicyGate(database),
      new NoApplicablePlaybook(),
      inbox as any,
      products,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      commerce as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      vendors as any,
      vendorMedia as any,
    );
    const toolNames = () => (bodies[0]?.tools || []).map((t: any) => t.name);
    async function typeFor(
      org: string,
      leadId: string,
      mode: string,
      label: string,
    ) {
      const seg = randomUUID();
      await client`INSERT INTO nurture_segments (id, organization_id, slug, label) VALUES (${seg}, ${org}, ${'t-' + seg.slice(0, 8)}, ${label})`;
      await client`INSERT INTO segment_playbooks (organization_id, segment_id, mode) VALUES (${org}, ${seg}, ${mode})`;
      await client`UPDATE leads SET segment_id = ${seg} WHERE id = ${leadId}`;
    }

    it('vendor label: v3 answers as purchase, records the offering, never sells', async () => {
      const { lead } = await seedChat(orgLive, 'vendor', [
        ['customer', 'Hum Makrana white supply karte hain, ₹120 per sq ft'],
      ]);
      await client`UPDATE leads SET tags = ${JSON.stringify(['Type: Vendor'])}::jsonb WHERE id = ${lead}`;
      script = [
        {
          stop_reason: 'tool_use',
          content: [
            {
              type: 'tool_use',
              id: 'tu_v',
              name: 'record_vendor_offering',
              input: {
                company: '',
                city: '',
                website: '',
                items: [
                  { name: 'Makrana white', rate: '₹120 per sq ft', grade: '' },
                ],
              },
            },
          ],
        },
        sendReply([
          'Dhanyavaad! Makrana white ₹120 per sq ft note kar liya. Aapki firm ka naam aur city kya hai?',
        ]),
      ];
      const r = await f7.handleTurn(await ctxFor(orgLive, 'vendor'));
      expect(r).toMatchObject({ handled: true, mode: 'live', reason: 'sent' });
      expect(toolNames()).toContain('record_vendor_offering');
      expect(toolNames()).not.toContain('search_products');
      expect(toolNames()).not.toContain('schedule_followup');
      expect(JSON.stringify(bodies[0].system)).toContain(
        'A SUPPLIER, NOT A CUSTOMER',
      );
      const call = vendors.recordOfferingsFromAi.mock.calls[0] as any[];
      expect(call[0]).toBe(orgLive);
      expect(call[1]).toBe(lead);
      expect(call[2][0]).toMatchObject({
        name: 'Makrana white',
        rate: '₹120 per sq ft',
        grade: null,
      });
      expect(vendors.ensureProfileForLead).toHaveBeenCalledWith(
        orgLive,
        lead,
        {},
      );
      expect(vendorMedia.ingestInboundMessage).toHaveBeenCalledTimes(1);
      const rows =
        await client`SELECT trace FROM brain_v3_turns WHERE conversation_id = ${ids.conv.vendor}`;
      expect(rows[0].trace.turnMode).toMatchObject({ kind: 'vendor' });
      expect(rows[0].trace.vendorOfferings).toEqual(['Makrana white']);
    });

    it('ignore type: no reply, no model call, chat paused (old path not used)', async () => {
      const { lead } = await seedChat(orgLive, 'ignore', [
        ['customer', 'Auto reply: we are closed'],
      ]);
      await typeFor(orgLive, lead, 'ignore', 'Spam bots');
      const r = await f7.handleTurn(await ctxFor(orgLive, 'ignore'));
      expect(r).toEqual({
        handled: true,
        mode: 'live',
        reason: 'customer_type_ignore',
      });
      expect(aiCore.callClaudeMessages).not.toHaveBeenCalled();
      expect(inbox.sendMessage).not.toHaveBeenCalled();
      expect((inbox.pauseAi.mock.calls[0] as any[])[5]).toMatchObject({
        skipTaskCreation: true,
      });
    });

    it('support type: help-desk block, no product or sales tools', async () => {
      const { lead } = await seedChat(orgLive, 'support', [
        ['customer', 'Mera order abhi tak nahi aaya'],
      ]);
      await typeFor(orgLive, lead, 'support', 'Existing customer help');
      script = [
        sendReply([
          'Maaf kijiye. Aapka order number bata dijiye, main team ko bhej deta hoon.',
        ]),
      ];
      const r = await f7.handleTurn(await ctxFor(orgLive, 'support'));
      expect(r).toMatchObject({ handled: true, reason: 'sent' });
      expect(toolNames()).not.toContain('search_products');
      expect(toolNames()).toContain('look_up_handbook');
      expect(JSON.stringify(bodies[0].system)).toContain(
        'HELP DESK, NOT SALES',
      );
    });

    it('collect type counts as a vendor turn', async () => {
      const { lead } = await seedChat(orgLive, 'collect', [
        ['customer', 'We sell granite slabs'],
      ]);
      await typeFor(orgLive, lead, 'collect', 'Procurement contacts');
      script = [
        sendReply([
          'Thank you. Which granite varieties and sizes do you supply?',
        ]),
      ];
      const r = await f7.handleTurn(await ctxFor(orgLive, 'collect'));
      expect(r).toMatchObject({ handled: true, reason: 'sent' });
      expect(toolNames()).toContain('record_vendor_offering');
    });

    it('export buyer: export block, a home-currency price is blocked, the export rate passes', async () => {
      await seedChat(orgLive, 'export', [
        ['customer', 'Price of white marble FOB?'],
      ]);
      products.getExportPricing.mockResolvedValueOnce({
        enabled: true,
        homeCountryCode: '91',
        addPerUnit: 0,
        unitFactor: 10.76,
        exchangeRate: 90,
        currency: 'USD',
        unit: 'sqm',
        term: 'FOB',
      });
      script = [
        sendReply(['White marble is ₹185 per sq ft.']),
        sendReply([
          'Our export team will confirm the FOB USD rate for white marble today.',
        ]),
      ];
      const ctx: any = await ctxFor(orgLive, 'export');
      ctx.conversation = { customerPhone: '+971501234567' };
      const r = await f7.handleTurn(ctx);
      expect(r).toMatchObject({ handled: true, reason: 'sent' });
      expect(JSON.stringify(bodies[0].system)).toContain('[EXPORT BUYER]');
      const sent = JSON.parse(
        (inbox.sendMessage.mock.calls[0] as any[])[3],
      ).message;
      expect(sent).not.toContain('₹');
      const rows =
        await client`SELECT trace FROM brain_v3_turns WHERE conversation_id = ${ids.conv.export}`;
      expect(rows[0].trace.turnMode).toMatchObject({
        kind: 'sell',
        exportBuyer: true,
      });
    });

    it('hand-over retry: v3 answers with a note, no old path', async () => {
      await seedChat(orgLive, 'retry', [['customer', 'Hello?']]);
      script = [sendReply(['Ji, bataiye, main madad karta hoon.'])];
      const ctx = await ctxFor(orgLive, 'retry');
      ctx.handoffUnconfirmed = true;
      const r = await f7.handleTurn(ctx);
      expect(r).toMatchObject({ handled: true, reason: 'sent' });
      expect(JSON.stringify(bodies[0].system)).toContain(
        'last hand-over to the team did not go through',
      );
    });

    it('old AI fallback off: a failed turn goes to a person, the old path never answers', async () => {
      await seedChat(orgLive, 'noFallback', [['customer', 'rate?']]);
      await settings.update(orgLive, 'owner', { oldAiFallback: false });
      try {
        script = [new Error('Claude Error 529: overloaded')];
        const r = await f7.handleTurn(await ctxFor(orgLive, 'noFallback'));
        expect(r).toMatchObject({ handled: true, reason: 'error_no_fallback' });
        expect((inbox.pauseAi.mock.calls[0] as any[])[5]).toMatchObject({
          createHumanTask: true,
        });
        expect((await settings.get(orgLive)).oldAiFallback).toBe(false);
      } finally {
        await settings.update(orgLive, 'owner', { oldAiFallback: true });
      }
      expect((await settings.get(orgLive)).oldAiFallback).toBe(true);
    });
  });

  it('tenant isolation: another org never sees these turns, leads or messages', async () => {
    // A row filed under another org on this conversation must not reach the prompt.
    await seedChat(orgLive, 'iso', [['customer', 'kitchen ke liye']]);
    await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content) VALUES (${orgOther}, ${ids.conv.iso}, 'customer', 'FOREIGN-ORG-SECRET')`;
    script = [sendReply(['Kitchen ke liye Alaska granite badhiya rehta hai.'])];
    await service.handleTurn(await ctxFor(orgLive, 'iso'));
    expect(JSON.stringify(bodies)).not.toContain('FOREIGN-ORG-SECRET');

    expect(await settings.turns(orgOther)).toHaveLength(0);
    expect((await settings.turns(orgLive)).length).toBeGreaterThan(0);
    const file = await new DefaultCustomerFileProvider(database).build({
      organizationId: orgOther,
      leadId: ids.lead.iso,
      conversationId: ids.conv.iso,
    });
    expect(file).toEqual({ text: '', source: 'none' });
  });

  it('settings: owner / admin only, partial update, validated', async () => {
    await expect(
      settings.update(orgOther, 'agent', { mode: 'shadow' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(orgOther, 'owner', { rolloutPercent: 101 }),
    ).rejects.toThrow('whole number from 0 to 100');
    const a = await settings.update(orgOther, 'owner', {
      mode: 'shadow',
      rolloutPercent: 10,
    });
    expect(a).toMatchObject({
      mode: 'shadow',
      rolloutPercent: 10,
      moduleOn: false,
      model: 'claude-sonnet-5-5',
    });
    const b = await settings.update(orgOther, 'admin', { effort: 'medium' });
    expect(b).toMatchObject({
      mode: 'shadow',
      rolloutPercent: 10,
      effort: 'medium',
    });
    expect(b.config.seeded).toBe(false);
  });
});
