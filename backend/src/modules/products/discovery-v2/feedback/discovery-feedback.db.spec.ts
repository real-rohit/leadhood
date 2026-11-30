import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../../core/database/schema/index.js';
import { DiscoveryFeedbackRepository } from './discovery-feedback.repository.js';

// Needs a DB with migration 0472: DISCOVERY_FEEDBACK_TEST_DATABASE_URL (e.g. the local one on :5433).
// Writes only its own test orgs and products and deletes them at the end.
const url = process.env.DISCOVERY_FEEDBACK_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('search feedback tables (database)', () => {
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const repo = new DiscoveryFeedbackRepository({ db } as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const lotA = randomUUID();
  const lotB = randomUUID();
  const role = 'd5_rls_check';

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${`d5-a-${orgA.slice(0, 8)}`}, '{}'::jsonb), (${orgB}, ${`d5-b-${orgB.slice(0, 8)}`}, '{}'::jsonb)`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type) VALUES
      (${lotA}, ${orgA}, 'product', 'Lot A', ${`lot-a-${lotA.slice(0, 8)}`}, 1, 'fixed'),
      (${lotB}, ${orgB}, 'product', 'Lot B', ${`lot-b-${lotB.slice(0, 8)}`}, 1, 'fixed')`;
    await client.unsafe(
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`,
    );
    await client.unsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await client.unsafe(
      `GRANT SELECT, INSERT ON public.discovery_feedback_pairs TO ${role}`,
    );
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.end();
  });

  it('every query is org-scoped, and row-level security blocks the other org for a non-superuser', async () => {
    const pair = (productId: string) => ({
      requestKey: 'grey stone',
      requestText: 'grey stone',
      productId,
      polarity: 'positive' as const,
      status: 'active' as const,
      source: 'feedback' as const,
    });
    await repo.insertPairs(orgA, [pair(lotA)]);
    await repo.insertPairs(orgB, [pair(lotB)]);
    expect((await repo.activePairs(orgA)).map((p) => p.productId)).toEqual([
      lotA,
    ]);
    expect((await repo.activePairs(orgB)).map((p) => p.productId)).toEqual([
      lotB,
    ]);
    const seen = await client.begin(async (tx: any) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      return tx`select product_id from public.discovery_feedback_pairs where request_key = 'grey stone'`;
    });
    expect(seen.map((r: any) => r.product_id)).toEqual([lotA]);
    // A row for another org cannot be written under org A's setting.
    await expect(
      client.begin(async (tx: any) => {
        await tx`select set_config('app.current_org_id', ${orgA}, true)`;
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await tx`insert into public.discovery_feedback_pairs (organization_id, request_key, product_id, polarity, source) values (${orgB}, 'x', ${lotB}, 'positive', 'feedback')`;
      }),
    ).rejects.toThrow();
  });

  it('a dedupe key makes a proposal only once', async () => {
    const row = {
      kind: 'miss' as const,
      origin: 'signal' as const,
      title: 't',
      dedupeKey: 'reject:x',
    };
    expect(await repo.insertProposal(orgA, row)).not.toBeNull();
    expect(await repo.insertProposal(orgA, row)).toBeNull();
    expect(await repo.insertProposal(orgB, row)).not.toBeNull();
  });
});
