/**
 * Real-PostgreSQL check for the stored call clock (migration 0356):
 * lead_activities.occurred_at, set by a trigger, must equal the old
 * per-row expression (metadata.calledAt when it looks like a date, else
 * created_at), and the Calls range filter must be able to use
 * lead_activities_call_org_occurred_idx.
 * Runs only with CALL_EVENTS_TEST_DATABASE_URL (a disposable/local DB with
 * migrations applied); creates its own org + user + lead and removes them after.
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import {
  leadActivities,
  leads,
  organizations,
  users,
} from '../../../core/database/schema/index.js';
import {
  activityOccurredAtSql,
  asTimestamptz,
  callOccurredAtSql,
} from '../agent-reports-advanced.metrics.js';

const url = process.env.CALL_EVENTS_TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

/** The clock as it was computed per row before 0356. */
const legacyCallOccurredAt = sql`COALESCE(
  CASE
    WHEN ${leadActivities.metadata}->>'calledAt' ~ '^[0-9]{4}-'
    THEN (${leadActivities.metadata}->>'calledAt')::timestamptz
    ELSE NULL
  END,
  ${leadActivities.createdAt}
)`;

maybe('lead_activities.occurred_at (PostgreSQL)', () => {
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  let orgId = '';
  let userId = '';
  let leadId = '';

  const created = new Date('2026-10-20T10:00:00.000Z');

  beforeAll(async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    [{ id: orgId }] = await db
      .insert(organizations)
      .values({ slug: `occurred-at-test-${suffix}` } as any)
      .returning({ id: organizations.id });
    [{ id: userId }] = await db
      .insert(users)
      .values({
        email: `occurred-at-${suffix}@test.local`,
        passwordHash: 'x',
        name: 'Occurred At Test',
      } as any)
      .returning({ id: users.id });
    [{ id: leadId }] = await db
      .insert(leads)
      .values({ organizationId: orgId, name: 'Occurred At Lead' } as any)
      .returning({ id: leads.id });
  });

  afterAll(async () => {
    await db
      .delete(leadActivities)
      .where(eq(leadActivities.organizationId, orgId));
    await db.delete(leads).where(eq(leads.id, leadId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await client.end();
  });

  beforeEach(async () => {
    await db
      .delete(leadActivities)
      .where(eq(leadActivities.organizationId, orgId));
  });

  const insert = (type: string, metadata: Record<string, unknown>) =>
    db
      .insert(leadActivities)
      .values({
        organizationId: orgId,
        leadId,
        type,
        description: 'test',
        performedById: userId,
        metadata,
        createdAt: created,
      })
      .returning({
        id: leadActivities.id,
        occurredAt: leadActivities.occurredAt,
      });

  it('matches the old per-row clock for every valid shape of calledAt', async () => {
    await insert('call', { calledAt: '2026-10-18T05:30:00.000Z' });
    await insert('call', { calledAt: '2026-10-18T11:00:00+05:30' });
    await insert('call', { calledAt: '2026-10-17' });
    await insert('call', {});
    await insert('call', { calledAt: 'yesterday' });
    await insert('call', { calledAt: 1760000000000 });
    await insert('note_added', { calledAt: '2026-10-01T00:00:00Z' });

    const rows = await db
      .select({
        type: leadActivities.type,
        stored: leadActivities.occurredAt,
        legacy: sql<string>`(${legacyCallOccurredAt})::text`,
        storedText: sql<string>`(${leadActivities.occurredAt})::text`,
        activity: sql<string>`(${activityOccurredAtSql()})::text`,
        createdText: sql<string>`(${leadActivities.createdAt})::text`,
      })
      .from(leadActivities)
      .where(eq(leadActivities.organizationId, orgId));

    expect(rows).toHaveLength(7);
    for (const r of rows) {
      if (r.type === 'call') {
        expect(r.storedText).toBe(r.legacy);
        expect(r.activity).toBe(r.legacy);
      } else {
        // Non-call rows ignore calledAt, like activityOccurredAtSql() did.
        expect(r.activity).toBe(r.createdText);
      }
    }
    const calledAtRows = rows.filter(
      (r) =>
        r.type === 'call' &&
        r.stored?.toISOString() === '2026-10-18T05:30:00.000Z',
    );
    expect(calledAtRows).toHaveLength(2);
  });

  it('falls back to created_at on a malformed calledAt instead of failing the insert', async () => {
    const [row] = await insert('call', { calledAt: '2026-13-45T99:00:00Z' });
    expect(row.occurredAt?.toISOString()).toBe(created.toISOString());
  });

  it('follows later edits of metadata and type', async () => {
    const [row] = await insert('call', {});
    expect(row.occurredAt?.toISOString()).toBe(created.toISOString());

    const [edited] = await db
      .update(leadActivities)
      .set({ metadata: { calledAt: '2026-10-19T08:00:00.000Z' } })
      .where(eq(leadActivities.id, row.id))
      .returning({ occurredAt: leadActivities.occurredAt });
    expect(edited.occurredAt?.toISOString()).toBe('2026-10-19T08:00:00.000Z');

    const [retyped] = await db
      .update(leadActivities)
      .set({ type: 'note_added' })
      .where(eq(leadActivities.id, row.id))
      .returning({ occurredAt: leadActivities.occurredAt });
    expect(retyped.occurredAt?.toISOString()).toBe(created.toISOString());
  });

  it('range counts with callOccurredAtSql() equal the old expression', async () => {
    for (let d = 10; d < 20; d++) {
      await insert('call', { calledAt: `2026-10-${d}T23:30:00+05:30` });
      await insert('call', { calledAt: `2026-10-${d}T00:10:00Z` });
    }
    await insert('call', {});

    const count = async (clock: any, from: Date, to: Date) => {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, orgId),
            eq(leadActivities.type, 'call'),
            gte(clock, asTimestamptz(from)),
            lt(clock, asTimestamptz(to)),
          ),
        );
      return r.n;
    };
    const ranges: Array<[string, string]> = [
      ['2026-10-12T00:00:00Z', '2026-10-13T00:00:00Z'],
      ['2026-10-11T18:30:00Z', '2026-10-12T18:30:00Z'],
      ['2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z'],
      ['2026-10-20T00:00:00Z', '2026-10-21T00:00:00Z'],
    ];
    for (const [f, t] of ranges) {
      const from = new Date(f);
      const to = new Date(t);
      expect(await count(callOccurredAtSql(), from, to)).toBe(
        await count(legacyCallOccurredAt, from, to),
      );
    }
    expect(
      await count(
        callOccurredAtSql(),
        new Date(ranges[2][0]),
        new Date(ranges[2][1]),
      ),
    ).toBe(21);
  });

  it('the Calls range filter uses the partial index', async () => {
    // 2000 calls over 100 days, so a 1-day range is a small slice of the org.
    await client.unsafe(
      `INSERT INTO lead_activities
         (organization_id, lead_id, type, description, performed_by_id, metadata, created_at)
       SELECT $1, $2, 'call', 'seed', $3,
         jsonb_build_object('calledAt',
           to_char(timestamptz '2026-10-20T00:00:00Z' - (g % 100) * interval '1 day',
             'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
         timestamptz '2026-10-20T00:00:00Z'
       FROM generate_series(1, 2000) g`,
      [orgId, leadId, userId],
    );
    await client.unsafe('ANALYZE lead_activities');
    const from = new Date('2026-10-12T00:00:00Z');
    const to = new Date('2026-10-13T00:00:00Z');
    const query = db
      .select({ id: leadActivities.id })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, orgId),
          eq(leadActivities.type, 'call'),
          gte(callOccurredAtSql(), asTimestamptz(from)),
          lt(callOccurredAtSql(), asTimestamptz(to)),
        ),
      )
      .toSQL();
    const plan = await client.unsafe(
      `EXPLAIN ${query.sql}`,
      query.params as any[],
    );
    const text = (plan as any[]).map((r) => r['QUERY PLAN']).join('\n');
    expect(text).toContain('lead_activities_call_org_occurred_idx');
  });
});
