import { AssistantSuggestionsService, LOW_VALUE_MIN_SHOWN } from './assistant-suggestions.service';

/** Chainable drizzle double: records inserts / updates, answers selects from `rows`. */
function fakeDb() {
  const state = {
    rows: [] as Array<Record<string, unknown>>,
    inserted: [] as Array<Record<string, unknown>>,
    updated: [] as Array<Record<string, unknown>>,
    executeRows: [] as Array<Record<string, unknown>>,
  };
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'limit', 'set', 'values', 'returning', 'orderBy']) c[m] = jest.fn(() => c);
    (c as { then: unknown }).then = (res: (v: unknown) => void) => res(result);
    return c;
  };
  const db = {
    select: jest.fn(() => chain(state.rows)),
    insert: jest.fn(() => {
      const c = chain([{ id: 'sugg-1' }]);
      (c.values as jest.Mock).mockImplementation((v: Record<string, unknown>) => {
        state.inserted.push(v);
        return c;
      });
      return c;
    }),
    update: jest.fn(() => {
      const c = chain(undefined);
      (c.set as jest.Mock).mockImplementation((v: Record<string, unknown>) => {
        state.updated.push(v);
        return c;
      });
      return c;
    }),
    execute: jest.fn(async () => state.executeRows),
  };
  return { db, state };
}

describe('AssistantSuggestionsService (telemetry, no bodies)', () => {
  it('shown() inserts one row with kind/key/ids/surface/urgency and dedupes the same key within a day', async () => {
    const { db, state } = fakeDb();
    const svc = new AssistantSuggestionsService({ db } as never);
    const id = await svc.shown({ organizationId: 'org', userId: 'u1', kind: 'handoff', key: 'handoff:c1', leadId: 'l1', conversationId: 'c1', surface: 'inbox', urgency: 'important' });
    expect(id).toBe('sugg-1');
    expect(state.inserted[0]).toMatchObject({ organizationId: 'org', userId: 'u1', kind: 'handoff', key: 'handoff:c1', leadId: 'l1', conversationId: 'c1', surface: 'inbox', urgency: 'important' });
    expect(JSON.stringify(state.inserted[0])).not.toMatch(/customerSaid|text|prompt/);
    state.rows = [{ id: 'sugg-existing' }];
    expect(await svc.shown({ organizationId: 'org', userId: 'u1', kind: 'handoff', key: 'handoff:c1' })).toBe('sugg-existing');
    expect(state.inserted).toHaveLength(1);
  });

  it('stamp() puts a suggestionId on every rendered watch item', async () => {
    const { db } = fakeDb();
    const svc = new AssistantSuggestionsService({ db } as never);
    const out = await svc.stamp('org', 'u1', [
      { key: 'a', kind: 'handoff', urgency: 'important', title: 'a' },
      { key: 'b', kind: 'quote_waiting', urgency: 'info', title: 'b' },
    ]);
    expect(out.map((i) => i.suggestionId)).toEqual(['sugg-1', 'sugg-1']);
  });

  it('result() records reaction time, refuses other members and unknown results', async () => {
    const { db, state } = fakeDb();
    const svc = new AssistantSuggestionsService({ db } as never);
    const shownAt = new Date(Date.now() - 42_000);
    state.rows = [{ id: '11111111-1111-4111-8111-111111111111', shownAt, userId: 'u1' }];
    await svc.result('org', 'u1', '11111111-1111-4111-8111-111111111111', 'acted');
    expect(state.updated[0]).toMatchObject({ result: 'acted' });
    expect(Number(state.updated[0].reactionSec)).toBeGreaterThanOrEqual(41);
    await expect(svc.result('org', 'u2', '11111111-1111-4111-8111-111111111111', 'acted')).rejects.toThrow('Unknown suggestion');
    await expect(svc.result('org', 'u1', '11111111-1111-4111-8111-111111111111', 'shown')).rejects.toThrow('Unknown result');
    await expect(svc.result('org', 'u1', 'nope', 'acted')).rejects.toThrow('Unknown suggestion');
  });

  it('report(): acceptance per kind, low-value kinds, members see only their own rows', async () => {
    const { db, state } = fakeDb();
    const svc = new AssistantSuggestionsService({ db } as never);
    state.executeRows = [
      { kind: 'handoff', shown: 40, acted: 30, edited: 2, dismissed: 5, snoozed: 1, fewer: 0, expired: 2, median_reaction_sec: '95.5' },
      { kind: 'going_cold', shown: LOW_VALUE_MIN_SHOWN, acted: 1, edited: 0, dismissed: 10, snoozed: 0, fewer: 3, expired: 6, median_reaction_sec: null },
      { kind: 'buying_signal', shown: 5, acted: 0, edited: 0, dismissed: 5, snoozed: 0, fewer: 0, expired: 0, median_reaction_sec: null },
    ];
    const agent = await svc.report('org', { userId: 'u1', role: 'agent' }, { days: 400 });
    expect(agent.days).toBe(90);
    expect(agent.rows[0]).toMatchObject({ kind: 'handoff', shown: 40, actedRate: 0.8, medianReactionSec: 96 });
    expect(agent.rows[1].medianReactionSec).toBeNull();
    // going_cold: 20 shown, 5 % acted → low value; buying_signal has too few shows to judge
    expect(agent.lowValueKinds).toEqual(['going_cold']);
    expect(agent.perMember).toBeUndefined();
    // the member filter is forced for agents
    const sqlArg = (db.execute as jest.Mock).mock.calls[0][0] as { queryChunks?: unknown[] };
    expect(JSON.stringify(sqlArg)).toContain('u1');
    const owner = await svc.report('org', { userId: 'boss', role: 'owner' }, {});
    expect(owner.days).toBe(28);
    expect(owner.perMember).toBeDefined();
  });
});
