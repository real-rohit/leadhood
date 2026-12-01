import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { StudioCreditsService } from './studio-credits.service.js';
import { StudioEventsService } from './studio-events.service.js';
import { STUDIO_REFUND_OPERATION } from './studio-credits.util.js';

// Needs a scratch / local DB with migration 0412 (STUDIO_TEST_DATABASE_URL). No AI call is made:
// the "charges" are ai_usage_logs rows written by the test.
const url = process.env.STUDIO_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Studio credits: idempotency, refunds, sweeper (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const userId = randomUUID();
  const projectId = randomUUID();
  const unrecorded: Array<[number, string]> = [];
  const aiCredits = {
    unrecord: async (_org: string, credits: number, billedBy: string) => {
      unrecorded.push([credits, billedBy]);
    },
    creditsFor: async (usd: number) => usd * 100,
  };
  const events = new StudioEventsService({ db } as never);
  const svc = new StudioCreditsService({ db } as never, events, aiCredits as never);

  const charge = (runId: string, credits: number, billedBy = 'platform', extra: Record<string, unknown> = {}) =>
    db.insert(schema.aiUsageLogs).values({
      organizationId: orgId,
      provider: 'gemini',
      model: 'test',
      operationType: 'video_studio_ai_video',
      credits: credits.toFixed(4),
      billedBy,
      metadata: { studioRunId: runId, ...extra },
    });
  const netCredits = async (runId: string) => {
    const [row] = await db
      .select({ n: sql<string>`coalesce(sum(${schema.aiUsageLogs.credits}), 0)` })
      .from(schema.aiUsageLogs)
      .where(
        and(
          eq(schema.aiUsageLogs.organizationId, orgId),
          sql`(${schema.aiUsageLogs.metadata}->>'studioRunId' = ${runId} or ${schema.aiUsageLogs.metadata}->>'refundOfRunId' = ${runId})`,
        ),
      );
    return Number(row.n);
  };

  beforeAll(async () => {
    await db.insert(schema.organizations).values({ id: orgId, slug: `sc-${orgId.slice(0, 8)}` } as never);
    await db.insert(schema.users).values({ id: userId, email: `sc-${orgId.slice(0, 8)}@test.local`, name: 'Owner', passwordHash: 'x' } as never);
    await db.insert(schema.studioProjects).values({ id: projectId, organizationId: orgId, createdBy: userId, title: 'Test' });
  });

  afterAll(async () => {
    await db.delete(schema.aiUsageLogs).where(eq(schema.aiUsageLogs.organizationId, orgId));
    await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
    await db.delete(schema.users).where(eq(schema.users.id, userId));
    await client.end();
  });

  it('one run per idempotency key (double click / retry)', async () => {
    const a = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'process', idempotencyKey: 'click-1', estimateUsd: 0.5 });
    const b = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'process', idempotencyKey: 'click-1', estimateUsd: 0.5 });
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(b.run.id).toBe(a.run.id);
    expect(Number(a.run.estimateCredits)).toBe(50);
    expect((await svc.existing(orgId, 'click-1'))?.id).toBe(a.run.id);
    expect(await svc.existing(orgId, undefined)).toBeNull();
    await svc.finish(a.run.id, 'done');
  });

  it('a failed run gets its credits back once, as its own ledger line', async () => {
    const { run } = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'process', estimateCredits: 6 });
    await svc.markRunning(run.id);
    await charge(run.id, 4);
    await charge(run.id, 1.25, 'exempt');
    await charge(run.id, 3, 'byok');
    const done = await svc.finish(run.id, 'failed', 'step_generate');
    expect(Number(done?.actualCredits)).toBe(8.25);
    const row = await svc.get(run.id);
    expect(row?.status).toBe('failed');
    expect(Number(row?.refundedCredits)).toBe(5.25);
    expect(row?.refundLogIds).toHaveLength(2);
    expect(row?.refundedAt).toBeTruthy();
    // Net of the metered charges: 0 (byok was never charged in credits).
    expect(await netCredits(run.id)).toBe(3);
    // No second refund: not by refund(), not by a second finish(), not by the sweeper.
    expect(await svc.refund(run.id)).toBe(0);
    expect(await svc.finish(run.id, 'failed')).toBeNull();
    await svc.sweep([]);
    const lines = await db
      .select()
      .from(schema.aiUsageLogs)
      .where(and(eq(schema.aiUsageLogs.operationType, STUDIO_REFUND_OPERATION), sql`${schema.aiUsageLogs.metadata}->>'refundOfRunId' = ${run.id}`));
    expect(lines).toHaveLength(2);
    expect(unrecorded).toEqual(expect.arrayContaining([[4, 'platform'], [1.25, 'exempt']]));
  });

  it('a finished run is not refunded and records estimate vs actual', async () => {
    const { run } = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'render' });
    await svc.markRunning(run.id);
    await charge(run.id, 2);
    await svc.finish(run.id, 'done');
    expect(await svc.refund(run.id)).toBe(0);
    expect(Number((await svc.get(run.id))?.actualCredits)).toBe(2);
    const evs = await db
      .select()
      .from(schema.studioEvents)
      .where(and(eq(schema.studioEvents.organizationId, orgId), eq(schema.studioEvents.event, 'estimate_vs_actual')));
    expect(evs.some((e) => (e.props as Record<string, unknown>).runId === run.id)).toBe(true);
  });

  it('a run cancelled while queued never starts and is refunded in full', async () => {
    const { run } = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'process' });
    await charge(run.id, 1);
    await svc.finish(run.id, 'cancelled', 'cancelled_by_user');
    expect(await svc.markRunning(run.id)).toBeNull();
    expect(Number((await svc.get(run.id))?.refundedCredits)).toBe(1);
  });

  it('the sweeper stops a stuck run (job gone, 20 minutes) and leaves a live one alone', async () => {
    const stuck = (await svc.begin({ organizationId: orgId, userId, projectId, kind: 'process' })).run;
    const live = (await svc.begin({ organizationId: orgId, userId, projectId, kind: 'render' })).run;
    await svc.attachJob(stuck.id, `job-${stuck.id}`);
    await svc.attachJob(live.id, `job-${live.id}`);
    await svc.markRunning(stuck.id);
    await svc.markRunning(live.id);
    await charge(stuck.id, 2.5);
    const old = new Date(Date.now() - 25 * 60 * 1000);
    await db.update(schema.studioRunCharges).set({ updatedAt: old }).where(sql`${schema.studioRunCharges.id} in (${stuck.id}, ${live.id})`);
    const stopped = await svc.sweep([`job-${live.id}`]);
    expect(stopped.map((r) => r.id)).toContain(stuck.id);
    expect(stopped.map((r) => r.id)).not.toContain(live.id);
    expect((await svc.get(stuck.id))?.errorCode).toBe('stuck');
    expect(Number((await svc.get(stuck.id))?.refundedCredits)).toBe(2.5);
    expect((await svc.get(live.id))?.status).toBe('running');
    await svc.finish(live.id, 'done');
  });

  it('a clip run takes the charges of its clip; a failed clip is refunded', async () => {
    const assetId = randomUUID();
    const { run } = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'clip', estimateCredits: 3 });
    await svc.setTarget(run.id, assetId);
    await svc.markRunning(run.id);
    // The clip's charge came from a later poll job without the run id, but with the asset id.
    await db.insert(schema.aiUsageLogs).values({
      organizationId: orgId,
      provider: 'gemini',
      model: 'veo',
      operationType: 'video_studio_ai_video',
      credits: '3.0000',
      billedBy: 'platform',
      metadata: { assetId },
    });
    await svc.settleClip(run.id, 'failed');
    expect(Number((await svc.get(run.id))?.refundedCredits)).toBe(3);
  });

  it('a retry with the key of a failed (refunded) run starts a new run', async () => {
    const a = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'render', idempotencyKey: 'retry-1' });
    await svc.finish(a.run.id, 'failed', 'render_failed');
    expect(await svc.existing(orgId, 'retry-1')).toBeNull();
    const b = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'render', idempotencyKey: 'retry-1' });
    expect(b.duplicate).toBe(false);
    expect(b.run.id).not.toBe(a.run.id);
    await svc.finish(b.run.id, 'done');
    // A finished run keeps its key: the same click again is still that one run.
    expect((await svc.existing(orgId, 'retry-1'))?.id).toBe(b.run.id);
  });

  it('a refund whose ledger write failed is retried by the sweeper', async () => {
    const { run } = await svc.begin({ organizationId: orgId, userId, projectId, kind: 'process' });
    await charge(run.id, 1);
    // Failed, but the refund never ran (e.g. the server stopped in between).
    await db.update(schema.studioRunCharges).set({ status: 'failed', finishedAt: new Date() }).where(eq(schema.studioRunCharges.id, run.id));
    await svc.sweep([]);
    expect(Number((await svc.get(run.id))?.refundedCredits)).toBe(1);
  });
});
