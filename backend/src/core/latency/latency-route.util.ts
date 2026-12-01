const UUID_RE =
  /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_DIGIT_RE = /\/\d{8,}/g;
const ORG_INSTANCE_RE = /\/org_[0-9a-f-]{20,}_\d+/gi;

export function stripQuery(raw: string): string {
  const q = raw.indexOf('?');
  return q === -1 ? raw : raw.slice(0, q);
}

function pathnameOnly(raw: string): string {
  const s = stripQuery(raw || '/') || '/';
  if (/^https?:\/\//i.test(s)) {
    try {
      return new URL(s).pathname || '/';
    } catch {
      return s;
    }
  }
  return s;
}

function isUsablePath(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw) return false;
  const path = pathnameOnly(raw);
  return path !== '/' && path !== '/api';
}

/**
 * Nest + Fastify `forRoutes('*')` rewrites IncomingMessage.url to `/`.
 * Prefer originalUrl / Fastify routerPath so samples keep the real API.
 */
export function httpRequestPath(req: {
  url?: string;
  originalUrl?: string;
  baseUrl?: string;
  routerPath?: string;
  routeOptions?: { url?: string };
  raw?: { url?: string; originalUrl?: string };
} | null | undefined): string {
  if (!req) return '/';
  const mounted =
    req.baseUrl && req.url ? `${req.baseUrl}${req.url}` : undefined;
  const candidates = [
    req.originalUrl,
    req.raw?.originalUrl,
    req.raw?.url,
    req.url,
    mounted,
    req.routeOptions?.url,
    req.routerPath,
  ];
  for (const c of candidates) {
    if (isUsablePath(c)) return c;
  }
  return candidates.find((c) => typeof c === 'string' && c) || '/';
}

/** Collapse ids so /inbox/uuid and /inbox/other-uuid share one row. */
export function normalizeHttpRoute(raw: string): string {
  let path = pathnameOnly(raw);
  if (path.startsWith('/api/')) path = path.slice(4);
  else if (path === '/api') path = '/';
  path = path
    .replace(UUID_RE, '/:id')
    .replace(ORG_INSTANCE_RE, '/:instance')
    .replace(LONG_DIGIT_RE, '/:id');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path || '/';
}

export function shouldSkipHttpSample(raw: string, method?: string): boolean {
  if (method && method.toUpperCase() === 'OPTIONS') return true;
  const path = stripQuery(raw || '');
  return (
    path.includes('/ops/api-latency') ||
    path.endsWith('/health') ||
    path.includes('/healthz')
  );
}

export function classifyUpstreamHost(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('doubletick')) return 'doubletick';
    if (host.includes('evolution') || host.includes('evo')) return 'evolution';
    if (host.includes('graph.facebook') || host.includes('facebook.com')) {
      return 'meta';
    }
    if (host.includes('instagram')) return 'instagram';
    if (host.includes('meilisearch') || host.includes('search')) {
      return 'product-api';
    }
    return host.replace(/^www\./, '') || 'upstream';
  } catch {
    return 'upstream';
  }
}

export function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx]!;
}
