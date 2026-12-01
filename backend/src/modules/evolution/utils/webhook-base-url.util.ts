/**
 * Which public API hosts a WhatsApp webhook may be pointed at. BACKEND_URL is always allowed;
 * WEBHOOK_BASE_URLS (comma list) adds others, e.g. a new domain while numbers move over one by one.
 * Anything else is refused, so a webhook can never be sent to a host we don't run.
 */
export function normalizeBaseUrl(url: string): string {
  return url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api$/, '');
}

export function allowedWebhookBaseUrls(
  backendUrl: string | undefined,
  extra: string | undefined,
): string[] {
  const all = [backendUrl, ...(extra || '').split(',')]
    .map((u) => (u ? normalizeBaseUrl(u) : ''))
    .filter(Boolean);
  return [...new Set(all)];
}

/** Returns the normalized base, or null when it is not on the allowed list. */
export function resolveWebhookBaseUrl(
  requested: string | undefined,
  allowed: string[],
): string | null {
  if (!allowed.length) return null;
  if (!requested) return allowed[0];
  const base = normalizeBaseUrl(requested);
  return allowed.includes(base) ? base : null;
}

export function webhookUrlFor(
  provider: string,
  base: string,
  providerInstanceId: string,
): string {
  return provider === 'doubletick'
    ? `${base}/api/webhooks/doubletick/${providerInstanceId}`
    : `${base}/api/webhooks/evolution`;
}

export function webhookHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}
