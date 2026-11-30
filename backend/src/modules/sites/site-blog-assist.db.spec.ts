import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../../core/database/schema/index.js';
import { SiteBlogAssistService } from './site-blog-assist.service.js';

// Explicit, fully migrated test DB + a Redis (db 10 is flushed! each test file has its own, so files running at once can't wipe each other's keys) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/10';
const describeDb = url ? describe : describe.skip;

describeDb('blog writing assistant (database + redis)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
  };
  const ai = {
    generateStructured: jest.fn(),
    generateStructuredFromMedia: jest.fn(),
  };
  const content = {
    assertBudget: jest.fn(() => Promise.resolve()),
    buildContext: jest.fn(() =>
      Promise.resolve({
        businessName: 'Stone Expert',
        industry: 'Stone',
        bannedPhrases: [],
        facts: [
          {
            id: 'P1',
            kind: 'product',
            label: 'Kota Blue',
            text: 'Price: ₹45 per sq ft',
          },
        ],
      }),
    ),
  };
  const storage = {
    readObject: jest.fn(() =>
      Promise.resolve({
        buffer: Buffer.from('jpeg-bytes'),
        mimeType: 'image/jpeg',
      }),
    ),
  };
  const assist = new SiteBlogAssistService(
    { db } as any,
    ai as any,
    content as any,
    redis as any,
    storage as any,
  );
  const orgId = randomUUID();
  let postId = '';
  let photoId = '';

  beforeAll(async () => {
    await redisClient.flushdb();
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'assist-' + orgId})`;
    const [site] =
      await client`INSERT INTO sites (organization_id, subdomain, status) VALUES (${orgId}, ${'assist-' + orgId.slice(0, 8)}, 'published') RETURNING id`;
    await client`INSERT INTO site_pages (site_id, organization_id, slug, title, published_at) VALUES (${site.id}, ${orgId}, 'kota-stone-flooring', 'Kota stone flooring', now()), (${site.id}, ${orgId}, 'about', 'About us', now())`;
    const [a] =
      await client`INSERT INTO site_posts (organization_id, slug, title, body_html, status, published_at) VALUES (${orgId}, 'kota-care', 'Kota care', '<p>How to seal kota stone floors.</p>', 'draft', null) RETURNING id`;
    postId = a.id;
    await client`INSERT INTO site_posts (organization_id, slug, title, body_html, status, published_at, seo) VALUES
      (${orgId}, 'kota-stone-price', 'Kota stone price guide', '<p>What kota stone costs.</p>', 'published', now(), '{"cornerstone":true}'::jsonb),
      (${orgId}, 'granite-tops', 'Granite kitchen tops', '<p>Granite.</p>', 'published', now(), '{}'::jsonb)`;
    const [m] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url, storage_key, mime_type) VALUES (${orgId}, 'IMG_1234', 'image', 'https://cdn.test/x.jpg', 'org/x.jpg', 'image/jpeg') RETURNING id`;
    photoId = m.id;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
    await redisClient.quit();
  });

  it('rewrites a selection, lists new numbers to check, and counts toward the monthly limit', async () => {
    await expect(assist.assist(orgId, { action: 'simpler' })).rejects.toThrow(
      /Select some text/,
    );
    ai.generateStructured.mockResolvedValueOnce({
      paragraphs: ['Kota Blue costs ₹45 a sq ft. Fitting is about ₹20 more.'],
    });
    const r = await assist.assist(orgId, {
      action: 'simpler',
      text: 'Our Kota Blue is priced at ₹45 per square foot.',
    });
    expect(r).toMatchObject({
      paragraphs: ['Kota Blue costs ₹45 a sq ft. Fitting is about ₹20 more.'],
      checkNumbers: ['20'],
      usage: { used: 1, cap: 200 },
    });
    expect(ai.generateStructured.mock.calls[0][1]).toBe(
      'marketing_blog_assist',
    );

    await redisClient.set(
      `blog:assist:${orgId}:${new Date().toISOString().slice(0, 7)}`,
      '200',
    );
    await expect(
      assist.assist(orgId, { action: 'grammar', text: 'Kota is hard' }),
    ).rejects.toThrow(/200 times this month/);
    await redisClient.del(
      `blog:assist:${orgId}:${new Date().toISOString().slice(0, 7)}`,
    );

    // A failed AI call is not counted.
    ai.generateStructured.mockRejectedValueOnce(new Error('timeout'));
    await expect(
      assist.assist(orgId, {
        action: 'outline',
        title: 'Kota care',
        body: 'x',
      }),
    ).rejects.toThrow(/did not respond/);
    expect((await assist.usage(orgId)).used).toBe(0);
  });

  it('suggests links to the site’s own posts and pages, cornerstone first, never the post itself', async () => {
    const links = await assist.linkSuggestions(
      orgId,
      postId,
      'Kota stone floors need sealing; the price of kota stone varies.',
    );
    expect(links[0]).toMatchObject({
      kind: 'post',
      path: '/blog/kota-stone-price',
      cornerstone: true,
    });
    expect(links.map((l) => l.path)).toContain('/kota-stone-flooring');
    expect(links.map((l) => l.path)).not.toContain('/blog/kota-care');
  });

  it('writes alt text from the photo, and says when a Gemini key is missing', async () => {
    ai.generateStructuredFromMedia.mockResolvedValueOnce({
      alt: 'Photo of a polished Kota stone veranda floor',
    });
    const r = await assist.altText(orgId, photoId, { title: 'Kota care' });
    expect(r.alt).toBe('a polished Kota stone veranda floor');
    expect(ai.generateStructuredFromMedia.mock.calls[0][3]).toEqual([
      {
        mimeType: 'image/jpeg',
        base64: Buffer.from('jpeg-bytes').toString('base64'),
      },
    ]);
    ai.generateStructuredFromMedia.mockRejectedValueOnce(
      new Error('Gemini API key required to read photos'),
    );
    await expect(assist.altText(orgId, photoId, {})).rejects.toThrow(
      /Gemini API key/,
    );
    await expect(assist.altText(randomUUID(), photoId, {})).rejects.toThrow(
      /library/,
    );
  });
});
