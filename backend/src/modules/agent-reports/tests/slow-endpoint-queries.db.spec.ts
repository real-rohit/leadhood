/**
 * Real-PostgreSQL check for the slow-endpoint fixes (migration 0352): each rewritten query returns
 * exactly what the old form returned, and the new indexes can serve it.
 * Runs only with CALL_EVENTS_TEST_DATABASE_URL (a disposable/local DB with migrations applied);
 * creates its own org + user and removes them after.
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import {
  agentPhoneCallEvents,
  customers,
  organizations,
  productCategories,
  products,
  users,
} from '../../../core/database/schema/index.js';
import { productSearchPrefilter } from '../../products/product-list-search.sql.js';
import { latestCustomerMessagePerConversationSql } from '../../leads/utils/lead-list-last-message.sql.js';

const url = process.env.CALL_EVENTS_TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

maybe('slow endpoint query rewrites (PostgreSQL)', () => {
  const client = postgres(url || '', { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });
  let orgId = '';
  let userId = '';
  const base = Date.UTC(2026, 9, 9, 12, 0, 0);

  beforeAll(async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    [{ id: orgId }] = await db
      .insert(organizations)
      .values({ slug: `slow-endpoints-${suffix}` })
      .returning({ id: organizations.id });
    [{ id: userId }] = await db
      .insert(users)
      .values({
        email: `slow-${suffix}@test.local`,
        passwordHash: 'x',
        name: 'Slow Test',
      } as any)
      .returning({ id: users.id });
    // Recordings every 3 s, some without a start or audio; call-log rows in between.
    await db.insert(agentPhoneCallEvents).values(
      Array.from({ length: 300 }, (_, i) => ({
        organizationId: orgId,
        userId,
        sourceFingerprint: `fp:${i}`,
        phone: `+91 90000 1${String(i % 7).padStart(4, '0')}`,
        source: i % 3 === 0 ? 'call_log' : 'recording',
        hasRecording: i % 4 !== 0,
        startedAt: i % 11 === 0 ? null : new Date(base + i * 3000),
        calledAt: i % 13 === 0 ? null : new Date(base + i * 3000),
      })),
    );
    await db.insert(customers).values(
      Array.from({ length: 50 }, (_, i) => ({
        organizationId: orgId,
        name: `C${i}`,
        phone:
          i % 5 === 0
            ? `+91-90000-1${String(i).padStart(4, '0')}`
            : `9190000${String(i).padStart(5, '0')}`,
      })) as any,
    );
    const [cat] = await db
      .insert(productCategories)
      .values({
        organizationId: orgId,
        name: 'Italian Marble',
        slug: `it-${suffix}`,
      } as any)
      .returning({ id: productCategories.id });
    await db.insert(products).values(
      Array.from({ length: 60 }, (_, i) => ({
        organizationId: orgId,
        type: 'product',
        name: `Stone ${i}${i % 4 === 0 ? ' Black' : ''}`,
        slug: `stone-${i}-${suffix}`,
        description: i % 6 === 0 ? null : `Slab_${i} 100% polished`,
        categoryId: i % 5 === 0 ? cat.id : null,
        basePrice: '10',
        pricingType: 'unit',
        metadata:
          i % 3 === 0
            ? {
                block_name: `BLK${i}`,
                color: 'Green',
                category_name: 'Granite',
              }
            : {},
      })) as any,
    );
    // Fresh stats, so the plan checks below see this org's rows.
    await db.execute(sql`ANALYZE agent_phone_call_events, customers, products`);
  });

  afterAll(async () => {
    await db.execute(
      sql`DELETE FROM messages WHERE organization_id = ${orgId}`,
    );
    await db.execute(
      sql`DELETE FROM conversations WHERE organization_id = ${orgId}`,
    );
    await db.delete(products).where(eq(products.organizationId, orgId));
    await db
      .delete(productCategories)
      .where(eq(productCategories.organizationId, orgId));
    await db.delete(customers).where(eq(customers.organizationId, orgId));
    await db
      .delete(agentPhoneCallEvents)
      .where(eq(agentPhoneCallEvents.organizationId, orgId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await client.end();
  });

  const plan = async (query: string) => {
    await client`SET enable_seqscan = off`;
    try {
      const rows = await client.unsafe(`EXPLAIN ${query}`);
      return rows.map((r: any) => r['QUERY PLAN']).join('\n');
    } finally {
      await client`RESET enable_seqscan`;
    }
  };

  it('recording lookup: the started_at window returns the same match as the abs() check alone', async () => {
    const t = agentPhoneCallEvents;
    for (let s = -10; s < 920; s += 7) {
      const at = new Date(base + s * 1000 + 400);
      const iso = sql`${at.toISOString()}::timestamptz`;
      const common = [
        eq(t.organizationId, orgId),
        eq(t.userId, userId),
        sql`${t.startedAt} is not null`,
        sql`abs(extract(epoch from (${t.startedAt} - ${iso}))) <= 5`,
      ];
      const order = sql`abs(extract(epoch from (${t.startedAt} - ${iso}))), ${t.id}`;
      const old = await db
        .select({ id: t.id })
        .from(t)
        .where(
          and(...common, eq(t.hasRecording, true), eq(t.source, 'recording')),
        )
        .orderBy(order);
      const fresh = await db
        .select({ id: t.id })
        .from(t)
        .where(
          and(
            ...common,
            sql`${t.hasRecording} = true`,
            sql`${t.source} = 'recording'`,
            sql`${t.startedAt} >= ${new Date(at.getTime() - 5000).toISOString()}::timestamptz`,
            sql`${t.startedAt} <= ${new Date(at.getTime() + 5000).toISOString()}::timestamptz`,
          ),
        )
        .orderBy(order);
      expect(fresh).toEqual(old);
    }
    expect(
      await plan(`SELECT id FROM agent_phone_call_events WHERE organization_id = '${orgId}'
        AND user_id = '${userId}' AND has_recording = true AND source = 'recording'
        AND started_at >= now() AND started_at <= now() + interval '5 seconds'`),
    ).toContain('agent_phone_call_events_recording_start_idx');
  });

  it('occurred-at range and customer phone tail use the new indexes', async () => {
    expect(
      await plan(`SELECT id FROM agent_phone_call_events WHERE organization_id = '${orgId}'
        AND source = 'recording' AND COALESCE(called_at, created_at) >= now() - interval '1 day'
        AND COALESCE(called_at, created_at) < now()`),
    ).toContain('agent_phone_call_events_org_source_occurred_idx');
    expect(
      await plan(`SELECT id FROM agent_phone_call_events WHERE organization_id = '${orgId}'
        AND user_id = '${userId}' AND COALESCE(called_at, created_at) >= '2026-10-09T12:05:00Z'
        AND COALESCE(called_at, created_at) < '2026-10-09T12:06:00Z'`),
    ).toMatch(/agent_phone_call_events_org_user_occurred_idx/);
    expect(
      await plan(`SELECT id FROM customers WHERE organization_id = '${orgId}'
        AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = '9000010005'`),
    ).toContain('customers_org_phone_tail_idx');
  });

  it('products search: adding the prefilter keeps exactly the same rows', async () => {
    for (const term of [
      'black',
      'BLK3',
      'green',
      'marble',
      'granite',
      'slab_1',
      '100%',
      's_ab',
      'ne 1',
      'zzz',
      ' ',
    ]) {
      const q = `%${term.trim()}%`;
      const arms = or(
        ilike(products.name, q),
        ilike(products.description, q),
        ilike(products.slug, q),
        ilike(productCategories.name, q),
        sql`${products.metadata}->>'product_name' ilike ${q}`,
        sql`${products.metadata}->>'block_name' ilike ${q}`,
        sql`${products.metadata}->>'color' ilike ${q}`,
        sql`${products.metadata}->>'category_name' ilike ${q}`,
      )!;
      const scope = [
        eq(products.organizationId, orgId),
        isNull(products.deletedAt),
      ];
      const run = (extra: any[]) =>
        db
          .select({ id: products.id })
          .from(products)
          .leftJoin(
            productCategories,
            eq(products.categoryId, productCategories.id),
          )
          .where(and(...scope, ...extra, arms))
          .orderBy(products.id);
      const cats = await db
        .select({ id: productCategories.id })
        .from(productCategories)
        .where(ilike(productCategories.name, q));
      const old = await run([]);
      const fresh = await run([
        productSearchPrefilter(
          q,
          cats.map((c) => c.id),
        ),
      ]);
      expect(fresh).toEqual(old);
      if (term === 'marble') expect(old.length).toBeGreaterThan(0);
    }
    expect(
      await plan(
        `SELECT id FROM products WHERE (coalesce(name, '') || ' ' || coalesce(description, '') || ' ' || coalesce(slug, '') || ' ' || coalesce(metadata->>'product_name', '') || ' ' || coalesce(metadata->>'block_name', '') || ' ' || coalesce(metadata->>'color', '') || ' ' || coalesce(metadata->>'category_name', '')) ILIKE '%black stone%'`,
      ),
    ).toContain('products_search_text_trgm_idx');
  });

  it('lead list: latest customer message per chat matches the old DISTINCT ON', async () => {
    const convIds: string[] = [];
    for (let c = 0; c < 4; c += 1) {
      const [row] = await db.execute(sql`
        INSERT INTO conversations (organization_id, customer_phone) VALUES (${orgId}, ${`9100000000${c}`})
        RETURNING id`);
      convIds.push((row as any).id);
    }
    for (let i = 0; i < 80; i += 1) {
      const conv = convIds[i % 3]; // the 4th chat has no messages
      await db.execute(sql`
        INSERT INTO messages (organization_id, conversation_id, sender_type, content, metadata, created_at, deleted_at)
        VALUES (${orgId}, ${conv}, ${i % 2 ? 'customer' : 'user'}, ${`m${i}`},
          ${JSON.stringify({ providerInstanceId: `inst-${i}` })}::jsonb,
          ${new Date(base + i * 1000).toISOString()}::timestamptz,
          ${i % 9 === 0 ? new Date().toISOString() : null}::timestamptz)`);
    }
    const old = await db.execute(sql`
      SELECT DISTINCT ON (conversation_id) conversation_id, metadata FROM messages
      WHERE conversation_id IN (${sql.join(
        convIds.map((id) => sql`${id}`),
        sql`, `,
      )})
        AND sender_type = 'customer' AND deleted_at IS NULL
      ORDER BY conversation_id, created_at DESC`);
    const fresh = await db.execute(
      latestCustomerMessagePerConversationSql(convIds),
    );
    const norm = (rows: any) =>
      [...rows]
        .map((r: any) => [r.conversation_id, r.metadata])
        .sort((a, b) => a[0].localeCompare(b[0]));
    expect(norm(fresh)).toEqual(norm(old));
    expect(norm(old)).toHaveLength(3);
  });
});
