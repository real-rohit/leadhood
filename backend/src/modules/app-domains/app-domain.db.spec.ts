import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as schema from '../../core/database/schema/index.js';
import { AppDomainService, orgAppUrl } from './app-domain.service.js';
import { appDomainToken } from './app-domain.util.js';
import { SiteDomainService } from '../sites/site-domain.service.js';
import { AuthService, APP_HOST_NOT_MEMBER } from '../../shared/auth/auth.service.js';
import type { DnsResolver } from '../sites/site-domain.util.js';

const url = process.env.APP_DOMAINS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('White-label CRM on its own domain (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const domains = new AppDomainService({ db } as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();
  const tag = orgA.slice(0, 8);
  const domain = `crm-${tag}.company.in`;
  const target = 'app.ventaiq.test';
  let cname: string[] = [];
  let txt: string[] = [];
  let httpsOk = false;
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.APP_DOMAINS_TARGET = target;
    process.env.FRONTEND_URL = 'https://app.ventaiq.test';
    process.env.SITES_ROOT_DOMAIN = 'ventaiq.site-test';
    process.env.CUSTOM_DOMAINS_TRAEFIK_SERVICE = 'front@docker';
    process.env.JWT_SECRET = 'test-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
    delete process.env.CUSTOM_DOMAINS_CONFIG_TOKEN;
    for (const id of [orgA, orgB]) {
      await client`INSERT INTO organizations (id, slug, settings) VALUES (${id}, ${'appdom-' + id}, ${JSON.stringify({ businessProfile: { logoUrl: 'https://cdn.test/logo.png' } })}::jsonb)`;
    }
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgA}, 'Stone Expert')`;
    const hash = await bcrypt.hash('secret123', 4);
    for (const [id, org] of [
      [userA, orgA],
      [userB, orgB],
    ]) {
      await client`INSERT INTO users (id, email, password_hash, name) VALUES (${id}, ${`u-${id}@test.in`}, ${hash}, 'Test')`;
      await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${id}, ${org}, 'owner')`;
    }
    const resolver: DnsResolver = {
      cname: (h) => Promise.resolve(h === domain ? cname : []),
      a: () => Promise.resolve([]),
      txt: (h) => Promise.resolve(h === `_ventaiq-app.${domain}` ? txt : []),
    };
    domains.resolver = resolver;
    domains.httpsServesApp = () => Promise.resolve(httpsOk);
  });

  afterAll(async () => {
    process.env = env;
    await client`DELETE FROM refresh_tokens WHERE user_id IN (${userA}, ${userB})`;
    await client`DELETE FROM organization_memberships WHERE user_id IN (${userA}, ${userB})`;
    await client`DELETE FROM users WHERE id IN (${userA}, ${userB})`;
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.end();
  });

  it('only owners and admins set it, and it must be a real domain', async () => {
    await expect(domains.set(orgA, domain, 'agent')).rejects.toThrow(
      'Only the owner or an admin',
    );
    await expect(domains.set(orgA, 'x.ventaiq.ai', 'owner')).rejects.toThrow(
      'belongs to Leadhood',
    );
    await expect(
      domains.set(orgA, domain, 'owner', { primaryColor: 'red' }),
    ).rejects.toThrow('Use a colour like');
  });

  it('shows the company name and logo before anything is set', async () => {
    const empty = await domains.status(orgA);
    expect(empty).toMatchObject({
      domain: null,
      status: null,
      target,
      branding: {
        name: 'Stone Expert',
        logoUrl: 'https://cdn.test/logo.png',
        faviconUrl: 'https://cdn.test/logo.png',
        primaryColor: null,
      },
    });
  });

  it('waits for DNS (CNAME and TXT), then the certificate, then goes live', async () => {
    const first = await domains.set(orgA, `https://${domain.toUpperCase()}/`, 'owner', {
      primaryColor: '#0A0',
    });
    expect(first).toMatchObject({
      domain,
      status: 'waiting_dns',
      url: `https://${domain}`,
      brand: { primaryColor: '#00aa00' },
      dns: {
        apex: false,
        host: `crm-${tag}`,
        cname: { name: domain, value: target },
        txt: {
          name: `_ventaiq-app.${domain}`,
          host: `_ventaiq-app.crm-${tag}`,
          value: appDomainToken(orgA),
        },
      },
    });
    await expect(domains.byHost(domain)).rejects.toThrow();
    expect(await domains.orgIdForHost(`https://${domain}`)).toBeNull();
    expect(await domains.traefikDomains()).not.toContain(domain);

    cname = [target];
    const cnameOnly = await domains.check(orgA);
    expect(cnameOnly.status).toBe('waiting_dns');
    expect(cnameOnly.problem).toContain('TXT record');

    txt = [appDomainToken(orgA)];
    const second = await domains.check(orgA);
    expect(second.status).toBe('certificate');
    expect(await domains.traefikDomains()).toContain(domain);
    const sites = new SiteDomainService({ db } as any, {} as any, domains);
    const routers = Object.values(
      (await sites.traefik(undefined)).http.routers,
    ) as { rule: string }[];
    expect(routers.some((r) => r.rule === `Host(\`${domain}\`)`)).toBe(true);
    expect(await domains.byHost(`${domain}:443`)).toMatchObject({
      organizationId: orgA,
      domain,
      live: false,
      token: appDomainToken(orgA),
      name: 'Stone Expert',
      primaryColor: '#00aa00',
    });
    expect(await domains.orgIdForHost(`https://${domain}`)).toBe(orgA);
    // Links stay on the Leadhood address until the domain is live.
    expect(await domains.appUrl(orgA)).toBe('https://app.ventaiq.test');

    httpsOk = true;
    const third = await domains.check(orgA);
    expect(third.status).toBe('live');
    expect(third.liveAt).toBeTruthy();
    expect(await domains.appUrl(orgA)).toBe(`https://${domain}`);
    expect(await orgAppUrl(orgA)).toBe(`https://${domain}`);
    expect(await orgAppUrl(orgB)).toBe('https://app.ventaiq.test');
  });

  it('keeps one workspace per domain and never shares it with a website', async () => {
    await expect(domains.set(orgB, domain, 'owner')).rejects.toThrow(
      'Another Leadhood workspace already uses this domain',
    );
    const sites = new SiteDomainService({ db } as any, {} as any, domains);
    await client`INSERT INTO sites (organization_id, subdomain) VALUES (${orgB}, ${'appdom-' + tag})`;
    await expect(sites.set(orgB, domain, 'owner')).rejects.toThrow(
      'already opens your Leadhood app',
    );
    await client`UPDATE sites SET custom_domain = ${`blog-${tag}.company.in`} WHERE organization_id = ${orgB}`;
    await expect(
      domains.set(orgB, `blog-${tag}.company.in`, 'owner'),
    ).rejects.toThrow('already used by a Leadhood website');
  });

  it('changes the branding on its own; empty values go back to the defaults', async () => {
    const out = await domains.setBrand(orgA, 'admin', {
      name: 'Stone Expert CRM',
      faviconUrl: 'https://cdn.test/fav.ico',
    });
    expect(out.branding).toMatchObject({
      name: 'Stone Expert CRM',
      faviconUrl: 'https://cdn.test/fav.ico',
      primaryColor: '#00aa00',
    });
    const reset = await domains.setBrand(orgA, 'owner', { name: '', primaryColor: null });
    expect(reset.branding).toMatchObject({ name: 'Stone Expert', primaryColor: null });
    await expect(domains.setBrand(orgB, 'owner', { name: 'x' })).rejects.toThrow(
      'Add the app domain first',
    );
  });

  it('logs in only this workspace’s members on its domain', async () => {
    const config = { get: (k: string) => process.env[k] ?? (k.includes('EXPIRATION') ? '1h' : undefined) };
    const auth = new AuthService({ db } as any, new JwtService({}), config as any, {} as any);
    const scope = { organizationId: await domains.orgIdForHost(`https://${domain}`) };
    const ok = await auth.login({ email: `u-${userA}@test.in`, password: 'secret123' }, scope);
    expect(ok.organizationId).toBe(orgA);
    expect(ok.organizationsCount).toBe(1);
    await expect(
      auth.login({ email: `u-${userB}@test.in`, password: 'secret123' }, scope),
    ).rejects.toThrow(APP_HOST_NOT_MEMBER);
    // The same person logs in normally on the Leadhood address.
    const elsewhere = await auth.login({ email: `u-${userB}@test.in`, password: 'secret123' });
    expect(elsewhere.organizationId).toBe(orgB);
    await expect(auth.refresh({ refreshToken: elsewhere.refreshToken }, scope)).rejects.toThrow(
      APP_HOST_NOT_MEMBER,
    );
    const refreshed = await auth.refresh({ refreshToken: ok.refreshToken }, scope);
    expect(refreshed.organizationId).toBe(orgA);
  });

  it('re-checks every domain and falls back after DNS stops pointing here', async () => {
    cname = [];
    httpsOk = false;
    for (let i = 0; i < 3; i++)
      expect(await domains.recheckAll()).toBeGreaterThanOrEqual(1);
    expect((await domains.status(orgA)).status).toBe('waiting_dns');
  });

  it('removes the domain', async () => {
    await expect(domains.remove(orgA, 'manager')).rejects.toThrow('Only the owner');
    const out = await domains.remove(orgA, 'owner');
    expect(out).toMatchObject({ domain: null, status: null });
    const rows = await client`SELECT id FROM org_app_domains WHERE organization_id = ${orgA}`;
    expect(rows).toHaveLength(0);
    expect(await domains.orgIdForHost(domain)).toBeNull();
    expect(await domains.appUrl(orgA)).toBe('https://app.ventaiq.test');
  });
});
