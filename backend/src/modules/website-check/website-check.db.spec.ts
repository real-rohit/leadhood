import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { safeFetch } from './safe-fetch.util.js';
import { WebsiteCheckService } from './website-check.service.js';

/** A tiny business website, served locally, that records what was requested. */
function startSite() {
  const requested: string[] = [];
  const page = (title: string, body: string, desc = true) =>
    `<html><head><title>${title}</title>${desc ? `<meta name="description" content="${title} description">` : ''}<meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;
  const routes: Record<string, [number, string, string]> = {
    '/': [
      200,
      'text/html',
      page(
        'Stone Expert Kishangarh',
        '<h1>Stone Expert</h1><p>Statuario marble. Call 98765 43210.</p><a href="/about">About</a><a href="/products">Products</a><a href="/missing">Old page</a><a href="/private/x">Staff</a><a href="https://wa.me/919876543210">WhatsApp</a>',
      ),
    ],
    '/about': [
      200,
      'text/html',
      page(
        'About us',
        '<h1>About</h1><p>Family business since 1998.</p>',
        false,
      ),
    ],
    '/products': [
      200,
      'text/html',
      page(
        'Products',
        '<h1>Products</h1><p>Statuario marble, Black Galaxy granite.</p><a href="/">Home</a>',
      ),
    ],
    '/private/x': [200, 'text/html', page('Staff', '<h1>Staff only</h1>')],
    '/robots.txt': [
      200,
      'text/plain',
      'User-agent: *\nDisallow: /private\nSitemap: /sitemap.xml\n\nUser-agent: PerplexityBot\nDisallow: /',
    ],
    '/sitemap.xml': [
      200,
      'application/xml',
      '<?xml version="1.0"?><urlset></urlset>',
    ],
  };
  const server = http.createServer((req, res) => {
    requested.push(req.url || '');
    const route = routes[(req.url || '/').split('?')[0]];
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end(
        '<html><head><title>Not found</title></head><body>Not found</body></html>',
      );
      return;
    }
    res.writeHead(route[0], { 'content-type': route[1] });
    res.end(route[2]);
  });
  return new Promise<{ base: string; requested: string[]; close: () => void }>(
    (resolve) =>
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        resolve({
          base: `http://127.0.0.1:${port}`,
          requested,
          close: () => server.close(),
        });
      }),
  );
}

describe('website check crawl (G7.1)', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  beforeAll(async () => {
    site = await startSite();
  });
  afterAll(() => site.close());
  afterEach(() => {
    delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
  });

  it('refuses local and private addresses unless local testing is switched on', async () => {
    await expect(safeFetch(`${site.base}/`)).rejects.toThrow(
      /Not a website address/,
    );
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    expect((await safeFetch(`${site.base}/`)).status).toBe(200);
  });

  it('crawls the same site politely: robots.txt kept, broken pages found', async () => {
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    const service = new WebsiteCheckService({ db: null } as any);
    const { pages, site: facts } = await service.crawl(
      new URL(`${site.base}/`),
    );
    expect(
      pages.map((p) => [new URL(p.url).pathname, p.status]).sort(),
    ).toEqual([
      ['/', 200],
      ['/about', 200],
      ['/missing', 404],
      ['/products', 200],
    ]);
    expect(site.requested).not.toContain('/private/x');
    expect(facts).toMatchObject({
      robotsTxt: true,
      sitemap: true,
      https: false,
      stoppedEarly: false,
    });
  });
});

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('website checks (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const service = new WebsiteCheckService({ db } as any);
  let site: Awaited<ReturnType<typeof startSite>>;
  let fetchSpy: jest.SpyInstance;

  beforeAll(async () => {
    site = await startSite();
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    // PageSpeed is Google's; offline here, so the check carries on without it.
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('offline'));
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'webcheck-' + orgId})`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Expert')`;
    await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type)
      VALUES (${orgId}, 'product', 'Statuario Marble', ${'s-' + orgId}, 450, 'unit'),
             (${orgId}, 'product', 'Dholpur Sandstone', ${'d-' + orgId}, 95, 'unit')`;
  });

  afterAll(async () => {
    site.close();
    fetchSpy.mockRestore();
    delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('runs one check at a time, saves a report checked against the CRM', async () => {
    const started = await service.start(orgId, null, `${site.base}/`, [
      `${site.base}/products`,
      'not a url',
    ]);
    expect(started.status).toBe('running');
    await expect(service.start(orgId, null, `${site.base}/`)).rejects.toThrow(
      /already running/,
    );

    let check = await service.get(orgId, started.id);
    for (let i = 0; i < 100 && check.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      check = await service.get(orgId, started.id);
    }
    expect(check.status).toBe('done');
    const ids = check.report!.findings.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'not_https',
        'broken_pages',
        'missing_descriptions',
      ]),
    );
    // The sitemap listed in robots.txt as a path is found.
    expect(ids).not.toContain('no_sitemap');
    expect(ids).not.toContain('no_whatsapp');
    const products = check.report!.findings.find(
      (f) => f.id === 'products_missing',
    );
    expect(products?.examples).toEqual(['Dholpur Sandstone']);
    expect(check.report!.speed).toBeNull();
    expect(check.score).toBe(check.report!.score);
    // G12.5: robots.txt shuts Perplexity out; no llms.txt, so a ready one is offered.
    const ai = check.report!.ai!;
    expect(ai.bots.find((b) => b.agent === 'PerplexityBot')?.allowed).toBe(
      false,
    );
    expect(ai.bots.find((b) => b.agent === 'Googlebot')?.allowed).toBe(true);
    expect(ai.fixes[0]).toBe('robots_blocks_search');
    expect(ai.llmsTxt).toBe(false);
    expect(ai.llms).toMatch(/^# /);
    expect((await service.aiStatus(orgId)).ai?.score).toBe(ai.score);
    // A same-site "competitor" is ignored; an invalid one too.
    expect(check.report!.competitors).toEqual([]);
    expect((await service.list(orgId))[0]).toMatchObject({
      id: started.id,
      status: 'done',
    });
    await expect(service.get(randomUUID(), started.id)).rejects.toThrow(
      'not found',
    );
  });

  it('limits checks per day and fails a check that never finished', async () => {
    await client`UPDATE website_checks SET status = 'running', created_at = now() - interval '20 minutes' WHERE organization_id = ${orgId}`;
    const [stale] = await service.list(orgId);
    expect(stale).toMatchObject({ status: 'failed' });
    for (let i = 0; i < 9; i++) {
      await client`INSERT INTO website_checks (organization_id, url, status) VALUES (${orgId}, 'https://x.test/', 'done')`;
    }
    await expect(service.start(orgId, null, 'https://x.test/')).rejects.toThrow(
      /10 times a day/,
    );
  });

  it('weekly re-check (G7.5): outside the daily limit, marked weekly, spots the Leadhood script', async () => {
    // The daily limit is used up (previous test); the weekly run still goes.
    const row = await service.runWeekly(orgId, `${site.base}/`);
    expect(row).toMatchObject({ status: 'done', source: 'weekly' });
    expect((row!.report as { widget?: boolean }).widget).toBe(false);
    // Not while another check is running.
    await client`UPDATE website_checks SET status = 'running', created_at = now() WHERE id = ${row!.id}`;
    expect(await service.runWeekly(orgId, `${site.base}/`)).toBeNull();
    expect(await service.runWeekly(orgId, 'not a website')).toBeNull();
  });
});
