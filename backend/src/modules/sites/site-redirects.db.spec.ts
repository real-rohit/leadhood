import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../../core/database/schema/index.js';
import { SiteRedirectsService } from './site-redirects.service.js';

// Explicit, fully migrated test DB + a Redis (db 11 is flushed! each test file has its own, so files running at once can't wipe each other's keys) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/11';
const describeDb = url ? describe : describe.skip;

describeDb('site redirects (database + redis)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const redis = {
    getClient: () => redisClient,
    setIfNotExists: async (k: string, v: string, ttl: number) =>
      (await redisClient.set(k, v, 'EX', ttl, 'NX')) === 'OK',
  };
  const blog = {
    sitemap: jest.fn(() =>
      Promise.resolve([{ path: '/blog' }, { path: '/blog/kota-care' }]),
    ),
  };
  const redirects = new SiteRedirectsService(
    { db } as any,
    redis as any,
    blog as any,
  );
  const orgId = randomUUID();
  const sub = `redir-${orgId.slice(0, 8)}`;

  beforeAll(async () => {
    await redisClient.flushdb();
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'redir-' + orgId})`;
    const [site] =
      await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${orgId}, ${sub}, 'published', now()) RETURNING id`;
    for (const slug of ['', 'about', 'kitchen-tops']) {
      await client`INSERT INTO site_pages (site_id, organization_id, slug, title, published_at) VALUES (${site.id}, ${orgId}, ${slug}, ${slug || 'Home'}, now())`;
    }
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
    await redisClient.quit();
  });

  it('fills redirects from an import and follows them for missing addresses only', async () => {
    expect(
      await redirects.fromImport(orgId, [
        { oldUrl: 'https://old.test/', newPath: '/' },
        { oldUrl: 'https://old.test/about-us.html', newPath: '/about' },
        { oldUrl: 'https://old.test/kitchen-tops', newPath: '/kitchen-tops' },
      ]),
    ).toBe(1);
    expect(await redirects.resolve(sub, '/About-Us.html')).toEqual({
      to: '/about',
    });
    // One visit can ask twice (cached, then live render): it counts once.
    expect(await redirects.resolve(sub, '/about-us.html/')).toEqual({
      to: '/about',
    });
    const { redirects: rows } = await redirects.list(orgId);
    expect(rows).toEqual([
      expect.objectContaining({
        fromPath: '/about-us.html',
        toPath: '/about',
        source: 'import',
        hits: 1,
      }),
    ]);
  });

  it('logs missing addresses with a suggestion, and the owner redirects them', async () => {
    await redirects.resolve(sub, '/shop/kitchen-tops');
    await redirects.resolve(sub, '/shop/kitchen-tops');
    await redisClient.del(
      (await redisClient.keys('site:redir:seen:*kitchen-tops'))[0],
    );
    await redirects.resolve(sub, '/shop/kitchen-tops');
    await redirects.resolve(sub, '/wp-login.php');
    const before = await redirects.list(orgId);
    expect(before.notFound).toEqual([
      expect.objectContaining({
        path: '/shop/kitchen-tops',
        hits: 2,
        suggestion: '/kitchen-tops',
      }),
    ]);

    await redirects.add(orgId, '/shop/kitchen-tops', '/kitchen-tops');
    expect(await redirects.resolve(sub, '/shop/kitchen-tops')).toEqual({
      to: '/kitchen-tops',
    });
    expect((await redirects.list(orgId)).notFound).toEqual([]);

    // A chain ends at the last page; a loop or a live page is refused.
    await redirects.add(orgId, '/old-about', '/about-us.html');
    expect(await redirects.resolve(sub, '/old-about')).toEqual({
      to: '/about',
    });
    await expect(
      redirects.add(orgId, '/about', '/kitchen-tops'),
    ).rejects.toThrow(/live page/);
    await expect(
      redirects.add(orgId, '/about-us.html', '/old-about'),
    ).rejects.toThrow(/circle/);
    await expect(redirects.add(orgId, '/', '/about')).rejects.toThrow(
      /home page/,
    );
    // Unknown or unpublished sites never redirect.
    expect(await redirects.resolve('no-such-site', '/old-about')).toBeNull();
  });
});
