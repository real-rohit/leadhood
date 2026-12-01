import { ForbiddenException } from '@nestjs/common';

// A manager's team scope (Mohan leads Rahul); owner / admin are unrestricted.
jest.mock('../../core/auth/rbac/scope.util.js', () => ({
  resolveTeamDataScope: jest.fn(async (_db: unknown, _org: string, scope: { userId: string; role: string }) =>
    scope.role === 'manager'
      ? { unrestricted: false, includeUnassigned: false, assignedUserIds: ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'] }
      : { unrestricted: true, includeUnassigned: true, assignedUserIds: [] },
  ),
  canAccessAssignedUser: (s: { unrestricted: boolean; includeUnassigned: boolean; assignedUserIds: string[] }, owner: string | null) =>
    s.unrestricted || (owner ? s.assignedUserIds.includes(owner) : s.includeUnassigned),
}));
import {
  assistantDirectiveEvents,
  assistantDirectiveReads,
  assistantDirectives,
  leads,
  organizations,
} from '../../core/database/schema/index.js';
import { AssistantDirectivesService, canDirectScoped } from './assistant-directives.service.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const MANAGER = '22222222-2222-4222-8222-222222222222';
const AGENT_A = '33333333-3333-4333-8333-333333333333';
const AGENT_B = '44444444-4444-4444-8444-444444444444';
const TEAM = '55555555-5555-4555-8555-555555555555';
const DIR = '66666666-6666-4666-8666-666666666666';
const LEAD = '77777777-7777-4777-8777-777777777777';

const members = [
  { userId: OWNER, name: 'Local Admin', role: 'owner', aiAgent: true, reportsToUserId: null, blocked: false },
  { userId: MANAGER, name: 'Mohan', role: 'manager', aiAgent: true, reportsToUserId: null, blocked: false },
  { userId: AGENT_A, name: 'Rahul', role: 'agent', aiAgent: true, reportsToUserId: MANAGER, blocked: false },
  { userId: AGENT_B, name: 'Priya', role: 'agent', aiAgent: true, reportsToUserId: null, blocked: false },
];
const teams = [{ id: TEAM, name: 'Sales', memberUserIds: [AGENT_A], leadUserId: MANAGER }];
const OTHER_LEAD = '99999999-0000-4000-8000-000000000001';
/** Lead → assigned user (null = unassigned); LEAD belongs to Rahul (Mohan's team), OTHER_LEAD to Priya. */
const leadOwnerMap: Record<string, string | null> = { [LEAD]: AGENT_A, [OTHER_LEAD]: AGENT_B };

type Store = { directives: any[]; reads: any[]; events: any[]; writes: Array<{ table: string; op: string; set?: any }> };

/** Minimal chainable drizzle stand-in: every chain is thenable and resolves to the table's rows. */
function fakeDb(store: Store) {
  const name = (t: unknown) => (t === assistantDirectives ? 'directives' : t === assistantDirectiveReads ? 'reads' : t === assistantDirectiveEvents ? 'events' : t === organizations ? 'organizations' : t === leads ? 'leads' : 'other');
  const rowsOf = (t: string) => {
    if (t === 'organizations') return [{ settings: { timezone: 'Asia/Kolkata', assistantWatch: { startHour: 9, endHour: 21 } } }];
    if (t === 'leads') return [{ id: LEAD, name: 'Sharma ji' }];
    return (store as any)[t] ?? [];
  };
  const chain = (rows: () => unknown[]) => {
    const c: any = {};
    for (const m of ['from', 'where', 'orderBy', 'limit', 'innerJoin', 'leftJoin']) c[m] = () => c;
    c.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(rows()).then(res, rej);
    return c;
  };
  return {
    select: () => {
      let table = 'other';
      const c: any = chain(() => rowsOf(table));
      c.from = (t: unknown) => {
        table = name(t);
        return c;
      };
      return c;
    },
    update: (t: unknown) => {
      const table = name(t);
      const c: any = {};
      c.set = (set: any) => {
        store.writes.push({ table, op: 'update', set });
        if (table === 'directives') for (const r of store.directives) Object.assign(r, set);
        return c;
      };
      c.where = () => c;
      c.returning = () => c;
      c.then = (res: (v: unknown) => unknown) => Promise.resolve(table === 'directives' ? store.directives : [{ id: DIR }]).then(res);
      return c;
    },
    insert: (t: unknown) => {
      const table = name(t);
      const c: any = {};
      c.values = (v: any) => {
        store.writes.push({ table, op: 'insert', set: v });
        if (table === 'events') store.events.push(v);
        if (table === 'reads') store.reads.push(v);
        return c;
      };
      c.returning = () => c;
      c.onConflictDoUpdate = () => c;
      c.catch = () => c;
      c.then = (res: (v: unknown) => unknown) => Promise.resolve(table === 'directives' ? [{ ...store.directives[0], id: DIR }] : [{ id: DIR }]).then(res);
      return c;
    },
    execute: async () => [{ id: DIR }],
  };
}

function row(over: Partial<any> = {}) {
  return {
    id: DIR,
    organizationId: 'org',
    createdBy: OWNER,
    text: 'Call UAE leads',
    audience: { userIds: [AGENT_A] },
    leadIds: [LEAD],
    priority: 0,
    priorityLevel: 'normal',
    voice: null,
    kind: 'instruction',
    answer: null,
    startsAt: new Date('2026-11-01T00:00:00Z'),
    expiresAt: null,
    status: 'active',
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    scope: null,
    schedule: 'once',
    scheduleTime: null,
    scheduleDays: null,
    lastOccurrenceDay: null,
    snoozedUntil: null,
    doneAt: null,
    pausedAt: null,
    restatement: null,
    confirmedAt: null,
    confirmedBy: null,
    pendingAssign: null,
    report: null,
    ...over,
  };
}

function setup(directives: any[]) {
  const store: Store = { directives, reads: [], events: [], writes: [] };
  const redisStore = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => redisStore.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => void redisStore.set(k, v)),
    setIfNotExists: jest.fn(async () => true),
  };
  const context = {
    members: jest.fn(async () => members),
    teams: jest.fn(async () => teams),
    userNames: jest.fn(async (ids: string[]) => new Map(ids.map((id) => [id, members.find((m) => m.userId === id)?.name || '']))),
    languageOf: jest.fn(async () => 'english'),
    leadOwners: jest.fn(async (_o: string, ids: string[]) => new Map(ids.map((id) => [id, (leadOwnerMap as Record<string, string | null>)[id] ?? null]))),
    member: jest.fn(async (_o: string, userId: string) => members.find((m) => m.userId === userId) ?? null),
    touchedLeads: jest.fn(async () => new Set<string>()),
    touchedLeadsByUser: jest.fn(async () => new Map()),
    touchDetails: jest.fn(async () => []),
  };
  const leadsSvc = { bulkReassign: jest.fn(async () => ({ reassigned: 1, failed: [], totalRequested: 1 })), listIds: jest.fn(async () => ({ ids: [], total: 0 })) };
  const notifications = { createNotification: jest.fn(async () => undefined) };
  const realtime = { emitToUser: jest.fn() };
  const restate = { restate: jest.fn(async () => ({ text: 'For 1 member: Call UAE leads', plan: [], asks: [], answers: [], model: null, at: new Date().toISOString(), by: 'rule' })) };
  const reports = { buildReport: jest.fn(async () => ({ at: '', lines: [], perMember: [] })), doneReport: jest.fn(), eveningDigest: jest.fn(async () => 0) };
  const service = new AssistantDirectivesService(
    { db: fakeDb(store) } as any,
    redis as any,
    context as any,
    realtime as any,
    leadsSvc as any,
    { list: jest.fn(async () => []), getFilterSpecFromPreset: () => ({ filters: [], logic: 'AND' }) } as any,
    {} as any,
    notifications as any,
    restate as any,
    reports as any,
  );
  return { service, store, context, leadsSvc, notifications, realtime, restate, reports };
}

describe('canDirectScoped', () => {
  it('owner / admin / super_admin (even without a membership row) reach everyone', () => {
    expect(canDirectScoped({ userId: OWNER, role: 'owner' }, members, teams).all).toBe(true);
    expect(canDirectScoped({ userId: 'ghost', role: 'super_admin' }, members, teams).all).toBe(true);
    expect(canDirectScoped({ userId: OWNER, role: 'admin' }, members, teams).all).toBe(true);
  });
  it('manager = members of teams they lead + members reporting to them; agent = nobody', () => {
    const m = canDirectScoped({ userId: MANAGER, role: 'manager' }, members, teams);
    expect(m.all).toBe(false);
    expect([...m.userIds]).toEqual([AGENT_A]);
    const a = canDirectScoped({ userId: AGENT_A, role: 'agent' }, members, teams);
    expect(a.all).toBe(false);
    expect(a.userIds.size).toBe(0);
  });
});

describe('AssistantDirectivesService (Instructions v2)', () => {
  it('a manager cannot instruct outside their team', async () => {
    const { service } = setup([]);
    await expect(service.create('org', { userId: MANAGER, role: 'manager' }, { text: 'x', audience: { userIds: [AGENT_B] } })).rejects.toThrow(
      'You can only instruct your own team',
    );
    await expect(service.create('org', { userId: MANAGER, role: 'manager' }, { text: 'x', audience: { all: true } })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create('org', { userId: AGENT_A, role: 'agent' }, { text: 'x', audience: { userIds: [AGENT_B] } })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('holds the lead move at create (no bulkReassign), restates, and runs the move on confirm', async () => {
    const { service, store, leadsSvc, restate } = setup([]);
    store.directives.push(row());
    const out = await service.create('org', { userId: OWNER, role: 'owner' }, { text: 'Call UAE leads', audience: { userIds: [AGENT_A] }, leadIds: [LEAD], assignLeads: true });
    expect(leadsSvc.bulkReassign).not.toHaveBeenCalled();
    expect(restate.restate).toHaveBeenCalledTimes(1);
    expect(out.pendingAssign?.userId).toBe(AGENT_A);
    expect(out.restatement?.by).toBe('rule');
    expect(store.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['created', 'assign_pending', 'restated']));

    await service.confirm('org', { userId: OWNER, role: 'owner' }, DIR);
    expect(leadsSvc.bulkReassign).toHaveBeenCalledWith('org', OWNER, [LEAD], AGENT_A, expect.objectContaining({ userId: OWNER }));
    expect(store.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['confirmed', 'assign_run']));
  });

  it("the background held move runs as the giver's real role: a manager's out-of-team leads stay put", async () => {
    const { service, leadsSvc } = setup([]);
    const pending = { userId: AGENT_A, leadIds: [LEAD, OTHER_LEAD], runAt: new Date(Date.now() - 1000).toISOString() };
    const r = row({ createdBy: MANAGER, pendingAssign: pending });
    (service as any).db.update = () => {
      const c: any = { set: () => c, where: () => c, returning: () => c };
      c.then = (res: (v: unknown) => unknown) => Promise.resolve([{ id: DIR }]).then(res);
      return c;
    };
    await (service as any).runPendingAssign('org', r, null);
    expect(leadsSvc.bulkReassign).toHaveBeenCalledWith('org', MANAGER, [LEAD], AGENT_A, { userId: MANAGER, role: 'manager' });
  });

  it("a manager's create keeps only leads in their team scope", async () => {
    const { service, store } = setup([]);
    store.directives.push(row({ createdBy: MANAGER }));
    await service.create('org', { userId: MANAGER, role: 'manager' }, { text: 'Call these', audience: { userIds: [AGENT_A] }, leadIds: [LEAD, OTHER_LEAD] });
    const ins = store.writes.find((w) => w.op === 'insert' && w.table === 'directives')!;
    expect(ins.set.leadIds).toEqual([LEAD]);
  });

  it('only the giver (or owner/admin) edits a row; a manager may still leave a note', async () => {
    const { service, store, notifications } = setup([row({ createdBy: OWNER, audience: { userIds: [AGENT_A] } })]);
    const manager = { userId: MANAGER, role: 'manager' };
    await expect(service.update('org', manager, DIR, { status: 'paused' })).rejects.toThrow('Only the person who gave this instruction can change it');
    await expect(service.archive('org', manager, DIR)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.confirm('org', manager, DIR)).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.writes.filter((w) => w.op === 'update')).toHaveLength(0);
    await expect(service.note('org', manager, DIR, 'Team is on it')).resolves.toEqual({ ok: true });
    expect(store.events.some((e) => e.kind === 'note' && e.actor === 'manager')).toBe(true);
    expect(notifications.createNotification).toHaveBeenCalledWith('org', OWNER, expect.stringContaining('Mohan'), 'Team is on it', 'workflow_alert', expect.objectContaining({ event: 'assistant_directive_note' }));
  });

  it('list: manager sees own rows and rows reaching their team, marked read-only with the giver name', async () => {
    const { service } = setup([
      row({ id: DIR, createdBy: OWNER, audience: { userIds: [AGENT_A] } }),
      row({ id: '88888888-8888-4888-8888-888888888888', createdBy: OWNER, audience: { userIds: [AGENT_B] } }),
    ]);
    const list = await service.list('org', { userId: MANAGER, role: 'manager' });
    expect(list.map((d) => d.id)).toEqual([DIR]);
    expect(list[0].editable).toBe(false);
    expect(list[0].fromName).toBe('Local Admin');
    const all = await service.list('org', { userId: OWNER, role: 'owner' });
    expect(all).toHaveLength(2);
    expect(all[0].editable).toBe(true);
  });

  it('a text edit re-restates and clears the confirmation; a scope edit cancels the held move', async () => {
    const pending = { userId: AGENT_A, leadIds: [LEAD], runAt: new Date(Date.now() + 60_000).toISOString() };
    const { service, store, restate } = setup([row({ confirmedAt: new Date(), pendingAssign: pending, createdAt: new Date(Date.now() - 10 * 60_000) })]);
    await service.update('org', { userId: OWNER, role: 'owner' }, DIR, { audience: { userIds: [AGENT_B] } });
    expect(store.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['assign_cancelled', 'edited', 'restated']));
    expect(restate.restate).toHaveBeenCalledTimes(1);
    const set = store.writes.find((w) => w.op === 'update' && w.table === 'directives' && w.set.audience)!.set;
    expect(set.confirmedAt).toBeNull();
    expect(set.pendingAssign).toBeNull();
  });

  it('forMember performs no writes and hides paused rows and daily rows before their minute', async () => {
    const { service, store } = setup([
      row({ id: DIR }),
      row({ id: '99999999-9999-4999-8999-999999999999', status: 'paused' }),
      row({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', schedule: 'daily', scheduleTime: '23:59', scheduleDays: null }),
    ]);
    const mine = await service.forMember('org', AGENT_A, 'agent');
    expect(mine.map((d) => d.id)).toEqual([DIR]);
    expect(mine[0].priorityLevel).toBe('normal');
    expect(mine[0].schedule).toBe('once');
    expect(store.writes).toHaveLength(0);
  });

  it('tick: a once row with every member done becomes done and sends the done report', async () => {
    const { service, store, reports } = setup([row()]);
    store.reads.push({ directiveId: DIR, userId: AGENT_A, seenAt: new Date(), doneAt: new Date() });
    await service.tick('org', new Date('2026-11-03T06:00:00Z'));
    expect(store.writes.some((w) => w.op === 'update' && w.set.status === 'done')).toBe(true);
    expect(reports.doneReport).toHaveBeenCalledTimes(1);
    expect(store.events.some((e) => e.kind === 'done' && e.actor === 'system')).toBe(true);
  });

  it('tick: progress events come from touchedLeadsByUser, one per member whose counts grew', async () => {
    const { service, store, context } = setup([row()]);
    context.touchedLeadsByUser.mockResolvedValue(new Map([[AGENT_A, { leads: new Set([LEAD]), calls: 1, messages: 0, stageMoves: 0 }]]));
    await service.tick('org', new Date('2026-11-03T06:00:00Z'));
    const progress = store.events.filter((e) => e.kind === 'progress');
    expect(progress).toHaveLength(1);
    expect(progress[0].userId).toBe(AGENT_A);
    expect(progress[0].data).toEqual(expect.objectContaining({ userId: AGENT_A, touched: 1, calls: 1 }));
    // Same counts again → no second event.
    store.directives[0].status = 'active';
    await service.tick('org', new Date('2026-11-03T06:05:00Z'));
    expect(store.events.filter((e) => e.kind === 'progress')).toHaveLength(1);
  });
});
