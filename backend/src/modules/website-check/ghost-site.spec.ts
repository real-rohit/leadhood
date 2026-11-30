import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { GhostSite, ghostApiRoot, ghostToken } from './ghost-site.js';

const KEY_ID = '6489f2a1c0ffee0001a1b2c3';
const SECRET = 'a'.repeat(64);
const KEY = `${KEY_ID}:${SECRET}`;

/** Checks a Ghost Admin token the way Ghost does: HS256 with the hex secret, aud /admin/, ≤5 min. */
function validToken(header: string | undefined): boolean {
  const token = header?.replace(/^Ghost /, '') ?? '';
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return false;
  const expected = createHmac('sha256', Buffer.from(SECRET, 'hex'))
    .update(`${h}.${p}`)
    .digest('base64url');
  const head = JSON.parse(Buffer.from(h, 'base64url').toString());
  const body = JSON.parse(Buffer.from(p, 'base64url').toString());
  return (
    s === expected &&
    head.kid === KEY_ID &&
    head.alg === 'HS256' &&
    body.aud === '/admin/' &&
    body.exp - body.iat <= 300
  );
}

function fakeGhost() {
  const state = {
    base: '',
    posts: new Map<string, any>(),
    requests: [] as { method: string; url: string; body: any }[],
    uploads: 0,
  };
  let n = 0;
  const id = () => `65a0000000000000000000${String(++n).padStart(2, '0')}`;
  // Two pages of existing posts.
  for (let i = 0; i < 3; i++) {
    const pid = id();
    state.posts.set(pid, {
      id: pid,
      title: `Old post ${i}`,
      slug: `old-${i}`,
      html: `<p>Old ${i}</p>`,
      status: i === 2 ? 'scheduled' : 'published',
      url: `https://blog.test/old-${i}/`,
      updated_at: '2026-01-01T00:00:00.000Z',
      published_at: `2026-0${i + 1}-01T00:00:00.000Z`,
      custom_excerpt: i === 0 ? 'Short &amp; sweet' : null,
      feature_image:
        i === 0 ? 'https://blog.test/content/images/cover.jpg' : null,
      feature_image_alt: 'Cover',
      meta_description: i === 0 ? 'Meta of old 0' : null,
      tags: [{ name: 'Granite' }, { name: '#internal' }],
    });
  }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const u = new URL(req.url ?? '/', 'http://x');
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      const path = u.pathname.replace(/^\/ghost\/api\/admin/, '');
      const body =
        req.headers['content-type']?.startsWith('application/json') &&
        raw.length
          ? JSON.parse(raw.toString())
          : null;
      state.requests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        body,
      });
      if (req.headers['accept-version'] !== 'v5.0')
        return json(400, { errors: [{ message: 'version' }] });
      if (!validToken(req.headers.authorization))
        return json(401, { errors: [{ message: 'Invalid token' }] });
      if (path === '/site/')
        return json(200, {
          site: { title: 'Stone Blog', url: `${state.base}/`, version: '5.96' },
        });
      if (path === '/images/upload/' && req.method === 'POST') {
        state.uploads += 1;
        expect(raw.toString('latin1')).toContain(
          'name="file"; filename="cover.jpg"',
        );
        return json(201, {
          images: [
            { url: `${state.base}/content/images/up${state.uploads}.jpg` },
          ],
        });
      }
      if (path === '/posts/' && req.method === 'GET') {
        const all = [...state.posts.values()].filter(
          (p) =>
            ['published', 'scheduled'].includes(p.status) ||
            u.searchParams.get('fields'),
        );
        const page = Number(u.searchParams.get('page') ?? 1);
        const limit = u.searchParams.get('limit') === '1' ? 1 : 2; // small pages to test paging
        const slice = all.slice((page - 1) * limit, page * limit);
        return json(200, {
          posts: slice,
          meta: {
            pagination: { next: page * limit < all.length ? page + 1 : null },
          },
        });
      }
      if (path === '/posts/' && req.method === 'POST') {
        expect(u.searchParams.get('source')).toBe('html');
        const p = {
          ...body.posts[0],
          id: id(),
          updated_at: '2026-11-06T10:00:00.000Z',
          url: `${state.base}/${body.posts[0].slug}/`,
        };
        state.posts.set(p.id, p);
        return json(201, { posts: [p] });
      }
      const one = path.match(/^\/posts\/([0-9a-f]{24})\/$/);
      if (one) {
        const p = state.posts.get(one[1]);
        if (!p) return json(404, { errors: [{ message: 'Post not found.' }] });
        if (req.method === 'PUT') {
          const next = body.posts[0];
          if (next.updated_at !== p.updated_at)
            return json(409, {
              errors: [
                {
                  message: 'Saving failed!',
                  context: 'Someone else is editing this post.',
                },
              ],
            });
          Object.assign(p, next, {
            updated_at: new Date(Date.parse(p.updated_at) + 1000).toISOString(),
          });
        }
        return json(200, { posts: [p] });
      }
      json(404, { errors: [{ message: 'Unknown' }] });
    });
  });
  return { state, server };
}

describe('G11.5 publishing to a Ghost site', () => {
  const ghost = fakeGhost();
  let site: GhostSite;
  const env = process.env.WEBSITE_CHECK_ALLOW_PRIVATE;

  beforeAll(async () => {
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    await new Promise<void>((r) => ghost.server.listen(0, '127.0.0.1', r));
    ghost.state.base = `http://127.0.0.1:${(ghost.server.address() as AddressInfo).port}`;
    site = new GhostSite(ghostApiRoot(`${ghost.state.base}/ghost/`), KEY);
  });

  afterAll(() => {
    ghost.server.close();
    if (env === undefined) delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
    else process.env.WEBSITE_CHECK_ALLOW_PRIVATE = env;
  });

  it('signs a short-lived Admin API token and refuses a malformed key', () => {
    expect(validToken(`Ghost ${ghostToken(KEY)}`)).toBe(true);
    expect(() => ghostToken('not-a-key')).toThrow('Ghost Admin API key');
    expect(ghostApiRoot('https://blog.example.com/')).toBe(
      'https://blog.example.com/ghost/api/admin',
    );
    expect(ghostApiRoot('https://example.com/blog/ghost/#/site')).toBe(
      'https://example.com/blog/ghost/api/admin',
    );
  });

  it('checks the key and reads the site', async () => {
    expect(await site.verify()).toMatchObject({
      title: 'Stone Blog',
      url: ghost.state.base,
    });
    const wrong = new GhostSite(
      ghostApiRoot(ghost.state.base),
      `${KEY_ID}:${'b'.repeat(64)}`,
    );
    await expect(wrong.verify()).rejects.toThrow('did not accept');
  });

  const article = {
    media: [
      {
        key: 'cover:m1',
        src: null,
        bytes: Buffer.from('jpeg'),
        mimeType: 'image/jpeg',
        fileName: 'cover.jpg',
        alt: 'Granite top',
        title: 'Granite',
        caption: '',
        description: '',
        featured: true,
      },
    ],
    title: 'Granite care',
    html: '<p>Seal it every year.</p>',
    excerpt: 'How to keep granite like new.',
    author: 'Stone Expert',
    tags: ['Granite'],
    imageUrl: 'https://cdn.test/cover.jpg',
    imageAlt: 'Granite top',
    slug: 'granite-care',
    category: 'Care',
    seo: {
      title: '%title% %sep% %site%',
      description: 'Granite care in 3 steps',
      canonical: 'https://stone.test/blog/granite-care',
      focusKeyphrase: 'granite care',
    },
    siteName: 'Stone Expert',
  };

  it('makes a draft with photos, tags, SEO and canonical, then publishes, schedules and unpublishes', async () => {
    const draft = await site.createDraftArticle(article);
    expect(draft).toMatchObject({
      updated: false,
      published: false,
      photosUploaded: 1,
      featuredImage: true,
    });
    expect(draft.seoSent).toEqual(['title', 'description', 'canonical']);
    expect(draft.warnings.join(' ')).toContain('focus keyphrase');
    expect(draft.editUrl).toContain(`/ghost/#/editor/post/${draft.id}`);
    const saved = ghost.state.posts.get(draft.id);
    expect(saved).toMatchObject({
      status: 'draft',
      html: '<p>Seal it every year.</p>',
      slug: 'granite-care',
      custom_excerpt: 'How to keep granite like new.',
      tags: [{ name: 'Care' }, { name: 'Granite' }],
      feature_image: `${ghost.state.base}/content/images/up1.jpg`,
      meta_title: 'Granite care | Stone Expert',
      meta_description: 'Granite care in 3 steps',
      canonical_url: 'https://stone.test/blog/granite-care',
    });

    // Sent again with publish: the same post, with Ghost's updated_at, photo not uploaded again.
    const live = await site.createDraftArticle({
      ...article,
      existingId: draft.id,
      knownMedia: draft.media,
      publish: { mode: 'publish' },
    });
    expect(live).toMatchObject({
      id: draft.id,
      updated: true,
      published: true,
      photosUploaded: 0,
    });
    expect(ghost.state.uploads).toBe(1);
    expect(live.link).toBe(`${ghost.state.base}/granite-care/`);
    expect(await site.articleStatus(draft.id)).toEqual({
      published: true,
      link: `${ghost.state.base}/granite-care/`,
    });

    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const later = await site.createDraftArticle({
      ...article,
      existingId: draft.id,
      publish: { mode: 'publish', at },
    });
    expect(later).toMatchObject({ scheduled: true, published: false });
    expect(ghost.state.posts.get(draft.id)).toMatchObject({
      status: 'scheduled',
      published_at: at,
    });

    // keepText: the text there stays as it is.
    ghost.state.posts.get(draft.id).html = '<p>Edited in Ghost</p>';
    await site.createDraftArticle({
      ...article,
      existingId: draft.id,
      keepText: true,
      html: '<p>Leadhood text</p>',
    });
    expect(ghost.state.posts.get(draft.id).html).toBe('<p>Edited in Ghost</p>');

    expect(await site.unpublishArticle(draft.id)).toBe(true);
    expect(ghost.state.posts.get(draft.id).status).toBe('draft');
    expect(await site.unpublishArticle('65a00000000000000000ffff')).toBe(false);
    expect(await site.articleStatus('not-a-ghost-id')).toBeNull();
  });

  it('brings in published, scheduled and draft posts, page by page', async () => {
    const list = await site.listArticles(300);
    const old0 = list.find((a) => a.slug === 'old-0')!;
    expect(list.filter((a) => a.slug.startsWith('old-'))).toHaveLength(3);
    expect(old0).toMatchObject({
      title: 'Old post 0',
      excerpt: 'Short & sweet',
      tags: ['Granite'],
      link: 'https://blog.test/old-0/',
      cover: {
        url: 'https://blog.test/content/images/cover.jpg',
        alt: 'Cover',
        mediaId: null,
      },
      seoDescription: 'Meta of old 0',
    });
    expect(list.find((a) => a.slug === 'old-2')).toMatchObject({
      scheduled: true,
      link: null,
    });
    const pages = ghost.state.requests.filter(
      (r) => r.method === 'GET' && r.url.includes('formats=html'),
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(decodeURIComponent(pages[0].url)).toContain(
      'filter=status:[published,scheduled,draft]',
    );
  });

  it('offers no page or photo fixes', async () => {
    expect(await site.findPage()).toEqual({ reason: 'blog_only' });
    await expect(site.writeSeo()).rejects.toThrow('blog only');
  });
});
