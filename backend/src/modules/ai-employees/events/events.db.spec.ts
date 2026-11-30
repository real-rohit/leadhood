import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { runWithActorChannel } from '../../../shared/utils/actor-context.js';
import { DISPATCH_LIMITS } from '../contracts.js';
import { DomainEventsService } from './domain-events.service.js';
import { EventDispatcherService } from './event-dispatcher.service.js';
import { SubscriptionsService } from './subscriptions.service.js';

// Needs a migrated local DB with 0306 + 0314 (AI_EMPLOYEES_TEST_DATABASE_URL). Writes only its own test org.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(30_000);

describeDb('AI employee events outbox + dispatcher (database)', () => {
  const sql = postgres(url || '', { max: 4 });
  const db = drizzle(sql, { schema });
  const database = { db } as any;
  const org = randomUUID();
  const owner = randomUUID();
  let flagOn = true;
  const flag = { isOn: async (o: string) => flagOn && o === org };
  const journal = {
    write: jest.fn(async () => null),
    logRead: jest.fn(async () => undefined),
  };
  const engine = {
    enqueue: jest.fn(async (r: any) => ({
      runId: randomUUID(),
      created: true,
      r,
    })),
  };
  const queue = {
    add: jest.fn(async () => ({})),
    remove: jest.fn(async () => 1),
  };
  const events = new DomainEventsService(database, flag as any, queue as any);
  const dispatcher = new EventDispatcherService(
    database,
    flag as any,
    engine as any,
    journal as any,
    events,
    queue as any,
  );
  const subs = new SubscriptionsService(database, flag as any);
  const viewer = { organizationId: org, userId: owner, role: 'owner' };
  let empA: string;
  let empB: string;

  const hire = async (name: string) => {
    const [e] = await db
      .insert(schema.aiEmployees)
      .values({
        organizationId: org,
        name,
        createdBy: owner,
        sponsorUserId: owner,
        reportsTo: [owner],
        phase: 'live',
        preset: 'assistant',
        template: 'followup_desk',
      } as any)
      .returning();
    return e.id;
  };
  const subscribe = async (
    employeeId: string,
    extra: Record<string, unknown> = {},
  ) => {
    const [s] = await db
      .insert(schema.aiEmployeeSubscriptions)
      .values({
        organizationId: org,
        employeeId,
        eventType: 'lead.stage_changed',
        status: 'live',
        instruction: 'Plan the next call',
        ...extra,
      } as any)
      .returning();
    return s.id;
  };
  const stageMoved = (leadId: string, extra: Record<string, unknown> = {}) =>
    events.emit({
      organizationId: org,
      type: 'lead.stage_changed',
      entity: 'lead',
      entityId: leadId,
      leadId,
      payload: { toStageKind: 'won', toStageId: 'S1', source: 'person' },
      ...extra,
    } as any);
  const dispatch = () => dispatcher.dispatchBatch(200, org);
  const triggers = (subId: string) =>
    sql`SELECT id, entity_key, event_ids, depth, status, drop_reason, fire_at, first_at FROM ai_employee_triggers WHERE subscription_id = ${subId} ORDER BY created_at`;
  const deliveries = (employeeId: string) =>
    sql`SELECT d.outcome, e.type FROM ai_employee_event_deliveries d JOIN domain_events e ON e.id = d.event_id WHERE d.employee_id = ${employeeId} ORDER BY e.created_at`;
  const due = (triggerId: string) =>
    sql`UPDATE ai_employee_triggers SET fire_at = now() - interval '1 second' WHERE id = ${triggerId}`;
  const reset = async () => {
    await sql`DELETE FROM ai_employee_triggers WHERE organization_id = ${org}`;
    await sql`DELETE FROM ai_employee_subscriptions WHERE organization_id = ${org}`;
    await sql`DELETE FROM domain_events WHERE organization_id = ${org}`;
    await sql`DELETE FROM ai_employee_runs WHERE organization_id = ${org}`;
    engine.enqueue.mockClear();
    journal.write.mockClear();
    flagOn = true;
  };

  beforeAll(async () => {
    await sql`INSERT INTO organizations (id, slug) VALUES (${org}, ${'events-test-' + org})`;
    await sql`INSERT INTO users (id, email, password_hash, name) VALUES (${owner}, ${`o-${owner}@test.invalid`}, 'x', 'Owner')`;
    await sql`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${owner}, ${org}, 'owner')`;
    empA = await hire('Riya');
    empB = await hire('Arjun');
  });
  beforeEach(reset);
  afterAll(async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
    });
    await sql`DELETE FROM organizations WHERE id = ${org}`;
    await sql`DELETE FROM users WHERE id = ${owner}`;
    await sql.end();
  });

  it('emit: only with the flag on, never the "never" types, one row per dedupe key, cause from the step', async () => {
    flagOn = false;
    await stageMoved('a0000000-0000-4000-8000-000000000001');
    flagOn = true;
    await events.emit({
      organizationId: org,
      type: 'team.outbound_message' as any,
      entity: 'lead',
      payload: {},
    });
    await events.taskOverdue({
      organizationId: org,
      taskId: 't1',
      dueAt: '2026-11-10T10:00:00Z',
    });
    await events.taskOverdue({
      organizationId: org,
      taskId: 't1',
      dueAt: '2026-11-10T10:00:00Z',
    });
    await runWithActorChannel(
      {
        via: 'mcp',
        client: null,
        employeeId: empA,
        runId: randomUUID(),
        stepNo: 1,
        depth: 0,
      },
      () => stageMoved('a0000000-0000-4000-8000-000000000002'),
    );
    const rows =
      await sql`SELECT type, depth, caused_by_employee_id, caused_by_kind FROM domain_events WHERE organization_id = ${org} ORDER BY created_at`;
    expect(
      rows.map((r) => [
        r.type,
        r.depth,
        r.caused_by_employee_id,
        r.caused_by_kind,
      ]),
    ).toEqual([
      ['task.overdue', 0, null, 'system'],
      ['lead.stage_changed', 1, empA, 'ai_employee'],
    ]);
    expect(queue.add).toHaveBeenCalledWith(
      'nudge',
      {},
      expect.objectContaining({ jobId: 'nudge' }),
    );
  });

  it('debounce: a burst on one lead is one trigger; fire_at is pushed back but never past max wait', async () => {
    const sub = await subscribe(empA, { debounceSec: 90, maxWaitSec: 300 });
    const L1 = randomUUID();
    const L2 = randomUUID();
    await stageMoved(L1);
    await dispatch();
    await stageMoved(L1);
    await stageMoved(L2);
    await stageMoved(L1);
    await dispatch();
    const t = await triggers(sub);
    expect(
      t.map((r) => [r.entity_key, (r.event_ids as string[]).length]),
    ).toEqual([
      [`lead:${L1}`, 3],
      [`lead:${L2}`, 1],
    ]);
    const waitMs =
      new Date(t[0].fire_at).getTime() - new Date(t[0].first_at).getTime();
    expect(waitMs).toBeGreaterThanOrEqual(85_000);
    expect(waitMs).toBeLessThanOrEqual(300_000);
    expect((await deliveries(empA)).map((d) => d.outcome)).toEqual([
      'queued',
      'merged',
      'queued',
      'merged',
    ]);
  });

  it('loop guard: never wakes the employee that caused it; depth 2 is dropped and journaled', async () => {
    const subA = await subscribe(empA);
    const subB = await subscribe(empB);
    const run = randomUUID();
    await runWithActorChannel(
      {
        via: 'mcp',
        client: null,
        employeeId: empA,
        runId: run,
        stepNo: 1,
        depth: 0,
      },
      () => stageMoved(randomUUID()),
    );
    // A run woken at depth 1 acts again → depth 2.
    await runWithActorChannel(
      {
        via: 'mcp',
        client: null,
        employeeId: empB,
        runId: randomUUID(),
        stepNo: 1,
        depth: 1,
      },
      () => stageMoved(randomUUID()),
    );
    await dispatch();
    expect((await deliveries(empA)).map((d) => d.outcome)).toEqual([
      'self',
      'depth',
    ]);
    expect((await deliveries(empB)).map((d) => d.outcome)).toEqual([
      'queued',
      'self',
    ]);
    expect(await triggers(subA)).toHaveLength(0);
    expect(await triggers(subB)).toHaveLength(1);
    expect(journal.write).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: empA,
        kind: 'dropped_event',
        result: {
          kind: 'diary.dropped_event',
          params: { eventType: 'lead.stage_changed', cause: 'depth' },
        },
      }),
    );
    const [dropped] =
      await sql`SELECT drop_reason FROM domain_events WHERE organization_id = ${org} AND depth = 2`;
    expect(dropped.drop_reason).toBe('depth');
  });

  it('caps: the daily cap counts new triggers, not merged events', async () => {
    const sub = await subscribe(empA, { dailyCap: 2 });
    const L1 = randomUUID();
    await stageMoved(L1);
    await stageMoved(L1);
    await stageMoved(randomUUID());
    await stageMoved(randomUUID());
    await dispatch();
    expect(await triggers(sub)).toHaveLength(2);
    expect((await deliveries(empA)).map((d) => d.outcome)).toEqual([
      'queued',
      'merged',
      'queued',
      'daily_cap',
    ]);
  });

  it('storm: 3× the usual rate (and at least 10 an hour) pauses the subscription', async () => {
    const sub = await subscribe(empA, { dailyCap: 100 });
    for (let i = 0; i < 9; i++)
      await sql`INSERT INTO ai_employee_triggers (organization_id, employee_id, subscription_id, entity_key, fire_at, status) VALUES (${org}, ${empA}, ${sub}, ${'lead:x' + i}, now(), 'fired')`;
    await stageMoved(randomUUID());
    await dispatch();
    const [s] =
      await sql`SELECT status, paused_reason FROM ai_employee_subscriptions WHERE id = ${sub}`;
    expect(s).toMatchObject({ status: 'paused', paused_reason: 'storm' });
    expect(journal.write).toHaveBeenCalledWith(
      expect.objectContaining({
        result: {
          kind: 'diary.auto_paused',
          params: { cause: 'storm', eventType: 'lead.stage_changed' },
        },
      }),
    );
  });

  it('idempotency: an event re-dispatched is not delivered twice; a trigger starts one run', async () => {
    const sub = await subscribe(empA);
    await stageMoved(randomUUID());
    await dispatch();
    await sql`UPDATE domain_events SET dispatched_at = NULL WHERE organization_id = ${org}`;
    const again = await dispatch();
    expect(again.deliveries).toEqual({ duplicate: 1 });
    const [t] = await triggers(sub);
    expect((t.event_ids as string[]).length).toBe(1);

    expect(await dispatcher.fireTrigger(t.id)).toBe('not_due');
    await due(t.id);
    const [a, b] = await Promise.all([
      dispatcher.fireTrigger(t.id),
      dispatcher.fireTrigger(t.id),
    ]);
    expect([a, b]).toContain('fired');
    // The engine is idempotent by trigger id; every call carries the same one.
    expect(
      new Set(engine.enqueue.mock.calls.map((c: any[]) => c[0].triggerId)),
    ).toEqual(new Set([t.id]));
    expect(await dispatcher.fireTrigger(t.id)).toBe('not_due');
    const req = engine.enqueue.mock.calls[0][0];
    expect(req).toMatchObject({
      organizationId: org,
      employeeId: empA,
      trigger: 'event',
      dutyKind: 'event:lead.stage_changed',
      depth: 0,
      profile: 'trusted',
    });
    expect(req.instruction).toMatch(
      /^Plan the next call\n\nWoken by 1 event:\n- lead.stage_changed lead /,
    );
    const [after] = await triggers(sub);
    expect(after.status).toBe('fired');
  });

  it('fire: hourly employee cap, stopped employee, customer-written events start tainted', async () => {
    const sub = await subscribe(empA);
    await stageMoved(randomUUID());
    await dispatch();
    const [t] = await triggers(sub);
    await due(t.id);
    for (let i = 0; i < DISPATCH_LIMITS.runsPerHourPerEmployee; i++)
      await sql`INSERT INTO ai_employee_runs (organization_id, employee_id, duty_kind, trigger, status) VALUES (${org}, ${empA}, 'event:x', 'event', 'done')`;
    expect(await dispatcher.fireTrigger(t.id)).toBe('dropped');
    expect((await triggers(sub))[0]).toMatchObject({
      status: 'dropped',
      drop_reason: 'hourly_cap',
    });
    await sql`DELETE FROM ai_employee_runs WHERE organization_id = ${org}`;

    const capSub = await subscribe(empB, { eventType: 'capture.rows_saved' });
    await events.captureRowsSaved({
      organizationId: org,
      datasetKey: 'builders',
      kind: 'rows',
      count: 12,
    });
    await dispatch();
    const [ct] = await triggers(capSub);
    await due(ct.id);
    expect(await dispatcher.fireTrigger(ct.id)).toBe('fired');
    expect(engine.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: empB, profile: 'customer_woken' }),
    );

    await stageMoved(randomUUID());
    await dispatch();
    const pending = (await triggers(sub)).find((r) => r.status === 'pending')!;
    await due(pending.id);
    await sql`UPDATE ai_employees SET stopped_at = now() WHERE id = ${empA}`;
    expect(await dispatcher.fireTrigger(pending.id)).toBe('cancelled');
    await sql`UPDATE ai_employees SET stopped_at = NULL WHERE id = ${empA}`;
  });

  it('subscriptions: draft → 7-day test → live; a filter change needs a new test', async () => {
    const { subscription } = await subs.save(viewer, {
      employeeId: empA,
      eventType: 'lead.stage_changed',
      filter: { toStageKind: 'won' },
      instruction: 'Thank the buyer',
    });
    expect(subscription.status).toBe('draft');
    await expect(
      subs.setStatus(viewer, subscription.id, 'live'),
    ).rejects.toThrow(/7-day test/);
    await expect(
      subs.save(
        { ...viewer, role: 'agent' },
        { subscriptionId: subscription.id, dailyCap: 5 },
      ),
    ).rejects.toThrow(/owner or an admin/);
    await expect(
      subs.save(viewer, { employeeId: empA, eventType: 'customer.replied' }),
    ).rejects.toThrow(/not emitted yet/);

    // Past events: two on one lead within the debounce, one lost (filtered out), one on another day.
    const L = randomUUID();
    const past = (ago: string, kind: string, lead = L) =>
      sql`INSERT INTO domain_events (organization_id, type, entity, entity_id, lead_id, payload, created_at, dispatched_at)
          VALUES (${org}, 'lead.stage_changed', 'lead', ${lead}, ${lead}, ${JSON.stringify({ toStageKind: kind })}::text::jsonb, now() - ${ago}::interval, now())`;
    await past('3 days', 'won');
    await past('3 days - 30 seconds', 'won');
    await past('2 days', 'lost');
    await past('1 day', 'won', randomUUID());
    await past('9 days', 'won', randomUUID());
    const { report } = await subs.test(viewer, subscription.id);
    expect(report).toMatchObject({
      eventsSeen: 4,
      matched: 3,
      skippedFilter: 1,
      merged: 1,
      wouldRun: 2,
      costUsd: 0,
    });
    expect((await subs.replay(viewer, subscription.id)).report).toMatchObject({
      wouldRun: 2,
    });

    expect(
      (await subs.setStatus(viewer, subscription.id, 'live')).subscription
        .status,
    ).toBe('live');
    const changed = await subs.save(viewer, {
      subscriptionId: subscription.id,
      filter: { toStageKind: ['won', 'lost'] },
    });
    expect(changed.subscription).toMatchObject({
      status: 'draft',
      replayedAt: null,
    });
    expect(
      (
        await subs.save(viewer, {
          subscriptionId: subscription.id,
          instruction: 'Call them',
        })
      ).subscription.status,
    ).toBe('draft');
    expect((await subs.list(viewer, empA)).subscriptions).toHaveLength(1);
    await subs.remove(viewer, subscription.id);
    expect((await subs.list(viewer, empA)).subscriptions).toHaveLength(0);
  });
});
