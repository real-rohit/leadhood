/**
 * Evolution puts its global API key into every webhook body (`apikey`). The CRM never reads it,
 * so drop it (and the same key under other spellings) before the body is saved to
 * whatsapp_webhook_logs or put on a queue: anyone who can read those rows must not get the key.
 */
const SECRET_KEYS = new Set(['apikey', 'apiKey', 'api_key', 'APIKEY']);

export function stripWebhookSecrets<T>(payload: T): T {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
    if (SECRET_KEYS.has(k)) {
      changed = true;
      continue;
    }
    out[k] = v;
  }
  return (changed ? out : payload) as T;
}
