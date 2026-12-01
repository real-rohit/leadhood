import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { SearchConsoleService } from './search-console.service.js';
import { addDays, isoDate } from './search-console.util.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => resolve(body));
  });

/**
 * Google (token endpoint + Search Console API) and the business's website, on one local server.
 * The home page lost clicks this week; /statuario is shown high up but hardly clicked.
 */
function fakeGoogle() {
  const state = {
    base: '',
    refreshes: 0,
    revoked: [] as string[],
    refreshFails: false,
    queries: [] as Record<string, unknown>[],
    platformRoot: '',
  };
  const idToken = `x.${Buffer.from(JSON.stringify({ email: 'owner@stone.test' })).toString('base64url')}.y`;
  const handler = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    const u = new URL(req.url ?? '/', state.base);
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const body = req.method === 'POST' ? await readBody(req) : '';
    if (u.pathname === '/oauth/token') {
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'authorization_code') {
        if (form.get('code') !== 'good-code')
          return json(400, { error: 'invalid_grant' });
        return json(200, {
          access_token: 'at-1',
          refresh_token: 'rt-1',
          expires_in: 3600,
          id_token: idToken,
        });
      }
      state.refreshes += 1;
      if (state.refreshFails)
        return json(400, {
          error: 'invalid_grant',
          error_description: 'Token has been expired or revoked.',
        });
      return json(200, {
        access_token: `at-r${state.refreshes}`,
        expires_in: 3600,
      });
    }
    if (u.pathname === '/oauth/revoke') {
      state.revoked.push(u.searchParams.get('token') ?? '');
      return json(200, {});
    }
    if (u.pathname.startsWith('/api/')) {
      if (!/^Bearer at-/.test(req.headers.authorization ?? ''))
        return json(401, { error: { message: 'Unauthorized' } });
      if (u.pathname === '/api/sites') {
        return json(200, {
          siteEntry: [
            {
              siteUrl: 'https://someone-else.test/',
              permissionLevel: 'siteOwner',
            },
            { siteUrl: `${state.base}/`, permissionLevel: 'siteFullUser' },
            {
              siteUrl: 'https://claimed.test/',
              permissionLevel: 'siteUnverifiedUser',
            },
          ],
        });
      }
      const q = JSON.parse(body) as {
        startDate: string;
        endDate: string;
        dimensions: string[];
        dimensionFilterGroups?: unknown;
      };
      state.queries.push(q);
      if (q.dimensionFilterGroups) {
        return json(200, {
          rows: [
            {
              keys: ['statuario marble price'],
              clicks: 1,
              impressions: 400,
              position: 2,
            },
            {
              keys: ['white italian marble'],
              clicks: 0,
              impressions: 150,
              position: 3,
            },
          ],
        });
      }
      const rows: {
        keys: string[];
        clicks: number;
        impressions: number;
        position: number;
      }[] = [];
      for (let d = q.startDate, i = 0; d <= q.endDate; d = addDays(d, 1), i++) {
        const fromEnd = Math.round(
          (Date.parse(q.endDate) - Date.parse(d)) / 86_400_000,
        );
        if (q.dimensions.length === 3) {
          // Page + search (G9.6): the platform property holds two Leadhood sites.
          const host = state.platformRoot
            ? (sub: string) => `https://${sub}.${state.platformRoot}`
            : () => state.base;
          rows.push({
            keys: [d, `${host('gsc-stone')}/blog/kota-care`, 'kota stone care'],
            clicks: 2,
            impressions: 20,
            position: 4,
          });
          rows.push({
            keys: [d, `${host('gsc-other')}/`, 'other business'],
            clicks: 1,
            impressions: 5,
            position: 1,
          });
        } else if (q.dimensions[1] === 'page' && state.platformRoot) {
          rows.push({
            keys: [d, `https://gsc-stone.${state.platformRoot}/blog/kota-care`],
            clicks: 2,
            impressions: 25,
            position: 4,
          });
          rows.push({
            keys: [d, `https://gsc-other.${state.platformRoot}/`],
            clicks: 1,
            impressions: 5,
            position: 1,
          });
        } else if (q.dimensions[1] === 'page') {
          rows.push({
            keys: [d, `${state.base}/`],
            clicks: fromEnd < 7 ? 1 : 5,
            impressions: 50,
            position: 3,
          });
          rows.push({
            keys: [d, `${state.base}/statuario`],
            clicks: 0,
            impressions: 40,
            position: 2,
          });
        } else {
          rows.push({
            keys: [d, 'statuario marble price'],
            clicks: 0,
            impressions: 30,
            position: 2,
          });
          rows.push({
            keys: [d, 'granite price'],
            clicks: 0,
            impressions: 10,
            position: 12,
          });
        }
      }
      return json(200, { rows });
    }
    // The website itself.
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      '<html><head><title>Statuario</title></head><body><h1>Statuario marble</h1><p>White Italian marble with grey veins, cut to size in our Kishangarh yard.</p></body></html>',
    );
  };
  const server = http.createServer((req, res) => void handler(req, res));
  return { server, state };
}

describeDb('Google Search Console (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const ownerId = randomUUID();
  const google = fakeGoogle();
  const store = new Map<string, string>();
  const redis = {
    set: jest.fn(
      (k: string, v: string) => (store.set(k, v), Promise.resolve('OK')),
    ),
    get: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
    del: jest.fn((k: string) => Promise.resolve(Number(store.delete(k)))),
  };
  const env: Record<string, string> = {
    API_PUBLIC_URL: 'https://api.test',
    FRONTEND_URL: 'https://app.test',
  };
  const config = { get: (k: string) => env[k] };
  const notifications = {
    createNotification: jest.fn().mockResolvedValue(undefined),
  };
  const content = {
    assertBudget: jest.fn().mockResolvedValue(undefined),
    buildContext: jest.fn().mockResolvedValue({
      businessName: 'Stone Expert',
      bannedPhrases: [],
      facts: [],
    }),
  };
  const ai = { generateStructured: jest.fn() };
  const search = new SearchConsoleService(
    { db } as any,
    redis as any,
    config as any,
    notifications as any,
    content as any,
    ai as any,
  );

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      google.server.listen(0, '127.0.0.1', () => resolve()),
    );
    google.state.base = `http://127.0.0.1:${(google.server.address() as AddressInfo).port}`;
    process.env.GOOGLE_OAUTH_BASE_URL = `${google.state.base}/oauth`;
    process.env.SEARCH_CONSOLE_API_BASE_URL = `${google.state.base}/api`;
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'gsc-' + orgId})`;
    await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgId}, ${ownerId}, 'owner')`;
    await client`INSERT INTO website_checks (organization_id, url, status) VALUES (${orgId}, ${google.state.base + '/'}, 'done')`;
  });

  afterAll(async () => {
    delete process.env.GOOGLE_OAUTH_BASE_URL;
    delete process.env.SEARCH_CONSOLE_API_BASE_URL;
    delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
    google.server.close();
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  it('needs Google app keys before anyone can connect', async () => {
    expect(await search.status(orgId)).toMatchObject({
      ready: false,
      connection: null,
    });
    await expect(search.connectUrl(orgId, ownerId)).rejects.toThrow(
      /not set up/,
    );
  });

  it('connects read-only with a single-use sign-in link, keeping tokens encrypted', async () => {
    env.GOOGLE_CLIENT_ID = 'cid';
    env.GOOGLE_CLIENT_SECRET = 'secret';
    const { url: link } = await search.connectUrl(orgId, ownerId);
    const params = new URL(link).searchParams;
    expect(params.get('scope')).toBe(
      'openid email https://www.googleapis.com/auth/webmasters.readonly',
    );
    expect(params.get('redirect_uri')).toBe(
      'https://api.test/api/search-console/oauth/callback',
    );
    expect(params.get('access_type')).toBe('offline');

    expect(
      await search.handleCallback({ code: 'good-code', state: 'forged' }),
    ).toBe('https://app.test/dashboard/website/search?error=expired');
    const state = params.get('state')!;
    expect(await search.handleCallback({ code: 'good-code', state })).toBe(
      'https://app.test/dashboard/website/search?connected=1',
    );
    // The link works once.
    expect(await search.handleCallback({ code: 'good-code', state })).toContain(
      'error=expired',
    );

    expect((await search.status(orgId)).connection).toMatchObject({
      googleEmail: 'owner@stone.test',
      status: 'pending',
      siteUrl: null,
    });
    const [row] =
      await client`SELECT refresh_token_enc FROM search_console_connections WHERE organization_id = ${orgId}`;
    expect(row.refresh_token_enc).not.toContain('rt-1');
  });

  it('offers only sites the person really has, the checked website first, and syncs the chosen one', async () => {
    const list = await search.properties(orgId);
    expect(list.map((p) => p.siteUrl)).toEqual([
      `${google.state.base}/`,
      'https://someone-else.test/',
    ]);
    await expect(
      search.chooseProperty(orgId, 'https://claimed.test/'),
    ).rejects.toThrow(/does not manage/);

    const now = new Date();
    const status = await search.chooseProperty(orgId, `${google.state.base}/`);
    expect(status.connection).toMatchObject({
      status: 'connected',
      siteUrl: `${google.state.base}/`,
    });
    // First sync: 16 weeks, up to two days ago.
    const end = addDays(isoDate(now), -2);
    expect(google.state.queries[0]).toMatchObject({
      startDate: addDays(end, -111),
      endDate: end,
    });

    const { overview } = await search.overview(orgId);
    expect(overview!.endDate).toBe(end);
    expect(overview!.current.impressions).toBe(28 * 90);
    expect(overview!.lowClickPages.map((p) => p.key)).toEqual([
      `${google.state.base}/statuario`,
    ]);
    expect(overview!.nearPageOne.map((q) => q.key)).toEqual(['granite price']);
    expect(overview!.drops.site).toMatchObject({
      clicks: 7,
      previousClicks: 35,
    });
  });

  it('refreshes the access token when it runs out, and marks the connection when Google refuses', async () => {
    await client`UPDATE search_console_connections SET access_expires_at = now() - interval '1 minute' WHERE organization_id = ${orgId}`;
    const before = google.state.refreshes;
    const res = await search.sync(orgId);
    expect(google.state.refreshes).toBe(before + 1);
    // Later syncs re-read the last 10 days only.
    expect(Date.parse(res.endDate) - Date.parse(res.startDate)).toBe(
      9 * 86_400_000,
    );

    google.state.refreshFails = true;
    await client`UPDATE search_console_connections SET access_expires_at = now() - interval '1 minute' WHERE organization_id = ${orgId}`;
    await expect(search.sync(orgId)).rejects.toThrow(
      /Connect Search Console again/,
    );
    expect((await search.status(orgId)).connection).toMatchObject({
      status: 'expired',
    });
    expect((await search.overview(orgId)).overview).toBeNull();
    google.state.refreshFails = false;
    await client`UPDATE search_console_connections SET status = 'connected', last_error = null WHERE organization_id = ${orgId}`;
  });

  it('daily job: syncs and tells the owner about a sharp drop, once a week', async () => {
    notifications.createNotification.mockClear();
    expect(await search.syncDue()).toMatchObject({ synced: 1, of: 1 });
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createNotification.mock.calls[0]).toEqual(
      expect.arrayContaining([
        orgId,
        ownerId,
        'Fewer people found you on Google',
        expect.stringMatching(/fell to 7 this week, from 35/),
      ]),
    );
    await search.syncDue();
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
  });

  it('suggests a better title for a page people see but skip, from what they search', async () => {
    await expect(
      search.suggestTitle(orgId, 'https://someone-else.test/x'),
    ).rejects.toThrow(/not in your Google numbers/);

    ai.generateStructured.mockResolvedValueOnce({
      title: 'Statuario Marble Price | Best Quality',
      description: 'short',
    });
    const page = `${google.state.base}/statuario`;
    const fallback = await search.suggestTitle(orgId, page);
    // A cliché title and a too-short description fall back to plain text from the top search.
    expect(fallback).toMatchObject({
      current: { title: 'Statuario' },
      title: 'Statuario marble | Stone Expert',
      source: 'template',
    });
    expect(fallback.description).toMatch(
      /White Italian marble with grey veins/,
    );
    expect(fallback.queries[0]).toEqual({
      query: 'statuario marble price',
      impressions: 400,
      clicks: 1,
    });

    ai.generateStructured.mockResolvedValueOnce({
      title: 'Statuario Marble Slabs, Cut to Size | Stone Expert',
      description:
        'White Italian Statuario marble with grey veins, cut to size in our Kishangarh yard. Ask for today’s price on WhatsApp.',
    });
    expect(await search.suggestTitle(orgId, page)).toMatchObject({
      title: 'Statuario Marble Slabs, Cut to Size | Stone Expert',
      source: 'ai',
    });
  });

  it('disconnecting gives the access back to Google and forgets the numbers', async () => {
    await search.disconnect(orgId);
    expect(google.state.revoked).toEqual(['rt-1']);
    expect(await search.status(orgId)).toMatchObject({ connection: null });
    const [{ n }] =
      await client`SELECT count(*)::int AS n FROM search_console_stats WHERE organization_id = ${orgId}`;
    expect(n).toBe(0);
  });
  it("gives each Leadhood site its numbers from Leadhood's own Search Console (G9.6)", async () => {
    const siteOrg = randomUUID();
    await client`INSERT INTO organizations (id, slug) VALUES (${siteOrg}, ${'gsc-site-' + siteOrg})`;
    await client`INSERT INTO sites (organization_id, subdomain, status) VALUES (${siteOrg}, 'gsc-stone', 'published')`;
    // The business with its own Search Console keeps its own numbers.
    const ownOrg = randomUUID();
    await client`INSERT INTO organizations (id, slug) VALUES (${ownOrg}, ${'gsc-own-' + ownOrg})`;
    await client`INSERT INTO search_console_connections (organization_id, refresh_token_enc, status, site_url) VALUES (${ownOrg}, 'x', 'connected', 'https://own.test/')`;
    await client`INSERT INTO sites (organization_id, subdomain, status) VALUES (${ownOrg}, 'gsc-other', 'published')`;
    try {
      expect(await search.syncPlatform()).toEqual({
        configured: false,
        sites: 0,
      });
      env.PLATFORM_SEARCH_CONSOLE_PROPERTY = 'sc-domain:sites.test';
      env.PLATFORM_SEARCH_CONSOLE_REFRESH_TOKEN = 'platform-rt';
      env.SITES_ROOT_DOMAIN = 'sites.test';
      google.state.platformRoot = 'sites.test';
      const ownBefore =
        await client`SELECT count(*)::int AS n FROM search_console_stats WHERE organization_id = ${ownOrg} AND key LIKE '%gsc-other%'`;
      expect(await search.syncPlatform(new Date())).toEqual({
        configured: true,
        sites: 1,
      });
      const ownAfter =
        await client`SELECT count(*)::int AS n FROM search_console_stats WHERE organization_id = ${ownOrg} AND key LIKE '%gsc-other%'`;
      expect(ownAfter[0].n).toBe(ownBefore[0].n);

      const kinds =
        await client`SELECT kind, count(*)::int AS n FROM search_console_stats WHERE organization_id = ${siteOrg} GROUP BY kind ORDER BY kind`;
      expect(kinds.map((k) => k.kind)).toEqual(['page', 'pq', 'query']);
      const [pq] =
        await client`SELECT key FROM search_console_stats WHERE organization_id = ${siteOrg} AND kind = 'pq' LIMIT 1`;
      expect(pq.key).toBe(
        'kota stone care\thttps://gsc-stone.sites.test/blog/kota-care',
      );
      const view = await search.overview(siteOrg);
      expect(view.source).toBe('platform');
      expect(view.overview!.topPages[0].key).toBe(
        'https://gsc-stone.sites.test/blog/kota-care',
      );
      expect(view.overview!.topQueries[0].key).toBe('kota stone care');
    } finally {
      delete env.PLATFORM_SEARCH_CONSOLE_PROPERTY;
      delete env.PLATFORM_SEARCH_CONSOLE_REFRESH_TOKEN;
      delete env.SITES_ROOT_DOMAIN;
      google.state.platformRoot = '';
      await client`DELETE FROM organizations WHERE id = ${siteOrg}`;
      await client`DELETE FROM organizations WHERE id = ${ownOrg}`;
    }
  });
});
