import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../../core/database/schema/index.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { SiteBlogService } from './site-blog.service.js';
import { SiteBlogEditorService } from './site-blog-editor.service.js';

// Explicit, fully migrated test DB + a Redis (db 12 is flushed! each test file has its own, so files running at once can't wipe each other's keys) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/12';
const describeDb = url ? describe : describe.skip;

const BODY = (productId: string) =>
  [
    '<h2>Which is better?</h2><p>Granite is harder and handles hot pans well, so it suits busy kitchens. Marble looks softer and needs sealing every year.</p>',
    '<h2>Care</h2><aside data-callout="tip"><p>Seal marble once a year.</p></aside>',
    `<div data-product-id="${productId}" data-product-name="Black Granite"></div>`,
    '<section data-faq=""><div data-faq-item=""><h3 data-faq-question="">Does granite stain?</h3><div data-faq-answer=""><p>Rarely, if it is sealed.</p></div></div></section>',
  ].join('');

describeDb('G10.3 blog editor (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
    set: (k: string, v: string) => redisClient.set(k, v),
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
  const editor = new SiteBlogEditorService({ db } as any, storage as any);

  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  let userId = '';
  let productId = '';
  let photoId = '';
  let postId = '';

  beforeAll(async () => {
    await redisClient.flushdb();
    for (const id of [orgId, otherOrgId]) {
      await client`INSERT INTO organizations (id, slug) VALUES (${id}, ${'ed-' + id})`;
    }
    const [u] =
      await client`INSERT INTO users (email, password_hash, name) VALUES (${`ed-${orgId}@test.local`}, 'x', 'Asha Mehta') RETURNING id`;
    userId = u.id;
    const [p] =
      await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, unit, images)
        VALUES (${orgId}, 'product', 'Black Granite', ${'bg-' + orgId.slice(0, 6)}, 120, 'unit', 'sq ft', '["https://cdn.test/granite.jpg"]'::jsonb) RETURNING id`;
    productId = p.id;
    const [m] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url) VALUES (${orgId}, 'Asha', 'image', 'https://cdn.test/asha.jpg') RETURNING id`;
    photoId = m.id;
    const [site] =
      await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${orgId}, ${'ed-' + orgId.slice(0, 8)}, 'published', now()) RETURNING id`;
    await client`INSERT INTO site_pages (site_id, organization_id, slug, title, kind, blocks, published_blocks, published_at)
      VALUES (${site.id}, ${orgId}, 'products', 'Our stones', 'custom', '[]'::jsonb, '[{"id":"p1","type":"products"}]'::jsonb, now())`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client`DELETE FROM users WHERE id = ${userId}`;
    await client.end();
    await redisClient.quit();
  });

  it('keeps versions: saves within 10 minutes make one, publishing and restoring start new ones', async () => {
    const post = await blog.create(orgId, userId, {
      title: 'Granite or marble?',
    });
    postId = post.id;
    await blog.update(
      orgId,
      postId,
      { bodyHtml: BODY(productId) },
      { userId, reason: 'autosave' },
    );
    await blog.update(
      orgId,
      postId,
      { title: 'Granite or marble for a kitchen?' },
      { userId, reason: 'autosave' },
    );
    let list = await editor.revisions(orgId, postId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      title: 'Granite or marble for a kitchen?',
      reason: 'save',
      createdBy: 'Asha Mehta',
    });
    // Saving nothing new keeps no version.
    await blog.update(orgId, postId, { tags: ['granite'] }, { userId });
    expect(await editor.revisions(orgId, postId)).toHaveLength(1);

    await blog.publish(orgId, postId, null, userId);
    list = await editor.revisions(orgId, postId);
    expect(list.map((r) => r.reason)).toEqual(['publish', 'save']);

    // A published post is never autosaved (it would change the live site).
    await expect(
      blog.update(
        orgId,
        postId,
        { title: 'x' },
        { userId, reason: 'autosave' },
      ),
    ).rejects.toThrow('not saved automatically');

    const old = await editor.revision(orgId, postId, list[1].id);
    expect(old.bodyHtml).toContain('Which is better?');
    await blog.update(
      orgId,
      postId,
      { title: 'Granite or marble? (restored)' },
      { userId, reason: 'restore' },
    );
    expect((await editor.revisions(orgId, postId))[0].reason).toBe('restore');
    // Another business can't read them.
    await expect(editor.revisions(otherOrgId, postId)).rejects.toThrow(
      'Post not found',
    );
  });

  it('shows the article with anchors, a table of contents, the FAQ, a live product card, its category and author', async () => {
    const author = await editor.createAuthor(orgId, {
      name: ' Asha  Mehta ',
      jobTitle: 'Owner, 15 years in stone',
      bio: 'Fits kitchen tops in Jaipur.',
      photoMaterialId: photoId,
    });
    expect(author).toMatchObject({
      name: 'Asha Mehta',
      photoUrl: 'https://cdn.test/asha.jpg',
    });
    await expect(
      blog.update(otherOrgId, postId, { authorId: author.id }),
    ).rejects.toThrow();
    await blog.update(orgId, postId, {
      authorId: author.id,
      category: 'Kitchen guides',
      showToc: true,
      schemaType: 'Article',
    });
    const page = await blog.publicPage(
      orgId,
      { kind: 'post', slug: 'granite-or-marble' },
      'Stone Expert',
    );
    const article = page!.blocks[0] as Record<string, any>;
    expect(article.html).toContain('<h2 id="which-is-better">');
    expect(article.toc.map((t: { id: string }) => t.id)).toEqual([
      'which-is-better',
      'care',
    ]);
    expect(article.faqs).toEqual([
      { q: 'Does granite stain?', a: 'Rarely, if it is sealed.' },
    ]);
    expect(article.html).toContain('INR 120 / sq ft');
    expect(article.html).toContain('https://cdn.test/granite.jpg');
    expect(article.author).toMatchObject({
      name: 'Asha Mehta',
      jobTitle: 'Owner, 15 years in stone',
    });
    expect(article.authorName).toBe('Asha Mehta');
    expect(article.schemaType).toBe('Article');
    expect(article.category).toEqual({
      label: 'Kitchen guides',
      path: '/blog/category/kitchen-guides',
    });

    const cat = await blog.publicPage(
      orgId,
      { kind: 'category', category: 'kitchen-guides' },
      'Stone Expert',
    );
    expect(cat!.title).toBe('Posts about Kitchen guides');

    // The product goes off sale: its card leaves the post.
    await client`UPDATE products SET is_active = false WHERE id = ${productId}`;
    const after = await blog.publicPage(
      orgId,
      { kind: 'post', slug: 'granite-or-marble' },
      'Stone Expert',
    );
    expect((after!.blocks[0] as any).html).not.toContain('data-product');
    await client`UPDATE products SET is_active = true WHERE id = ${productId}`;

    // Removing the author keeps their name on the post.
    await editor.removeAuthor(orgId, author.id);
    const view = await blog.get(orgId, postId);
    expect(view).toMatchObject({ authorId: null, authorName: 'Asha Mehta' });
  });

  it('lists what a link can point to: pages, live posts and products', async () => {
    const targets = await editor.linkTargets(orgId);
    expect(targets).toEqual(
      expect.arrayContaining([
        { kind: 'page', title: 'Our stones', path: '/products' },
        {
          kind: 'post',
          title: 'Granite or marble? (restored)',
          path: '/blog/granite-or-marble',
          keyphrase: null,
        },
        { kind: 'product', title: 'Black Granite', path: '/products' },
      ]),
    );
    expect(await editor.linkTargets(orgId, postId)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'post' })]),
    );
    expect(await editor.productChoices(orgId)).toEqual([
      { id: productId, name: 'Black Granite' },
    ]);
  });

  it('suggests links to a post from older posts, and adds one when approved (G11.2)', async () => {
    await blog.update(orgId, postId, { focusKeyphrase: 'granite kitchen top' });
    const older = await blog.create(orgId, userId, {
      title: 'Kitchen care',
      bodyHtml:
        '<h2>Granite kitchen top</h2><p>Wipe spills fast. A granite kitchen top needs sealing once a year, and it handles hot pans.</p>',
    });
    await blog.publish(orgId, older.id, null, userId);
    const suggestions = await blog.inboundSuggestions(orgId, postId);
    expect(suggestions).toEqual([
      {
        postId: older.id,
        title: 'Kitchen care',
        phrase: 'granite kitchen top',
        sentence:
          'A granite kitchen top needs sealing once a year, and it handles hot pans.',
      },
    ]);
    expect(await blog.addInboundLink(orgId, postId, older.id, userId)).toEqual({
      ok: true,
      added: true,
    });
    const after = await blog.get(orgId, older.id);
    expect(after.bodyHtml).toContain(
      'A <a href="/blog/granite-or-marble">granite kitchen top</a> needs',
    );
    // The heading stays plain; the editor reads the text again from the HTML.
    expect(after.bodyHtml).toContain('<h2>Granite kitchen top</h2>');
    expect(after.bodyJson).toBeNull();
    expect((await editor.revisions(orgId, older.id))[0].reason).toBe('link');
    // Linked now: no longer suggested, and a second add changes nothing.
    expect(await blog.inboundSuggestions(orgId, postId)).toEqual([]);
    expect(await blog.addInboundLink(orgId, postId, older.id, userId)).toEqual({
      ok: true,
      added: false,
    });
    await expect(
      blog.addInboundLink(otherOrgId, postId, older.id, userId),
    ).rejects.toThrow('Post not found');
  });
});
