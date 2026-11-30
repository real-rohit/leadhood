import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../../core/database/schema/index.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { SiteLocalService } from './site-local.service.js';
import { SitesService } from './sites.service.js';

// Explicit, fully migrated test DB + a Redis (db 8 is flushed! each test file has its own, so files running at once can't wipe each other's keys) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/8';
const describeDb = url ? describe : describe.skip;

const words = (n: number, seed: string) =>
  Array.from({ length: n }, (_, i) => `${seed}${i}`).join(' ');

describeDb('local pages (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
    set: (k: string, v: string, ttl?: number) =>
      ttl ? redisClient.set(k, v, 'EX', ttl) : redisClient.set(k, v),
    setIfNotExists: async (k: string, v: string, ttl: number) =>
      (await redisClient.set(k, v, 'EX', ttl, 'NX')) === 'OK',
  };
  const storage = { getPublicUrl: (k: string) => `https://cdn.test/${k}` };
  const config = {
    get: (k: string) =>
      k === 'API_PUBLIC_URL'
        ? 'https://api.test'
        : 'secret-1234567890-abcdefghijklmnop',
  };
  const links = new MarketingLinksService(
    { db } as any,
    redis as any,
    config as any,
  );
  const local = new SiteLocalService(
    { db } as any,
    links,
    storage as any,
    redis as any,
  );
  const sites = new SitesService(
    { db } as any,
    redis as any,
    storage as any,
    config as any,
    { create: jest.fn() } as any,
    links,
    undefined,
    local,
  );
  const orgId = randomUUID();
  const sub = `local-${orgId.slice(0, 8)}`;
  let productId = '';

  beforeAll(async () => {
    await redisClient.flushdb();
    await client`INSERT INTO organizations (id, slug, settings) VALUES (${orgId}, ${'local-' + orgId}, '{"social":{"whatsappNumber":"98765 43210"}}'::jsonb)`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Expert')`;
    const [site] =
      await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${orgId}, ${sub}, 'published', now()) RETURNING id`;
    await client`INSERT INTO site_pages (site_id, organization_id, slug, title, kind, published_blocks, published_at) VALUES (${site.id}, ${orgId}, '', 'Home', 'home', '[{"id":"h","type":"hero","heading":"Stone Expert"}]'::jsonb, now())`;
    const [p] =
      await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, unit, currency) VALUES (${orgId}, 'product', 'Statuario Marble', ${'st-' + orgId}, 450, 'unit', 'sq ft', 'INR') RETURNING id`;
    productId = p.id;
    const won = randomUUID();
    await client`INSERT INTO lead_stages (id, organization_id, name, kind) VALUES (${won}, ${orgId}, 'Won', 'won')`;
    await client`INSERT INTO leads (organization_id, name, customer_data, stage_id) VALUES
      (${orgId}, 'A', '{"city":"Jaipur"}'::jsonb, ${won}),
      (${orgId}, 'B', '{"city":"jaipur"}'::jsonb, null)`;
    await client`INSERT INTO leads (organization_id, name, ai_memory) VALUES (${orgId}, 'C', '{"location":"Malviya Nagar, Jaipur"}'::jsonb)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
    await redisClient.quit();
  });

  it('makes pages only for cities served, counts real customers there, and limits pages a month', async () => {
    await expect(local.create(orgId, { city: 'Jaipur' })).rejects.toThrow(
      /cities you serve/,
    );
    await local.setCities(orgId, ['jaipur', 'Ajmer', 'Jaipur', '']);
    const list = await local.list(orgId);
    expect(list.cities).toEqual(['Jaipur', 'Ajmer']);
    expect(list.cityNumbers).toEqual([
      { city: 'Jaipur', enquiries: 3, customers: 1 },
      { city: 'Ajmer', enquiries: 0, customers: 0 },
    ]);
    const page = await local.create(orgId, { city: 'jaipur', productId });
    expect(page).toMatchObject({
      title: 'Statuario Marble in Jaipur',
      path: '/in/jaipur/statuario-marble',
      status: 'draft',
      indexable: false,
      proof: { enquiries: 3, customers: 1 },
    });
    await expect(
      local.create(orgId, { city: 'Jaipur', productId }),
    ).rejects.toThrow(/already/);
    await local.create(orgId, { city: 'Ajmer' });
    await local.create(orgId, { city: 'Ajmer', productId });
    await local.setCities(orgId, ['Jaipur', 'Ajmer', 'Kota']);
    await local.create(orgId, { city: 'Kota' });
    await expect(
      local.create(orgId, { city: 'Kota', productId }),
    ).rejects.toThrow(/a month is the limit/);
  });

  it('publishes with a person, stays out of Google until it has its own content, and shows real numbers', async () => {
    const { pages } = await local.list(orgId);
    const jaipur = pages.find((p) => p.city === 'Jaipur' && p.productId)!;
    await expect(local.publish(orgId, null, jaipur.id)).rejects.toThrow(
      /Write a few lines/,
    );
    await local.update(orgId, jaipur.id, {
      intro: 'We supply Statuario to homes across Jaipur.',
    });
    await local.publish(orgId, null, jaipur.id);

    const thin = await sites.publicPage(sub, '/in/jaipur/statuario-marble');
    expect(thin.page.seo.noindex).toBe(true);
    expect(thin.nav).toContainEqual({ title: 'Areas we serve', path: '/in' });
    expect((await sites.publicSitemap(sub)).map((e) => e.path)).not.toContain(
      '/in/jaipur/statuario-marble',
    );

    await local.update(orgId, jaipur.id, {
      intro: `Jaipur ${words(70, 'pink')}`,
      faqs: [
        {
          q: 'Do you deliver to Jaipur?',
          a: 'Yes, twice a week from our yard.',
        },
        {
          q: 'Can I see slabs?',
          a: 'Send us a message and we share photos of the lot.',
        },
      ],
    });
    const good = await sites.publicPage(sub, '/in/jaipur/statuario-marble');
    expect(good.page.seo.noindex).toBeUndefined();
    expect(good.page.blocks[0]).toMatchObject({
      type: 'local_page',
      city: 'Jaipur',
      customers: 1,
      product: { name: 'Statuario Marble', price: 'INR 450 / sq ft' },
      whatsappUrl: expect.stringMatching(/^https:\/\/api\.test\/api\/r\//),
    });
    expect((await sites.publicSitemap(sub)).map((e) => e.path)).toEqual(
      expect.arrayContaining(['/in', '/in/jaipur/statuario-marble']),
    );
    const hub = await sites.publicPage(sub, '/in');
    expect(hub.page.blocks[0]).toMatchObject({
      type: 'blog_list',
      heading: 'Areas we serve',
    });
    // Drafts are not on the site.
    await expect(sites.publicPage(sub, '/in/ajmer')).rejects.toThrow(
      /not found/i,
    );

    await local.unpublish(orgId, jaipur.id);
    await expect(sites.publicPage(sub, '/in')).rejects.toThrow(/not found/i);
  });
});
