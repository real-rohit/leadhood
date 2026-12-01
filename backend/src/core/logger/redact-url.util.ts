/**
 * Query parameters whose values must never reach the logs. Meta webhook
 * verification sends `hub.verify_token` on GET /api/webhooks/{messenger,
 * instagram,meta-whatsapp}; the others are common secret carriers.
 */
const SECRET_QUERY_KEYS = new Set([
  'hub.verify_token',
  'verify_token',
  'access_token',
  'token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'client_secret',
  'password',
  'signature',
]);

/** Replace secret query values with `[redacted]`; keep path and other params as they are. */
export function redactUrlSecrets(url: string): string {
  if (!url) return url;
  const q = url.indexOf('?');
  if (q === -1) return url;
  const path = url.slice(0, q);
  const hashAt = url.indexOf('#', q);
  const query = hashAt === -1 ? url.slice(q + 1) : url.slice(q + 1, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  const parts = query.split('&').map((pair) => {
    if (!pair) return pair;
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    let key = rawKey;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    } catch {
      /* keep raw key */
    }
    if (eq !== -1 && SECRET_QUERY_KEYS.has(key.toLowerCase())) {
      return `${rawKey}=[redacted]`;
    }
    return pair;
  });
  return `${path}?${parts.join('&')}${hash}`;
}
