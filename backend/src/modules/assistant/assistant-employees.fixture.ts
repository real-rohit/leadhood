/** Test doubles for the AI employee services: an in-memory store, Redis and the context reads. */
import { randomUUID } from 'node:crypto';
import type { EmployeeMessageRow, EmployeeRow, EmployeeRunRow, NewEmployeeMessage } from './assistant-employees.store.js';

export const BOSS = 'b0000000-0000-4000-8000-000000000001';
export const ADMIN = 'a0000000-0000-4000-8000-000000000002';
export const PALAK = 'c0000000-0000-4000-8000-000000000003';
export const RAVI = 'd0000000-0000-4000-8000-000000000004';
export const OUTSIDER = 'e0000000-0000-4000-8000-000000000005';
export const LEAD_PALAK = '10000000-0000-4000-8000-00000000000a';
export const LEAD_OUTSIDER = '10000000-0000-4000-8000-00000000000b';

let orgSeq = 0;
/** A fresh org id per test: loadOrgTimezone caches by org for a minute. */
export const nextOrg = () => `f0000000-0000-4000-8000-${String(++orgSeq).padStart(12, '0')}`;

export class FakeEmployeesStore {
  employees: EmployeeRow[] = [];
  messages: EmployeeMessageRow[] = [];
  runRows: EmployeeRunRow[] = [];
  private clock = Date.now();

  private tick() {
    this.clock += 1000;
    return new Date(this.clock);
  }

  async list(orgId: string) {
    return this.employees.filter((e) => e.organizationId === orgId && !e.deletedAt);
  }
  async get(orgId: string, id: string) {
    return (await this.list(orgId)).find((e) => e.id === id) ?? null;
  }
  async allActive() {
    return this.employees.filter((e) => e.status === 'active' && !e.deletedAt);
  }
  async insert(values: any): Promise<EmployeeRow> {
    const now = this.tick();
    const row = { id: randomUUID(), title: '', job: '', status: 'active', template: null, customerContact: false, dailyBudgetUsd: 0.2, deletedAt: null, createdAt: now, updatedAt: now, ...values } as EmployeeRow;
    this.employees.push(row);
    return row;
  }
  async update(orgId: string, id: string, patch: any) {
    const row = await this.get(orgId, id);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: this.tick() });
    return row;
  }
  async softDelete(orgId: string, id: string) {
    const row = await this.get(orgId, id);
    if (!row) return false;
    row.deletedAt = this.tick();
    return true;
  }

  async addMessage(m: NewEmployeeMessage): Promise<EmployeeMessageRow> {
    const now = this.tick();
    const row = {
      id: randomUUID(),
      organizationId: m.organizationId,
      employeeId: m.employeeId,
      userId: m.userId,
      role: m.role,
      kind: m.kind ?? 'chat',
      text: m.text,
      blocks: m.blocks ?? [],
      llm: m.llm ?? null,
      runId: m.runId ?? null,
      readAt: m.role === 'user' ? now : null,
      createdAt: now,
    } as EmployeeMessageRow;
    this.messages.push(row);
    return row;
  }
  async thread(orgId: string, employeeId: string, userId: string, before: Date | null, limit: number) {
    return this.messages
      .filter((m) => m.organizationId === orgId && m.employeeId === employeeId && m.userId === userId && (!before || m.createdAt < before))
      .sort((a, z) => z.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }
  async markRead(orgId: string, employeeId: string, userId: string) {
    for (const m of this.messages) if (m.organizationId === orgId && m.employeeId === employeeId && m.userId === userId && !m.readAt) m.readAt = new Date();
  }
  async threadHeads(orgId: string, userId: string) {
    const out = new Map<string, { unread: number; lastText: string; lastAt: string | null; lastKind: string | null }>();
    for (const m of this.messages.filter((x) => x.organizationId === orgId && x.userId === userId)) {
      const cur = out.get(m.employeeId) ?? { unread: 0, lastText: '', lastAt: null, lastKind: null };
      out.set(m.employeeId, { unread: cur.unread + (m.role === 'assistant' && !m.readAt ? 1 : 0), lastText: m.text, lastAt: m.createdAt.toISOString(), lastKind: m.kind });
    }
    return out;
  }
  async messagesSince(orgId: string, employeeId: string, since: Date) {
    return this.messages.filter((m) => m.organizationId === orgId && m.employeeId === employeeId && m.createdAt >= since);
  }
  async markBlocks(orgId: string, employeeId: string, match: Record<string, unknown>, patch: Record<string, unknown>) {
    let n = 0;
    for (const m of this.messages.filter((x) => x.organizationId === orgId && x.employeeId === employeeId)) {
      const blocks = m.blocks as Array<Record<string, unknown>>;
      if (!blocks.some((b) => Object.entries(match).every(([k, v]) => b[k] === v))) continue;
      m.blocks = blocks.map((b) => (Object.entries(match).every(([k, v]) => b[k] === v) ? { ...b, ...patch } : b));
      n++;
    }
    return n;
  }

  async startRun(values: any): Promise<EmployeeRunRow> {
    const row = { id: randomUUID(), status: 'running', costUsd: 0, outcome: {}, error: null, triggeredBy: null, startedAt: this.tick(), finishedAt: null, ...values } as EmployeeRunRow;
    this.runRows.push(row);
    return row;
  }
  async finishRun(id: string, patch: any) {
    const row = this.runRows.find((r) => r.id === id);
    if (!row) return null;
    Object.assign(row, patch, { finishedAt: this.tick() });
    return row;
  }
  async getRun(orgId: string, id: string) {
    return this.runRows.find((r) => r.organizationId === orgId && r.id === id) ?? null;
  }
  async mergeRunOutcome(id: string, patch: Record<string, unknown>) {
    const row = this.runRows.find((r) => r.id === id);
    if (row) row.outcome = { ...(row.outcome ?? {}), ...patch };
  }
  async runs(orgId: string, employeeId: string, opts: { kind?: string; since?: Date | null; limit?: number } = {}) {
    return this.runRows
      .filter((r) => r.organizationId === orgId && r.employeeId === employeeId && (!opts.kind || r.dutyKind === opts.kind) && (!opts.since || r.startedAt >= opts.since))
      .sort((a, z) => z.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, opts.limit ?? 20);
  }
  async runStats(orgId: string, employeeIds: string[]) {
    const out = new Map<string, { spendUsd: number; lastReportAt: string | null; lastReport: string | null; lastRunAt: string | null }>();
    for (const id of employeeIds) {
      const rows = await this.runs(orgId, id, { limit: 100 });
      const report = rows.find((r) => r.dutyKind === 'report' && r.status === 'done');
      out.set(id, {
        spendUsd: rows.reduce((s, r) => s + Number(r.costUsd || 0), 0),
        lastRunAt: rows[0]?.startedAt.toISOString() ?? null,
        lastReportAt: report?.finishedAt?.toISOString() ?? null,
        lastReport: report?.outcome?.text ?? null,
      });
    }
    return out;
  }
  async dutyRunBetween(orgId: string, employeeId: string, dutyId: string, from: Date, to: Date) {
    return this.runRows.some((r) => r.organizationId === orgId && r.employeeId === employeeId && r.dutyId === dutyId && r.startedAt >= from && r.startedAt < to);
  }
  missedFollowups = jest.fn(async (_org: string, _userId: string) => [] as Array<{ id: string; name: string; dueAt: string | null }>);
  noFollowupLeads = jest.fn(async (_org: string, _userId: string) => [] as Array<{ id: string; name: string; dueAt: string | null }>);
}

/** In-memory HoldsService (the parts the runner uses). Shared between runner instances = a restart that keeps Postgres. */
export class FakeHoldsService {
  rows = new Map<string, any>();
  /** A pending hold, as the gate would make it for a held call of a run. */
  add(i: { organizationId: string; employeeId: string; runId?: string | null; tool: string; tier?: number; args?: Record<string, unknown>; approverIds: string[] }) {
    const id = randomUUID();
    const row = { id, leadId: null, tier: 2, args: {}, runId: null, status: 'pending', createdAt: new Date(), expiresAt: new Date(Date.now() + 24 * 3600_000), decidedBy: null, ...i };
    this.rows.set(id, row);
    return row;
  }
  async get(id: string) {
    return this.rows.get(id) ?? null;
  }
  async pendingForRun(orgId: string, runId: string) {
    return [...this.rows.values()].filter((r) => r.organizationId === orgId && r.runId === runId && r.status === 'pending');
  }
  decide = jest.fn(async (id: string, actor: { organizationId: string; userId: string }, d: { action: 'approve' | 'reject' }) => {
    const r = this.rows.get(id);
    if (!r || r.organizationId !== actor.organizationId || !r.approverIds.includes(actor.userId)) return { holdId: id, status: 'pending', refused: { kind: 'refusal.not_an_approver', params: {} } };
    if (r.status !== 'pending') return { holdId: id, status: r.status, refused: { kind: 'refusal.hold_already_decided', params: { status: r.status } } };
    r.status = d.action === 'approve' ? 'approved' : 'rejected';
    r.decidedBy = actor.userId;
    return { holdId: id, status: r.status };
  });
  markExecuted = jest.fn(async (id: string) => {
    const r = this.rows.get(id);
    if (!r || r.status !== 'approved') return false;
    r.status = 'executed';
    return true;
  });
}

export function fakeRedis() {
  const kv = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const client = {
    incrbyfloat: jest.fn(async (k: string, v: number) => {
      const next = (Number(kv.get(k)) || 0) + v;
      kv.set(k, String(next));
      return String(next);
    }),
    expire: jest.fn(async () => 1),
    sadd: jest.fn(async (k: string, v: string) => {
      sets.set(k, (sets.get(k) ?? new Set()).add(v));
      return 1;
    }),
    smembers: jest.fn(async (k: string) => [...(sets.get(k) ?? [])]),
    srem: jest.fn(async (k: string, v: string) => (sets.get(k)?.delete(v) ? 1 : 0)),
    keys: jest.fn(async (pattern: string) => [...sets.keys()].filter((k) => k.startsWith(pattern.replace(/\*$/, '')))),
    del: jest.fn(async (k: string) => (kv.delete(k) ? 1 : 0)),
    getdel: jest.fn(async (k: string) => {
      const v = kv.get(k) ?? null;
      kv.delete(k);
      return v;
    }),
  };
  return {
    kv,
    sets,
    client,
    getClient: () => client,
    get: jest.fn(async (k: string) => kv.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      kv.set(k, v);
      return 'OK' as const;
    }),
    setIfNotExists: jest.fn(async (k: string, v: string) => {
      if (kv.has(k)) return false;
      kv.set(k, v);
      return true;
    }),
  };
}

export function fakeDatabase(timezone = 'Asia/Kolkata') {
  const rows = [{ settings: { timezone, businessName: 'Stone Test' } }];
  return { db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }) } };
}

export function fakeContext() {
  const members = [
    { userId: BOSS, name: 'Ankit', role: 'owner', aiAgent: true, reportsToUserId: null, blocked: false },
    { userId: ADMIN, name: 'Meena', role: 'admin', aiAgent: true, reportsToUserId: null, blocked: false },
    { userId: PALAK, name: 'Palak', role: 'agent', aiAgent: true, reportsToUserId: null, blocked: false },
    { userId: RAVI, name: 'Ravi', role: 'agent', aiAgent: true, reportsToUserId: null, blocked: false },
    { userId: OUTSIDER, name: 'Imran', role: 'agent', aiAgent: true, reportsToUserId: null, blocked: false },
  ];
  const owners = new Map<string, string>([
    [LEAD_PALAK, PALAK],
    [LEAD_OUTSIDER, OUTSIDER],
  ]);
  return {
    list: members,
    members: jest.fn(async () => members),
    teams: jest.fn(async () => [] as Array<{ id: string; name: string; memberUserIds: string[]; leadUserId: string | null }>),
    languageOf: jest.fn(async () => 'english' as const),
    memberDay: jest.fn(async (_org: string, _userId: string, day: string) => ({ day, calls: 4, talkMinutes: 12, messagesSent: 9, tasksDone: 2, overdueNow: 1, leadsWorked: ['Sharma'] })),
    openTasks: jest.fn(async (_org: string, _userId: string) => [{ id: 't1', title: 'Send quote to Sharma', leadId: LEAD_PALAK, leadName: 'Sharma', dueAt: '2026-11-09T05:00:00.000Z', overdue: true }]),
    waitingReplies: jest.fn(async (_org: string, _userId: string | null) => [{ conversationId: 'c1', leadId: LEAD_PALAK, leadName: 'Sharma', assignedUserId: PALAK, since: '2026-11-10T04:00:00.000Z', lastMessage: 'Rate?' }]),
    leadCards: jest.fn(async (_org: string, ids: string[]) => ids.map((id) => ({ id, name: 'Sharma', displayName: 'Sharma' }))),
    leadBackground: jest.fn(async () => 'Wants white marble.'),
    leadOwners: jest.fn(async (_org: string, ids: string[]) => new Map(ids.filter((id) => owners.has(id)).map((id) => [id, owners.get(id)!]))),
  };
}
