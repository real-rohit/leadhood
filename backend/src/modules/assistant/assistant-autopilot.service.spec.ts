jest.mock('../mcp/mcp-executor.service.js', () => ({ McpExecutorService: class McpExecutorService {} }));

import { NotFoundException } from '@nestjs/common';
import { AssistantAutopilotService } from './assistant-autopilot.service.js';

const PLAN_ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  const store = new Map<string, string>();
  const client = {
    set: jest.fn(async (k: string, v: string, ..._rest: unknown[]) => {
      if (store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
  };
  const redis = {
    getClient: () => client,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
  };
  const executor = { call: jest.fn(async () => ({ isError: false, structuredContent: { ok: true } })) };
  const moduleRef = { get: () => executor };
  const service = new AssistantAutopilotService(
    { db: {} } as any,
    redis as any,
    {} as any,
    { leadCards: jest.fn(async () => []) } as any,
    {} as any,
    {} as any,
    moduleRef as any,
  );
  store.set(
    `assistant:autopilot:${PLAN_ID}`,
    JSON.stringify({
      planId: PLAN_ID,
      summary: '',
      orgId: 'org',
      userId: 'u1',
      createdAt: new Date().toISOString(),
      items: [
        { id: '1', kind: 'reply', leadId: 'l1', leadName: 'A', conversationId: 'c1', title: '', why: '', selected: true, preview: 'Hello' },
        { id: '2', kind: 'followup_message', leadId: 'l2', leadName: 'B', conversationId: 'c2', title: '', why: '', selected: true, preview: 'Hi' },
      ],
      extra: { '2': { followupId: 'f2' } },
    }),
  );
  return { service, executor, store };
}

const viewer = { organizationId: 'org', userId: 'u1', role: 'agent' };
const actor = { organizationId: 'org', userId: 'u1', role: 'agent' } as any;

describe('AssistantAutopilotService.runItem', () => {
  it('refuses to send into a chat the bot is answering now (active or soft-paused)', async () => {
    const { service, executor } = setup();
    (service as any).database.db = { execute: jest.fn(async () => [{ ai_status: 'active', ai_auto_resume_at: null }]) };
    expect(await service.runItem(viewer, actor, PLAN_ID, '1')).toEqual({ ok: false, error: 'The bot is answering this chat' });
    const soft = setup();
    (soft.service as any).database.db = { execute: jest.fn(async () => [{ ai_status: 'paused_by_human', ai_auto_resume_at: new Date() }]) };
    expect((await soft.service.runItem(viewer, actor, PLAN_ID, '1')).ok).toBe(false);
    expect(executor.call).not.toHaveBeenCalled();
    expect(soft.executor.call).not.toHaveBeenCalled();
  });

  it('sends the (edited) message once and refuses a second run', async () => {
    const { service, executor, store } = setup();
    const first = await service.runItem(viewer, actor, PLAN_ID, '1', 'Edited text');
    expect(first.ok).toBe(true);
    expect(executor.call).toHaveBeenCalledWith(actor, 'send_message', { conversationId: 'c1', content: 'Edited text' });
    const second = await service.runItem(viewer, actor, PLAN_ID, '1');
    expect(second).toEqual({ ok: false, error: 'Already done' });
    expect(executor.call).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(store.get(`assistant:autopilot:${PLAN_ID}`)!);
    expect(saved.items[0]).toMatchObject({ status: 'done', preview: 'Edited text' });
  });

  it('marks the due follow-up done after a follow-up message', async () => {
    const { service, executor } = setup();
    await service.runItem(viewer, actor, PLAN_ID, '2');
    expect(executor.call).toHaveBeenNthCalledWith(2, actor, 'complete_followup', { followupId: 'f2' });
  });

  it('lets a failed item be tried again', async () => {
    const { service, executor } = setup();
    executor.call.mockResolvedValueOnce({ isError: true, structuredContent: { error: 'Window closed' } } as any);
    expect(await service.runItem(viewer, actor, PLAN_ID, '1')).toEqual({ ok: false, error: 'Window closed' });
    expect((await service.runItem(viewer, actor, PLAN_ID, '1')).ok).toBe(true);
  });

  it("rejects another member's plan", async () => {
    const { service, executor } = setup();
    await expect(service.runItem({ ...viewer, userId: 'u2' }, actor, PLAN_ID, '1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.runItem(viewer, actor, 'not-a-uuid', '1')).rejects.toBeInstanceOf(NotFoundException);
    expect(executor.call).not.toHaveBeenCalled();
  });
});

describe('AssistantAutopilotService new kinds', () => {
  function withItems(items: any[], extra: Record<string, unknown> = {}) {
    const ctx = setup();
    ctx.store.set(
      `assistant:autopilot:${PLAN_ID}`,
      JSON.stringify({ planId: PLAN_ID, summary: '', orgId: 'org', userId: 'u1', createdAt: new Date().toISOString(), items, extra }),
    );
    return ctx;
  }

  it('sends an approved template on its own tap and closes the follow-up', async () => {
    const { service, executor } = withItems(
      [{ id: '1', kind: 'template', leadId: 'l1', leadName: 'A', conversationId: 'c1', title: '', why: '', selected: false, templateId: 't1' }],
      { '1': { followupId: 'f1', templateId: 't1' } },
    );
    expect((await service.runItem(viewer, actor, PLAN_ID, '1')).ok).toBe(true);
    expect(executor.call).toHaveBeenNthCalledWith(1, actor, 'send_whatsapp_template', { templateId: 't1', conversationId: 'c1' });
    expect(executor.call).toHaveBeenNthCalledWith(2, actor, 'complete_followup', { followupId: 'f1' });
  });

  it('sends product photos without the price line', async () => {
    const { service, executor } = withItems(
      [{ id: '1', kind: 'send_products', leadId: 'l1', leadName: 'A', conversationId: 'c1', title: '', why: '', selected: true }],
      { '1': { productIds: ['p1', 'p2'] } },
    );
    const res = await service.runItem(viewer, actor, PLAN_ID, '1');
    expect(res).toMatchObject({ ok: true, result: { sent: 2 } });
    for (const call of executor.call.mock.calls as any[]) expect(call[2]).toMatchObject({ includeDetails: false });
  });

  it('a quote row never sends anything: it opens the quote draft', async () => {
    const { service, executor } = withItems(
      [{ id: '1', kind: 'quote', leadId: 'l1', leadName: 'A', conversationId: 'c1', title: '', why: '', selected: true }],
      { '1': { productIds: ['p1'] } },
    );
    (service as any).context.leadCards = jest.fn(async () => [{ id: 'l1', name: 'A', displayName: 'A' }]);
    const res = await service.runItem(viewer, actor, PLAN_ID, '1');
    expect(res).toMatchObject({ ok: true, result: { open: 'quote_draft', productIds: ['p1'] } });
    expect(executor.call).not.toHaveBeenCalled();
  });

  it('re-engage sends the drafted message', async () => {
    const { service, executor } = withItems([
      { id: '1', kind: 'reengage', leadId: 'l1', leadName: 'A', conversationId: 'c1', title: '', why: '', selected: true, preview: 'Naye designs aaye hain, dekhoge?' },
    ]);
    expect((await service.runItem(viewer, actor, PLAN_ID, '1')).ok).toBe(true);
    expect(executor.call).toHaveBeenCalledWith(actor, 'send_message', { conversationId: 'c1', content: 'Naye designs aaye hain, dekhoge?' });
  });
});

describe('AssistantAutopilotService.plan', () => {
  function planSetup() {
    const store = new Map<string, string>();
    const incr = jest.fn(async () => 1);
    const redis = {
      getClient: () => ({ incr, expire: jest.fn() }),
      set: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      }),
    };
    const context = {
      languageOf: jest.fn(async () => 'english'),
      leadCards: jest.fn(async (_o: string, ids: string[]) => ids.map((id) => ({ id, name: id, displayName: `Lead ${id}` }))),
    };
    const watch = { getSettings: jest.fn(async () => ({ hotReplyMinutes: 15, quoteMode: 'off' })) };
    const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) };
    const service = new AssistantAutopilotService({ db } as any, redis as any, {} as any, context as any, {} as any, watch as any, { get: () => ({}) } as any);
    jest.spyOn(service as any, 'sources').mockResolvedValue({
      waiting: [{ conversationId: 'c1', leadId: 'l1', leadName: 'A', since: '2026-11-02T07:00:00Z' }],
      followups: [],
      callLeads: [],
      noPlan: [],
      templates: [{ leadId: 'l2', leadName: 'B', conversationId: 'c2', followupId: 'f2', dueAt: '2026-11-02T04:00:00Z', templateId: 't1', templateName: 'followup_hi' }],
      quotes: [{ leadId: 'l3', leadName: 'C', conversationId: 'c3', productIds: ['p1'] }],
      cold: [{ leadId: 'l4', leadName: 'D', conversationId: 'c4', days: 9 }],
    });
    jest.spyOn(service as any, 'draftAll').mockResolvedValue(
      new Map([
        ['l1', 'Ji, photos bhejta hoon. Rate 120 per sq ft hai.'],
        ['l4', 'Rs 95 final rate.'],
      ]),
    );
    return { service, incr, store };
  }

  it('template rows unticked with a cost note, price sentences stripped, quote hidden while quoteMode is off', async () => {
    const { service } = planSetup();
    const plan = await service.plan(viewer, { background: true });
    const kinds = plan.items.map((i) => i.kind);
    expect(kinds).toEqual(['reply', 'template']);
    expect(plan.items[0].preview).toBe('Ji, photos bhejta hoon.');
    expect(plan.items[1]).toMatchObject({ selected: false, templateId: 't1' });
    expect(plan.items[1].costNote).toBeTruthy();
    expect(plan.items.some((i) => /\d/.test(i.preview || ''))).toBe(false);
  });

  it('background runs count 0 turns; a tap counts one', async () => {
    const { service, incr } = planSetup();
    await service.plan(viewer, { background: true });
    expect(incr).not.toHaveBeenCalled();
    await service.plan(viewer);
    expect(incr).toHaveBeenCalledTimes(1);
  });
});
