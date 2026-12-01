import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../../core/database/schema/index.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { SiteBlogService } from './site-blog.service.js';
import { SiteBlogAiService } from './site-blog-ai.service.js';
import { FILL_IN } from './site-blog-ai.util.js';

// Explicit, fully migrated test DB + a Redis (db 9 is flushed! each test file has its own, so files running at once can't wipe each other's keys) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/9';
const describeDb = url ? describe : describe.skip;

describeDb('AI blog drafts (database + redis)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
    del: (k: string) => redisClient.del(k),
    set: (k: string, v: string, ttl?: number) =>
      ttl ? redisClient.set(k, v, 'EX', ttl) : redisClient.set(k, v),
    setIfNotExists: async (k: string, v: string, ttl: number) =>
      (await redisClient.set(k, v, 'EX', ttl, 'NX')) === 'OK',
  };
  const storage = { getPublicUrl: (key: string) => `https://cdn.test/${key}` };
  const config = { get: () => 'https://api.test' };
  const links = new MarketingLinksService(
    { db } as any,
    redis as any,
    config as any,
  );
  const blog = new SiteBlogService(
    { db } as any,
    links,
    storage as any,
    redis as any,
  );
  const ctx = {
    businessName: 'Stone Expert',
    industry: 'Stone and marble',
    description: 'Kota and granite yard',
    audience: 'Home builders',
    tone: null,
    bannedPhrases: ['cheapest'],
    facts: [
      {
        id: 'B1',
        kind: 'business',
        label: 'Stone Expert',
        text: 'Yard in Kota',
      },
      {
        id: 'P1',
        kind: 'product',
        label: 'Kota Blue 25 mm',
        text: 'Price: ₹45 per sq ft',
      },
    ],
  };
  const content = {
    buildContext: jest.fn(() => Promise.resolve(ctx)),
    assertBudget: jest.fn(() => Promise.resolve()),
  };
  const generateStructured = jest.fn();
  const ai = new SiteBlogAiService(
    { db } as any,
    { generateStructured } as any,
    content as any,
    blog,
    storage as any,
    redis as any,
  );

  const orgId = randomUUID();
  const brief = {
    target: 'kota stone price',
    audience: 'People building a house',
    angle: 'What it costs, fitted',
    outline: ['What Kota stone costs', 'Where it works'],
  };
  const draftOut = {
    title: 'Kota stone price and where to use it',
    summary: 'What Kota stone costs and where it lasts.',
    sections: [
      {
        heading: 'What Kota stone costs',
        paragraphs: [
          {
            text: 'Our Kota Blue 25 mm costs ₹45 per sq ft at the yard.',
            factIds: ['P1'],
          },
          {
            text: 'Fitting adds about ₹20 per sq ft in most cities.',
            factIds: [],
          },
        ],
        bullets: [],
      },
      {
        heading: 'Where it works',
        paragraphs: [
          {
            text: 'It suits verandas, parking and stairs because it is hard and not slippery when honed.',
            factIds: [],
          },
        ],
        bullets: [{ text: 'Verandas and parking', factIds: [] }],
      },
    ],
    fillIns: ['Which cities you deliver to'],
  };

  beforeAll(async () => {
    await redisClient.flushdb();
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'blogai-' + orgId})`;
    await client`INSERT INTO social_inbox_insights (organization_id, topics, questions_found)
      VALUES (${orgId}, ${JSON.stringify([{ title: 'Delivery', example: 'Do you deliver to Pune?', asked: 7, postIdea: 'How delivery to Pune works' }])}::jsonb, 7)`;
    const day = new Date(Date.now() - 3 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await client`INSERT INTO search_console_stats (organization_id, date, kind, key, clicks, impressions, position) VALUES
      (${orgId}, ${day}, 'page', 'https://stone.test/', 4, 300, 9),
      (${orgId}, ${day}, 'query', 'kota stone price', 1, 240, 13.2)`;
    await client`INSERT INTO marketing_materials (organization_id, name, media_type, url, tags)
      VALUES (${orgId}, 'Kota stone veranda', 'image', 'https://cdn.test/veranda.jpg', '["kota"]'::jsonb),
             (${orgId}, 'Office team', 'image', 'https://cdn.test/team.jpg', '[]'::jsonb)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
    await redisClient.quit();
  });

  it('ranks ideas from Search Console, the inbox, the season and the trade', async () => {
    const out = await ai.ideas(orgId, new Date('2026-09-20T00:00:00Z'));
    expect(out.hasSearchConsole).toBe(true);
    expect(out.usage).toEqual({ used: 0, cap: 2, nextAt: null });
    expect(out.ideas[0]).toMatchObject({
      source: 'search',
      title: 'Kota stone price',
    });
    expect(out.ideas[1]).toMatchObject({
      source: 'questions',
      title: 'How delivery to Pune works',
    });
    expect(out.ideas.map((i) => i.source)).toEqual(
      expect.arrayContaining(['season', 'product', 'industry']),
    );
  });

  it('drafts only from CRM facts, never publishes by itself, and stops at 2 a week', async () => {
    generateStructured.mockResolvedValueOnce(brief);
    const got = await ai.brief(
      orgId,
      { source: 'search', title: 'Kota stone price' },
      'English',
    );
    expect(got.outline).toEqual(brief.outline);

    generateStructured.mockResolvedValue(draftOut);
    const post = await ai.draft(orgId, null, {
      idea: {
        source: 'search',
        title: 'Kota stone price',
        target: 'kota stone price',
      },
      brief,
      language: 'English',
    });
    expect(post.state).toBe('draft');
    expect(post.title).toBe('Kota stone price and where to use it');
    // The fact-backed price stays; the invented fitting price must be checked by the owner.
    expect(post.bodyHtml).toContain(
      '<p>Our Kota Blue 25 mm costs ₹45 per sq ft at the yard.</p>',
    );
    expect(post.bodyHtml).toContain(
      `${FILL_IN} check and correct — Fitting adds`,
    );
    expect(post.coverUrl).toBe('https://cdn.test/veranda.jpg');
    expect(post.ai).toMatchObject({
      source: 'search',
      target: 'kota stone price',
      facts: [{ id: 'P1', label: 'Kota Blue 25 mm' }],
      fillIns: expect.arrayContaining([
        'Add your own tip from experience',
        'Which cities you deliver to',
      ]),
    });
    expect(post.fillInsLeft).toBe(3);
    await expect(blog.publish(orgId, post.id)).rejects.toThrow(
      /Finish the 3 "Fill in" lines/,
    );

    // The owner finishes the lines: now it can go live.
    await blog.update(orgId, post.id, {
      bodyHtml: post.bodyHtml.replace(
        /\[Fill in:[^\]]*\]/g,
        'We deliver across Rajasthan and Gujarat.',
      ),
    });
    expect((await blog.publish(orgId, post.id)).state).toBe('published');

    // The written post now covers the search, so the idea is gone.
    const after = await ai.ideas(orgId);
    expect(after.ideas.map((i) => i.title)).not.toContain('Kota stone price');

    await ai.draft(orgId, null, {
      idea: { source: 'manual', title: 'Kota stone care' },
      brief,
      experience: 'We seal every outdoor job before the monsoon.',
    });
    const usage = await ai.usage(orgId);
    expect(usage).toMatchObject({ used: 2, cap: 2 });
    await expect(
      ai.draft(orgId, null, {
        idea: { source: 'manual', title: 'Third post' },
        brief,
      }),
    ).rejects.toThrow(/2 AI drafts a week/);
    await expect(
      ai.brief(orgId, { source: 'manual', title: 'Third post' }),
    ).rejects.toThrow(/2 AI drafts a week/);
    // Hand-written posts are never limited.
    expect(
      (await blog.create(orgId, null, { title: 'By hand' })).ai,
    ).toBeNull();
  });
});
