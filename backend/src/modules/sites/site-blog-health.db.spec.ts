import { randomUUID } from 'node:crypto';
import http from 'node:http';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { SiteBlogHealthService } from './site-blog-health.service.js';

const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('G10.7 measuring blog posts (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const store = new Map<string, string>();
  const redis = {
    get: (k: string) => Promise.resolve(store.get(k) ?? null),
    set: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
    // The background check is started by hand in its own test.
    setIfNotExists: () => Promise.resolve(false),
  };
  const health = new SiteBlogHealthService({ db } as any, redis as any);
  const server = http.createServer((req, res) => {
    res.writeHead(req.url === '/gone' ? 404 : 200, {
      'content-type': 'text/html',
    });
    res.end('<html></html>');
  });
  let base = '';
  const orgId = randomUUID();
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.SITES_ROOT_DOMAIN = 'ventaiq.test';
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'health-' + orgId})`;
    await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${orgId}, ${'h-' + orgId.slice(0, 8)}, 'published', now())`;
    const host = `h-${orgId.slice(0, 8)}.ventaiq.test`;
    const add = async (
      key: string,
      slug: string,
      body: string,
      kp: string | null,
    ) => {
      const [p] =
        await client`INSERT INTO site_posts (organization_id, slug, title, body_html, status, published_at, seo)
          VALUES (${orgId}, ${slug}, ${'Post ' + key}, ${body}, 'published', now() - interval '90 days', ${JSON.stringify(kp ? { focusKeyphrase: kp } : {})}::jsonb) RETURNING id`;
      ids[key] = p.id;
    };
    await add(
      'a',
      'granite-guide',
      `<p>See <a href="https://${host}/blog/marble-guide">marble</a> and <a href="https://maps.test/x">map</a>.</p>`,
      'granite kitchen top',
    );
    await add('b', 'marble-guide', '<p>Plain.</p>', 'granite kitchen top');
    await add(
      'c',
      'kota-guide',
      `<p><a href="/blog/granite-guide">granite</a> <a href="${base}/gone">old price list</a> <a href="${base}/fine">ok</a></p>`,
      null,
    );
    // A draft is not counted.
    await client`INSERT INTO site_posts (organization_id, slug, title, body_html) VALUES (${orgId}, 'draft-one', 'Draft', '<a href="/blog/kota-guide">x</a>')`;
    // Search Console: post a lost clicks; it was shown for its keyphrase each week.
    const page = `https://${host}/blog/granite-guide`;
    for (let day = 0; day < 56; day++) {
      const recent = day < 28;
      await client`INSERT INTO search_console_stats (organization_id, date, kind, key, clicks, impressions, position)
        VALUES (${orgId}, (date '2026-10-31' - ${day}::int), 'pq', ${'granite kitchen top\t' + page}, ${recent ? 0 : 1}, 10, ${recent ? 9 : 4})`;
    }
  });

  afterAll(async () => {
    server.close();
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('lists posts losing clicks, competing for one keyphrase, and not linked from other posts', async () => {
    const out = await health.health(orgId);
    expect(out.hasSearchData).toBe(true);
    expect(out.decay).toEqual([
      expect.objectContaining({
        id: ids.a,
        clicksNow: 0,
        clicksBefore: 28,
        change: -100,
      }),
    ]);
    expect(out.competing).toEqual([
      expect.objectContaining({
        source: 'keyphrase',
        query: 'granite kitchen top',
        posts: [
          { id: ids.a, title: 'Post a' },
          { id: ids.b, title: 'Post b' },
        ],
      }),
    ]);
    // b is linked from a (full address of the own site), a from c; c from nobody (the draft doesn't count).
    expect(out.orphans).toEqual([{ id: ids.c, title: 'Post c' }]);
    // Not checked yet: nothing listed (the check starts in the background).
    expect(out.broken).toEqual({ checkedAt: null, links: [] });
    expect(out.links[ids.a]).toEqual({ in: 1, outInternal: 1, outExternal: 1 });
    expect(out.links[ids.b]).toEqual({ in: 1, outInternal: 0, outExternal: 0 });
  });

  it("shows one post's weeks: clicks and keyphrase position, results and links", async () => {
    const out = await health.performance(orgId, ids.a);
    expect(out.weeks).toHaveLength(12);
    const withData = out.weeks.filter((w) => w.impressions > 0);
    expect(withData[0].keyphrasePosition).toBe(4);
    expect(out.weeks.at(-1)!.keyphrasePosition).toBe(9);
    expect(out.clicksPrev4).toBeGreaterThan(0);
    expect(out.clicksLast4).toBe(0);
    expect(out.links).toEqual({
      in: [{ id: ids.c, title: 'Post c' }],
      outInternal: 1,
      outExternal: 1,
    });
    expect(out.sameKeyphrase).toEqual([{ id: ids.b, title: 'Post b' }]);
    expect(out).toMatchObject({ enquiries: 0, sales: 0, views: 0 });
    await expect(health.performance(randomUUID(), ids.a)).rejects.toThrow(
      'Post not found',
    );
  });

  it('finds dead outside links (404, or a site that does not exist) and keeps the result for a week', async () => {
    const result = await health.checkLinks(orgId);
    expect(result.links).toEqual(
      expect.arrayContaining([
        { postId: ids.c, title: 'Post c', url: `${base}/gone`, status: 404 },
        {
          postId: ids.a,
          title: 'Post a',
          url: 'https://maps.test/x',
          status: null,
        },
      ]),
    );
    expect(result.links.find((l) => l.url.endsWith('/fine'))).toBeUndefined();
    expect((await health.health(orgId)).broken.checkedAt).toBe(
      result.checkedAt,
    );
  });
});
