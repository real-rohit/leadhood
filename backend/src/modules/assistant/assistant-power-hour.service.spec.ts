import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AssistantPowerHourService } from './assistant-power-hour.service.js';
import {
  applyOutcome,
  applySkip,
  clampMinutes,
  cleanOutcomes,
  emptyProgress,
  nextLeadId,
  pickPowerHourLeads,
  powerHourSummary,
  sessionExpired,
} from './assistant-power-hour.util.js';

const L = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('Power Hour counters', () => {
  it('counts calls, keeps the connected streak (a missed call resets it) and the best streak', () => {
    let s = { calls: 0, outcomes: {}, streak: 0, progress: emptyProgress() };
    s = applyOutcome(s, 'a', 'talked');
    s = applyOutcome(s, 'b', 'interested');
    s = applyOutcome(s, 'c', 'call_back');
    s = applyOutcome(s, 'd', 'no_answer');
    s = applyOutcome(s, 'e', 'talked');
    expect(s.calls).toBe(5);
    expect(s.outcomes).toEqual({ talked: 2, interested: 1, call_back: 1, no_answer: 1 });
    expect(s.streak).toBe(1);
    expect(s.progress.bestStreak).toBe(3);
    expect(s.progress.doneLeadIds).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('a second call to the same lead counts once more but does not re-add it; skip then call un-skips', () => {
    let s = { calls: 0, outcomes: {}, streak: 0, progress: applySkip(emptyProgress(), 'a') };
    s = applyOutcome(s, 'a', 'busy');
    s = applyOutcome(s, 'a', 'talked');
    expect(s.calls).toBe(2);
    expect(s.progress.doneLeadIds).toEqual(['a']);
    expect(s.progress.skippedLeadIds).toEqual([]);
  });

  it('walks the leads in order, past done and skipped ones', () => {
    const p = { doneLeadIds: ['a'], skippedLeadIds: ['b'], bestStreak: 0 };
    expect(nextLeadId(['a', 'b', 'c', 'd'], p)).toBe('c');
    expect(nextLeadId(['a', 'b'], p)).toBeNull();
  });

  it('clamps minutes to 15–120 (default 60) and expires after plan + 30 min', () => {
    expect(clampMinutes(undefined)).toBe(60);
    expect(clampMinutes(5)).toBe(15);
    expect(clampMinutes(500)).toBe(120);
    expect(clampMinutes(45)).toBe(45);
    const start = new Date('2026-11-03T10:00:00Z');
    expect(sessionExpired(start, 60, new Date('2026-11-03T11:29:00Z'))).toBe(false);
    expect(sessionExpired(start, 60, new Date('2026-11-03T11:31:00Z'))).toBe(true);
  });

  it('summary: calls, interested, call-backs, minutes (capped), best streak line only from 2', () => {
    const sum = powerHourSummary(
      {
        calls: 7,
        outcomes: { interested: 2, call_back: 1, talked: 4 },
        startedAt: new Date('2026-11-03T10:00:00Z'),
        plannedMinutes: 60,
        progress: { doneLeadIds: [], skippedLeadIds: [], bestStreak: 4 },
      },
      'english',
      new Date('2026-11-03T10:42:00Z'),
    );
    expect(sum).toMatchObject({ calls: 7, interested: 2, callBacks: 1, minutes: 42, bestStreak: 4 });
    expect(sum.lines).toEqual(['7 calls · 2 interested · 1 call-backs · 42 min', 'Best streak: 4 calls in a row']);
  });

  it('keeps only known outcomes from the jsonb column', () => {
    expect(cleanOutcomes({ talked: 2, bogus: 9, busy: -1, interested: '3' })).toEqual({ talked: 2, interested: 3 });
  });

  it('lines up leads best first, one per lead, phone only', () => {
    expect(pickPowerHourLeads([['a', 'b'], ['b', 'x'], ['c']], (id) => id !== 'x', 30)).toEqual(['a', 'b', 'c']);
  });
});

describe('AssistantPowerHourService', () => {
  function setup(rows: any[] = []) {
    const table: any[] = [...rows];
    const inserted: any[] = [];
    const chain = (result: () => any[]) => {
      const c: any = {};
      for (const m of ['from', 'where', 'orderBy']) c[m] = () => c;
      c.limit = async () => result();
      return c;
    };
    let pendingSet: any = null;
    const db = {
      select: () => chain(() => table.filter((r) => r.status === 'running' || r._pick)),
      insert: () => ({
        values: (v: any) => ({
          returning: async () => {
            const row = { id: L(99), startedAt: new Date(), endedAt: null, createdAt: new Date(), ...v };
            if ('plannedMinutes' in v) table.push(row);
            inserted.push(row);
            return [row];
          },
        }),
      }),
      update: () => ({
        set: (v: any) => {
          pendingSet = v;
          return {
            where: () => {
              const row = table[0];
              Object.assign(row, pendingSet);
              const p: any = Promise.resolve();
              p.returning = async () => [row];
              p.catch = () => p;
              return p;
            },
          };
        },
      }),
    };
    const context = {
      languageOf: jest.fn(async () => 'english'),
      openTasks: jest.fn(async () => [{ id: 't', title: 'x', leadId: L(2), overdue: true }]),
      waitingReplies: jest.fn(async () => [{ leadId: L(3), conversationId: 'c' }]),
      opportunityLeads: jest.fn(async () => [{ leadId: L(4) }]),
      leadOwners: jest.fn(async (_o: string, ids: string[]) => new Map(ids.map((id) => [id, 'u1']))),
      leadCards: jest.fn(async (_o: string, ids: string[]) => ids.map((id) => ({ id, name: id, displayName: id, phone: id === L(3) ? null : '+91' }))),
    };
    const directives = { forMember: jest.fn(async () => [{ done: false, leadIds: [L(1)] }]), directiveLeadIds: jest.fn(async () => []) };
    const watch = { getSettings: jest.fn(async () => ({ hotReplyMinutes: 15 })), dueFollowups: jest.fn(async () => []) };
    const service = new AssistantPowerHourService({ db } as any, context as any, directives as any, watch as any);
    return { service, table, inserted };
  }
  const owner = { organizationId: 'org', userId: 'u1', role: 'owner' };

  it('starts with callable leads in queue order and hands out the first', async () => {
    const { service, table } = setup();
    const res = await service.start(owner, 45);
    expect(res.session?.leadIds).toEqual([L(1), L(2), L(4)]);
    expect(res.session?.plannedMinutes).toBe(45);
    expect(res.lead?.id).toBe(L(1));
    expect(res.message).toBe('Power Hour started — 3 leads lined up');
    expect(table).toHaveLength(1);
  });

  it('returns the running session instead of starting a second', async () => {
    const { service, table } = setup();
    await service.start(owner);
    await service.start(owner);
    expect(table).toHaveLength(1);
  });

  it('logs a call and moves to the next lead; refuses leads outside the session and unknown ids', async () => {
    const { service } = setup();
    const { session } = await service.start(owner);
    const after = await service.logCall(owner, session!.id, L(1), 'interested');
    expect(after.session?.calls).toBe(1);
    expect(after.lead?.id).toBe(L(2));
    await expect(service.logCall(owner, session!.id, L(9), 'talked')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.logCall(owner, 'nope', L(1), 'talked')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ends with a summary written into the thread', async () => {
    const { service, inserted } = setup();
    const { session } = await service.start(owner);
    await service.logCall(owner, session!.id, L(1), 'interested');
    const end = await service.end(owner, session!.id);
    expect(end.session.status).toBe('done');
    expect(end.summary.calls).toBe(1);
    expect(end.message?.blocks[0]).toMatchObject({ type: 'recap', title: 'Power Hour done', done: 1 });
    expect(inserted.some((r) => r.role === 'assistant')).toBe(true);
  });

  it('an overdue running session is abandoned, not resumed', async () => {
    const old = {
      id: L(50),
      organizationId: 'org',
      userId: 'u1',
      status: 'running',
      startedAt: new Date(Date.now() - 4 * 3600_000),
      plannedMinutes: 60,
      leadIds: [L(1)],
      calls: 0,
      outcomes: {},
      streak: 0,
      summary: {},
    };
    const { service, table } = setup([old]);
    expect((await service.current(owner)).session).toBeNull();
    expect(table[0].status).toBe('abandoned');
  });
});
