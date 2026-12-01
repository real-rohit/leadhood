/** WhatsApp Cloud API (Leadhood Meta app) settings. */
export const META_CLOUD_PROVIDER = 'meta_cloud';

export function metaGraphVersion(): string {
  return process.env.META_GRAPH_VERSION?.trim() || 'v23.0';
}

export function metaGraphBaseUrl(): string {
  return `https://graph.facebook.com/${metaGraphVersion()}`;
}

export function metaAppId(): string | undefined {
  return process.env.META_APP_ID?.trim() || undefined;
}

export function metaAppSecret(): string | undefined {
  return process.env.META_APP_SECRET?.trim() || undefined;
}

export function metaWebhookVerifyToken(): string | undefined {
  return process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || undefined;
}

/** Local dev only — never disables Meta Cloud sends when NODE_ENV=production. */
export function isMetaCloudApiDisabled(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.DISABLE_META_CLOUD_API === 'true'
  );
}

/** WABA-based providers (official API, no Evolution session / QR / groups). */
export function isWabaProvider(provider: string | null | undefined): boolean {
  return provider === 'doubletick' || provider === META_CLOUD_PROVIDER;
}
