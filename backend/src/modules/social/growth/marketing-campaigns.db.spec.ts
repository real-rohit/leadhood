import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { MarketingLinksService } from './marketing-links.service.js';
import { MarketingCampaignsService } from './marketing-campaigns.service.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('offline campaigns with QR codes (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const wonStageId = randomUUID();
  const links = new MarketingLinksService(
    { db } as any,
    { setIfNotExists: jest.fn().mockResolvedValue(true) } as any,
    {
      get: (k: string) =>
        k === 'API_PUBLIC_URL' ? 'https://api.test' : undefined,
    } as any,
  );
  const campaigns = new MarketingCampaignsService({ db } as any, links);

  beforeAll(async () => {
    for (const id of [orgId, otherOrgId]) {
      await client`INSERT INTO organizations (id, slug) VALUES (${id}, ${'camp-' + id})`;
    }
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Expert')`;
    await client`UPDATE organizations SET settings = '{"social":{"whatsappNumber":"98765 43210"}}'::jsonb WHERE id = ${orgId}`;
    await client`INSERT INTO lead_stages (id, organization_id, name, kind) VALUES (${wonStageId}, ${orgId}, 'Won', 'won')`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client.end();
  });

  it('gives each campaign its own tracked QR link that opens WhatsApp with a fitting message', async () => {
    const c = await campaigns.create(orgId, null, {
      name: 'Dainik Bhaskar, Sunday',
      kind: 'newspaper',
      costInr: 8000,
      startsOn: '2026-11-01',
    });
    expect(c).toMatchObject({
      name: 'Dainik Bhaskar, Sunday',
      kind: 'newspaper',
      costInr: 8000,
      startsOn: '2026-11-01',
      scans: 0,
      enquiries: 0,
    });
    expect(c.url).toBe(`https://api.test/api/r/${c.code}`);
    const [link] =
      await client`SELECT kind, channel, message FROM marketing_links WHERE code = ${c.code}`;
    expect(link).toEqual({
      kind: 'campaign',
      channel: 'offline',
      message:
        'Hi Stone Expert, I saw your newspaper ad and would like to know more',
    });
    // A scan opens WhatsApp with the ref code and is counted.
    const target = await links.click(c.code!, {
      ip: '1.1.1.1',
      userAgent: 'phone',
    });
    expect(decodeURIComponent(target!)).toContain(`(ref ${c.code})`);
  });

  it('counts enquiries, sales and revenue against what the campaign cost', async () => {
    const [c] = (await campaigns.list(orgId)).campaigns;
    for (const [name, won] of [
      ['Ravi', true],
      ['Meena', false],
    ] as const) {
      const [lead] = await db
        .insert(schema.leads)
        .values({
          organizationId: orgId,
          name,
          ...(won ? { stageId: wonStageId, value: '120000.00' } : {}),
        })
        .returning({ id: schema.leads.id });
      await links.attributeFromMessage({
        organizationId: orgId,
        leadId: lead.id,
        text: `Hi, saw your ad (ref ${c.code})`,
        isNewLead: true,
      });
    }
    const { campaigns: list, totals } = await campaigns.list(orgId);
    expect(list[0]).toMatchObject({
      scans: 1,
      enquiries: 2,
      won: 1,
      revenue: 120000,
      costPerEnquiry: 4000,
      costPerSale: 8000,
      returnPerRupee: 15,
    });
    expect(totals).toMatchObject({ costInr: 8000, enquiries: 2, won: 1 });
    // Another business sees none of it.
    expect((await campaigns.list(otherOrgId)).campaigns).toEqual([]);
  });

  it('updates the cost, archives a finished campaign, and checks what it is given', async () => {
    const [c] = (await campaigns.list(orgId)).campaigns;
    expect(
      await campaigns.update(orgId, c.id, { costInr: 12000 }),
    ).toMatchObject({ costPerSale: 12000 });
    await expect(
      campaigns.update(orgId, c.id, {
        startsOn: '2026-11-10',
        endsOn: '2026-11-01',
      }),
    ).rejects.toThrow(/end date is before/);
    await expect(
      campaigns.create(orgId, null, { name: ' ', kind: 'newspaper' }),
    ).rejects.toThrow(/name/);
    await expect(
      campaigns.create(orgId, null, { name: 'X', kind: 'tv-spot' }),
    ).rejects.toThrow(/kind/);
    await campaigns.update(orgId, c.id, { archived: true });
    expect((await campaigns.list(orgId)).campaigns).toEqual([]);
    expect((await campaigns.list(orgId, true)).campaigns).toHaveLength(1);
    await expect(
      campaigns.update(otherOrgId, c.id, { costInr: 1 }),
    ).rejects.toThrow(/not found/);
  });

  it('needs the business WhatsApp number, since the QR code opens a chat with it', async () => {
    await expect(
      campaigns.create(otherOrgId, null, {
        name: 'Hoarding',
        kind: 'hoarding',
      }),
    ).rejects.toThrow(/WhatsApp number/);
  });
});
