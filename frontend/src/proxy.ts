import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isAppPath } from '@/lib/app-host';

/**
 * Org websites live at {subdomain}.<NEXT_PUBLIC_SITES_ROOT_DOMAIN>. Requests to such a host are
 * rewritten to /site/{subdomain}/…; the app's own hosts are untouched. On the app host,
 * /site/{sub} redirects to the subdomain so each page has one canonical URL. Without the env
 * var (local dev), /site/{sub} is served as is.
 *
 * G11.6: a site can also live on the business's own domain (blog.company.com). Such a host is
 * looked up in the API and served the same way; once the domain is live, the Leadhood address
 * redirects there. Lookups are cached in memory for a minute.
 *
 * White-label CRM: a business can also open the CRM itself on its own domain (crm.company.com).
 * Such a host serves the app pages (login, dashboard, invite…), sends every other page to
 * /login, and answers /ventaiq-app-domain.txt with the business's code (the API checks it over
 * HTTPS before the domain goes live). The login page and app shell read its branding.
 */
const ROOT = (process.env.NEXT_PUBLIC_SITES_ROOT_DOMAIN || '').toLowerCase();
const NOT_SITES = new Set(['www', 'app', 'api', 'admin']);
/** The app's own domains (never a business's domain). */
const APP_DOMAINS = (process.env.NEXT_PUBLIC_API_DOMAINS || '')
  .split(',')
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean);
/** Each site serves its domain token here, on every host (the API checks it over HTTPS). */
const VERIFY_PATH = '/ventaiq-domain.txt';
/** Each business's app domain serves its code here (the API checks it over HTTPS). */
const APP_VERIFY_PATH = '/ventaiq-app-domain.txt';
const TTL_MS = 60_000;
const MAX_ENTRIES = 5000;

const cache = new Map<string, { value: string | null; until: number }>();

function apiBase() {
  return (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(
    /\/+$/,
    '',
  );
}

/** One cached API answer (null on 404 or any error, so a down API never breaks a page). */
async function cached(key: string, path: string, pick: (body: Record<string, unknown>) => string | null) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  let value: string | null = null;
  try {
    const res = await fetch(`${apiBase()}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (res.ok) value = pick((await res.json()) as Record<string, unknown>);
  } catch {
    value = hit?.value ?? null;
  }
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, { value, until: Date.now() + TTL_MS });
  return value;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** The site's live own domain, if any. */
const liveDomainOf = (sub: string) =>
  cached(`d:${sub}`, `/public/sites/${encodeURIComponent(sub)}/domain`, (b) => str(b.domain));

/**
 * The site a business's own domain serves, if any, and (for an extra domain, workstream D) the
 * landing page it opens at its root. Cached as "sub" or "sub|/page".
 */
const siteOfHost = async (host: string) => {
  const value = await cached(`h:${host}`, `/public/sites/by-host?host=${encodeURIComponent(host)}`, (b) => {
    const sub = str(b.subdomain);
    if (!sub) return null;
    const root = str(b.rootPath);
    return root && /^\/[a-z0-9/-]+$/.test(root) ? `${sub}|${root}` : sub;
  });
  if (!value) return null;
  const [sub, rootPath] = value.split('|');
  return { sub, rootPath: rootPath || null };
};

/** The code of a business's app domain (crm.company.com), if the host is one. */
const appDomainToken = (host: string) =>
  cached(`a:${host}`, `/public/app-domains/by-host?host=${encodeURIComponent(host)}`, (b) => str(b.token));

function isOwnHost(host: string) {
  if (!host || host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return true;
  if (host === ROOT || host.endsWith(`.${ROOT}`)) return true;
  return APP_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function rewriteToSite(request: NextRequest, sub: string, rootPath: string | null = null) {
  const { pathname } = request.nextUrl;
  const url = request.nextUrl.clone();
  // An extra domain can open a landing page at its root (offer.company.com → /diwali-offer).
  const target = pathname === '/' && rootPath ? rootPath : pathname;
  url.pathname = `/site/${sub}${target === '/' ? '' : target}`;
  return NextResponse.rewrite(url);
}

export async function proxy(request: NextRequest) {
  const host = (request.headers.get('host') || '').toLowerCase().split(':')[0].replace(/\.$/, '');
  const { pathname, search } = request.nextUrl;

  // White-label CRM: the business's own app domain serves the app only.
  if (!isOwnHost(host)) {
    const token = await appDomainToken(host);
    if (token) {
      if (pathname === APP_VERIFY_PATH)
        return new NextResponse(`${token}\n`, {
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
        });
      if (!isAppPath(pathname)) {
        const url = request.nextUrl.clone();
        url.pathname = '/login';
        url.search = '';
        return NextResponse.redirect(url, 307);
      }
      return NextResponse.next();
    }
  }

  if (!ROOT) return NextResponse.next();

  if (host.endsWith(`.${ROOT}`)) {
    const sub = host.slice(0, -(ROOT.length + 1));
    if (!sub || sub.includes('.') || NOT_SITES.has(sub)) return NextResponse.next();
    // G11.6: once the own domain is live, it is the one address.
    if (pathname !== VERIFY_PATH) {
      const domain = await liveDomainOf(sub);
      if (domain) return NextResponse.redirect(`https://${domain}${pathname}${search}`, 308);
    }
    return rewriteToSite(request, sub);
  }

  const match = pathname.match(/^\/site\/([a-z0-9-]+)(\/.*)?$/);
  if (match && isOwnHost(host)) {
    return NextResponse.redirect(`https://${match[1]}.${ROOT}${match[2] || '/'}${search}`, 308);
  }

  // G11.6: a business's own domain pointing at Leadhood.
  if (!isOwnHost(host)) {
    const hit = await siteOfHost(host);
    if (hit) return rewriteToSite(request, hit.sub, hit.rootPath);
  }
  return NextResponse.next();
}

export const config = {
  // Skip Next internals and static files.
  matcher: ['/((?!_next/|i18n/|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|js|map|woff2?|apk)$).*)'],
};
