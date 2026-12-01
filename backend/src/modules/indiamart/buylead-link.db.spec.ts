import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { BuyLeadService, BUYLEAD_TAG } from './buylead.service.js';

// Needs a migrated scratch/local DB (BUYLEAD_TEST_DATABASE_URL).
const url = process.env.BUYLEAD_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('BuyLead ↔ pulled lead link (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const svc = new BuyLeadService({ db } as any, { get: () => null } as any);
  const d = schema.indiamartBuyleadDecisions;

  const decision = async (over: Record<string, unknown>) => {
    const [row] = await db
      .insert(d)
      .values({
        organizationId: orgId,
        cardKey: `im:${randomUUID().slice(0, 16)}`,
        title: 'Chinese Marble',
        city: 'Dewas',
        card: {},
        verdict: 'buy',
        decidedBy: 'ai',
        reason: 'Imported marble over 2500 sqft',
        ...over,
      } as any)
      .returning();
    return row;
  };
  const lead = async (name: string) => {
    const [row] = await db
      .insert(schema.leads)
      .values({ organizationId: orgId, name, phone: `9199${Math.floor(Math.random() * 1e8)}`, source: 'indiamart' } as any)
      .returning();
    return row;
  };

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'buylead-' + orgId})`;
  });
  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('links a lead pulled while the purchase is still "buying" (before the extension reports back)', async () => {
    const dec = await decision({ status: 'buying', buyingAt: new Date(), buyMode: 'auto' });
    const l = await lead('Vaibhav');
    const linked = await svc.linkPulledLead(orgId, l.id, { productName: 'Chinese Marble', city: 'Dewas' });
    expect(linked).toBe(dec.id);
    const [after] = await db.select().from(d).where(eq(d.id, dec.id));
    expect(after.leadId).toBe(l.id);
    const [tagged] = await db.select().from(schema.leads).where(eq(schema.leads.id, l.id));
    expect(tagged.tags).toContain(BUYLEAD_TAG);
  });

  it('still links a lead pulled after the purchase was reported bought', async () => {
    const dec = await decision({ status: 'bought', buyingAt: new Date(), boughtAt: new Date(), title: 'Onyx Marble Slab', city: 'Thane' });
    const l = await lead('Konain');
    expect(await svc.linkPulledLead(orgId, l.id, { productName: 'Onyx Marble Slab', city: 'Thane' })).toBe(dec.id);
  });

  it('stale reservations: linked ones count as bought, unlinked ones fail', async () => {
    const old = new Date(Date.now() - 30 * 60_000);
    const l = await lead('Howrah buyer');
    const linked = await decision({ status: 'buying', buyingAt: old, leadId: l.id, matchedAt: old, title: 'Indian Marble', city: 'Howrah' });
    const lost = await decision({ status: 'buying', buyingAt: old, title: 'Grey Marble', city: 'Nashik' });
    await (svc as any).usedToday(orgId);
    const [a] = await db.select().from(d).where(eq(d.id, linked.id));
    const [b] = await db.select().from(d).where(eq(d.id, lost.id));
    expect(a.status).toBe('bought');
    expect(a.boughtAt).not.toBeNull();
    expect(a.failReason).toBeNull();
    expect(b.status).toBe('failed');
    expect(b.failReason).toBe('The extension did not report back');
  });
});
