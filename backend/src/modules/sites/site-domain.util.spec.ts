import {
  checkBlogProxy,
  checkDns,
  dnsHostLabel,
  domainToken,
  isApexDomain,
  nextDomainState,
  normalizeDomain,
  traefikConfig,
  type DnsResolver,
} from './site-domain.util.js';

const resolver = (rec: {
  cname?: Record<string, string[]>;
  a?: Record<string, string[]>;
  txt?: Record<string, string[]>;
}): DnsResolver => ({
  cname: (h) => Promise.resolve(rec.cname?.[h] ?? []),
  a: (h) => Promise.resolve(rec.a?.[h] ?? []),
  txt: (h) => Promise.resolve(rec.txt?.[h] ?? []),
});

describe('G11.6 own domain helpers', () => {
  it('cleans what the owner typed', () => {
    expect(normalizeDomain('https://Blog.Company.com/path?x=1')).toEqual({
      domain: 'blog.company.com',
    });
    expect(normalizeDomain('company.co.in.')).toEqual({
      domain: 'company.co.in',
    });
    expect(normalizeDomain('पत्थर.भारत')).toEqual({
      domain: 'xn--h2bcn0a7l.xn--h2brj9c',
    });
  });

  it('refuses things that are not a usable domain', () => {
    for (const bad of [
      '',
      'localhost',
      'company',
      '1.2.3.4',
      'a..b.com',
      '-x.com',
      'shop.test',
    ])
      expect('error' in normalizeDomain(bad)).toBe(true);
    expect(
      normalizeDomain('stone.ventaiq.si', { sitesRoot: 'ventaiq.si' }),
    ).toEqual({ error: 'That is already a Leadhood address' });
    expect(
      normalizeDomain('x.app.ventaiq.com', { appHosts: ['app.ventaiq.com'] }),
    ).toEqual({ error: 'That domain belongs to Leadhood' });
  });

  it('knows apex domains', () => {
    expect(isApexDomain('company.com')).toBe(true);
    expect(isApexDomain('company.co.in')).toBe(true);
    expect(isApexDomain('www.company.com')).toBe(false);
    expect(isApexDomain('blog.company.in')).toBe(false);
  });

  it('names the DNS host the way providers ask for it', () => {
    expect(dnsHostLabel('company.com')).toBe('@');
    expect(dnsHostLabel('company.co.in')).toBe('@');
    expect(dnsHostLabel('blog.company.com')).toBe('blog');
    expect(dnsHostLabel('blog.company.co.in')).toBe('blog');
    expect(dnsHostLabel('a.b.company.com')).toBe('a.b');
  });

  it('gives each site its own token', () => {
    expect(domainToken('a')).toHaveLength(32);
    expect(domainToken('a')).not.toBe(domainToken('b'));
    expect(domainToken('a')).toBe(domainToken('a'));
  });

  const target = 'stone.ventaiq.si';
  const token = domainToken('site-1');

  it('passes a CNAME to the site address', async () => {
    const r = resolver({ cname: { 'blog.co.com': ['Stone.Ventaiq.si.'] } });
    expect(await checkDns('blog.co.com', target, token, r)).toEqual({
      ok: true,
      via: 'cname',
    });
  });

  it('needs the TXT record with an A record', async () => {
    const a = { [target]: ['93.1.1.1'], 'co.com': ['93.1.1.1'] };
    const without = await checkDns('co.com', target, token, resolver({ a }));
    expect(without.ok).toBe(false);
    expect(!without.ok && without.problem).toContain('_ventaiq.co.com');
    const withTxt = await checkDns(
      'co.com',
      target,
      token,
      resolver({ a, txt: { '_ventaiq.co.com': [` ${token} `] } }),
    );
    expect(withTxt).toEqual({ ok: true, via: 'txt' });
  });

  it('explains wrong or missing records', async () => {
    const other = await checkDns(
      'blog.co.com',
      target,
      token,
      resolver({ cname: { 'blog.co.com': ['shops.myshopify.com'] } }),
    );
    expect(!other.ok && other.problem).toContain('shops.myshopify.com');
    const elsewhere = await checkDns(
      'co.com',
      target,
      token,
      resolver({ a: { [target]: ['93.1.1.1'], 'co.com': ['104.1.1.1'] } }),
    );
    expect(!elsewhere.ok && elsewhere.problem).toContain('Cloudflare');
    const none = await checkDns('co.com', target, token, resolver({}));
    expect(!none.ok && none.problem).toContain('No DNS record');
  });

  const now = new Date('2026-11-04T10:00:00Z');
  const bad = { ok: false as const, problem: 'No DNS record found yet.' };
  const good = { ok: true as const, via: 'cname' as const };

  it('moves through waiting → certificate → live', () => {
    const s1 = nextDomainState({ status: 'waiting_dns' }, bad, false, now);
    expect(s1.status).toBe('waiting_dns');
    const s2 = nextDomainState(s1, good, false, now);
    expect(s2.status).toBe('certificate');
    const s3 = nextDomainState(s2, good, true, now);
    expect(s3).toMatchObject({
      status: 'live',
      liveAt: now.toISOString(),
      failures: 0,
    });
    expect(s3.problem).toBeUndefined();
  });

  it('keeps a live domain through a short blip, then falls back', () => {
    let s = nextDomainState({}, good, true, now);
    s = nextDomainState(s, bad, false, now);
    expect(s).toMatchObject({ status: 'live', failures: 1 });
    s = nextDomainState(s, bad, false, now);
    expect(s).toMatchObject({ status: 'live', failures: 2 });
    s = nextDomainState(s, bad, false, now);
    expect(s).toMatchObject({ status: 'waiting_dns', failures: 0 });
    expect(s.liveAt).toBeUndefined();
  });

  it('writes Traefik routers with a certificate for each domain', () => {
    const cfg = traefikConfig(['b.co.com', 'a.co.com', 'a.co.com'], {
      service: 'front@docker',
    });
    const routers = Object.values(cfg.http.routers) as any[];
    expect(routers).toHaveLength(4);
    const https = routers.filter((r) => r.tls);
    expect(https.map((r) => r.rule).sort()).toEqual([
      'Host(`a.co.com`)',
      'Host(`b.co.com`)',
    ]);
    expect(https[0]).toMatchObject({
      entryPoints: ['https'],
      service: 'front@docker',
      tls: { certResolver: 'letsencrypt' },
    });
    const http = routers.filter((r) => !r.tls);
    expect(http[0]).toMatchObject({
      entryPoints: ['http'],
      middlewares: ['vq-domain-https'],
    });
    expect(traefikConfig([], { service: 'x' }).http.routers).toEqual({});
  });
});

describe('G11.6 company.com/blog through the company server', () => {
  const token = domainToken('site-1');
  const pages =
    (map: Record<string, { status: number; text: string }>) => (url: string) =>
      Promise.resolve(map[url] ?? { status: 404, text: '' });
  const verify = 'https://co.com/blog/ventaiq-domain.txt';

  it('passes when /blog and /_next/ both reach Leadhood', async () => {
    const get = pages({
      [verify]: { status: 200, text: `${token}\n` },
      'https://co.com/blog': {
        status: 200,
        text: '<link rel="stylesheet" href="/_next/static/css/a.css"><script src="/_next/static/chunks/b.js"></script>',
      },
      'https://co.com/_next/static/css/a.css': { status: 200, text: 'body{}' },
    });
    expect(await checkBlogProxy('co.com', token, get)).toEqual({
      ok: true,
      via: 'proxy',
    });
  });

  it('says what is missing', async () => {
    const none = await checkBlogProxy('co.com', token, pages({}));
    expect(!none.ok && none.problem).toContain('does not reach Leadhood yet');
    const wrong = await checkBlogProxy(
      'co.com',
      token,
      pages({ [verify]: { status: 200, text: 'other-site' } }),
    );
    expect(wrong.ok).toBe(false);
    const noAssets = await checkBlogProxy(
      'co.com',
      token,
      pages({
        [verify]: { status: 200, text: token },
        'https://co.com/blog': {
          status: 200,
          text: '<script src="/_next/static/chunks/b.js"></script>',
        },
      }),
    );
    expect(!noAssets.ok && noAssets.problem).toContain('not /_next/');
    const throws = await checkBlogProxy('co.com', token, () =>
      Promise.reject(new Error('timeout')),
    );
    expect(!throws.ok && throws.problem).toContain('took too long');
    const missing = await checkBlogProxy('co.com', token, () =>
      Promise.reject(new Error('getaddrinfo ENOTFOUND co.com')),
    );
    expect(!missing.ok && missing.problem).toContain('could not be found');
  });
});
