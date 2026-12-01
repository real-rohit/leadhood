import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { SiteBlogService } from './site-blog.service.js';
import { SiteBlogPlanService } from './site-blog-plan.service.js';

// Explicit, fully migrated test DB only.
const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('blog calendar, sharing and refresh (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redis = {
    getClient: () => ({ del: () => Promise.resolve(0) }),
    del: () => Promise.resolve(0),
  };
  const blog = new SiteBlogService(
    { db } as any,
    {} as any,
    { getPublicUrl: (k: string) => `https://cdn.test/${k}` } as any,
    redis as any,
  );
  const social = {
    create: jest.fn(() => Promise.resolve({ id: randomUUID() })),
  };
  const blogAi = {
    nearPageOne: jest.fn(() =>
      Promise.resolve([
        { key: 'kota stone care', impressions: 80, position: 12 },
        { key: 'marble polishing cost', impressions: 60, position: 14 },
      ]),
    ),
  };
  const plan = new SiteBlogPlanService(
    { db } as any,
    blog,
    social as any,
    blogAi as any,
  );
  const orgId = randomUUID();
  let postId = '';

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES (${orgId}, ${'plan-' + orgId}, '{"social":{"x":1}}'::jsonb)`;
    const [photo] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url) VALUES (${orgId}, 'Veranda', 'image', 'https://cdn.test/v.jpg') RETURNING id`;
    const [post] =
      await client`INSERT INTO site_posts (organization_id, slug, title, excerpt, body_html, words, status, published_at, cover_material_id, updated_at)
      VALUES (${orgId}, 'kota-care', 'Kota care', 'Seal it yearly.', '<p>Our Kota Blue slabs suit verandas.</p>', 30, 'published', now() - interval '60 days', ${photo.id}, now() - interval '60 days') RETURNING id`;
    postId = post.id;
    await client`INSERT INTO site_posts (organization_id, slug, title, planned_for) VALUES (${orgId}, 'next-one', 'Next one', (now() + interval '7 days')::date)`;
    await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, updated_at) VALUES (${orgId}, 'product', 'Kota Blue', ${'k-' + orgId}, 45, 'unit', now() - interval '5 days')`;
    const end = new Date(Date.now() - 2 * 86_400_000);
    const day = (n: number) =>
      new Date(end.getTime() - n * 86_400_000).toISOString().slice(0, 10);
    await client`INSERT INTO search_console_stats (organization_id, date, kind, key, clicks, impressions, position) VALUES
      (${orgId}, ${day(0)}, 'page', 'https://stone.test/blog/kota-care', 3, 100, 8),
      (${orgId}, ${day(40)}, 'page', 'https://stone.test/blog/kota-care/', 25, 300, 4),
      (${orgId}, ${day(0)}, 'pq', ${'kota stone care\thttps://stone.test/blog/kota-care'}, 3, 60, 5),
      (${orgId}, ${day(1)}, 'pq', ${'kota stone care\thttps://stone.test/blog/kota-care'}, 1, 40, 7),
      (${orgId}, ${day(0)}, 'pq', ${'kota stone care\thttps://stone.test/blog/next-one'}, 0, 50, 15),
      (${orgId}, ${day(0)}, 'pq', ${'kota stone sealing\thttps://stone.test/blog/kota-care'}, 0, 10, 9)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('keeps a weekly target without touching other settings', async () => {
    expect(await plan.target(orgId)).toBe(1);
    await plan.setTarget(orgId, 2);
    expect(await plan.target(orgId)).toBe(2);
    const [org] =
      await client`SELECT settings FROM organizations WHERE id = ${orgId}`;
    expect(org.settings).toEqual({
      social: { x: 1 },
      blog: { postsPerWeek: 2 },
    });
    await expect(plan.setTarget(orgId, 9)).rejects.toThrow(/0 to 3/);
  });

  it('shows the calendar and why a post needs a refresh; marking it up to date clears that', async () => {
    const view = await plan.overview(orgId);
    const planned = view.weeks.flatMap((w) => w.posts).map((p) => p.title);
    expect(planned).toContain('Next one');
    expect(view.refresh[postId]).toEqual([
      { kind: 'clicks', before: 25, now: 3 },
      expect.objectContaining({ kind: 'product', product: 'Kota Blue' }),
    ]);
    await plan.markFresh(orgId, postId);
    expect((await plan.overview(orgId)).refresh[postId]).toBeUndefined();
  });

  it('shows Google numbers per post and what to do next (G9.6)', async () => {
    const { search } = await plan.overview(orgId);
    expect(search.source).toBe('platform');
    expect(search.byPost[postId]).toEqual({
      clicks: 4,
      impressions: 110,
      position: 6.1,
      searches: [
        {
          query: 'kota stone care',
          clicks: 4,
          impressions: 100,
          position: 5.8,
        },
        {
          query: 'kota stone sealing',
          clicks: 0,
          impressions: 10,
          position: 9,
        },
      ],
    });
    // Two posts are shown for the same search: merge them.
    expect(search.merge).toEqual([
      {
        query: 'kota stone care',
        posts: [
          expect.objectContaining({
            id: postId,
            title: 'Kota care',
            impressions: 100,
          }),
          expect.objectContaining({ title: 'Next one', impressions: 50 }),
        ],
      },
    ]);
    // "kota stone care" is answered by a post; the other search isn't.
    expect(search.write.map((w) => w.query)).toEqual(['marble polishing cost']);
  });

  it('shares a published post as a social post draft with its cover', async () => {
    await expect(
      plan.share(
        orgId,
        { userId: null, role: 'owner' },
        postId,
        'https://evil.test/other',
      ),
    ).rejects.toThrow(/address/);
    const out = await plan.share(
      orgId,
      { userId: null, role: 'owner' },
      postId,
      'http://localhost:3000/site/stone/blog/kota-care',
    );
    expect(social.create).toHaveBeenCalledWith(
      orgId,
      { userId: null, role: 'owner' },
      {
        caption:
          'Kota care\n\nSeal it yearly.\n\nRead it here: http://localhost:3000/site/stone/blog/kota-care',
        media: [{ marketingMaterialId: expect.any(String) }],
      },
    );
    const [row] =
      await client`SELECT shared FROM site_posts WHERE id = ${postId}`;
    expect(row.shared).toEqual([
      { socialPostId: out.socialPostId, at: expect.any(String) },
    ]);
  });
});
