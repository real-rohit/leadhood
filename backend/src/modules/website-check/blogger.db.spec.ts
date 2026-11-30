import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { BloggerOAuthService } from './blogger-oauth.service.js';
import { WebsiteApplyService } from './website-apply.service.js';

const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

/** Google's token endpoint and the Blogger API, as far as Leadhood uses them. */
function fakeGoogle() {
  const state = {
    base: '',
    tokens: 0,
    posts: new Map<string, any>(),
    calls: [] as string[],
  };
  let n = 100;
  const idToken = `x.${Buffer.from(JSON.stringify({ email: 'owner@stone.test' })).toString('base64url')}.y`;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString();
      const u = new URL(req.url ?? '/', 'http://x');
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      state.calls.push(`${req.method} ${u.pathname}${u.search}`);
      if (u.pathname === '/token') {
        const form = new URLSearchParams(raw);
        state.tokens += 1;
        if (form.get('grant_type') === 'authorization_code') {
          if (form.get('code') !== 'good-code')
            return json(400, { error: 'invalid_grant' });
          return json(200, {
            access_token: 'access-1',
            refresh_token: 'refresh-1',
            expires_in: 3600,
            id_token: idToken,
          });
        }
        if (form.get('refresh_token') !== 'refresh-1')
          return json(400, { error: 'invalid_grant' });
        return json(200, {
          access_token: `access-${state.tokens}`,
          expires_in: 3600,
        });
      }
      if (!/^Bearer access-\d+$/.test(req.headers.authorization ?? ''))
        return json(401, { error: { message: 'Invalid Credentials' } });
      const p = u.pathname.replace(/^\/blogger\/v3/, '');
      if (p === '/users/self/blogs')
        return json(200, {
          items: [
            {
              id: '111',
              name: 'Stone News',
              url: 'http://stonenews.blogspot.com/',
            },
            {
              id: '222',
              name: 'Stone Tips',
              url: 'http://stonetips.blogspot.com/',
            },
          ],
        });
      const base = p.match(/^\/blogs\/(\d+)\/posts(.*)$/);
      if (!base) return json(404, { error: { message: 'Not found' } });
      const rest = base[2];
      const body = raw ? JSON.parse(raw) : null;
      if (rest === '' && req.method === 'POST') {
        const id = String(++n);
        const post = {
          ...body,
          id,
          status: 'DRAFT',
          url: `https://stonetips.blogspot.com/2026/11/${body.title.toLowerCase().replace(/\W+/g, '-')}.html`,
        };
        state.posts.set(id, post);
        return json(200, post);
      }
      if (rest === '' && req.method === 'GET') {
        const statuses = u.searchParams
          .getAll('status')
          .map((s) => s.toUpperCase());
        const all = [...state.posts.values()].filter((x) =>
          statuses.includes(x.status),
        );
        const page = u.searchParams.get('pageToken') ? 1 : 0;
        return json(200, {
          items: all.slice(page, page + 1),
          nextPageToken: page === 0 && all.length > 1 ? 'next' : undefined,
        });
      }
      const one = rest.match(/^\/(\d+)(\/publish|\/revert)?$/);
      const post = one && state.posts.get(one[1]);
      if (!post) return json(404, { error: { message: 'Not found' } });
      if (one[2] === '/publish') {
        const at = u.searchParams.get('publishDate');
        post.status = at ? 'SCHEDULED' : 'LIVE';
        if (at) post.published = at;
        return json(200, post);
      }
      if (one[2] === '/revert') {
        post.status = 'DRAFT';
        return json(200, post);
      }
      if (req.method === 'PATCH') Object.assign(post, body);
      return json(200, post);
    });
  });
  return { state, server };
}

describeDb(
  'G11.5 publishing to Blogger with a Google sign-in (database)',
  () => {
    const client = postgres(url || '', { max: 2 });
    const db = drizzle(client, { schema });
    const store = new Map<string, string>();
    const redis = {
      get: (k: string) => Promise.resolve(store.get(k) ?? null),
      set: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
      del: (k: string) => Promise.resolve(Number(store.delete(k))),
    };
    const env = { ...process.env };
    const google = fakeGoogle();
    const config = { get: (k: string) => process.env[k] };
    const oauth = new BloggerOAuthService(
      { db } as any,
      redis as any,
      config as any,
    );
    const apply = new WebsiteApplyService({ db } as any, oauth);
    const orgId = randomUUID();
    const userId = randomUUID();

    beforeAll(async () => {
      process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
      await new Promise<void>((r) => google.server.listen(0, '127.0.0.1', r));
      google.state.base = `http://127.0.0.1:${(google.server.address() as AddressInfo).port}`;
      process.env.GOOGLE_OAUTH_BASE_URL = google.state.base;
      process.env.BLOGGER_API_BASE_URL = `${google.state.base}/blogger/v3`;
      process.env.GOOGLE_CLIENT_ID = 'client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
      process.env.API_PUBLIC_URL = 'https://api.ventaiq.test';
      process.env.FRONTEND_URL = 'https://app.ventaiq.test';
      await client`INSERT INTO users (id, email, password_hash, name) VALUES (${userId}, ${userId + '@t.io'}, 'x', 'Owner')`;
      await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'blogger-' + orgId})`;
    });

    afterAll(async () => {
      process.env = env;
      google.server.close();
      await client`DELETE FROM organizations WHERE id = ${orgId}`;
      await client`DELETE FROM users WHERE id = ${userId}`;
      await client.end();
    });

    it('signs in with Google and saves the connection on the first blog', async () => {
      const { url: signIn } = await oauth.connectUrl(orgId, userId);
      const params = new URL(signIn).searchParams;
      expect(params.get('scope')).toBe(
        'openid email https://www.googleapis.com/auth/blogger',
      );
      expect(params.get('redirect_uri')).toBe(
        'https://api.ventaiq.test/api/blogger/oauth/callback',
      );
      expect(params.get('access_type')).toBe('offline');
      // A stale or reused state goes nowhere.
      expect(
        await oauth.handleCallback({ code: 'good-code', state: 'nope' }),
      ).toBe('https://app.ventaiq.test/dashboard/website/blog?blogger=expired');
      const back = await oauth.handleCallback({
        code: 'good-code',
        state: params.get('state')!,
      });
      expect(back).toBe(
        'https://app.ventaiq.test/dashboard/website/blog?blogger=connected',
      );
      expect(
        await oauth.handleCallback({
          code: 'good-code',
          state: params.get('state')!,
        }),
      ).toContain('expired');
      const [row] =
        await client`SELECT platform, site_url, api_base, account, secret_enc, settings FROM website_connections WHERE organization_id = ${orgId}`;
      expect(row).toMatchObject({
        platform: 'blogger',
        site_url: 'https://stonenews.blogspot.com',
        api_base: '111',
        account: 'Stone News',
      });
      expect(row.secret_enc).not.toContain('refresh-1');
      expect(row.settings.blogger).toMatchObject({
        email: 'owner@stone.test',
        blogs: [{ id: '111' }, { id: '222' }],
      });
      await oauth.pickBlog(orgId, '222');
      await expect(oauth.pickBlog(orgId, '999')).rejects.toThrow(
        'Pick one of the blogs',
      );
      expect(await apply.connection(orgId)).toMatchObject({
        siteUrl: 'https://stonetips.blogspot.com',
        account: 'Stone Tips',
      });
    });

    const article = {
      media: [],
      title: 'Granite care',
      html: '<p>Seal it every year.</p>',
      excerpt: null,
      author: null,
      tags: ['Granite'],
      imageUrl: 'https://media.test/cover.jpg',
      imageAlt: 'Granite top',
      category: 'Care',
      seo: { description: 'Granite care in 3 steps' },
    };

    it('saves a draft with the cover first, publishes, schedules and reverts it', async () => {
      const draft = await apply.sendDraftArticle(orgId, article);
      expect(draft).toMatchObject({
        platform: 'blogger',
        published: false,
        featuredImage: true,
      });
      expect(draft.warnings.join(' ')).toContain('search description');
      const saved = google.state.posts.get(draft.id);
      expect(saved).toMatchObject({
        title: 'Granite care',
        labels: ['Care', 'Granite'],
      });
      expect(saved.content).toBe(
        '<p><img src="https://media.test/cover.jpg" alt="Granite top" /></p><p>Seal it every year.</p>',
      );
      expect(
        google.state.calls.some((c) =>
          c.includes('/blogs/222/posts?isDraft=true'),
        ),
      ).toBe(true);

      const live = await apply.sendDraftArticle(orgId, {
        ...article,
        existingId: draft.id,
        publish: { mode: 'publish' },
      });
      expect(live).toMatchObject({
        id: draft.id,
        published: true,
        link: saved.url,
      });
      expect(await apply.articleStatus(orgId, draft.id)).toEqual({
        published: true,
        link: saved.url,
      });

      const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const later = await apply.sendDraftArticle(orgId, {
        ...article,
        publish: { mode: 'publish', at },
      });
      expect(later).toMatchObject({ scheduled: true, published: false });
      expect(
        google.state.calls.some((c) =>
          c.includes(`publishDate=${encodeURIComponent(at)}`),
        ),
      ).toBe(true);

      expect(await apply.unpublishArticle(orgId, draft.id)).toBe(true);
      expect(google.state.posts.get(draft.id).status).toBe('DRAFT');
    });

    it('refreshes the access token with the saved refresh token', async () => {
      const before = google.state.tokens;
      const fresh = new BloggerOAuthService(
        { db } as any,
        redis as any,
        config as any,
      );
      const [c] =
        await client`SELECT id, secret_enc FROM website_connections WHERE organization_id = ${orgId}`;
      expect(
        await fresh.accessToken({ id: c.id, secretEnc: c.secret_enc }),
      ).toMatch(/^access-\d+$/);
      expect(google.state.tokens).toBe(before + 1);
    });

    it('brings in live, scheduled and draft posts, page by page', async () => {
      const { platform, articles } = await apply.listArticles(orgId, 300);
      expect(platform).toBe('blogger');
      const sched = articles.find((a) => a.scheduled)!;
      // Drafts come in as drafts (no address yet).
      expect(articles.filter((a) => a.draft)).toEqual([
        expect.objectContaining({ link: null, scheduled: false }),
      ]);
      expect(sched).toMatchObject({
        scheduled: true,
        link: null,
        tags: ['Care', 'Granite'],
      });
    });
  },
);
