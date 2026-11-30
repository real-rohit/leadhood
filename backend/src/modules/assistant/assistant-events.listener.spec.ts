import { AssistantEventsListener, COACH_PRECOMPUTE_CAP, customerWroteKey, handoffKey, hasCoachSignal, ASSISTANT_COACH_PRECOMPUTE_EVENT } from './assistant-events.listener';
import type { AssistantCustomerWroteEvent, AssistantLeadHandoffEvent } from './assistant-events';

type Row = Record<string, unknown>;

function harness(opts: { agentOn?: boolean; lead?: Row | null; task?: Row | null; open?: boolean; budgetLeft?: number; quiet?: boolean; coachOn?: boolean; coachPrecompute?: string } = {}) {
  const leadRow: Row = opts.lead === undefined
    ? {
        id: 'lead-1', name: 'Sharma ji', phone: '+919999999999', conversation_id: 'conv-1', assigned_user_id: 'u1', stage: 'Qualified', stage_color: null,
        ai_status: 'paused_by_system', ai_auto_resume_at: null, push_name: '+919999999999',
        last_customer_message_id: 'msg-9', last_customer_text: 'Rate kitna hai 2000 sqft ke liye?', last_customer_at: new Date('2026-11-02T06:00:00Z'),
      }
    : (opts.lead as Row);
  const inserted: Row[] = [];
  const updated: Row[] = [];
  const execute = jest.fn(async (q: { queryChunks?: unknown[] }) => {
    const text = JSON.stringify(q);
    if (text.includes('FROM tasks')) return opts.task === undefined ? [] : opts.task ? [opts.task] : [];
    if (text.includes('FROM leads l')) return leadRow ? [leadRow] : [];
    if (text.includes('proforma_invoices')) return [{ number: 'PI-7' }];
    return [];
  });
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'limit', 'set', 'values', 'returning']) c[m] = jest.fn(() => c);
    (c as { then: unknown }).then = (res: (v: unknown) => void) => res(result);
    return c;
  };
  const db = {
    execute,
    insert: jest.fn(() => {
      const c = chain([{ id: 'am-1', role: 'assistant', text: 'x', blocks: [], createdAt: new Date() }]);
      (c.values as jest.Mock).mockImplementation((v: Row) => {
        inserted.push(v);
        return c;
      });
      return c;
    }),
    select: jest.fn(() => chain([])),
    update: jest.fn(() => {
      const c = chain(undefined);
      (c.set as jest.Mock).mockImplementation((v: Row) => {
        updated.push(v);
        return c;
      });
      return c;
    }),
  };
  const redisSet = new Set<string>();
  let coachCount = 0;
  const redis = {
    setIfNotExists: jest.fn(async (k: string) => {
      if (redisSet.has(k)) return false;
      redisSet.add(k);
      return true;
    }),
    getClient: () => ({ incr: async () => ++coachCount, expire: async () => 1 }),
  };
  const emitted: Array<{ userId: string; event: string; payload: Row }> = [];
  const realtime = { emitToUser: jest.fn((_o: string, userId: string, event: string, payload: Row) => emitted.push({ userId, event, payload })) };
  const stored = new Map<string, Row>();
  const spent: number[] = [];
  const watch = {
    upsertItem: jest.fn(async (_o: string, u: string, item: Row) => {
      const next = { ...(stored.get(`${u}:${item.key}`) || {}), ...item, storedAt: 'now' };
      stored.set(`${u}:${item.key}`, next);
      return next;
    }),
    storedItem: jest.fn(async (_o: string, u: string, key: string) => stored.get(`${u}:${key}`) ?? null),
    orgDay: jest.fn(async () => '2026-11-02'),
    getSettings: jest.fn(async () => ({ dailyInterjections: 3, hotReplyMinutes: 15, escalateAfterMinutes: 60, ...(opts.coachPrecompute ? { coachPrecompute: opts.coachPrecompute } : {}) })),
    budgetLeft: jest.fn(async () => opts.budgetLeft ?? 3),
    spend: jest.fn(async (_o: string, _u: string, _d: string, n: number) => {
      spent.push(n);
      return n;
    }),
    isKindQuiet: jest.fn(async () => opts.quiet ?? false),
    scheduleOn: jest.fn(async () => opts.coachOn ?? true),
  };
  const context = {
    member: jest.fn(async (_o: string, userId: string) => ({ userId, name: 'Test Sales One', role: 'agent', aiAgent: opts.agentOn ?? true, blocked: false, reportsToUserId: null })),
    languageOf: jest.fn(async () => 'english' as const),
  };
  const open = { isOpen: jest.fn(async () => opts.open ?? false) };
  const suggestions = { shown: jest.fn(async () => 'sugg-1'), result: jest.fn(async () => ({ ok: true })) };
  const listener = new AssistantEventsListener({ db } as never, redis as never, realtime as never, watch as never, context as never, open as never, suggestions as never);
  return { listener, db, redis, realtime, watch, context, open, suggestions, emitted, stored, inserted, updated, spent, execute };
}

const handoff: AssistantLeadHandoffEvent = {
  organizationId: 'org',
  conversationId: 'conv-1',
  leadId: 'lead-1',
  assignedUserId: 'u1',
  reason: 'Customer asked for a discount the bot cannot give',
  category: 'pricing',
  source: 'bot',
  taskId: 'task-1',
};

describe('AssistantEventsListener — handoff (emitted once at the end of pauseAi)', () => {
  it('agent on: silent WatchItem (important) + thread card with briefState rule, no toast, dedupe 6 h', async () => {
    const h = harness({ task: { assigned_to_id: 'u1', brief: null } });
    expect(await h.listener.handleHandoff(handoff)).toBe('stored');
    const item = h.stored.get(`u1:${handoffKey('conv-1')}`)!;
    expect(item).toMatchObject({ kind: 'handoff', urgency: 'important', leadId: 'lead-1', conversationId: 'conv-1', taskId: 'task-1' });
    expect(item.detail).toContain('Rate kitna hai');
    // thread message with a handoff block built from rules (last customer message), sources named
    const blocks = h.inserted[0].blocks as Array<Record<string, unknown>>;
    expect(blocks[0]).toMatchObject({ type: 'handoff', briefState: 'rule', taskId: 'task-1' });
    expect((blocks[0].lead as Record<string, unknown>).displayName).toBe('Sharma ji');
    expect((blocks[0].sources as unknown[]).length).toBeGreaterThanOrEqual(2);
    // socket: strip refresh only, interject:false; a message upsert for the thread
    const nudge = h.emitted.find((e) => e.event === 'assistant:nudge')!;
    expect(nudge.payload.interject).toBe(false);
    expect((nudge.payload.top as Record<string, unknown>).kindLabel).toBe('Handed to you');
    expect((nudge.payload.top as Record<string, unknown>).iconHint).toBe('handoff');
    expect(h.emitted.some((e) => e.event === 'assistant:message')).toBe(true);
    // telemetry row, no bodies beyond ids
    expect(h.suggestions.shown).toHaveBeenCalledWith(expect.objectContaining({ kind: 'handoff', key: 'handoff:conv-1', surface: 'push' }));
    // never pushes or spends budget itself (the escalation WhatsApp is the push)
    expect(h.watch.spend).not.toHaveBeenCalled();
    // same chat + member again within 6 h = the same handoff
    expect(await h.listener.handleHandoff(handoff)).toBe('duplicate');
    expect(h.inserted).toHaveLength(1);
    expect(h.redis.setIfNotExists).toHaveBeenCalledWith('assistant:handoff:conv-1:u1', '1', 6 * 3600);
  });

  it('brief already on the task → briefState brief with the model lines', async () => {
    const h = harness({ task: { assigned_to_id: 'u1', brief: { customerSaid: 'Wants 2000 sqft at a lower rate', agentShould: 'Call and offer the volume rate', suggestedReply: 'Sharma ji, 2000 sqft par…' } } });
    await h.listener.handleHandoff(handoff);
    const block = (h.inserted[0].blocks as Array<Record<string, unknown>>)[0];
    expect(block).toMatchObject({ briefState: 'brief', customerSaid: 'Wants 2000 sqft at a lower rate', suggestedReply: 'Sharma ji, 2000 sqft par…' });
  });

  it('agent off → nothing (the inline escalation path owns the notification)', async () => {
    const h = harness({ agentOn: false });
    expect(await h.listener.handleHandoff(handoff)).toBe('agent_off');
    expect(h.watch.upsertItem).not.toHaveBeenCalled();
    expect(h.inserted).toHaveLength(0);
    expect(h.emitted).toHaveLength(0);
  });

  it('no assignee → nothing', async () => {
    const h = harness();
    expect(await h.listener.handleHandoff({ ...handoff, assignedUserId: null })).toBe('no_assignee');
    expect(h.watch.upsertItem).not.toHaveBeenCalled();
  });

  it('nameless lead renders displayName from the phone', async () => {
    const h = harness({ lead: { id: 'lead-2', name: '', phone: '+918888888888', conversation_id: 'conv-2', assigned_user_id: 'u1', ai_status: 'paused_by_system', ai_auto_resume_at: null, push_name: '+918888888888', last_customer_message_id: null, last_customer_text: null, last_customer_at: null } });
    await h.listener.handleHandoff({ ...handoff, conversationId: 'conv-2', leadId: 'lead-2', taskId: null });
    const block = (h.inserted[0].blocks as Array<Record<string, unknown>>)[0];
    expect((block.lead as Record<string, unknown>).displayName).toBe('+918888888888');
    expect(block.customerSaid).toBe('(no message yet)');
    expect(block.briefState).toBe('rule');
  });
});

describe('AssistantEventsListener — task.brief.ready', () => {
  it('upgrades the stored item + thread card from rule to brief and emits an upsert', async () => {
    const h = harness({ task: { assigned_to_id: 'u1', brief: null } });
    await h.listener.handleHandoff(handoff);
    // the brief lands later
    h.execute.mockImplementation(async (q: { queryChunks?: unknown[] }) => {
      const text = JSON.stringify(q);
      if (text.includes('FROM tasks')) return [{ assigned_to_id: 'u1', brief: { customerSaid: 'Asked for a discount', agentShould: 'Call back with the floor rate', suggestedReply: null } }];
      return [];
    });
    h.db.select.mockImplementation(() => {
      const c: Record<string, unknown> = {};
      for (const m of ['from', 'where', 'limit']) c[m] = jest.fn(() => c);
      (c as { then: unknown }).then = (res: (v: unknown) => void) =>
        res([{ id: 'am-1', role: 'assistant', text: 'x', createdAt: new Date(), blocks: [{ type: 'handoff', briefState: 'rule', customerSaid: 'old', agentShould: 'old', lead: { id: 'lead-1' } }] }]);
      return c;
    });
    expect(await h.listener.handleBriefReady({ organizationId: 'org', taskId: 'task-1', leadId: 'lead-1', conversationId: 'conv-1' })).toBe('upgraded');
    expect(h.stored.get(`u1:${handoffKey('conv-1')}`)!.detail).toBe('Asked for a discount');
    const blocks = h.updated[0].blocks as Array<Record<string, unknown>>;
    expect(blocks[0]).toMatchObject({ briefState: 'brief', customerSaid: 'Asked for a discount', agentShould: 'Call back with the floor rate' });
    const upsert = h.emitted.filter((e) => e.event === 'assistant:message').at(-1)!;
    expect(upsert.payload.upsert).toBe(true);
  });

  it('no stored handoff for that chat → nothing to upgrade', async () => {
    const h = harness({ task: { assigned_to_id: 'u1', brief: { customerSaid: 'a', agentShould: 'b' } } });
    expect(await h.listener.handleBriefReady({ organizationId: 'org', taskId: 'task-1', leadId: 'lead-1', conversationId: 'conv-1' })).toBe('no_item');
    expect(await h.listener.handleBriefReady({ organizationId: 'org', taskId: 'task-1', leadId: 'lead-1', conversationId: null })).toBe('no_chat');
  });
});

const wrote: AssistantCustomerWroteEvent = {
  organizationId: 'org',
  leadId: 'lead-1',
  conversationId: 'conv-1',
  messageId: 'msg-10',
  text: 'Bhai final rate batao, dusri shop 85 de rahi hai',
  kind: 'text',
  assignedUserId: 'u1',
};

describe('AssistantEventsListener — customer_wrote (from createPausedReplyTask)', () => {
  it('agent on: WatchItem customer_wrote, interjects (spends 1), telemetry, no coach when the chat is closed', async () => {
    const h = harness();
    expect(await h.listener.handleCustomerWrote(wrote)).toBe('stored');
    const item = h.stored.get(`u1:${customerWroteKey('conv-1')}`)!;
    expect(item).toMatchObject({ kind: 'customer_wrote', urgency: 'important', detail: 'Bhai final rate batao, dusri shop 85 de rahi hai' });
    const nudge = h.emitted.find((e) => e.event === 'assistant:nudge')!;
    expect(nudge.payload.interject).toBe(true);
    expect((nudge.payload.top as Record<string, unknown>).suggestionId).toBe('sugg-1');
    expect(h.spent).toEqual([1]);
    expect(h.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(false);
  });

  it('photo while paused → media title, no detail text', async () => {
    const h = harness();
    await h.listener.handleCustomerWrote({ ...wrote, text: null, kind: 'photo', messageId: 'msg-11' });
    const item = h.stored.get(`u1:${customerWroteKey('conv-1')}`)!;
    expect(item.title).toBe('Sharma ji sent a photo');
    expect(item.detail).toBeNull();
  });

  it('budget gone or kind quiet → stored silently (strip only), nothing spent', async () => {
    const h = harness({ budgetLeft: 0 });
    await h.listener.handleCustomerWrote(wrote);
    expect(h.emitted.find((e) => e.event === 'assistant:nudge')!.payload.interject).toBe(false);
    expect(h.spent).toEqual([]);
    const q = harness({ quiet: true });
    await q.listener.handleCustomerWrote(wrote);
    expect(q.emitted.find((e) => e.event === 'assistant:nudge')!.payload.interject).toBe(false);
  });

  it('coach precompute only with a signal AND the chat open, capped per day', async () => {
    const h = harness({ open: true });
    for (let i = 0; i < COACH_PRECOMPUTE_CAP + 2; i++) await h.listener.handleCustomerWrote({ ...wrote, messageId: `m-${i}` });
    expect(h.emitted.filter((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toHaveLength(COACH_PRECOMPUTE_CAP);
    const noSignal = harness({ open: true });
    await noSignal.listener.handleCustomerWrote({ ...wrote, text: 'Ok ji, celebrate kar rahe hain aaj' });
    expect(noSignal.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(false);
  });

  it("org coachPrecompute: 'off' never, 'signals_while_open' only on a signal, 'every_open_chat' on any message", async () => {
    const plain = { ...wrote, text: 'Ok ji, celebrate kar rahe hain aaj' };
    const off = harness({ open: true, coachPrecompute: 'off' });
    await off.listener.handleCustomerWrote(wrote);
    expect(off.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(false);
    const signals = harness({ open: true, coachPrecompute: 'signals_while_open' });
    await signals.listener.handleCustomerWrote(plain);
    expect(signals.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(false);
    await signals.listener.handleCustomerWrote(wrote);
    expect(signals.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(true);
    const every = harness({ open: true, coachPrecompute: 'every_open_chat' });
    await every.listener.handleCustomerWrote(plain);
    expect(every.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(true);
    const closed = harness({ open: false, coachPrecompute: 'every_open_chat' });
    await closed.listener.handleCustomerWrote(plain);
    expect(closed.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(false);
  });

  it('coach precompute honours the member schedule override (Brain → Schedules)', async () => {
    const off = harness({ open: true, coachOn: false });
    await off.listener.handleCustomerWrote(wrote);
    expect(off.emitted.some((e) => e.event === ASSISTANT_COACH_PRECOMPUTE_EVENT)).toBe(false);
    expect(off.watch.scheduleOn).toHaveBeenCalledWith('org', 'u1', 'coachPrecompute');
  });

  it('AI active or soft-paused chat → the bot owns it, no WatchItem', async () => {
    const active = harness({ lead: { id: 'lead-1', name: 'S', phone: '1', conversation_id: 'conv-1', ai_status: 'active', ai_auto_resume_at: null } });
    expect(await active.listener.handleCustomerWrote(wrote)).toBe('bot_owns');
    const soft = harness({ lead: { id: 'lead-1', name: 'S', phone: '1', conversation_id: 'conv-1', ai_status: 'paused_by_human', ai_auto_resume_at: new Date() } });
    expect(await soft.listener.handleCustomerWrote(wrote)).toBe('bot_owns');
    expect(soft.watch.upsertItem).not.toHaveBeenCalled();
  });

  it('agent off → nothing (inline toast + push stay with inbox.service)', async () => {
    const h = harness({ agentOn: false });
    expect(await h.listener.handleCustomerWrote(wrote)).toBe('agent_off');
    expect(h.emitted).toHaveLength(0);
  });

  it('a handoff item for the same chat is refreshed instead of a second item', async () => {
    const h = harness({ task: { assigned_to_id: 'u1', brief: null } });
    await h.listener.handleHandoff(handoff);
    await h.listener.handleCustomerWrote(wrote);
    expect(h.stored.has(`u1:${customerWroteKey('conv-1')}`)).toBe(false);
    expect(h.stored.get(`u1:${handoffKey('conv-1')}`)!.detail).toBe(wrote.text);
  });
});

describe('hasCoachSignal (minimal lexicon until WS-B signals land)', () => {
  it('price / objection / competitor / buying signals in Hinglish, English and Devanagari', () => {
    expect(hasCoachSignal('Rate kitna hai?')).toBe(true);
    expect(hasCoachSignal('Too expensive yaar')).toBe(true);
    expect(hasCoachSignal('dusri shop 85 de rahi hai')).toBe(true);
    expect(hasCoachSignal('order confirm kar do')).toBe(true);
    expect(hasCoachSignal('इसका दाम क्या है')).toBe(true);
    expect(hasCoachSignal('celebrate kar rahe hain')).toBe(false);
    expect(hasCoachSignal('Good morning ji')).toBe(false);
    expect(hasCoachSignal(null)).toBe(false);
  });
});
