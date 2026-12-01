import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { SiteBlogService } from '../sites/site-blog.service.js';
import { WebsiteApplyService } from './website-apply.service.js';
import { BlogExportService } from './blog-export.service.js';
import { BlogImportService } from './blog-import.service.js';
import { ShopifySite, WordPressSite } from './website-platforms.js';

const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const listen = (server: http.Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );

/** A WordPress blog with Rank Math: 120 posts (four pages of the API), one scheduled, one draft. */
function fakeBlog() {
  const state = {
    base: '',
    updates: [] as { id: number; body: Record<string, any> }[],
    rankMath: [] as Record<string, any>[],
  };
  const auth = `Basic ${Buffer.from('owner:abcd efgh ijkl').toString('base64')}`;
  const posts = Array.from({ length: 120 }, (_, i) => {
    const id = 1000 + i;
    const day = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000);
    return {
      id,
      status: i === 119 ? 'future' : i === 118 ? 'draft' : 'publish',
      date_gmt: day.toISOString().slice(0, 19),
      slug: `post-${i}`,
      title: { raw: `Granite care ${i}`, rendered: `Granite care ${i}` },
      content: {
        rendered: `<p>Post ${i}: granite needs sealing once a year &amp; a soft cloth. Wipe spills at once, use a pH neutral cleaner, and never use vinegar or lemon on polished stone in the kitchen.</p><div class="wp-block-gallery"><img src="https://cdn.example/x${i}.jpg" alt="slab"></div>`,
      },
      excerpt: { raw: '', rendered: `<p>Post ${i} summary &#8217;s</p>` },
      featured_media: i === 0 ? 77 : 0,
    };
  });
  // The first post: entities in the title, a category and a tag, a cover.
  posts[0].title = { raw: '', rendered: 'Marble &#8211; why it stains' };
  const handler = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    const u = new URL(req.url ?? '/', state.base);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length
      ? JSON.parse(Buffer.concat(chunks).toString())
      : {};
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (u.pathname === '/cover.jpg') {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      return void res.end(Buffer.alloc(4000, 7));
    }
    if (!u.pathname.startsWith('/wp-json')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      return void res.end(
        `<html><head><title>Stone Expert</title><meta name="description" content="Description of ${u.pathname}"><link rel="https://api.w.org/" href="${state.base}/wp-json/"></head><body></body></html>`,
      );
    }
    const path = u.pathname.replace(/^\/wp-json/, '');
    if (path === '/' || path === '')
      return json(200, {
        home: state.base,
        namespaces: ['wp/v2', 'rankmath/v1'],
      });
    if (req.headers.authorization !== auth)
      return json(401, { message: 'Wrong password' });
    if (path === '/wp/v2/users/me')
      return json(200, {
        name: 'Owner',
        capabilities: {
          edit_posts: true,
          edit_pages: true,
          upload_files: true,
        },
      });
    if (path === '/wp/v2/posts' && req.method === 'GET') {
      const offset = Number(u.searchParams.get('offset') ?? 0);
      const per = Number(u.searchParams.get('per_page') ?? 10);
      expect(u.searchParams.get('status')).toBe('publish,future,draft,pending');
      expect(u.searchParams.get('_fields')).toContain('content.rendered');
      const slice = [...posts].reverse().slice(offset, offset + per);
      return json(
        200,
        slice.map((p) => ({
          ...p,
          link: `${state.base}/${p.slug}/`,
          _embedded: {
            'wp:term': [
              p.id === 1000
                ? [
                    {
                      taxonomy: 'category',
                      name: 'Care &amp; cleaning',
                      slug: 'care',
                    },
                  ]
                : [
                    {
                      taxonomy: 'category',
                      name: 'Uncategorized',
                      slug: 'uncategorized',
                    },
                  ],
              p.id === 1000 ? [{ taxonomy: 'post_tag', name: 'Marble' }] : [],
            ],
            ...(p.featured_media
              ? {
                  'wp:featuredmedia': [
                    {
                      id: 77,
                      source_url: `${state.base}/cover.jpg`,
                      alt_text: 'Stained marble',
                    },
                  ],
                }
              : {}),
          },
        })),
      );
    }
    const one = path.match(/^\/wp\/v2\/posts\/(\d+)$/);
    if (one) {
      const p = posts.find((x) => x.id === Number(one[1]));
      if (!p) return json(404, { code: 'rest_post_invalid_id' });
      if (req.method === 'POST') {
        state.updates.push({ id: p.id, body });
        if (typeof body.status === 'string') p.status = body.status;
      }
      return json(200, {
        id: p.id,
        status: p.status,
        link: `${state.base}/${p.slug}/`,
      });
    }
    if (/^\/wp\/v2\/(tags|categories)$/.test(path)) {
      if (req.method === 'POST') return json(201, { id: 300, name: body.name });
      return json(200, [{ id: 301, name: u.searchParams.get('search') ?? '' }]);
    }
    if (path === '/rankmath/v1/updateMeta') {
      state.rankMath.push(body.meta);
      return json(200, {});
    }
    if (path === '/wp/v2/media')
      return json(403, { message: 'No uploads in this test' });
    return json(404, {});
  };
  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      res.writeHead(500).end(String(err));
    });
  });
  return { state, server };
}

describeDb(
  'G11.5 bringing in the posts already on the website (database)',
  () => {
    const client = postgres(url || '', { max: 2 });
    const db = drizzle(client, { schema });
    const orgId = randomUUID();
    const userId = randomUUID();
    const store = new Map<string, string>();
    const redis = {
      get: (k: string) => Promise.resolve(store.get(k) ?? null),
      set: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
      del: (k: string) => Promise.resolve(Number(store.delete(k))),
      setIfNotExists: (k: string, v: string) =>
        Promise.resolve(store.has(k) ? false : (store.set(k, v), true)),
      getClient: () => ({ del: () => Promise.resolve(1) }),
    };
    const storage = {
      getPublicUrl: (k: string) => `https://media.test/${k}`,
      readObject: () =>
        Promise.resolve({
          buffer: Buffer.alloc(4000, 7),
          mimeType: 'image/jpeg',
        }),
    };
    const links = { blogLink: () => Promise.resolve(null) };
    const blog = new SiteBlogService(
      { db } as any,
      links as any,
      storage as any,
      redis as any,
    );
    const apply = new WebsiteApplyService({ db } as any);
    const materials = {
      create: async (org: string, _u: string | null, dto: any) => {
        const [row] =
          await client`INSERT INTO marketing_materials (organization_id, name, media_type, url, storage_key, mime_type, file_name, is_active, tags)
          VALUES (${org}, ${dto.name}, 'image', 'covers/x.jpg', 'covers/x.jpg', ${dto.mimeType}, ${dto.fileName}, false, ${JSON.stringify(dto.tags)}::jsonb) RETURNING id`;
        return { id: row.id as string };
      },
    };
    const imports = new BlogImportService(
      redis as any,
      blog,
      apply,
      materials as any,
    );
    const exporter = new BlogExportService(blog, apply);
    const wp = fakeBlog();

    beforeAll(async () => {
      process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
      wp.state.base = await listen(wp.server);
      await client`INSERT INTO users (id, email, password_hash, name) VALUES (${userId}, ${userId + '@t.io'}, 'x', 'Owner')`;
      await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'import-' + orgId})`;
      await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${orgId}, ${'imp-' + orgId.slice(0, 8)}, 'published', now())`;
    });

    afterAll(async () => {
      delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
      wp.server.close();
      await client`DELETE FROM organizations WHERE id = ${orgId}`;
      await client`DELETE FROM users WHERE id = ${userId}`;
      await client.end();
    });

    it('reads every page of posts with their terms, cover and plain titles', async () => {
      const site = new WordPressSite(
        `${wp.state.base}/wp-json/`,
        'owner',
        'abcd efgh ijkl',
        'rankmath',
      );
      const all = await site.listArticles(300);
      expect(all).toHaveLength(120);
      expect(all[0]).toMatchObject({ externalId: '1119', scheduled: true });
      const first = all.find((a) => a.externalId === '1000')!;
      expect(first).toMatchObject({
        title: 'Marble – why it stains',
        excerpt: 'Post 0 summary ’s',
        category: 'Care & cleaning',
        tags: ['Marble'],
        cover: {
          url: `${wp.state.base}/cover.jpg`,
          alt: 'Stained marble',
          mediaId: 77,
        },
        publishedAt: '2026-01-01T00:00:00Z',
      });
      expect(first.editUrl).toContain('/wp-admin/post.php?post=1000');
      expect(all.find((a) => a.externalId === '1001')!.category).toBeNull();
      expect(await site.listArticles(30)).toHaveLength(30);
    });

    it('reads Shopify articles page by page on the shop domain, drafts as drafts', async () => {
      const seen: (string | null)[] = [];
      const shop = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const { query, variables } = JSON.parse(
            Buffer.concat(chunks).toString(),
          );
          expect(query).toContain('articles(first: $first');
          expect(variables.first).toBe(32);
          seen.push(variables.after ?? null);
          const first = !variables.after;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              data: {
                shop: { primaryDomain: { url: 'https://stone.test/' } },
                articles: {
                  pageInfo: {
                    hasNextPage: first,
                    endCursor: first ? 'c1' : null,
                  },
                  nodes: first
                    ? [
                        {
                          id: 'gid://shopify/Article/11',
                          title: 'Kota stone floors',
                          handle: 'kota-stone-floors',
                          body: '<p>Kota is hard.</p>',
                          summary: '<p>Short &amp; sweet</p>',
                          isPublished: true,
                          publishedAt: '2026-03-01T10:00:00Z',
                          tags: ['Kota'],
                          image: {
                            url: 'https://cdn.shopify.test/k.jpg',
                            altText: 'Kota floor',
                          },
                          blog: { handle: 'news' },
                          seoDescription: { value: 'Kota floors explained' },
                        },
                        {
                          id: 'gid://shopify/Article/12',
                          title: 'Hidden draft',
                          handle: 'hidden',
                          body: '',
                          summary: null,
                          isPublished: false,
                          publishedAt: null,
                          tags: [],
                          image: null,
                          blog: { handle: 'news' },
                          seoDescription: null,
                        },
                      ]
                    : [
                        {
                          id: 'gid://shopify/Article/9',
                          title: 'Older post',
                          handle: 'older',
                          body: '<p>Old.</p>',
                          summary: null,
                          isPublished: true,
                          publishedAt: '2025-01-01T10:00:00Z',
                          tags: [],
                          image: null,
                          blog: { handle: 'news' },
                          seoDescription: null,
                        },
                      ],
                },
              },
            }),
          );
        });
      });
      const before = process.env.SHOPIFY_ADMIN_BASE_URL;
      process.env.SHOPIFY_ADMIN_BASE_URL = await listen(shop);
      try {
        const list = await new ShopifySite(
          'stone-expert.myshopify.com',
          'shpat_test',
        ).listArticles(300);
        expect(seen).toEqual([null, 'c1']);
        expect(list.map((a) => a.externalId)).toEqual([
          'gid://shopify/Article/11',
          'gid://shopify/Article/12',
          'gid://shopify/Article/9',
        ]);
        expect(list[1]).toMatchObject({ draft: true, link: null });
        expect(list[0].draft).toBe(false);
        expect(list[0]).toMatchObject({
          title: 'Kota stone floors',
          excerpt: 'Short & sweet',
          slug: 'kota-stone-floors',
          link: 'https://stone.test/blogs/news/kota-stone-floors',
          editUrl:
            'https://admin.shopify.com/store/stone-expert/content/articles/11',
          cover: {
            url: 'https://cdn.shopify.test/k.jpg',
            alt: 'Kota floor',
            mediaId: null,
          },
          seoDescription: 'Kota floors explained',
          tags: ['Kota'],
        });
      } finally {
        shop.close();
        if (before === undefined) delete process.env.SHOPIFY_ADMIN_BASE_URL;
        else process.env.SHOPIFY_ADMIN_BASE_URL = before;
      }
    });

    it('needs a connected website', async () => {
      await expect(imports.start(orgId, userId)).rejects.toThrow(
        'Connect your website first',
      );
      await apply.connect(orgId, userId, {
        platform: 'wordpress',
        siteUrl: wp.state.base,
        username: 'owner',
        password: 'abcd efgh ijkl',
      });
      expect(await apply.test(orgId)).toMatchObject({
        ok: true,
        canUpload: true,
      });
    });

    it('brings in every post, live and linked to its copy, once', async () => {
      const state = await imports.start(orgId, userId);
      expect(state.state).toBe('running');
      // A second start while running does not start another run.
      expect((await imports.start(orgId, userId)).startedAt).toBe(
        state.startedAt,
      );
      for (
        let i = 0;
        i < 300 && (await imports.status(orgId))?.state === 'running';
        i++
      )
        await new Promise((r) => setTimeout(r, 100));
      const done = await imports.status(orgId);
      expect(done).toMatchObject({
        state: 'done',
        found: 120,
        imported: 120,
        skipped: 0,
        failed: 0,
        coversMissing: 0,
      });

      const rows =
        await client`SELECT id, slug, title, status, published_at, category, tags, excerpt, cover_material_id, seo, shared, body_html FROM site_posts WHERE organization_id = ${orgId}`;
      expect(rows).toHaveLength(120);
      const first = rows.find((r) => r.slug === 'post-0')!;
      expect(first).toMatchObject({
        title: 'Marble – why it stains',
        status: 'published',
        category: 'Care & cleaning',
        tags: ['Marble'],
      });
      expect(first.cover_material_id).toBeTruthy();
      // The test site is http, so no canonical is set (one is set for https sites).
      expect(first.seo).toMatchObject({
        description: 'Description of /post-0/',
      });
      expect(first.seo.canonical).toBeUndefined();
      expect(first.shared[0]).toMatchObject({
        kind: 'wordpress',
        externalId: '1000',
        published: true,
        link: `${wp.state.base}/post-0/`,
        imported: true,
        media: {
          [`cover:${first.cover_material_id}`]: {
            id: 77,
            url: `${wp.state.base}/cover.jpg`,
          },
        },
      });
      expect(first.body_html).toContain('granite needs sealing');
      expect(new Date(first.published_at).toISOString()).toBe(
        '2026-01-01T00:00:00.000Z',
      );
      // The scheduled one goes live here at the same time as there.
      const scheduled = rows.find((r) => r.slug === 'post-119')!;
      expect(scheduled.shared[0].published).toBe(false);
      // A draft there is a draft here, linked to that same post.
      const draft = rows.find((r) => r.slug === 'post-118')!;
      expect(draft.status).toBe('draft');
      expect(draft.published_at).toBeNull();
      expect(draft.shared[0]).toMatchObject({
        externalId: '1118',
        published: false,
        link: null,
        imported: true,
      });

      // Run again: nothing new.
      await imports.run(
        orgId,
        userId,
        { ...done!, state: 'running', imported: 0, skipped: 0 },
        'rankmath',
      );
      expect(await imports.status(orgId)).toMatchObject({
        imported: 0,
        skipped: 120,
      });
      const count =
        await client`SELECT count(*)::int AS n FROM site_posts WHERE organization_id = ${orgId}`;
      expect(count[0].n).toBe(120);
    }, 60_000);

    it('updates the same post there, keeping its text until the text changes here', async () => {
      const [row] =
        await client`SELECT id FROM site_posts WHERE organization_id = ${orgId} AND slug = 'post-0'`;
      await blog.update(orgId, row.id, {
        title: 'Marble – why it stains (and how to stop it)',
      });
      await exporter.send(orgId, row.id);
      const first = wp.state.updates.at(-1)!;
      expect(first.id).toBe(1000);
      expect(first.body.title).toBe(
        'Marble – why it stains (and how to stop it)',
      );
      expect(first.body).not.toHaveProperty('content');
      // The cover is the WordPress image already there: not uploaded again.
      expect(first.body.featured_media).toBe(77);
      // The site's own description is what goes back (never the summary).
      expect(wp.state.rankMath.at(-1)!.rank_math_description).toBe(
        'Description of /post-0/',
      );

      await blog.update(orgId, row.id, {
        bodyHtml:
          '<p>New text written in Leadhood about marble stains and sealing: wipe spills at once, seal the top every year, and test any cleaner on a hidden corner first before using it.</p>',
      });
      await exporter.send(orgId, row.id);
      expect(wp.state.updates.at(-1)!.body.content).toContain(
        'New text written in Leadhood',
      );
      const [after] =
        await client`SELECT shared FROM site_posts WHERE id = ${row.id}`;
      expect(after.shared[0]).toMatchObject({ imported: true });
      expect(after.shared[0].importedText).toBeUndefined();
    });

    it('publishes a draft brought in from WordPress as that same post there', async () => {
      const [row] =
        await client`SELECT id FROM site_posts WHERE organization_id = ${orgId} AND slug = 'post-118'`;
      const before = wp.state.updates.length;
      const out = await exporter.send(orgId, row.id, { mode: 'publish' });
      const sent = wp.state.updates.slice(before);
      // The same WordPress post (no new one), now published there.
      expect(sent.every((u) => u.id === 1118)).toBe(true);
      expect(sent.some((u) => u.body.status === 'publish')).toBe(true);
      expect(out.published).toBe(true);
      const [after] =
        await client`SELECT shared FROM site_posts WHERE id = ${row.id}`;
      expect(after.shared).toHaveLength(1);
      expect(after.shared[0]).toMatchObject({
        externalId: '1118',
        published: true,
        imported: true,
      });
    });

    it('sends readers of a post live on the website there, and leaves it out of the sitemap', async () => {
      const [row] =
        await client`SELECT id, slug, shared FROM site_posts WHERE organization_id = ${orgId} AND slug = 'post-117'`;
      const link = 'https://stone.test/post-117/';
      await client`UPDATE site_posts SET shared = ${JSON.stringify([{ ...row.shared[0], link, published: true }])}::jsonb WHERE id = ${row.id}`;
      expect(await blog.postRedirect(orgId, 'post-117')).toBe(link);
      expect(await blog.postRedirect(orgId, 'post-116')).toBeNull(); // http copy
      expect((await blog.sitemap(orgId)).map((e) => e.path)).not.toContain(
        '/blog/post-117',
      );
      expect(
        (await blog.feed(orgId)).find((i) => i.title === 'Granite care 117')
          ?.path,
      ).toBe(link);
      // Switched off: the page is shown here again.
      await client`UPDATE organizations SET settings = ${JSON.stringify({ blogPublishing: { redirectToWebsite: false } })}::jsonb WHERE id = ${orgId}`;
      expect(await blog.postRedirect(orgId, 'post-117')).toBeNull();
      expect((await blog.sitemap(orgId)).map((e) => e.path)).toContain(
        '/blog/post-117',
      );
    });
  },
);
