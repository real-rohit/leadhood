/**
 * Real-PostgreSQL check that one physical call stays one row when the phone
 * sends it twice (hangup "live" row + Android CallLog row).
 * Runs only with CALL_EVENTS_TEST_DATABASE_URL (a disposable/local DB with
 * migrations applied); creates its own org + user and removes them after.
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { agentPhoneCallEvents, organizations, users } from '../../../core/database/schema/index.js';
import { PhoneCallEventsService } from '../phone-call-events.service.js';

const url = process.env.CALL_EVENTS_TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

maybe('live + CallLog pairing (PostgreSQL)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const service = new PhoneCallEventsService({ db } as any);
  let orgId = '';
  let userId = '';
  const phone = '919000012345';

  beforeAll(async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    [{ id: orgId }] = await db
      .insert(organizations)
      .values({ slug: `pairing-test-${suffix}` })
      .returning({ id: organizations.id });
    [{ id: userId }] = await db
      .insert(users)
      .values({ email: `pairing-${suffix}@test.local`, passwordHash: 'x', name: 'Pairing Test' } as any)
      .returning({ id: users.id });
  });

  afterAll(async () => {
    await db.delete(agentPhoneCallEvents).where(eq(agentPhoneCallEvents.organizationId, orgId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await client.end();
  });

  beforeEach(async () => {
    await db.delete(agentPhoneCallEvents).where(eq(agentPhoneCallEvents.organizationId, orgId));
  });

  const at = (s: number) => new Date(Date.UTC(2026, 9, 9, 12, 0, s));
  const live = (start: number, end: number, extra: Record<string, unknown> = {}) =>
    service.upsert({
      organizationId: orgId,
      userId,
      sourceFingerprint: `calllog:live:9000012345:${at(start).getTime()}`,
      phone,
      direction: 'unknown',
      calledAt: at(start),
      startedAt: at(start),
      endedAt: at(end),
      durationSeconds: end - start,
      source: 'call_log',
      reasonCode: 'connected',
      ...extra,
    });
  const callLog = (start: number, talk: number, extra: Record<string, unknown> = {}) =>
    service.upsert({
      organizationId: orgId,
      userId,
      sourceFingerprint: `calllog:2:9000012345:${at(start).getTime()}`,
      phone,
      direction: 'outgoing',
      calledAt: at(start),
      startedAt: at(start),
      endedAt: at(start + talk),
      durationSeconds: talk,
      source: 'call_log',
      reasonCode: talk > 0 ? 'connected' : 'not_connected',
      ...extra,
    });
  const rows = () =>
    db
      .select()
      .from(agentPhoneCallEvents)
      .where(and(eq(agentPhoneCallEvents.organizationId, orgId), eq(agentPhoneCallEvents.userId, userId)))
      .orderBy(agentPhoneCallEvents.calledAt);

  it('explicit link (build 30+): live then CallLog is one row, even 5s apart from the next call', async () => {
    await live(1, 4, { leadId: null });
    await callLog(0, 2, { liveFingerprint: `calllog:live:9000012345:${at(1).getTime()}` });
    await live(6, 20);
    await callLog(5, 12, { liveFingerprint: `calllog:live:9000012345:${at(6).getTime()}` });
    const all = await rows();
    expect(all.map((r) => r.sourceFingerprint)).toEqual([
      `calllog:2:9000012345:${at(0).getTime()}`,
      `calllog:2:9000012345:${at(5).getTime()}`,
    ]);
    expect(all.map((r) => r.durationSeconds)).toEqual([2, 12]);
    expect(all.map((r) => r.direction)).toEqual(['outgoing', 'outgoing']);
  });

  it('old builds: two calls 5 seconds apart pair by order, not proximity', async () => {
    await live(1, 4);
    await live(6, 20);
    await callLog(0, 2);
    await callLog(5, 12);
    const all = await rows();
    expect(all).toHaveLength(2);
    expect(all.map((r) => r.liveFingerprint)).toEqual([
      `calllog:live:9000012345:${at(1).getTime()}`,
      `calllog:live:9000012345:${at(6).getTime()}`,
    ]);
  });

  it('a live row re-sent, or arriving after its CallLog, never adds a row', async () => {
    await callLog(0, 2);
    await live(1, 4);
    await live(1, 4);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0].liveFingerprint).toBe(`calllog:live:9000012345:${at(1).getTime()}`);
    expect(all[0].durationSeconds).toBe(2);
  });

  it('keeps the lead link the live row already had', async () => {
    await live(1, 4, { isCrm: true });
    await callLog(0, 2);
    const [row] = await rows();
    expect(row.isCrm).toBe(true);
    expect(row.sourceFingerprint).toBe(`calllog:2:9000012345:${at(0).getTime()}`);
  });

  it('a call whose CallLog never came stays its own live row', async () => {
    await live(30, 40);
    await callLog(0, 2);
    const all = await rows();
    expect(all).toHaveLength(2);
  });
});
