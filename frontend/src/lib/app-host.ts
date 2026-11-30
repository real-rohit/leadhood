/**
 * White-label CRM: a business can open Leadhood on its own domain (crm.company.com). These pure
 * helpers are shared by the proxy (server) and the browser: is a host one of Leadhood's own, and
 * what branding does a business's app domain show.
 */

/** Branding of an app domain, as GET /public/app-domains/by-host returns it. */
export interface AppBranding {
  organizationId: string;
  domain: string;
  live: boolean;
  token: string;
  name: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string | null;
}

/** The app's own domains (never a business's domain). */
function appDomains(): string[] {
  return (process.env.NEXT_PUBLIC_API_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

/** "CRM.Company.in:443." → "crm.company.in". */
export function cleanHost(host: string | null | undefined): string {
  return String(host || '')
    .toLowerCase()
    .split(':')[0]
    .replace(/\.$/, '');
}

/**
 * Leadhood's own hosts: localhost, IPs, single labels, the sites root and the app's own domains.
 * Anything else may be a business's own domain (an app domain or a website domain).
 */
export function isVentaiqHost(rawHost: string | null | undefined): boolean {
  const host = cleanHost(rawHost);
  if (!host || host === 'localhost' || /^[\d.]+$/.test(host) || !host.includes('.')) return true;
  if (host.endsWith('.ngrok-free.app') || host.endsWith('.vercel.app')) return true;
  const root = (process.env.NEXT_PUBLIC_SITES_ROOT_DOMAIN || '').toLowerCase();
  if (root && (host === root || host.endsWith(`.${root}`))) return true;
  return appDomains().some((d) => host === d || host.endsWith(`.${d}`));
}

/** Paths a business's app domain serves; anything else (the Leadhood homepage, pricing…) goes to /login. */
const APP_PATHS = ['/manifest.webmanifest', '/robots.txt', '/login', '/invite', '/auth', '/dashboard', '/f/', '/catalog', '/mcp', '/blog-preview', '/site-preview'];

export function isAppPath(pathname: string): boolean {
  return APP_PATHS.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

/** The API base the server-side code calls. */
export function serverApiBase(): string {
  return (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(
    /\/+$/,
    '',
  );
}

/** Reads a host's branding (null when it is not a business's app domain or on any error). */
export async function fetchAppBranding(apiBase: string, host: string, timeoutMs = 2500): Promise<AppBranding | null> {
  if (isVentaiqHost(host)) return null;
  try {
    const res = await fetch(`${apiBase.replace(/\/+$/, '')}/public/app-domains/by-host?host=${encodeURIComponent(cleanHost(host))}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<AppBranding>;
    return body && typeof body.organizationId === 'string' ? (body as AppBranding) : null;
  } catch {
    return null;
  }
}

/** #rrggbb → the same colour a little darker (button hover). */
export function darken(hex: string, amount = 0.12): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (shift: number) => Math.max(0, Math.round(((n >> shift) & 255) * (1 - amount)));
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/** #rrggbb at the given alpha (light backgrounds), as a CSS color-mix(). */
export function withAlpha(hex: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  return `color-mix(in srgb, ${hex} ${Math.round(alpha * 100)}%, transparent)`;
}

/** A logo address from the API: Leadhood media paths are made absolute against the API origin. */
export function absoluteMediaUrl(url: string | null | undefined, apiBase: string): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/api/')) {
    try {
      return `${new URL(apiBase).origin}${url}`;
    } catch {
      return url;
    }
  }
  return url;
}
