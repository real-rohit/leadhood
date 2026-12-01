import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import * as schema from '../../core/database/schema/index.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { SiteBlogService, sitePublicCacheKey } from './site-blog.service.js';
import { SitesService } from './sites.service.js';
import { BlogExportService } from '../website-check/blog-export.service.js';

// Explicit, fully migrated test DB + a Redis (db 13 is flushed! each test file has its own, so files running at once can't wipe each other's keys) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/13';
const describeDb = url ? describe : describe.skip;

const BODY =
  '<h2>Which is better?</h2><p>Granite is harder and handles hot pans well, so it suits busy kitchens. Marble looks softer and needs sealing every year.</p><p onclick="x()">Ask us for samples.</p><script>alert(1)</script>';

describeDb('Blog on a Leadhood site (database + redis)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, {
    lazyConnect: false,
    maxRetriesPerRequest: 1,
  });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
    set: (k: string, v: string, ttl?: number) =>
      ttl ? redisClient.set(k, v, 'EX', ttl) : redisClient.set(k, v),
    setIfNotExists: async (k: string, v: string, ttl: number) =>
      (await redisClient.set(k, v, 'EX', ttl, 'NX')) === 'OK',
  };
  const storage = {
    getPublicUrl: (key: string) => `https://cdn.test/${key}`,
    readObject: (key: string) =>
      Promise.resolve({
        buffer: Buffer.from(`bytes:${key}`),
        mimeType: 'image/jpeg',
      }),
  };
  const config = {
    get: (k: string) =>
      k === 'API_PUBLIC_URL'
        ? 'https://api.test'
        : 'test-secret-for-previews-1234567890',
  };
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
  const sites = new SitesService(
    { db } as any,
    redis as any,
    storage as any,
    config as any,
    { create: jest.fn() } as any,
    links,
    blog,
  );

  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const subdomain = `blog-${orgId.slice(0, 8)}`;
  let photoId = '';
  let postId = '';

  beforeAll(async () => {
    await redisClient.flushdb();
    for (const id of [orgId, otherOrgId]) {
      await client`INSERT INTO organizations (id, slug) VALUES (${id}, ${'blog-' + id})`;
    }
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Expert')`;
    await client`UPDATE organizations SET settings = '{"social":{"whatsappNumber":"98765 43210"}}'::jsonb WHERE id = ${orgId}`;
    const [photo] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url) VALUES (${orgId}, 'Kitchen top', 'image', 'https://cdn.test/kitchen.jpg') RETURNING id`;
    photoId = photo.id;
    const [site] =
      await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${orgId}, ${subdomain}, 'published', now()) RETURNING id`;
    await client`INSERT INTO site_pages (site_id, organization_id, slug, title, kind, blocks, published_blocks, published_at)
      VALUES (${site.id}, ${orgId}, '', 'Home', 'home', '[]'::jsonb, '[{"id":"h1","type":"hero","heading":"Stone Expert"}]'::jsonb, now())`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client.end();
    await redisClient.quit();
  });

  it('writes a draft: clean text, an address from the title, a photo from the library only', async () => {
    const post = await blog.create(orgId, null, {
      title: 'Granite vs Marble for a Kitchen Top',
    });
    expect(post).toMatchObject({
      slug: 'granite-vs-marble-for-a-kitchen-top',
      state: 'draft',
      words: 0,
    });
    postId = post.id;
    // Same title again: the next free address.
    expect(
      (
        await blog.create(orgId, null, {
          title: 'Granite vs Marble for a kitchen top',
        })
      ).slug,
    ).toBe('granite-vs-marble-for-a-kitchen-top-2');

    const saved = await blog.update(orgId, postId, {
      bodyHtml: BODY,
      tags: ['Kitchen tops', 'Granite'],
      coverMaterialId: photoId,
      seoDescription:
        'Granite or marble for your kitchen top? What lasts, what it costs to keep, and how to choose.',
    });
    expect(saved.bodyHtml).not.toMatch(/script|onclick/);
    expect(saved).toMatchObject({
      words: 28,
      coverUrl: 'https://cdn.test/kitchen.jpg',
      tags: ['Kitchen tops', 'Granite'],
    });
    await expect(
      blog.update(orgId, postId, {
        slug: 'granite-vs-marble-for-a-kitchen-top-2',
      }),
    ).rejects.toThrow(/already uses/);
    const [otherPhoto] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url) VALUES (${otherOrgId}, 'X', 'image', 'https://cdn.test/x.jpg') RETURNING id`;
    await expect(
      blog.update(orgId, postId, { coverMaterialId: otherPhoto.id }),
    ).rejects.toThrow(/library/);
    await expect(blog.get(otherOrgId, postId)).rejects.toThrow(/not found/);
  });

  it('publishes with its own tracked WhatsApp button; the site shows it in the menu, blog, post and sitemap', async () => {
    await redisClient.set(
      sitePublicCacheKey(subdomain),
      JSON.stringify({ stale: true }),
    );
    const empty = await blog.create(orgId, null, { title: 'Empty' });
    await expect(blog.publish(orgId, empty.id)).rejects.toThrow(
      /Write the post first/,
    );
    await blog.remove(orgId, empty.id);

    const live = await blog.publish(orgId, postId);
    expect(live.state).toBe('published');
    expect(live.excerpt).toMatch(/^Which is better\? Granite is harder/);
    // Publishing cleared the cached site, so the menu has the blog straight away.
    expect(await redisClient.get(sitePublicCacheKey(subdomain))).toBeNull();
    const [link] =
      await client`SELECT l.kind, l.channel, l.message, l.code FROM site_posts p JOIN marketing_links l ON l.id = p.link_id WHERE p.id = ${postId}`;
    expect(link).toMatchObject({
      kind: 'blog',
      channel: 'blog',
      message:
        'Hi Stone Expert, I read your article "Granite vs Marble for a Kitchen Top" and would like to know more',
    });

    const home = await sites.publicPage(subdomain, '/');
    expect(home.nav).toContainEqual({ title: 'Blog', path: '/blog' });

    const list = await sites.publicPage(subdomain, '/blog');
    expect(list.page.blocks[0]).toMatchObject({
      type: 'blog_list',
      heading: 'Blog',
    });
    expect(
      (list.page.blocks[0].posts as { path: string }[]).map((p) => p.path),
    ).toEqual(['/blog/granite-vs-marble-for-a-kitchen-top']);

    const article = await sites.publicPage(
      subdomain,
      '/blog/granite-vs-marble-for-a-kitchen-top',
    );
    expect(article.page).toMatchObject({
      title: 'Granite vs Marble for a Kitchen Top',
      seo: {
        title: 'Granite vs Marble for a Kitchen Top | Stone Expert',
        description:
          'Granite or marble for your kitchen top? What lasts, what it costs to keep, and how to choose.',
        ogImage: 'https://cdn.test/kitchen.jpg',
      },
    });
    expect(article.page.blocks[0]).toMatchObject({
      type: 'article',
      authorName: 'Stone Expert',
      whatsappUrl: `https://api.test/api/r/${link.code}`,
      readingMinutes: 1,
      tags: [
        { label: 'Kitchen tops', path: '/blog/tag/kitchen-tops' },
        { label: 'Granite', path: '/blog/tag/granite' },
      ],
    });

    const tag = await sites.publicPage(subdomain, '/blog/tag/kitchen-tops');
    expect(tag.page.blocks[0]).toMatchObject({
      heading: 'Posts about Kitchen tops',
    });
    await expect(
      sites.publicPage(subdomain, '/blog/tag/nothing'),
    ).rejects.toThrow(/not found/i);
    await expect(
      sites.publicPage(subdomain, '/blog/no-such-post'),
    ).rejects.toThrow(/not found/i);

    expect((await sites.publicSitemap(subdomain)).map((e) => e.path)).toEqual([
      '/',
      '/blog',
      '/blog/granite-vs-marble-for-a-kitchen-top',
    ]);
  });

  it('counts visits to the blog and its live posts, not to made-up posts (G12.3)', async () => {
    const [row] =
      await client`SELECT slug FROM site_posts WHERE id = ${postId}`;
    expect(
      await sites.recordEvent(
        subdomain,
        `/blog/${row.slug}`,
        'view',
        '9.9.9.1',
        {
          ref: 'https://gemini.google.com/app',
        },
      ),
    ).toEqual({ ok: true });
    expect(
      await sites.recordEvent(subdomain, '/blog', 'view', '9.9.9.1'),
    ).toEqual({ ok: true });
    expect(
      await sites.recordEvent(
        subdomain,
        '/blog/no-such-post',
        'view',
        '9.9.9.1',
      ),
    ).toEqual({ ok: false });
    await sites.flushStats();
    const stats = await sites.stats(orgId, 7);
    expect(stats.topPages).toEqual(
      expect.arrayContaining([{ path: `/blog/${row.slug}`, views: 1 }]),
    );
    expect(stats.ai?.engines).toEqual([
      { engine: 'gemini', visits: 1, contacts: 0 },
    ]);
  });

  it('a scheduled post waits for its time; unpublishing takes it off the site', async () => {
    const later = await blog.create(orgId, null, {
      title: 'Monsoon care for sandstone',
      bodyHtml: BODY,
    });
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    expect((await blog.publish(orgId, later.id, tomorrow)).state).toBe(
      'scheduled',
    );
    await expect(
      sites.publicPage(subdomain, '/blog/monsoon-care-for-sandstone'),
    ).rejects.toThrow(/not found/i);
    expect(
      (await sites.publicSitemap(subdomain)).map((e) => e.path),
    ).not.toContain('/blog/monsoon-care-for-sandstone');

    await blog.unpublish(orgId, postId);
    await expect(sites.publicPage(subdomain, '/blog')).rejects.toThrow(
      /not found/i,
    );
    expect((await sites.publicPage(subdomain, '/')).nav).not.toContainEqual({
      title: 'Blog',
      path: '/blog',
    });
  });

  it('shows each post its views, WhatsApp clicks and enquiries', async () => {
    await blog.publish(orgId, postId);
    const [post] =
      await client`SELECT slug, link_id FROM site_posts WHERE id = ${postId}`;
    await client`INSERT INTO site_daily_stats (site_id, organization_id, day, path, kind, count)
      SELECT id, ${orgId}, current_date, ${'/blog/' + post.slug}, 'view', 12 FROM sites WHERE organization_id = ${orgId}
      ON CONFLICT (site_id, day, path, kind) DO UPDATE SET count = 12`;
    await client`UPDATE marketing_links SET clicks = 3 WHERE id = ${post.link_id}`;
    const [lead] =
      await client`INSERT INTO leads (organization_id, name) VALUES (${orgId}, 'Reader') RETURNING id`;
    await client`INSERT INTO marketing_attributions (organization_id, lead_id, link_id, code, channel, lead_state)
      SELECT ${orgId}, ${lead.id}, id, code, 'blog', 'new_lead' FROM marketing_links WHERE id = ${post.link_id}`;
    const row = (await blog.list(orgId)).find((p) => p.id === postId)!;
    expect(row).toMatchObject({
      views: 12,
      whatsappClicks: 3,
      enquiries: 1,
      state: 'published',
    });
    expect(await blog.list(otherOrgId)).toEqual([]);
  });

  it('sends a post as a draft to the business website with its tracked WhatsApp button (G9.7)', async () => {
    const apply = {
      connection: jest.fn(() => Promise.resolve({ platform: 'wordpress' })),
      sendDraftArticle: jest.fn(
        (_org: string, a: { existingId?: string | null }) =>
          Promise.resolve({
            platform: 'wordpress',
            siteUrl: 'https://stone.test',
            id: '99',
            editUrl: 'https://stone.test/wp-admin/post.php?post=99&action=edit',
            updated: Boolean(a.existingId),
            published: Boolean(a.existingId),
            link: 'https://stone.test/?p=99',
            seoSent: ['title'],
            media: {
              [`photo:${stored.id}`]: {
                id: 101,
                url: 'https://stone.test/up/sealed.jpg',
              },
            },
          }),
      ),
      articleStatus: jest.fn(() =>
        Promise.resolve({
          published: true,
          link: 'https://stone.test/granite',
        }),
      ),
    };
    const exporter = new BlogExportService(blog, apply as any);
    const [stored] =
      await client`INSERT INTO marketing_materials (organization_id, name, description, media_type, url, storage_key, file_name, mime_type)
        VALUES (${orgId}, 'Sealed floor', 'A sealed Kota floor', 'image', 'https://cdn.test/sealed.jpg', 'org/sealed.jpg', 'sealed.jpg', 'image/jpeg') RETURNING id`;
    const draft = await blog.create(orgId, null, {
      title: 'Sealing marble floors',
      seoTitle: '%title% %sep% %site%',
      category: 'Floors',
      bodyHtml: `${BODY}<p data-wa-button=""><a href="#whatsapp">Ask us</a></p><figure data-size="wide"><img src="https://cdn.test/sealed.jpg" alt="Sealed floor in a villa" data-material-id="${stored.id}"><figcaption>After sealing</figcaption></figure><img src="http://elsewhere.test/x.jpg">`,
      tags: ['Marble'],
      coverMaterialId: photoId,
      coverAlt: 'Granite kitchen top',
    });
    // The insecure photo is reported, not dropped silently.
    expect(draft.warnings[0]).toMatch(/1 photo was removed/);
    expect(draft.coverAlt).toBe('Granite kitchen top');
    const withGap = await blog.create(orgId, null, {
      title: 'Prices',
      bodyHtml: `${BODY}<p>[Fill in: your price]</p>`,
    });
    await expect(exporter.send(orgId, withGap.id)).rejects.toThrow(/Fill in/);

    const out = await exporter.send(orgId, draft.id);
    expect(out).toMatchObject({ platform: 'wordpress', id: '99' });
    const [row] =
      await client`SELECT p.shared, p.status, l.code FROM site_posts p JOIN marketing_links l ON l.id = p.link_id WHERE p.id = ${draft.id}`;
    // Sending doesn't publish it on the Leadhood site.
    expect(row.status).toBe('draft');
    expect(apply.sendDraftArticle).toHaveBeenCalledWith(orgId, {
      title: 'Sealing marble floors',
      html: expect.stringContaining(
        `<a href="https://api.test/api/r/${row.code}" target="_blank" rel="noopener">Questions? Chat with us on WhatsApp</a>`,
      ),
      slug: 'sealing-marble-floors',
      category: 'Floors',
      siteName: 'Stone Expert',
      seo: expect.objectContaining({ title: '%title% %sep% %site%' }),
      existingId: null,
      knownMedia: {},
      excerpt: null,
      author: 'Stone Expert',
      tags: ['Marble'],
      imageUrl: 'https://cdn.test/kitchen.jpg',
      imageAlt: 'Granite kitchen top',
      // The cover has no stored file (an outside photo), so only the library photo is uploaded.
      media: [
        {
          key: `photo:${stored.id}`,
          src: 'https://cdn.test/sealed.jpg',
          bytes: Buffer.from('bytes:org/sealed.jpg'),
          mimeType: 'image/jpeg',
          fileName: 'sealed.jpg',
          alt: 'Sealed floor in a villa',
          title: 'Sealed floor',
          caption: 'After sealing',
          description: 'A sealed Kota floor',
          featured: false,
        },
      ],
    });
    // G10.6: the WhatsApp buttons in the text point at the tracked link too.
    const sentHtml = (apply.sendDraftArticle.mock.calls[0] as any)[1]
      .html as string;
    expect(sentHtml).toContain(
      `<p data-wa-button><a href="https://api.test/api/r/${row.code}" target="_blank" rel="noopener noreferrer">Ask us</a></p>`,
    );
    expect(row.shared).toEqual([
      {
        kind: 'wordpress',
        externalId: '99',
        editUrl: 'https://stone.test/wp-admin/post.php?post=99&action=edit',
        at: expect.any(String),
        published: false,
        link: 'https://stone.test/?p=99',
        checkedAt: expect.any(String),
        seoSent: ['title'],
        media: {
          [`photo:${stored.id}`]: {
            id: 101,
            url: 'https://stone.test/up/sealed.jpg',
          },
        },
      },
    ]);

    // G10.6: sending again updates the same article and keeps its uploaded photos.
    await exporter.send(orgId, draft.id);
    expect((apply.sendDraftArticle.mock.calls[1] as any)[1]).toMatchObject({
      existingId: '99',
      knownMedia: {
        [`photo:${stored.id}`]: {
          id: 101,
          url: 'https://stone.test/up/sealed.jpg',
        },
      },
    });
    const status = await exporter.status(orgId, draft.id);
    expect(status).toMatchObject({
      externalId: '99',
      published: true,
      missing: false,
      link: 'https://stone.test/granite',
    });
    const [after] =
      await client`SELECT shared FROM site_posts WHERE id = ${draft.id}`;
    expect(after.shared).toHaveLength(1);
  });

  it('keeps the post SEO settings and gives Google and social apps the right ones (G10.2)', async () => {
    const post = await blog.create(orgId, null, {
      title: 'Kota care',
      bodyHtml: BODY,
    });
    await expect(
      blog.update(orgId, post.id, { canonical: 'http://insecure.test/x' }),
    ).rejects.toThrow(/https/);
    const saved = await blog.update(orgId, post.id, {
      seoTitle: '%title% for verandas %sep% %site%',
      focusKeyphrase: '  kota   stone ',
      relatedKeyphrases: [
        'sealing',
        'sealing',
        ' veranda floor ',
        '',
        'a',
        'b',
        'c',
      ],
      ogTitle: 'Kota care, the easy way',
      ogDescription: 'Seal it once a year.',
      ogImageMaterialId: photoId,
      canonical: 'https://stone.test/blog/kota-care',
      noindex: true,
      nofollow: false,
      cornerstone: true,
    });
    expect(saved).toMatchObject({
      focusKeyphrase: 'kota stone',
      relatedKeyphrases: ['sealing', 'veranda floor', 'a', 'b'],
      ogTitle: 'Kota care, the easy way',
      canonical: 'https://stone.test/blog/kota-care',
      noindex: true,
      nofollow: false,
      cornerstone: true,
    });
    await blog.update(orgId, post.id, { noindex: false });
    await blog.publish(orgId, post.id);
    const page = await sites.publicPage(subdomain, '/blog/kota-care');
    expect(page.page.seo).toEqual({
      title: 'Kota care for verandas | Stone Expert',
      description: expect.stringMatching(/^Which is better\?/),
      ogImage: 'https://cdn.test/kitchen.jpg',
      ogTitle: 'Kota care, the easy way',
      ogDescription: 'Seal it once a year.',
      canonical: 'https://stone.test/blog/kota-care',
    });
    // Clearing a field removes it.
    const cleared = await blog.update(orgId, post.id, {
      focusKeyphrase: '',
      canonical: null,
      cornerstone: false,
    });
    expect(cleared).toMatchObject({
      focusKeyphrase: null,
      canonical: null,
      cornerstone: false,
    });
  });

  it('previews a draft with unsaved changes, and shares it for 7 days with a link that can be stopped (G10.5)', async () => {
    const draft = await blog.create(orgId, null, {
      title: 'Monsoon care',
      bodyHtml: BODY,
    });
    const view = await sites.previewBlogPost(orgId, draft.id, {
      title: 'Monsoon care for Kota stone',
      bodyHtml: '<p>Seal it before June.</p><script>x()</script>',
      slug: 'not-used',
    });
    expect(view).toMatchObject({
      preview: true,
      path: '/blog/monsoon-care',
      site: { name: 'Stone Expert', subdomain },
      page: {
        title: 'Monsoon care for Kota stone',
        seo: { noindex: true, nofollow: true },
      },
    });
    expect(view.nav).toContainEqual({ title: 'Blog', path: '/blog' });
    expect(view.page.blocks[0]).toMatchObject({
      type: 'article',
      html: '<p>Seal it before June.</p>',
    });
    // Nothing was saved, and the draft is still not on the site.
    expect((await blog.get(orgId, draft.id)).title).toBe('Monsoon care');
    await expect(
      sites.publicPage(subdomain, '/blog/monsoon-care'),
    ).rejects.toThrow(/not found/i);

    const { token, expiresAt } = await blog.sharePreview(orgId, draft.id);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(
      6.9 * 86_400_000,
    );
    expect((await sites.sharedBlogPreview(token)).page.title).toBe(
      'Monsoon care',
    );
    await expect(
      sites.sharedBlogPreview(`${draft.id}.wrong-key-wrong-key-xx`),
    ).rejects.toThrow(/expired or was stopped/);
    await expect(sites.sharedBlogPreview('junk')).rejects.toThrow(
      /expired or was stopped/,
    );
    await client`UPDATE site_posts SET preview_until = now() - interval '1 minute' WHERE id = ${draft.id}`;
    await expect(sites.sharedBlogPreview(token)).rejects.toThrow(/expired/);
    const again = await blog.sharePreview(orgId, draft.id);
    expect(again.token).not.toBe(token);
    await blog.stopSharingPreview(orgId, draft.id);
    await expect(sites.sharedBlogPreview(again.token)).rejects.toThrow(
      /stopped/,
    );
    await expect(sites.previewBlogPost(otherOrgId, draft.id)).rejects.toThrow();
  });
});
