import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { SiteDomainService } from './site-domain.service.js';
import { domainToken, type DnsResolver } from './site-domain.util.js';

const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('G11.6 a website on its own domain (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const deleted: string[] = [];
  const redis = {
    getClient: () => ({
      del: (k: string) => Promise.resolve(void deleted.push(k)),
    }),
  };
  const domains = new SiteDomainService({ db } as any, redis as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const subA = `dom-${orgA.slice(0, 8)}`;
  const domain = `blog-${orgA.slice(0, 8)}.company.in`;
  let cname: string[] = [];
  let httpsOk = false;
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.SITES_ROOT_DOMAIN = 'ventaiq.test';
    process.env.CUSTOM_DOMAINS_TRAEFIK_SERVICE = 'front@docker';
    delete process.env.CUSTOM_DOMAINS_CONFIG_TOKEN;
    for (const [id, sub] of [
      [orgA, subA],
      [orgB, `dom-${orgB.slice(0, 8)}`],
    ]) {
      await client`INSERT INTO organizations (id, slug) VALUES (${id}, ${'dom-' + id})`;
      await client`INSERT INTO sites (organization_id, subdomain, status, published_at) VALUES (${id}, ${sub}, 'published', now())`;
    }
    const resolver: DnsResolver = {
      cname: (h) => Promise.resolve(h === domain ? cname : []),
      a: () => Promise.resolve([]),
      txt: () => Promise.resolve([]),
    };
    domains.resolver = resolver;
    domains.httpsServesSite = () => Promise.resolve(httpsOk);
  });

  afterAll(async () => {
    process.env = env;
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.end();
  });

  it('only owners and admins set a domain, and it must be a real one', async () => {
    await expect(domains.set(orgA, domain, 'agent')).rejects.toThrow(
      'Only the owner or an admin',
    );
    await expect(domains.set(orgA, 'x.ventaiq.test', 'owner')).rejects.toThrow(
      'already a Leadhood address',
    );
  });

  it('waits for DNS, then the certificate, then goes live', async () => {
    const first = await domains.set(
      orgA,
      `https://${domain.toUpperCase()}/`,
      'owner',
    );
    expect(first).toMatchObject({
      domain,
      status: 'waiting_dns',
      dns: {
        apex: false,
        host: `blog-${orgA.slice(0, 8)}`,
        cname: { name: domain, value: `${subA}.ventaiq.test` },
        a: { values: [] },
      },
    });
    expect(first.problem).toContain('No DNS record');
    await expect(domains.byHost(domain)).rejects.toThrow();
    expect((await domains.traefik(undefined)).http.routers).toEqual({});

    cname = [`${subA}.ventaiq.test`];
    const second = await domains.check(orgA);
    expect(second.status).toBe('certificate');
    // Traefik now lists it (to get the certificate) and the host already maps to the site.
    expect(
      Object.keys((await domains.traefik(undefined)).http.routers),
    ).toHaveLength(2);
    expect(await domains.byHost(`${domain.toUpperCase()}:443`)).toEqual({
      subdomain: subA,
      live: false,
    });
    expect((await domains.publicDomain(subA)).domain).toBeNull();

    httpsOk = true;
    const third = await domains.check(orgA);
    expect(third.status).toBe('live');
    expect(third.liveAt).toBeTruthy();
    expect(await domains.publicDomain(subA)).toEqual({
      domain,
      blogOrigin: null,
      token: domainToken(
        (await client`SELECT id FROM sites WHERE organization_id = ${orgA}`)[0]
          .id,
      ),
    });
    expect(deleted).toContain(`site:pub:v1:${subA}`);
  });

  it('keeps one site per domain', async () => {
    await expect(domains.set(orgB, domain, 'owner')).rejects.toThrow(
      'Another Leadhood website already uses this domain',
    );
  });

  it('re-checks every site and falls back after the domain stops pointing here', async () => {
    cname = [];
    httpsOk = false;
    for (let i = 0; i < 3; i++)
      expect(await domains.recheckAll()).toBeGreaterThanOrEqual(1);
    expect((await domains.status(orgA)).status).toBe('waiting_dns');
    expect((await domains.publicDomain(subA)).domain).toBeNull();
  });

  it('protects the Traefik list with a token when one is set', async () => {
    process.env.CUSTOM_DOMAINS_CONFIG_TOKEN = 'secret';
    await expect(domains.traefik('nope')).rejects.toThrow();
    await expect(domains.traefik('secret')).resolves.toBeTruthy();
    delete process.env.CUSTOM_DOMAINS_CONFIG_TOKEN;
  });

  it('puts only the blog at company.com/blog, through the company server (path mode)', async () => {
    const [{ id: siteId }] =
      await client`SELECT id FROM sites WHERE organization_id = ${orgA}`;
    const token = domainToken(siteId);
    let forwarding = false;
    domains.httpGet = (u: string) =>
      Promise.resolve(
        !forwarding
          ? { status: 404, text: 'Not found' }
          : u.endsWith('/ventaiq-domain.txt')
            ? { status: 200, text: token }
            : u.endsWith('/blog')
              ? {
                  status: 200,
                  text: '<script src="/_next/static/chunks/x.js"></script>',
                }
              : { status: 200, text: 'js' },
      );
    const company = `co-${orgA.slice(0, 8)}.in`;
    const first = await domains.set(
      orgA,
      `https://${company}/blog`,
      'owner',
      'path',
    );
    expect(first).toMatchObject({
      domain: company,
      mode: 'path',
      status: 'waiting_dns',
      blogUrl: `https://${company}/blog`,
      forwardTo: `https://${subA}.ventaiq.test`,
    });
    expect(first.problem).toContain('does not reach Leadhood yet');
    forwarding = true;
    expect((await domains.check(orgA)).status).toBe('live');
    expect(await domains.publicDomain(subA)).toMatchObject({
      domain: null,
      blogOrigin: `https://${company}`,
    });
    // No certificate or host routing for it: the traffic comes through the Leadhood address.
    expect(
      Object.keys((await domains.traefik(undefined)).http.routers),
    ).toHaveLength(0);
    await expect(domains.byHost(company)).rejects.toThrow();
    // Switching to the whole site on the domain starts over.
    const host = await domains.set(orgA, company, 'owner', 'host');
    expect(host).toMatchObject({ mode: 'host', status: 'waiting_dns' });
    await domains.remove(orgA, 'owner');
  });

  it('removes the domain', async () => {
    const out = await domains.remove(orgA, 'owner');
    expect(out).toMatchObject({ domain: null, status: null });
    const [row] =
      await client`SELECT custom_domain, domain_state FROM sites WHERE organization_id = ${orgA}`;
    expect(row.custom_domain).toBeNull();
    expect(row.domain_state).toEqual({});
  });
});
