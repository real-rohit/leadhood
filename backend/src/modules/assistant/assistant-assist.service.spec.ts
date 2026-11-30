jest.mock('../mcp/mcp-executor.service.js', () => ({ McpExecutorService: class McpExecutorService {} }));
jest.mock('../ai/services/ai-core.service.js', () => ({ AiCoreService: class AiCoreService {} }));

import { AssistantAssistService } from './assistant-assist.service.js';
import { fixturePack } from './assistant-pack.fixture.js';
import type { AssistantBlock, LeadPack } from './assistant.types.js';

const LEAD = '11111111-1111-4111-8111-111111111111';
const viewer = { organizationId: 'org', userId: 'u1', role: 'agent' };

function setup(packOver: Partial<LeadPack> = {}, opts: { aiFails?: boolean } = {}) {
  const store = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const hash = (k: string) => {
    if (!hashes.has(k)) hashes.set(k, new Map());
    return hashes.get(k)!;
  };
  const client = {
    expire: jest.fn(async () => 1),
    hgetall: jest.fn(async (k: string) => Object.fromEntries(hash(k))),
  };
  const redis = {
    getClient: () => client,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    hset: jest.fn(async (k: string, f: string, v: string) => hash(k).set(f, v)),
    hget: jest.fn(async (k: string, f: string) => hash(k).get(f) ?? null),
    hdel: jest.fn(async (k: string, f: string) => hash(k).delete(f)),
  };
  const base = fixturePack();
  const pack = fixturePack({ ...packOver, card: { ...base.card, id: LEAD, conversationId: 'c1', ...(packOver.card ?? {}) } });
  const aiCore = {
    getSettings: jest.fn(async () => ({})),
    generateForService: jest.fn(async (..._args: unknown[]) => {
      if (opts.aiFails) throw new Error('provider down');
      return { text: '"Sharma ji, rate card abhi bhejta hoon. Kal yard visit karein?"' };
    }),
  };
  const executor = { call: jest.fn(async () => ({ isError: false, structuredContent: { ok: true } })) };
  const moduleRef = { get: (token: { name?: string }) => (token?.name === 'AiCoreService' ? aiCore : executor) };
  const db = {
    execute: jest.fn(async () => []),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ settings: { timezone: 'Asia/Kolkata' } }] }) }) }),
  };
  const context = {
    languageOf: jest.fn(async () => 'english'),
    objectionHelp: jest.fn(async () => ({ playbooks: [{ type: 'price', steps: '1. Agree 2. Compare', how: 'Show the thickness difference' }], battlecard: null })),
    member: jest.fn(async () => ({ name: 'Ravi' })),
  };
  const packSvc = {
    assertVisible: jest.fn(async (_v: unknown, id: string) => {
      if (id !== LEAD) throw new Error('Lead not found');
    }),
    version: jest.fn(async () => 'v1'),
    load: jest.fn(async () => pack),
    invalidate: jest.fn(async () => undefined),
  };
  const nextBlock = (): AssistantBlock => ({ type: 'next', lead: pack.card, primary: { id: 'x', kind: 'reply', label: 'Reply', why: 'w', sources: [] }, alternatives: [], chips: [] });
  const companion = {
    run: jest.fn(async (_v: unknown, name: string) => (name === 'next_move' ? { result: {}, blocks: [nextBlock()] } : name === 'price_check' ? { result: {}, blocks: [{ type: 'pricing', lead: pack.card, rows: [], authority: null, configured: false, verdict: 'no_data' } as AssistantBlock] } : { result: {}, blocks: [] })),
    templateCapability: jest.fn(async () => ({ capable: false, windowClosed: true })),
    leadTimeline: jest.fn(async () => ({ result: {}, blocks: [{ type: 'timeline', lead: pack.card, items: [] } as AssistantBlock] })),
  };
  const service = new AssistantAssistService({ db } as any, redis as any, moduleRef as any, context as any, packSvc as any, companion as any);
  return { service, aiCore, executor, companion, packSvc, store, db };
}

describe('AssistantAssistService.assist', () => {
  it('reply: rule cards return first, the model line is only pending (no model call here)', async () => {
    const { service, aiCore } = setup();
    const res = await service.assist(viewer, { leadId: LEAD, intent: 'reply' });
    expect(res.cards.map((c) => c.type)).toEqual(['next']);
    expect(res.llm).toEqual({ pending: true, streamUrl: '/assistant/assist/stream' });
    expect(res.cost.llm).toBe(false);
    expect(aiCore.generateForService).not.toHaveBeenCalled();
  });

  it('rule-only intents never ask for the model', async () => {
    const { service } = setup();
    for (const intent of ['price', 'call_prep', 'timeline', 'template', 'stock', 'next_step', 'overview']) {
      const res = await service.assist(viewer, { leadId: LEAD, intent });
      expect(res.llm).toBeNull();
    }
  });

  it('caches the cards per lead version + inputs', async () => {
    const { service, companion } = setup();
    const a = await service.assist(viewer, { leadId: LEAD, intent: 'price' });
    const b = await service.assist(viewer, { leadId: LEAD, intent: 'price' });
    expect(a.cacheKey).toBe(b.cacheKey);
    expect(companion.run).toHaveBeenCalledTimes(1);
    const c = await service.assist(viewer, { leadId: LEAD, intent: 'price', messageText: 'other' });
    expect(c.cacheKey).not.toBe(a.cacheKey);
  });

  it('clientTurnId replays the stored result', async () => {
    const { service, companion } = setup();
    const first = await service.assist(viewer, { leadId: LEAD, intent: 'reply', clientTurnId: 't-1' });
    const again = await service.assist(viewer, { leadId: LEAD, intent: 'reply', clientTurnId: 't-1' });
    expect(again).toEqual(first);
    expect((await service.storedTurn(viewer, 't-1')).found).toBe(true);
    expect(companion.run).toHaveBeenCalledTimes(1);
  });

  it('objection: playbook card from the org playbooks + next move', async () => {
    const { service } = setup();
    const res = await service.assist(viewer, { leadId: LEAD, intent: 'objection', messageText: 'bahut mehenga hai' });
    expect(res.cards[0]).toMatchObject({ type: 'objection', said: 'bahut mehenga hai', say: ['Show the thickness difference'] });
    expect(res.cards[0]).toMatchObject({ playbook: { steps: ['Agree', 'Compare'] } });
  });

  it('follow_up without a time → language chips (English app text)', async () => {
    const { service } = setup();
    const res = await service.assist(viewer, { leadId: LEAD, intent: 'follow_up' });
    expect(res.cards[0]).toEqual({ type: 'chips', items: ['Tomorrow 11', 'Tomorrow evening', 'Friday 11', 'Next week'] });
  });

  it('handoff card first when the bot handed the chat over (rule-only brief)', async () => {
    const handoff = { at: '2026-11-03T09:00:00.000Z', reason: 'Asked for a discount', category: 'pricing', diagnosis: null, handedBy: 'bot' as const, taskId: 't9', brief: null };
    const { service } = setup({ handoff });
    const res = await service.assist(viewer, { leadId: LEAD, intent: 'reply' });
    expect(res.cards[0]).toMatchObject({ type: 'handoff', briefState: 'rule', customerSaid: 'rate kya hai 18mm ka', reason: 'Asked for a discount' });
  });

  it('AI-active chat → "the bot is handling this chat", no reply suggestion', async () => {
    const { service, aiCore } = setup({ card: { aiStatus: 'active' } as any });
    const res = await service.assist(viewer, { leadId: LEAD, intent: 'reply' });
    expect(res.note).toMatch(/bot is handling/);
    const frames: Array<[string, any]> = [];
    await service.assistStream(viewer, { leadId: LEAD, intent: 'reply' }, (e, d) => frames.push([e, d]));
    expect(aiCore.generateForService).not.toHaveBeenCalled();
    expect(frames.some(([, d]) => d.blocks?.some((b: AssistantBlock) => b.type === 'draft'))).toBe(false);
  });

  it('lead the viewer may not see → refused before any work', async () => {
    const { service, companion } = setup();
    await expect(service.assist(viewer, { leadId: '22222222-2222-4222-8222-222222222222', intent: 'price' })).rejects.toThrow('Lead not found');
    expect(companion.run).not.toHaveBeenCalled();
  });
});

describe('AssistantAssistService.assistStream', () => {
  it('blocks (rule cards) → blocks (one draft) → message; ONE model call, cached after', async () => {
    const { service, aiCore } = setup();
    const frames: Array<[string, any]> = [];
    await service.assistStream(viewer, { leadId: LEAD, intent: 'reply' }, (e, d) => frames.push([e, d]));
    expect(frames.map(([e]) => e)).toEqual(['blocks', 'blocks', 'message']);
    const draft = frames[1][1].blocks[0];
    expect(draft).toMatchObject({ type: 'draft', actionId: null, hasNumber: false });
    expect(draft.variants[0].text).toBe('Sharma ji, rate card abhi bhejta hoon. Kal yard visit karein?');
    expect(frames[2][1].messages[0].meta).toMatchObject({ llm: true, op: 'staff_assistant_assist' });
    expect(aiCore.generateForService).toHaveBeenCalledTimes(1);
    expect(aiCore.generateForService.mock.calls[0][1]).toBe('staff_assistant_assist');

    const again: Array<[string, any]> = [];
    await service.assistStream(viewer, { leadId: LEAD, intent: 'reply' }, (e, d) => again.push([e, d]));
    expect(aiCore.generateForService).toHaveBeenCalledTimes(1);
    expect(again[2][1].messages[0].meta.llm).toBe(false);
  });

  it('model error → rule cards + note in the message, never an error frame', async () => {
    const { service } = setup({}, { aiFails: true });
    const frames: Array<[string, any]> = [];
    await service.assistStream(viewer, { leadId: LEAD, intent: 'coach' }, (e, d) => frames.push([e, d]));
    expect(frames.map(([e]) => e)).toEqual(['blocks', 'message']);
    expect(frames[1][1].messages[0].meta).toMatchObject({ llm: false, note: 'AI is busy — showing rule cards' });
    expect(frames[1][1].messages[0].blocks.length).toBeGreaterThan(0);
  });
});

describe('AssistantAssistService.panel', () => {
  it('handoff?, next, dossier, timeline — SQL only, then cached', async () => {
    const { service, aiCore, packSvc } = setup();
    const p = await service.panel(viewer, LEAD);
    expect(p.blocks.map((b) => b.type)).toEqual(['next', 'dossier', 'timeline']);
    expect(p.cached).toBe(false);
    expect(p.chips.length).toBeGreaterThanOrEqual(4);
    const again = await service.panel(viewer, LEAD);
    expect(again.cached).toBe(true);
    expect(packSvc.load).toHaveBeenCalledTimes(1);
    expect(aiCore.generateForService).not.toHaveBeenCalled();
  });

  it('soft-paused chat → the next card leads with botAnswersAt', async () => {
    // Always in the future: a resume time already passed is ignored (the test once had a fixed date).
    const resumeAt = new Date(Date.now() + 30 * 60_000).toISOString();
    const { service } = setup({ card: { aiStatus: 'paused_by_system', aiAutoResumeAt: resumeAt } as any });
    const p = await service.panel(viewer, LEAD);
    const next = p.blocks.find((b) => b.type === 'next') as Extract<AssistantBlock, { type: 'next' }>;
    expect(next.botAnswersAt).toBe(resumeAt);
    expect(next.primary.id).toBe('reply_now');
  });

  it('a new version (member reply / inbound / invalidate) rebuilds the panel', async () => {
    const { service, packSvc } = setup();
    await service.panel(viewer, LEAD);
    packSvc.version.mockResolvedValueOnce('v2').mockResolvedValueOnce('v2');
    const p = await service.panel(viewer, LEAD);
    expect(p.cached).toBe(false);
    expect(packSvc.load).toHaveBeenCalledTimes(2);
  });
});

describe('pending call summaries', () => {
  const summary = (): Extract<AssistantBlock, { type: 'summary' }> => ({
    type: 'summary',
    lead: { id: LEAD, name: 'Sharma ji', displayName: 'Sharma ji' },
    noteId: 'n1',
    summary: 'Wants 2000 sqft',
    outcome: 'interested',
    commitments: [],
    objections: [],
    nextStep: 'Send PI',
    autoApplied: { noteId: 'n1', commitments: 1 },
    needsConfirm: { followUp: { dueAt: '2026-11-05T05:30:00.000Z', subject: 'Send PI' } },
    sources: [],
  });

  it('parks, lists, applies once (follow-up as the member), then clears', async () => {
    const { service, executor, packSvc } = setup();
    await service.addPendingSummary('org', 'u1', summary());
    expect((await service.pendingSummaries(viewer)).blocks).toHaveLength(1);
    const res = await service.applySummary(viewer, 'n1', {});
    expect(res.ok).toBe(true);
    expect(executor.call).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', clientType: 'assistant' }), 'create_followup', { leadId: LEAD, dueAt: '2026-11-05T05:30:00.000Z', subject: 'Send PI' });
    expect(packSvc.invalidate).toHaveBeenCalledWith(LEAD);
    expect((await service.pendingSummaries(viewer)).blocks).toHaveLength(0);
    expect((await service.applySummary(viewer, 'n1', {})).ok).toBe(false);
  });

  it('another member never sees my summaries', async () => {
    const { service } = setup();
    await service.addPendingSummary('org', 'u1', summary());
    expect((await service.pendingSummaries({ ...viewer, userId: 'u2' })).blocks).toHaveLength(0);
  });
});
