import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AssistantWatchService } from './assistant-watch.service.js';

/** Minimal drizzle-like fake: one organization row, captures updates and inserts. */
function fakeDb(settings: Record<string, unknown>) {
  const state = { settings: JSON.parse(JSON.stringify(settings)) as Record<string, unknown>, updates: [] as unknown[], inserts: [] as unknown[] };
  const chain = (rows: unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'innerJoin', 'leftJoin', 'orderBy']) c[m] = () => c;
    c.limit = async () => rows;
    c.then = (res: (v: unknown) => unknown) => Promise.resolve(rows).then(res);
    return c;
  };
  const db = {
    select: (shape: Record<string, unknown>) =>
      'settings' in shape ? chain([{ settings: state.settings }]) : chain([{ id: 'u1', name: 'Local Admin' }]),
    update: () => ({
      set: (v: { settings: { queryChunks?: unknown[] } }) => ({
        where: async () => {
          // The sql`… || ${json}::jsonb` template: find the JSON param and apply it like jsonb ||.
          const chunks = (v.settings as unknown as { queryChunks: unknown[] }).queryChunks || [];
          const json = chunks.find((x) => typeof x === 'string' && x.startsWith('{')) as string | undefined;
          if (json) Object.assign(state.settings, JSON.parse(json));
          state.updates.push(json ? JSON.parse(json) : v);
        },
      }),
    }),
    insert: () => ({
      values: (rows: unknown) => {
        state.inserts.push(rows);
        return { catch: () => undefined, then: (r: (v: unknown) => unknown) => Promise.resolve().then(r) };
      },
    }),
  };
  return { db, state };
}

function makeService(settings: Record<string, unknown>) {
  const { db, state } = fakeDb(settings);
  const incr = jest.fn().mockResolvedValue(1);
  const redis = { getClient: () => ({ incr }), get: jest.fn() };
  const svc = new AssistantWatchService(
    { db } as never,
    redis as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { svc, state, incr };
}

describe('AssistantWatchService settings', () => {
  const owner = { userId: 'u1', role: 'owner' };

  it('getSettings resolves every field with defaults', async () => {
    const { svc } = makeService({ assistantWatch: { quoteMode: 'draft' } });
    const s = await svc.getSettings('org');
    expect(s.quoteMode).toBe('draft');
    expect(s.dailyInterjections).toBe(3);
    expect(s.copilotRules).toEqual([]);
  });

  it('update merges with definedOnly: left-out and unknown keys stay', async () => {
    const { svc, state } = makeService({
      assistantWatch: { hotReplyMinutes: 25, copilotRules: ['a'], nudges: { going_cold: false }, futureKey: 1 },
    });
    const next = await svc.updateSettings('org', owner, { quoteMode: 'off', hotReplyMinutes: undefined, nudges: { buying_signal: false } });
    expect(next.hotReplyMinutes).toBe(25);
    expect(next.copilotRules).toEqual(['a']);
    expect(next.nudges.going_cold).toBe(false);
    expect(next.nudges.buying_signal).toBe(false);
    const saved = state.settings.assistantWatch as Record<string, unknown>;
    expect(saved.futureKey).toBe(1);
    expect(saved.quoteMode).toBe('off');
  });

  it('writes assistantWatchMeta + one setting_changed event per changed field and bumps the brain version', async () => {
    const { svc, state, incr } = makeService({ assistantWatch: {} });
    await svc.updateSettings('org', owner, { quoteMode: 'off', directiveRestate: false, enabled: true });
    const meta = state.settings.assistantWatchMeta as Record<string, { byUserId: string }>;
    expect(Object.keys(meta).sort()).toEqual(['directiveRestate', 'quoteMode']);
    expect(meta.quoteMode.byUserId).toBe('u1');
    const events = state.inserts[0] as Array<{ kind: string; ref: { key: string }; userId: null; before: unknown; after: unknown }>;
    expect(events.map((e) => e.ref.key).sort()).toEqual(['directiveRestate', 'quoteMode']);
    expect(events.every((e) => e.kind === 'setting_changed' && e.userId === null)).toBe(true);
    expect(events.find((e) => e.ref.key === 'quoteMode')).toMatchObject({ before: 'draft_and_send', after: 'off' });
    expect(incr).toHaveBeenCalledWith('assistant:brain:ver:org');
  });

  it('no change → no write, no event', async () => {
    const { svc, state } = makeService({ assistantWatch: { quoteMode: 'off' } });
    await svc.updateSettings('org', owner, { quoteMode: 'off' });
    expect(state.updates).toHaveLength(0);
    expect(state.inserts).toHaveLength(0);
  });

  it('a bare role (older callers) saves without provenance', async () => {
    const { svc, state } = makeService({ assistantWatch: {} });
    await svc.updateSettings('org', 'admin', { callSummary: false });
    expect(state.settings.assistantWatchMeta).toBeUndefined();
    expect(state.inserts).toHaveLength(0);
  });

  it('rejects agents and managers, and bad values with 400', async () => {
    const { svc } = makeService({});
    await expect(svc.updateSettings('org', { userId: 'u2', role: 'manager' }, { enabled: false })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.updateSettings('org', owner, { dailyInterjections: 9 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateSettings('org', owner, { copilotRules: Array(11).fill('x') })).rejects.toBeInstanceOf(BadRequestException);
  });
});
