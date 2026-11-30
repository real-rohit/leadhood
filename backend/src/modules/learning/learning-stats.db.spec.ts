import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import {
  LearningStatsService,
  STATS_MIN_AI_REPLIES,
} from './learning-stats.service.js';

// "How it is doing" counts per version (P10). Needs a DB with migrations 0448 + 0452
// (LEARNING_TEST_DATABASE_URL or MEMORY_TEST_DATABASE_URL, e.g. the local one on :5433).
// Writes only its own two test orgs and deletes them at the end.
const url =
  process.env.LEARNING_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('learning version stats (database)', () => {
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const stats = new LearningStatsService({ db } as any);

  const orgA = randomUUID();
  const orgB = randomUUID();
  const v1 = randomUUID();
  const v2 = randomUUID();
  const vB = randomUUID();
  const visitStage = randomUUID();
  const otherStage = randomUUID();
  const t = (min: number) =>
    new Date(Date.UTC(2026, 10, 1, 10, min)).toISOString();

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'stats-' + orgA}, '{}'::jsonb), (${orgB}, ${'stats-' + orgB}, '{}'::jsonb)`;
    await client`INSERT INTO lead_stages (id, organization_id, name) VALUES
      (${visitStage}, ${orgA}, 'Site visit booked'), (${otherStage}, ${orgA}, 'Qualified')`;
    // v1 live 10:00 → 10:30, v2 live from 10:30 (still live); org B has its own version.
    await client`INSERT INTO agent_versions (id, organization_id, version_no, status, model, effort, author_kind, went_live_at, retired_at) VALUES
      (${v1}, ${orgA}, 1, 'retired', 'm', 'medium', 'system', ${t(0)}, ${t(30)}),
      (${v2}, ${orgA}, 2, 'live', 'm', 'medium', 'owner', ${t(30)}, null),
      (${vB}, ${orgB}, 1, 'live', 'm', 'medium', 'system', ${t(0)}, null)`;
    const ev = (
      org: string,
      type: string,
      at: string,
      payload: Record<string, unknown>,
      version: string | null = null,
    ) =>
      client`INSERT INTO conversation_events (organization_id, event_type, payload, created_at, agent_version_id)
        VALUES (${org}, ${type}, ${JSON.stringify(payload)}::text::jsonb, ${at}, ${version})`;
    const aiReply = { senderUserId: 'system_agent' };
    // v1 window: 31 AI replies (enough data), 1 staff reply, 2 takeovers, 1 guard hit, 1 visit, 1 other move.
    for (let i = 0; i < 31; i++)
      await ev(orgA, 'outbound_message', t(1), aiReply);
    await ev(orgA, 'outbound_message', t(2), { senderUserId: randomUUID() });
    await ev(orgA, 'takeover', t(3), {});
    await ev(orgA, 'takeover', t(4), {});
    await ev(orgA, 'guard_hit', t(5), {});
    await ev(orgA, 'outcome', t(6), {
      kind: 'stage_changed',
      toStageId: visitStage,
    });
    await ev(orgA, 'outcome', t(7), {
      kind: 'stage_changed',
      toStageId: otherStage,
    });
    // Stamped with v2 although written in v1's window: counts for v2 only.
    await ev(orgA, 'outcome', t(8), { kind: 'won' }, v2);
    // v2 window: 3 AI replies (not enough), 1 sale.
    for (let i = 0; i < 3; i++)
      await ev(orgA, 'outbound_message', t(40), aiReply);
    await ev(orgA, 'outcome', t(41), { kind: 'won' });
    // Org B: must never show in org A's numbers.
    for (let i = 0; i < 50; i++) await ev(orgB, 'takeover', t(10), {});
  });

  afterAll(async () => {
    // The ledger is append-only; deleting the org cascades (as in ledger.db.spec.ts).
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.end();
  });

  it('counts each version by its stamp or the time it was live, only for this org', async () => {
    const res = await stats.versionStats(orgA);
    expect(res.minAiReplies).toBe(STATS_MIN_AI_REPLIES);
    expect(res.repeatedQuestions).toBeNull();
    expect(res.byCustomerType).toBeNull();
    expect(res.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    const s1 = res.versions.find((v) => v.versionId === v1)!;
    const s2 = res.versions.find((v) => v.versionId === v2)!;
    expect(s1).toMatchObject({
      aiReplies: 31,
      takeovers: 2,
      guardHits: 1,
      visits: 1,
      sales: 0,
      enoughData: true,
      matchedBy: 'time_window',
    });
    expect(s2).toMatchObject({
      aiReplies: 3,
      sales: 2,
      takeovers: 0,
      enoughData: false,
    });
  });

  it('org B sees only its own events', async () => {
    const res = await stats.versionStats(orgB);
    expect(res.versions).toHaveLength(1);
    expect(res.versions[0]).toMatchObject({
      versionId: vB,
      takeovers: 50,
      aiReplies: 0,
    });
  });
});
