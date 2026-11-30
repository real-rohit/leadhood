import http from 'node:http';
import zlib from 'node:zlib';
import { TOO_LARGE } from './safe-fetch.util.js';
import {
  WordPressSite,
  imageKey,
  listInPages,
  restUrl,
  sameHost,
  samePage,
  shopDomain,
  wordpressRestRoot,
} from './website-platforms.js';

describe('website platforms (G7.3)', () => {
  it('matches a page whatever the protocol, www or trailing slash', () => {
    expect(
      samePage('https://www.stone.test/about/', 'http://stone.test/about'),
    ).toBe(true);
    expect(
      samePage('https://stone.test/about', 'https://stone.test/about-us'),
    ).toBe(false);
    expect(sameHost('stone.test', 'https://www.stone.test/x')).toBe(true);
    expect(sameHost('https://stone.test', 'https://stone.example')).toBe(false);
  });

  it('knows resized copies of a photo are the same photo', () => {
    const key = imageKey(
      'https://stone.test/wp-content/uploads/2026/05/Statuario-Slab-800x600.jpg',
    );
    expect(key).toBe('statuario-slab');
    expect(
      imageKey('https://stone.test/uploads/statuario-slab-scaled.jpg'),
    ).toBe(key);
    expect(
      imageKey(
        'https://cdn.shopify.com/s/files/1/x/files/statuario-slab_600x.jpg?v=1',
      ),
    ).toBe(key);
  });

  it('finds the WordPress API with or without pretty links', () => {
    const pretty = wordpressRestRoot(
      '<link rel="https://api.w.org/" href="https://stone.test/wp-json/" />',
      'https://stone.test/',
    );
    expect(restUrl(pretty, '/wp/v2/pages', { slug: 'about' })).toBe(
      'https://stone.test/wp-json/wp/v2/pages?slug=about',
    );
    const plain = wordpressRestRoot(
      "<link rel='https://api.w.org/' href='https://stone.test/?rest_route=/' />",
      'https://stone.test/',
    );
    expect(restUrl(plain, '/wp/v2/pages', { slug: 'about' })).toBe(
      'https://stone.test/?rest_route=%2Fwp%2Fv2%2Fpages&slug=about',
    );
    expect(wordpressRestRoot(null, 'https://stone.test/shop/')).toBe(
      'https://stone.test/wp-json/',
    );
  });

  it('accepts a shop name, its myshopify address or an admin link', () => {
    expect(shopDomain('stone-expert')).toBe('stone-expert.myshopify.com');
    expect(shopDomain('https://Stone-Expert.myshopify.com/admin')).toBe(
      'stone-expert.myshopify.com',
    );
    expect(shopDomain('evil.com/x.myshopify.com')).toBeNull();
    expect(shopDomain('')).toBeNull();
  });
});

describe('reading posts in pages that fit (G11.5)', () => {
  const article = (n: number) => ({
    externalId: String(n),
    title: `Post ${n}`,
    html: '',
    excerpt: null,
    slug: `post-${n}`,
    link: null,
    editUrl: null,
    scheduled: false,
    publishedAt: null,
    tags: [],
    category: null,
    cover: null,
    seoDescription: null,
  });

  it('halves a page that is too big and skips one post that never fits', async () => {
    const asked: [number, number][] = [];
    // 40 posts; a page holding posts 10-12 is too big unless it is 2 or fewer, post 30 never fits.
    const all = await listInPages(
      100,
      0,
      async (offset, size) => {
        asked.push([offset, size]);
        const ids = Array.from({ length: size }, (_, i) => offset + i).filter(
          (i) => i < 40,
        );
        if (
          ids.includes(30) ||
          ids.filter((i) => i >= 10 && i <= 12).length > 2
        )
          throw new Error(TOO_LARGE);
        return {
          rows: ids.map(article),
          next: offset + size < 40 ? offset + ids.length : null,
        };
      },
      { skip: (offset) => offset + 1 },
    );
    expect(all.map((a) => Number(a.externalId))).toEqual(
      Array.from({ length: 40 }, (_, i) => i).filter((i) => i !== 30),
    );
    expect(asked[0]).toEqual([0, 32]);
    expect(Math.min(...asked.map(([, s]) => s))).toBe(1);
  });

  it('says plainly when a post is too big and cannot be passed over', async () => {
    await expect(
      listInPages(10, '', () => Promise.reject(new Error(TOO_LARGE))),
    ).rejects.toThrow('too large to bring in');
  });

  describe('WordPress', () => {
    let server: http.Server;
    let base = '';
    const asked: number[] = [];
    beforeAll(async () => {
      process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
      const posts = Array.from({ length: 50 }, (_, i) => ({
        id: 100 + i,
        status: 'publish',
        slug: `p-${i}`,
        title: { raw: `Post ${i}`, rendered: `Post ${i}` },
        content: { rendered: `<p>Text ${i}</p>` },
      }));
      const huge = zlib.gzipSync(
        JSON.stringify([{ pad: 'x'.repeat(40 * 1024 * 1024) }]),
      );
      server = http.createServer((req, res) => {
        const u = new URL(req.url!, base);
        const per = Number(u.searchParams.get('per_page'));
        const offset = Number(u.searchParams.get('offset'));
        asked.push(per);
        const rows = posts.slice(offset, offset + per);
        // Page-builder posts: more than 4 at once unpack to over 32 MB (a small gzip).
        const body = per > 4 ? huge : zlib.gzipSync(JSON.stringify(rows));
        res.writeHead(200, {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        });
        res.end(body);
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    });
    afterAll(() => {
      delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
      server.close();
    });

    it('asks for fewer posts when a page unpacks too big, instead of stopping', async () => {
      const site = new WordPressSite(`${base}/wp-json/`, 'u', 'p', null);
      const all = await site.listArticles(300);
      expect(all).toHaveLength(50);
      expect(all[49].title).toBe('Post 49');
      expect(asked.slice(0, 4)).toEqual([32, 16, 8, 4]);
    }, 30_000);
  });
});
