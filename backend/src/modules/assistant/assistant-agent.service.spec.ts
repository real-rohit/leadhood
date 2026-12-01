jest.mock('../mcp/mcp-executor.service.js', () => ({ McpExecutorService: class McpExecutorService {} }));

import { AssistantAgentService, assistantDayWindow } from './assistant-agent.service.js';
import { organizations } from '../../core/database/schema/index.js';

/**
 * Hub wiring of the AI Agent turn (spec §7): chat-turn sends become draft / confirm holds, Send runs
 * a hold once without a hidden turn, a plain confirm continues the request, and a clientTurnId
 * retry (also one that arrives while the first turn still runs) never runs a second turn.
 */
const ORG = 'org-1';
const viewer = { organizationId: ORG, userId: 'u1', role: 'agent' } as any;
const sendDef = { name: 'send_message', scope: 'inbox.write', annotations: { readOnlyHint: false } };
const productDef = { name: 'send_product_message', scope: 'inbox.write', annotations: { readOnlyHint: false } };
const noteDef = { name: 'add_lead_note', scope: 'leads.write', annotations: { readOnlyHint: false } };

function harness() {
  const kv = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => kv.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => void kv.set(k, v)),
    del: jest.fn(async (k: string) => (kv.delete(k) ? 1 : 0)),
    setIfNotExists: jest.fn(async (k: string, v: string) => {
      if (kv.has(k)) return false;
      kv.set(k, v);
      return true;
    }),
    getClient: () => ({
      getdel: async (k: string) => {
        const v = kv.get(k) ?? null;
        kv.delete(k);
        return v;
      },
    }),
  };
  const executor = { call: jest.fn(async () => ({ isError: false, structuredContent: { ok: true } })) };
  const aiCore = { generateForService: jest.fn(), noteProviderFailure: jest.fn() };
  const context = {
    member: jest.fn(async () => ({ userId: 'u1', aiAgent: true, blocked: false, role: 'agent' })),
    languageOf: jest.fn(async () => 'english'),
    userNames: jest.fn(async () => new Map()),
    leadCards: jest.fn(async () => []),
  };
  const db = { execute: jest.fn(async () => []) };
  const service = new AssistantAgentService(
    { db } as any,
    redis as any,
    aiCore as any,
    executor as any,
    context as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  const s = service as any;
  let saved = 0;
  jest.spyOn(s, 'save').mockImplementation(async (...a: any[]) => ({
    id: `m${++saved}`,
    role: a[1],
    text: a[2],
    blocks: a[3],
    createdAt: new Date().toISOString(),
  }));
  jest.spyOn(s, 'markBlock').mockResolvedValue(undefined);
  const visible = new Map<string, unknown>([
    ['send_message', sendDef],
    ['send_product_message', productDef],
    ['add_lead_note', noteDef],
  ]);
  jest.spyOn(s, 'actorAndTools').mockResolvedValue({ actor: { organizationId: ORG, userId: 'u1' }, visible });
  return { service, s, kv, redis, executor, aiCore, visible };
}

/** Runs one tool call as a chat turn would (inside the per-turn store). */
async function inTurn(s: any, visible: Map<string, unknown>, name: string, args: Record<string, unknown>, sendDirect = false, state?: { ctx: unknown; writes: number }) {
  const st = state ?? { ctx: { surface: 'agent', sendDirect, userMessageId: 'um', memberText: '', providerInstanceId: null }, writes: 0 };
  return s.turnStore.run(st, () => s.runTool(viewer, { organizationId: ORG, userId: 'u1' }, visible, 'english', name, args));
}

const holdIdOf = (blocks: Array<Record<string, unknown>>) => String(blocks[0].actionId);

describe('AssistantAgentService hub wiring', () => {
  it('chat-turn send_message (sendDirect off) → a draft block + draft hold; Send runs it once, no hidden turn', async () => {
    const { s, kv, executor, visible } = harness();
    const runTurn = jest.spyOn(s, 'runTurn');
    const out = await inTurn(s, visible, 'send_message', { conversationId: 'c1', content: 'Rate kal bhejunga' });
    expect(out.blocks[0]).toMatchObject({ type: 'draft' });
    expect(executor.call).not.toHaveBeenCalled();
    const id = holdIdOf(out.blocks);
    expect(JSON.parse(kv.get(`assistant:confirm:${id}`)!)).toMatchObject({ kind: 'draft', tool: 'send_message', continueAfter: false });

    const res = await s.confirm(viewer, id);
    expect(executor.call).toHaveBeenCalledTimes(1);
    expect(res.messages[0].blocks).toEqual([expect.objectContaining({ type: 'done', ok: true })]);
    expect(runTurn).not.toHaveBeenCalled();
    // A second tap: the hold is gone (GETDEL) → "expired", nothing sent again.
    const again = await s.confirm(viewer, id);
    expect(executor.call).toHaveBeenCalledTimes(1);
    expect(again.messages[0].blocks).toEqual([]);
  });

  it('chat-turn send_product_message is held for Confirm (sendDirect off) and runs at once with sendDirect on', async () => {
    const { s, executor, visible } = harness();
    const held = await inTurn(s, visible, 'send_product_message', { conversationId: 'c1', productId: 'p1' });
    expect(held.blocks[0]).toMatchObject({ type: 'confirm', tool: 'send_product_message' });
    expect(executor.call).not.toHaveBeenCalled();
    const direct = await inTurn(s, visible, 'send_product_message', { conversationId: 'c1', productId: 'p1' }, true);
    expect(direct.blocks[0]).toMatchObject({ type: 'done', ok: true });
    expect(executor.call).toHaveBeenCalledTimes(1);
  });

  it('a plain confirm hold continues the request in a hidden turn; save_call_outcome does not', async () => {
    const { s } = harness();
    const runTurn = jest.spyOn(s, 'runTurn').mockResolvedValue({ id: 'next', role: 'assistant', text: 'Done', blocks: [] });
    const plain = await s.hold(viewer, 'add_lead_note', { leadId: 'l1', content: 'x' }, 'Add lead note');
    const res = await s.confirm(viewer, plain.actionId);
    expect(runTurn).toHaveBeenCalledTimes(1);
    expect(res.messages.map((m: any) => m.id)).toContain('next');

    runTurn.mockClear();
    const outcome = await s.hold(viewer, 'save_call_outcome', { leadId: 'l1', summary: 'ok' }, 'Save call');
    await s.confirm(viewer, outcome.actionId);
    expect(runTurn).not.toHaveBeenCalled();
  });

  it('auto writes are counted per turn: one turn ending never resets another turn in flight', async () => {
    const { s, executor, visible } = harness();
    const a = { ctx: { surface: 'agent', sendDirect: false, userMessageId: 'a', memberText: '', providerInstanceId: null }, writes: 0 };
    const b = { ctx: { surface: 'inbox', sendDirect: false, userMessageId: 'b', memberText: '', providerInstanceId: null }, writes: 0 };
    for (let i = 0; i < 3; i++) await inTurn(s, visible, 'add_lead_note', { leadId: 'l1', content: `a${i}` }, false, a);
    await inTurn(s, visible, 'add_lead_note', { leadId: 'l1', content: 'b0' }, false, b);
    expect(a.writes).toBe(3);
    expect(b.writes).toBe(1);
    expect(executor.call).toHaveBeenCalledTimes(4);
  });

  it('the same clientTurnId twice → the second call returns the saved turn without a model call', async () => {
    const { s, aiCore } = harness();
    jest.spyOn(s, 'leadCardsFor').mockResolvedValue([]);
    const runTurn = jest.spyOn(s, 'runTurn').mockResolvedValue({ id: 'r1', role: 'assistant', text: 'Hi', blocks: [] });
    const req = { text: 'Hello', context: { clientTurnId: 'turn-1', surface: 'agent' } };
    const first = await s.chat(viewer, req);
    const second = await s.chat(viewer, req);
    expect(runTurn).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(aiCore.generateForService).not.toHaveBeenCalled();
  });

  it('a retry while the first turn still runs waits for its result instead of a second turn', async () => {
    const { s } = harness();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const runTurn = jest.spyOn(s, 'runTurn').mockImplementation(async () => {
        await gate;
        return { id: 'r1', role: 'assistant', text: 'Hi', blocks: [] };
      });
      const req = { text: 'Hello', context: { clientTurnId: 'turn-2', surface: 'agent' } };
      const first = s.chat(viewer, req);
      await Promise.resolve();
      await new Promise((r) => setImmediate(r));
      const retry = s.chat(viewer, req);
      await new Promise((r) => setImmediate(r));
      release();
      const a = await first;
      await jest.advanceTimersByTimeAsync(1500);
      const b = await retry;
      expect(runTurn).toHaveBeenCalledTimes(1);
      expect(b).toEqual(a);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('AssistantAgentService day pages (web thread opens on today)', () => {
  it('assistantDayWindow is the local calendar day in the org zone', () => {
    const w = assistantDayWindow('2026-11-10', 'Asia/Kolkata');
    expect(w.start.toISOString()).toBe('2026-11-09T18:30:00.000Z');
    expect(w.end.toISOString()).toBe('2026-11-10T18:30:00.000Z');
  });

  it("messagesForDay returns that day's rows oldest first and the newest earlier day", async () => {
    const { service, s } = harness();
    jest.spyOn(s, 'assertEnabled').mockResolvedValue(undefined);
    jest.spyOn(s, 'freshVoiceLinks').mockResolvedValue(undefined);
    jest.spyOn(s, 'freshAutopilotStatus').mockResolvedValue(undefined);
    const ensureToday = jest.fn(async () => undefined);
    s.edition = { ensureToday };
    const dayRows = [
      { id: 'b', role: 'assistant', text: 'later', blocks: [], createdAt: new Date('2026-11-05T10:00:00Z') },
      { id: 'a', role: 'user', text: 'first', blocks: [], createdAt: new Date('2026-11-05T05:00:00Z') },
    ];
    const prevRow = [{ createdAt: new Date('2026-11-02T08:00:00Z') }];
    // The org time-zone lookup reads organizations (no row → default zone); then the day, then the day before.
    const pages = [dayRows, prevRow];
    const select = jest.fn(() => {
      let rows: unknown[] = [];
      const q: any = {
        from: (table: unknown) => ((rows = table === organizations ? [] : (pages.shift() ?? [])), q),
        where: () => q,
        orderBy: () => q,
        limit: async () => rows,
      };
      return q;
    });
    jest.spyOn(s, 'db', 'get').mockReturnValue({ select, execute: jest.fn(async () => []) });
    const res = await (service as any).messagesForDay(viewer, '2026-11-05');
    expect(res.day).toBe('2026-11-05');
    expect(res.messages.map((m: any) => m.id)).toEqual(['a', 'b']);
    expect(res.olderDay).toBe('2026-11-02');
    expect(ensureToday).not.toHaveBeenCalled();
  });
});
