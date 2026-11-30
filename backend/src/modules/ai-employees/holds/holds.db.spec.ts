import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { textRef } from '../contracts.js';
import { HoldsService, argsHashOf } from './holds.service.js';

// Needs a migrated local DB with 0306 (AI_EMPLOYEES_TEST_DATABASE_URL). Writes only its own test org.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
// Real database round trips: slower than the default 5 s when the whole suite runs in parallel.
jest.setTimeout(30_000);

describeDb('AI employee holds in Postgres (database)', () => {
  const clients: postgres.Sql[] = [];
  /** A fresh connection + service = a restarted backend with the same database. */
  const boot = () => {
    const client = postgres(url || '', { max: 2 });
    clients.push(client);
    return new HoldsService({ db: drizzle(client, { schema }) } as any);
  };
  const org = randomUUID();
  const employeeId = randomUUID();
  const boss = randomUUID();
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = postgres(url || '', { max: 1 });
    clients.push(sql);
    await sql`INSERT INTO organizations (id, slug) VALUES (${org}, ${'holds-test-' + org})`;
    await sql`INSERT INTO ai_employees (id, organization_id, name, created_by, reports_to) VALUES (${employeeId}, ${org}, 'Riya', ${boss}, ${sql.json([boss])})`;
  });

  afterAll(async () => {
    await sql`DELETE FROM organizations WHERE id = ${org}`;
    await Promise.all(clients.map((c) => c.end()));
  });

  const make = (svc: HoldsService, extra: Partial<Parameters<HoldsService['create']>[0]> = {}) =>
    svc
      .create({
        organizationId: org,
        employeeId,
        tool: 'assign_lead',
        tier: 2,
        args: { leadId: randomUUID(), userId: randomUUID() },
        argsHash: '',
        preview: textRef('hold.ask_mode', { tool: 'assign_lead' }),
        reason: textRef('hold.ask_mode', { tool: 'assign_lead' }),
        approverIds: [boss],
        ...extra,
      })
      .then((r) => r.holdId);
  const human = { organizationId: org, userId: boss, role: 'owner', scopes: [], kind: 'human' as const };

  it('a hold made before a restart is still pending after it, with its args hash and approvers', async () => {
    const before = boot();
    const id = await make(before);
    const after = boot();
    const row = await after.get(id);
    expect(row).toMatchObject({ status: 'pending', tier: 2, tool: 'assign_lead', approverIds: [boss] });
    expect(row!.argsHash).toBe(argsHashOf(row!.args));
  });

  it('two decisions at the same moment: exactly one wins; executed once', async () => {
    const a = boot();
    const b = boot();
    const id = await make(a);
    const [x, y] = await Promise.all([a.decide(id, human, { action: 'approve' }), b.decide(id, human, { action: 'approve' })]);
    expect([x, y].filter((r) => !r.refused)).toHaveLength(1);
    expect(await a.markExecuted(id)).toBe(true);
    expect(await b.markExecuted(id)).toBe(false);
    expect(await a.get(id)).toMatchObject({ status: 'executed', decidedBy: boss });
  });

  it('a reject is final, and an expired hold cannot be answered', async () => {
    const svc = boot();
    const rejected = await make(svc);
    expect((await svc.decide(rejected, human, { action: 'reject' })).refused).toBeFalsy();
    expect((await svc.decide(rejected, human, { action: 'approve' })).refused?.kind).toBe('refusal.hold_already_decided');

    const old = await make(svc, { expiresAt: new Date(Date.now() - 60_000) });
    expect((await svc.decide(old, human, { action: 'approve' })).refused?.kind).toBe('refusal.hold_expired');
    expect(await svc.get(old)).toMatchObject({ status: 'expired' });
  });

  it('someone from another org, or not on the approver list, never decides it', async () => {
    const svc = boot();
    const id = await make(svc);
    expect((await svc.decide(id, { ...human, organizationId: randomUUID() }, { action: 'approve' })).refused?.kind).toBe('refusal.not_an_approver');
    expect((await svc.decide(id, { ...human, userId: randomUUID(), role: 'agent' }, { action: 'approve' })).refused?.kind).toBe('refusal.not_an_approver');
    expect(await svc.get(id)).toMatchObject({ status: 'pending' });
  });
});
