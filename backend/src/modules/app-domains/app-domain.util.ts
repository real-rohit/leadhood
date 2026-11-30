import { createHash } from 'node:crypto';
import type { AppDomainBrand } from '../../core/database/schema/app_domains.js';
import {
  isApexDomain,
  systemResolver,
  type DnsCheck,
  type DnsResolver,
} from '../sites/site-domain.util.js';

/**
 * White-label Leadhood: Leadhood on the business's own domain (app.company.com). Same steps as a
 * website's own domain (site-domain.util.ts): DNS → certificate → live. One difference: every
 * app domain points at the same Leadhood app address, so a CNAME alone can't say which business
 * the domain is for. The TXT record with the org's token is therefore always needed.
 */

/** Path the app serves on its own domains, holding the org's token (the API checks it over HTTPS). */
export const APP_DOMAIN_VERIFY_PATH = '/ventaiq-app-domain.txt';

/** TXT record that proves the domain is this org's. */
export const appTxtName = (domain: string) => `_ventaiq-app.${domain}`;

/** "Name / Host" of the TXT record at the DNS provider. */
export function appTxtHost(hostLabel: string): string {
  return hostLabel === '@' ? '_ventaiq-app' : `_ventaiq-app.${hostLabel}`;
}

/** Public, per-org token for the app domain. */
export function appDomainToken(organizationId: string): string {
  return createHash('sha256')
    .update(`ventaiq-app-domain:${organizationId}`)
    .digest('hex')
    .slice(0, 32);
}

const bare = (h: string) => h.toLowerCase().replace(/\.$/, '');

/**
 * Does the domain reach Leadhood's app (a CNAME to the app address, or an A record to the same
 * server) and does the TXT record carry this org's token?
 */
export async function checkAppDns(
  domain: string,
  target: string,
  token: string,
  resolver: DnsResolver = systemResolver,
): Promise<DnsCheck> {
  const [cnames, txt] = await Promise.all([
    resolver.cname(domain).then((l) => l.map(bare)),
    resolver.txt(appTxtName(domain)).then((l) => l.map((v) => v.trim())),
  ]);
  let via: 'cname' | 'txt' | null = cnames.includes(bare(target))
    ? 'cname'
    : null;
  let theirs: string[] = [];
  if (!via) {
    const [ours, found] = await Promise.all([
      resolver.a(target),
      resolver.a(domain),
    ]);
    theirs = found;
    if (found.some((ip) => ours.includes(ip))) via = 'txt';
  }
  const tokenOk = txt.includes(token);
  if (via && tokenOk) return { ok: true, via };
  if (via)
    return {
      ok: false,
      problem: `The domain reaches Leadhood, but the TXT record ${appTxtName(domain)} with your code was not found yet.`,
    };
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
    problem: tokenOk
      ? `The TXT record is right. Now add the ${isApexDomain(domain) ? 'A' : 'CNAME'} record for ${domain}.`
      : 'No DNS record found yet. DNS changes can take from a few minutes to a few hours.',
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
const SHORT_HEX = /^#[0-9a-f]{3}$/i;

/** "#ABC" → "#aabbcc"; anything else that is not #rrggbb → null. */
export function normalizeColor(input: unknown): string | null {
  const v = String(input ?? '').trim();
  if (HEX.test(v)) return v.toLowerCase();
  if (SHORT_HEX.test(v))
    return `#${v
      .slice(1)
      .split('')
      .map((c) => c + c)
      .join('')}`.toLowerCase();
  return null;
}

/** An image address for branding: https:// (or a Leadhood /api/media path), else null. */
export function normalizeImageUrl(input: unknown): string | null {
  const v = String(input ?? '').trim();
  if (!v) return null;
  if (v.startsWith('/api/media/')) return v.slice(0, 1000);
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString().slice(0, 1000) : null;
  } catch {
    return null;
  }
}

export type BrandInput = {
  name?: unknown;
  primaryColor?: unknown;
  logoUrl?: unknown;
  faviconUrl?: unknown;
};

/**
 * Merges a branding change into the saved one. `undefined` keeps a field, `null` or '' clears
 * it. Returns the plain-words error of the first bad value.
 */
export function mergeBrand(
  prev: AppDomainBrand,
  input: BrandInput,
): { brand: AppDomainBrand } | { error: string } {
  const out: AppDomainBrand = { ...prev };
  const cleared = (v: unknown) => v === null || v === '';
  if (input.name !== undefined) {
    if (cleared(input.name)) delete out.name;
    else {
      const name = String(input.name).replace(/\s+/g, ' ').trim();
      if (!name) delete out.name;
      else if (name.length > 60)
        return { error: 'The name can have at most 60 characters' };
      else out.name = name;
    }
  }
  if (input.primaryColor !== undefined) {
    if (cleared(input.primaryColor)) delete out.primaryColor;
    else {
      const c = normalizeColor(input.primaryColor);
      if (!c) return { error: 'Use a colour like #1a73e8' };
      out.primaryColor = c;
    }
  }
  for (const key of ['logoUrl', 'faviconUrl'] as const) {
    if (input[key] === undefined) continue;
    if (cleared(input[key])) delete out[key];
    else {
      const url = normalizeImageUrl(input[key]);
      if (!url) return { error: 'Image addresses must start with https://' };
      out[key] = url;
    }
  }
  return { brand: out };
}

/** The host name of an Origin / Host header value ("https://CRM.Co.in:443" → "crm.co.in"). */
export function hostOf(value: string | null | undefined): string {
  let v = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!v) return '';
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  v = v.split(/[/?#]/)[0];
  return v.replace(/:\d+$/, '').replace(/\.$/, '');
}

/**
 * CORS: may a browser page on `origin` call the API with credentials? Fixed origins (the app's
 * own hosts, localhost in development) and any host under an allowed root are always fine; the
 * business's verified app domains come from `isAppDomain`. With `strict` off, every origin is
 * allowed (the behaviour before the allow-list existed).
 */
export async function corsAllows(
  origin: string | undefined,
  opts: {
    strict: boolean;
    fixed: string[];
    roots: string[];
    isAppDomain: (host: string) => Promise<boolean>;
  },
): Promise<boolean> {
  if (!origin) return true; // same-origin, server-to-server, curl
  if (!opts.strict) return true;
  const host = hostOf(origin);
  if (!host) return false;
  if (opts.fixed.some((o) => hostOf(o) === host)) return true;
  if (host === 'localhost' || host === '127.0.0.1')
    return process.env.NODE_ENV !== 'production';
  if (opts.roots.some((r) => host === r || host.endsWith(`.${r}`))) return true;
  try {
    return await opts.isAppDomain(host);
  } catch {
    return false;
  }
}

/** https://<domain> when the app domain is live, else the Leadhood app address. */
export function appBaseUrl(
  liveDomain: string | null | undefined,
  fallback: string,
): string {
  if (liveDomain) return `https://${liveDomain}`;
  return fallback.replace(/\/+$/, '');
}
