import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebflowSite, mapWebflowFields } from './webflow-site.js';
import { WebsiteApplyService } from './website-apply.service.js';

const TOKEN = 'wf-site-token';
const SITE = '6650aaaaaaaaaaaaaaaaaaaa';
const BLOG = '6650bbbbbbbbbbbbbbbbbbbb';
const TEAM = '6650cccccccccccccccccccc';

const blogFields = [
  { slug: 'name', type: 'PlainText', isRequired: true, displayName: 'Name' },
  { slug: 'slug', type: 'PlainText', isRequired: true, displayName: 'Slug' },
  { slug: 'post-body', type: 'RichText', displayName: 'Post Body' },
  { slug: 'post-summary', type: 'PlainText', displayName: 'Post Summary' },
  { slug: 'main-image', type: 'Image', displayName: 'Main Image' },
  { slug: 'thumbnail-image', type: 'Image', displayName: 'Thumbnail' },
  {
    slug: 'meta-description',
    type: 'PlainText',
    displayName: 'Meta description',
  },
  { slug: 'featured', type: 'Switch', displayName: 'Featured' },
];

function fakeWebflow() {
  const state = {
    staged: new Map<string, any>(),
    live: new Map<string, any>(),
    calls: [] as string[],
  };
  let n = 0;
  const id = () => `6651${String(++n).padStart(20, '0')}`;
  for (let i = 0; i < 3; i++) {
    const item = {
      id: id(),
      isDraft: false,
      lastPublished: '2026-05-01T00:00:00.000Z',
      fieldData: {
        name: `Old ${i}`,
        slug: `old-${i}`,
        'post-body': `<p>Old body ${i}</p>`,
        'post-summary': i === 0 ? 'Old summary' : undefined,
        'main-image':
          i === 0
            ? { url: 'https://cdn.webflow.test/a.jpg', alt: 'Slab' }
            : undefined,
        'meta-description': i === 0 ? 'Old meta' : undefined,
      },
    };
    state.staged.set(item.id, item);
    state.live.set(item.id, structuredClone(item));
  }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length
        ? JSON.parse(Buffer.concat(chunks).toString())
        : null;
      const u = new URL(req.url ?? '/', 'http://x');
      const p = u.pathname.replace(/^\/v2/, '');
      state.calls.push(`${req.method} ${p}`);
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      if (req.headers.authorization !== `Bearer ${TOKEN}`)
        return json(401, { message: 'Unauthorized' });
      if (p === '/sites')
        return json(200, {
          sites: [
            {
              id: SITE,
              displayName: 'Stone Expert',
              shortName: 'stone-expert',
              customDomains: [{ url: 'www.stone.test' }],
            },
          ],
        });
      if (p === `/sites/${SITE}/collections`)
        return json(200, {
          collections: [
            { id: BLOG, displayName: 'Blog Posts', slug: 'post' },
            { id: TEAM, displayName: 'Team', slug: 'team' },
          ],
        });
      if (p === `/collections/${BLOG}`)
        return json(200, {
          id: BLOG,
          displayName: 'Blog Posts',
          slug: 'post',
          fields: blogFields,
        });
      if (p === `/collections/${TEAM}`)
        return json(200, {
          id: TEAM,
          displayName: 'Team',
          slug: 'team',
          fields: [
            { slug: 'name', type: 'PlainText', isRequired: true },
            { slug: 'bio', type: 'RichText' },
            {
              slug: 'role',
              type: 'Option',
              isRequired: true,
              displayName: 'Role',
            },
          ],
        });
      const base = `/collections/${BLOG}/items`;
      if (p === base && req.method === 'POST') {
        const item = {
          id: id(),
          isDraft: body.isDraft,
          fieldData: body.fieldData,
        };
        state.staged.set(item.id, item);
        return json(202, item);
      }
      if (p === `${base}/publish` && req.method === 'POST') {
        for (const itemId of body.itemIds)
          state.live.set(
            itemId,
            structuredClone({ ...state.staged.get(itemId), isDraft: false }),
          );
        return json(202, { publishedItemIds: body.itemIds });
      }
      // The staged list: every item (drafts and the staged copies of live ones).
      if (p === base && req.method === 'GET') {
        const offset = Number(u.searchParams.get('offset') ?? 0);
        const all = [...state.staged.values()];
        return json(200, {
          items: all.slice(offset, offset + 2),
          pagination: { total: all.length, offset, limit: 2 },
        });
      }
      if (p === `${base}/live` && req.method === 'GET') {
        const offset = Number(u.searchParams.get('offset') ?? 0);
        const all = [...state.live.values()];
        return json(200, {
          items: all.slice(offset, offset + 2),
          pagination: { total: all.length, offset, limit: 2 },
        });
      }
      const live = p.match(new RegExp(`^${base}/([0-9a-f]{24})/live$`));
      if (live) {
        const itemId = live[1];
        if (req.method === 'GET')
          return state.live.has(itemId)
            ? json(200, state.live.get(itemId))
            : json(404, { message: 'Not Found' });
        if (req.method === 'DELETE') {
          state.live.delete(itemId);
          state.staged.get(itemId).isDraft = true;
          return json(204, {});
        }
        if (req.method === 'PATCH') {
          const item = state.staged.get(itemId);
          Object.assign(item.fieldData, body.fieldData);
          state.live.set(itemId, structuredClone(item));
          return json(200, item);
        }
      }
      const one = p.match(new RegExp(`^${base}/([0-9a-f]{24})$`));
      if (one) {
        const item = state.staged.get(one[1]);
        if (!item) return json(404, { message: 'Not Found' });
        if (req.method === 'PATCH')
          Object.assign(item.fieldData, body.fieldData);
        return json(200, item);
      }
      json(404, { message: `No route ${req.method} ${p}` });
    });
  });
  return { state, server };
}

describe('G11.5 publishing to a Webflow CMS blog', () => {
  const wf = fakeWebflow();
  const env = { ...process.env };
  let site: WebflowSite;

  beforeAll(async () => {
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    await new Promise<void>((r) => wf.server.listen(0, '127.0.0.1', r));
    process.env.WEBFLOW_API_BASE_URL = `http://127.0.0.1:${(wf.server.address() as AddressInfo).port}`;
    site = new WebflowSite(TOKEN, {
      siteId: SITE,
      collectionId: BLOG,
      collectionSlug: 'post',
      siteUrl: 'https://www.stone.test',
      fields: mapWebflowFields(blogFields).map!,
    });
  });

  afterAll(() => {
    wf.server.close();
    process.env = env;
  });

  it("maps the blog template's fields and spots ones Leadhood can't fill", () => {
    expect(mapWebflowFields(blogFields)).toEqual({
      map: {
        body: 'post-body',
        summary: 'post-summary',
        metaDescription: 'meta-description',
        image: 'main-image',
      },
      unfilled: [],
    });
    expect(
      mapWebflowFields([{ slug: 'name', type: 'PlainText' }]).map,
    ).toBeNull();
    expect(
      mapWebflowFields([
        { slug: 'content', type: 'RichText' },
        {
          slug: 'author',
          type: 'Reference',
          isRequired: true,
          displayName: 'Author',
        },
      ]),
    ).toEqual({ map: { body: 'content' }, unfilled: ['Author'] });
  });

  it('lists the collections to pick from, and connects only to a usable one', async () => {
    const apply = new WebsiteApplyService({ db: {} } as any);
    const { sites } = await apply.webflowCollections(TOKEN);
    expect(sites[0]).toMatchObject({ id: SITE, url: 'https://www.stone.test' });
    expect(sites[0].collections.map((c) => [c.displayName, c.usable])).toEqual([
      ['Blog Posts', true],
      ['Team', false],
    ]);
    await expect(
      (apply as any).verifyWebflow({
        platform: 'webflow',
        token: TOKEN,
        collectionId: TEAM,
      }),
    ).rejects.toThrow("can't fill (Role)");
    const row = await (apply as any).verifyWebflow({
      platform: 'webflow',
      token: TOKEN,
      collectionId: BLOG,
    });
    expect(row).toMatchObject({
      platform: 'webflow',
      siteUrl: 'https://www.stone.test',
      account: 'Stone Expert · Blog Posts',
      settings: {
        webflow: {
          collectionId: BLOG,
          collectionSlug: 'post',
          fields: { body: 'post-body' },
        },
      },
    });
    await expect(apply.webflowCollections('wrong')).rejects.toThrow(
      'did not accept',
    );
    // Webflow out of reach (DNS, refused, timeout): a plain message, not a server error.
    const base = process.env.WEBFLOW_API_BASE_URL;
    process.env.WEBFLOW_API_BASE_URL = 'http://127.0.0.1:1';
    await expect(apply.webflowCollections(TOKEN)).rejects.toThrow(
      'Could not reach Webflow',
    );
    process.env.WEBFLOW_API_BASE_URL = base;
  });

  const article = {
    media: [],
    title: 'Granite care',
    html: '<p>Seal it every year.</p>',
    excerpt: 'Keep granite like new.',
    author: null,
    tags: [],
    imageUrl: 'https://media.test/cover.jpg',
    imageAlt: 'Granite top',
    slug: 'granite-care',
    seo: {
      description: 'Granite care in 3 steps',
      canonical: 'https://x.test/a',
    },
  };

  it('saves a draft, publishes it, updates the live item, schedules as draft, unpublishes', async () => {
    const draft = await site.createDraftArticle(article);
    expect(draft).toMatchObject({
      updated: false,
      published: false,
      featuredImage: true,
      seoSent: ['description'],
    });
    expect(draft.warnings.join(' ')).toContain('canonical');
    expect(wf.state.staged.get(draft.id)).toMatchObject({
      isDraft: true,
      fieldData: {
        name: 'Granite care',
        slug: 'granite-care',
        'post-body': '<p>Seal it every year.</p>',
        'post-summary': 'Keep granite like new.',
        'main-image': {
          url: 'https://media.test/cover.jpg',
          alt: 'Granite top',
        },
        'meta-description': 'Granite care in 3 steps',
      },
    });
    const live = await site.createDraftArticle({
      ...article,
      existingId: draft.id,
      publish: { mode: 'publish' },
    });
    expect(live).toMatchObject({
      published: true,
      link: 'https://www.stone.test/post/granite-care',
    });
    expect(await site.articleStatus(draft.id)).toEqual({
      published: true,
      link: 'https://www.stone.test/post/granite-care',
    });

    // Updating a live post changes the live item at once; keepText leaves the body.
    await site.createDraftArticle({
      ...article,
      title: 'Granite care, updated',
      existingId: draft.id,
      keepText: true,
      html: '<p>new</p>',
    });
    expect(wf.state.calls).toContain(
      `PATCH /collections/${BLOG}/items/${draft.id}/live`,
    );
    expect(wf.state.live.get(draft.id).fieldData).toMatchObject({
      name: 'Granite care, updated',
      'post-body': '<p>Seal it every year.</p>',
    });

    const at = new Date(Date.now() + 86_400_000).toISOString();
    const later = await site.createDraftArticle({
      ...article,
      publish: { mode: 'publish', at },
    });
    expect(later.published).toBe(false);
    expect(later.warnings.join(' ')).toContain("can't schedule");

    expect(await site.unpublishArticle(draft.id)).toBe(true);
    expect(await site.articleStatus(draft.id)).toEqual({
      published: false,
      link: null,
    });
    expect(await site.unpublishArticle('6651ffffffffffffffffffff')).toBe(false);
  });

  it('brings in the live posts and the drafts, page by page', async () => {
    wf.state.staged.set('6652dddddddddddddddddddd', {
      id: '6652dddddddddddddddddddd',
      isDraft: true,
      fieldData: { name: 'Unfinished', slug: 'unfinished' },
    });
    const list = await site.listArticles(300);
    expect(list.find((a) => a.slug === 'unfinished')).toMatchObject({
      draft: true,
      link: null,
      publishedAt: null,
    });
    // A live item's staged copy is not brought in twice.
    expect(list.filter((a) => a.slug === 'old-0')).toHaveLength(1);
    expect(list.map((a) => a.slug)).toEqual(
      expect.arrayContaining(['old-0', 'old-1', 'old-2']),
    );
    expect(list.find((a) => a.slug === 'old-0')).toMatchObject({
      title: 'Old 0',
      html: '<p>Old body 0</p>',
      excerpt: 'Old summary',
      link: 'https://www.stone.test/post/old-0',
      cover: { url: 'https://cdn.webflow.test/a.jpg', alt: 'Slab' },
      seoDescription: 'Old meta',
    });
    expect(
      wf.state.calls.filter((c) => c === `GET /collections/${BLOG}/items/live`)
        .length,
    ).toBeGreaterThan(1);
  });
});
