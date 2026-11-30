import { createHash } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';
import { domainToASCII } from 'node:url';
import type { SiteDomainState } from '../../core/database/schema/sites.js';

/**
 * G11.6: a Leadhood site on the business's own domain (blog.company.com, www.company.com or
 * company.com). The owner points the domain at the site's Leadhood address; Leadhood checks the
 * DNS, lists the domain for Traefik (which gets the Let's Encrypt certificate), checks that
 * HTTPS serves this site, and then makes the domain the site's main address.
 */

/** Checks while live that may fail in a row before the site falls back to its Leadhood address. */
export const LIVE_FAILURES_ALLOWED = 3;

/** Path the site serves on every host it answers on, holding its domain token. */
export const DOMAIN_VERIFY_PATH = '/ventaiq-domain.txt';

/** G11.6: where the blog lives on the company's own domain in 'path' mode. */
export const BLOG_PATH = '/blog';

export interface HttpGet {
  (url: string): Promise<{ status: number; text: string }>;
}

/** Why the company's site could not be opened, in plain words. */
function openProblem(domain: string, base: string, err: unknown): string {
  const message = (err as Error)?.message ?? '';
  if (/ENOTFOUND|EAI_AGAIN/.test(message))
    return `${domain} could not be found on the internet. Check the spelling, or wait a little if the domain is new.`;
  if (/timed? ?out|ETIMEDOUT/i.test(message))
    return `${base} took too long to answer. Try again in a minute.`;
  return `Could not open ${base} (${message}).`;
}

/**
 * G11.6 'path' mode: does https://<domain>/blog reach this site, and does the company's server
 * also forward /_next/ (the page's styles and scripts)? One check, no DNS change needed.
 */
export async function checkBlogProxy(
  domain: string,
  token: string,
  get: HttpGet,
): Promise<DnsCheck> {
  const base = `https://${domain}${BLOG_PATH}`;
  let verify: { status: number; text: string };
  try {
    verify = await get(`${base}${DOMAIN_VERIFY_PATH}`);
  } catch (err) {
    return { ok: false, problem: openProblem(domain, base, err) };
  }
  if (verify.status !== 200 || verify.text.trim().split('\n')[0] !== token)
    return {
      ok: false,
      problem: `${base} does not reach Leadhood yet. Add the forwarding rule on your server (or the Cloudflare Worker), then check again.`,
    };
  let page: { status: number; text: string };
  try {
    page = await get(base);
  } catch (err) {
    return { ok: false, problem: openProblem(domain, base, err) };
  }
  if (page.status !== 200)
    return {
      ok: false,
      problem: `${base} answers ${page.status}: publish the website and a blog post first.`,
    };
  const asset = /(?:src|href)="(\/_next\/static\/[^"]+)"/.exec(page.text)?.[1];
  if (asset) {
    const got = await get(`https://${domain}${asset}`).catch(() => null);
    if (!got || got.status !== 200)
      return {
        ok: false,
        problem: `Your server forwards /blog but not /_next/ (the blog's styles and scripts). Forward /_next/ too, as in the setup steps.`,
      };
  }
  return { ok: true, via: 'proxy' };
}

/** TXT record name for domains that use an A record (apex domains). */
export const txtName = (domain: string) => `_ventaiq.${domain}`;

/** Public, per-site token; proves a domain serves (or is claimed for) this site. */
export function domainToken(siteId: string): string {
  return createHash('sha256')
    .update(`ventaiq-domain:${siteId}`)
    .digest('hex')
    .slice(0, 32);
}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
/** Second-level labels that act like a TLD (company.co.in is an apex domain). */
const SECOND_LEVEL = new Set([
  'co',
  'com',
  'net',
  'org',
  'gov',
  'ac',
  'edu',
  'firm',
  'gen',
  'ind',
  'ltd',
  'plc',
]);

/**
 * The bare host name from what an owner typed ("https://Blog.Company.com/" →
 * "blog.company.com"), or a plain-words error.
 */
export function normalizeDomain(
  input: string,
  opts: { sitesRoot?: string; appHosts?: string[] } = {},
): { domain: string } | { error: string } {
  let raw = String(input ?? '')
    .trim()
    .toLowerCase();
  raw = raw.replace(/^[a-z]+:\/\//, '');
  raw = raw.split(/[/?#]/)[0];
  raw = raw.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!raw) return { error: 'Type your domain, like blog.yourcompany.com' };
  const domain = domainToASCII(raw);
  if (!domain) return { error: 'That does not look like a domain name' };
  if (domain.length > 253) return { error: 'That domain name is too long' };
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)))
    return { error: 'That does not look like a domain name' };
  if (/^\d+$/.test(labels[labels.length - 1]))
    return { error: 'Use a domain name, not an IP address' };
  const root = (opts.sitesRoot || '').toLowerCase();
  if (root && (domain === root || domain.endsWith(`.${root}`)))
    return { error: 'That is already a Leadhood address' };
  for (const host of opts.appHosts ?? []) {
    const h = host.toLowerCase().replace(/^www\./, '');
    if (h && (domain === h || domain.endsWith(`.${h}`)))
      return { error: 'That domain belongs to Leadhood' };
  }
  if (
    ['localhost', 'local', 'internal', 'test', 'example', 'invalid'].includes(
      labels[labels.length - 1],
    )
  )
    return { error: 'Use a real domain that is on the internet' };
  return { domain };
}

/** company.com and company.co.in can't take a CNAME (they need an A record + TXT). */
export function isApexDomain(domain: string): boolean {
  const labels = domain.split('.');
  if (labels.length === 2) return true;
  return labels.length === 3 && SECOND_LEVEL.has(labels[1]);
}

/** The "Name / Host" a DNS provider asks for: "@" for company.com, "blog" for blog.company.com. */
export function dnsHostLabel(domain: string): string {
  if (isApexDomain(domain)) return '@';
  const labels = domain.split('.');
  const keep =
    labels.length >= 3 && SECOND_LEVEL.has(labels[labels.length - 2]) ? 3 : 2;
  return labels.slice(0, labels.length - keep).join('.');
}

export interface DnsResolver {
  cname(host: string): Promise<string[]>;
  a(host: string): Promise<string[]>;
  txt(host: string): Promise<string[]>;
}

const quiet = async <T>(p: Promise<T[]>): Promise<T[]> => {
  try {
    return await p;
  } catch {
    return [];
  }
};

export const systemResolver: DnsResolver = {
  cname: (h) => quiet(dnsPromises.resolveCname(h)),
  a: (h) => quiet(dnsPromises.resolve4(h)),
  txt: async (h) =>
    (await quiet(dnsPromises.resolveTxt(h))).map((parts) => parts.join('')),
};

export type DnsCheck =
  { ok: true; via: 'cname' | 'txt' | 'proxy' } | { ok: false; problem: string };

const bare = (h: string) => h.toLowerCase().replace(/\.$/, '');

/**
 * Does the domain point at this site? Either a CNAME to the site's Leadhood address (which names
 * the site), or an A record to the same server plus a TXT record with the site's token (an A
 * record alone doesn't say which site the domain is for).
 */
export async function checkDns(
  domain: string,
  target: string,
  token: string,
  resolver: DnsResolver = systemResolver,
): Promise<DnsCheck> {
  const cnames = (await resolver.cname(domain)).map(bare);
  if (cnames.includes(bare(target))) return { ok: true, via: 'cname' };
  const [ours, theirs] = await Promise.all([
    resolver.a(target),
    resolver.a(domain),
  ]);
  const sameServer = theirs.some((ip) => ours.includes(ip));
  if (sameServer) {
    const txt = (await resolver.txt(txtName(domain))).map((v) => v.trim());
    if (txt.includes(token)) return { ok: true, via: 'txt' };
    return {
      ok: false,
      problem: `The domain reaches Leadhood, but the TXT record ${txtName(domain)} with your code was not found yet.`,
    };
  }
  if (cnames.length)
    return {
      ok: false,
      problem: `The domain points to ${cnames[0]}, not to ${target}.`,
    };
  if (theirs.length)
    return {
      ok: false,
      problem: `The domain points to another server (${theirs[0]}). If you use the Cloudflare proxy (orange cloud), switch it to "DNS only" (grey cloud).`,
    };
  return {
    ok: false,
    problem:
      'No DNS record found yet. DNS changes can take from a few minutes to a few hours.',
  };
}

/** The next state after a check (pure, so the rules are tested on their own). */
export function nextDomainState(
  prev: SiteDomainState,
  dns: DnsCheck,
  httpsOk: boolean,
  now: Date,
): SiteDomainState {
  const at = now.toISOString();
  if (dns.ok && httpsOk)
    return {
      ...prev,
      status: 'live',
      via: dns.via,
      checkedAt: at,
      liveAt: prev.status === 'live' ? (prev.liveAt ?? at) : at,
      problem: undefined,
      failures: 0,
    };
  // A live domain survives a few bad checks (a DNS blip) before the site falls back.
  if (prev.status === 'live') {
    const failures = (prev.failures ?? 0) + 1;
    if (failures < LIVE_FAILURES_ALLOWED)
      return {
        ...prev,
        checkedAt: at,
        failures,
        problem: dns.ok
          ? 'The last check could not open the site over HTTPS.'
          : dns.problem,
      };
  }
  if (dns.ok)
    return {
      ...prev,
      status: 'certificate',
      via: dns.via,
      checkedAt: at,
      liveAt: undefined,
      failures: 0,
      problem:
        'DNS is right. Waiting for the security certificate (usually a few minutes).',
    };
  return {
    ...prev,
    status: 'waiting_dns',
    via: undefined,
    checkedAt: at,
    liveAt: undefined,
    failures: 0,
    problem: dns.problem,
  };
}

export interface TraefikOptions {
  /** Traefik service of the frontend container, e.g. "https-0-<uuid>@docker". */
  service: string;
  certResolver?: string;
  httpEntryPoint?: string;
  httpsEntryPoint?: string;
}

/**
 * Traefik dynamic configuration (HTTP provider) for the domains whose DNS points at Leadhood:
 * an HTTP router that redirects to HTTPS, and an HTTPS router with a Let's Encrypt certificate.
 */
export function traefikConfig(domains: string[], opts: TraefikOptions) {
  const routers: Record<string, unknown> = {};
  for (const domain of [...new Set(domains)].sort()) {
    const id = `vq-domain-${createHash('sha256').update(domain).digest('hex').slice(0, 12)}`;
    const rule = `Host(\`${domain}\`)`;
    routers[`${id}-http`] = {
      rule,
      entryPoints: [opts.httpEntryPoint || 'http'],
      middlewares: ['vq-domain-https'],
      service: opts.service,
    };
    routers[`${id}-https`] = {
      rule,
      entryPoints: [opts.httpsEntryPoint || 'https'],
      service: opts.service,
      tls: { certResolver: opts.certResolver || 'letsencrypt' },
    };
  }
  return {
    http: {
      routers,
      middlewares: {
        'vq-domain-https': {
          redirectScheme: { scheme: 'https', permanent: true },
        },
      },
    },
  };
}
