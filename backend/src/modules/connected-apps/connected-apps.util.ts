import { createHash, randomBytes } from 'crypto';
import type { McpAppToolInfo } from '../../core/database/schema/mcp_apps.js';
import type { ConnectedAppProvider } from './connected-apps.providers.js';

/** PKCE (S256) verifier + challenge for one sign-in. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/**
 * RFC 9728: the protected resource metadata lives at
 * `<origin>/.well-known/oauth-protected-resource<path>`. Path form first, then the root one.
 */
export function protectedResourceMetadataUrls(mcpUrl: string): string[] {
  const u = new URL(mcpUrl);
  const path = u.pathname.replace(/\/+$/, '');
  const root = `${u.origin}/.well-known/oauth-protected-resource`;
  return path ? [`${root}${path}`, root] : [root];
}

/** RFC 8414 + OpenID discovery URLs for an issuer, most specific first. */
export function authServerMetadataUrls(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/+$/, '');
  return [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/openid-configuration${path}`,
    ...(path ? [`${u.origin}${path}/.well-known/openid-configuration`] : []),
  ];
}

/** The resource the token is for (RFC 8707): the MCP URL without a trailing slash. */
export function resourceFor(mcpUrl: string): string {
  return mcpUrl.replace(/\/+$/, '');
}

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code?: number; message?: string };
  method?: string;
};

/**
 * Reads a Streamable HTTP reply: plain JSON, or an SSE stream whose `data:` events carry
 * JSON-RPC messages. Returns the response for `id` (notifications and other ids are skipped).
 */
export function parseMcpReply(
  contentType: string | null,
  body: string,
  id: string | number,
): JsonRpcMessage | null {
  const messages: JsonRpcMessage[] = [];
  const push = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    try {
      const parsed = JSON.parse(text) as JsonRpcMessage | JsonRpcMessage[];
      if (Array.isArray(parsed)) messages.push(...parsed);
      else messages.push(parsed);
    } catch {
      // not JSON — ignore (keep-alives, comments)
    }
  };
  if ((contentType || '').includes('text/event-stream')) {
    for (const event of body.split(/\r?\n\r?\n/)) {
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      push(data);
    }
  } else {
    push(body);
  }
  return messages.find((m) => m && m.id === id) ?? null;
}

/** Keeps name/title/description of each listed tool, drops anything malformed. */
export function normalizeTools(raw: unknown): McpAppToolInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: McpAppToolInfo[] = [];
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue;
    const tool = t as Record<string, unknown>;
    if (typeof tool.name !== 'string' || !tool.name) continue;
    out.push({
      name: tool.name.slice(0, 128),
      ...(typeof tool.title === 'string' && tool.title
        ? { title: tool.title.slice(0, 200) }
        : {}),
      ...(typeof tool.description === 'string' && tool.description
        ? { description: tool.description.slice(0, 600) }
        : {}),
      ...(tool.inputSchema && typeof tool.inputSchema === 'object' && JSON.stringify(tool.inputSchema).length <= 20_000
        ? { inputSchema: tool.inputSchema as Record<string, unknown> }
        : {}),
    });
  }
  return out;
}

/**
 * The JSON a tools/call returned: structuredContent first, else the first text block that parses
 * as JSON, unwrapping a top-level `data`. Throws with the tool's own words when isError is set.
 */
export function toolResultJson(result: unknown): any {
  const r = (result ?? {}) as Record<string, any>;
  const texts: string[] = Array.isArray(r.content)
    ? r.content.filter((c: any) => c?.type === 'text' && typeof c.text === 'string').map((c: any) => c.text)
    : [];
  if (r.isError) {
    throw new Error((texts.join(' ').trim() || 'The service reported an error').slice(0, 500));
  }
  let value: any = r.structuredContent;
  if (value === undefined) {
    for (const t of texts) {
      try {
        value = JSON.parse(t);
        break;
      } catch {
        // not JSON — try the next block
      }
    }
  }
  if (value === undefined) value = texts.length ? { text: texts.join('\n') } : {};
  return value && typeof value === 'object' && 'data' in value && Object.keys(value).length <= 3
    ? value.data
    : value;
}

/**
 * Checks a settings patch against the provider's fields. Unknown keys and unset values are
 * dropped; a bad value throws with a readable message. Returns only the keys that were given.
 */
export function cleanSettingsPatch(
  provider: ConnectedAppProvider,
  patch: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!patch || typeof patch !== 'object') return out;
  for (const field of provider.settings) {
    if (!(field.key in patch)) continue;
    const value = patch[field.key];
    if (value === undefined) continue;
    if (field.type === 'number') {
      if (value === null || value === '') {
        out[field.key] = null;
        continue;
      }
      const n = Number(value);
      if (!Number.isFinite(n) || n < field.min || n > field.max) {
        throw new Error(
          `${field.key} must be a number from ${field.min} to ${field.max}, or empty for no limit`,
        );
      }
      out[field.key] = Math.round(n);
    } else {
      if (typeof value !== 'string' || !field.options.includes(value)) {
        throw new Error(
          `${field.key} must be one of: ${field.options.join(', ')}`,
        );
      }
      out[field.key] = value;
    }
  }
  return out;
}

/** Seconds-from-now → absolute date, with a small safety margin. */
export function expiresAtFrom(expiresIn: unknown, now = Date.now()): Date | null {
  const n = Number(expiresIn);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(now + Math.max(0, n - 30) * 1000);
}

// ---------------------------------------------------------------- platform-shared connections

/**
 * platform_settings key: per service, the organization whose own connection every other
 * organization uses while it has none of its own. Set by super admins only.
 */
export const CONNECTED_APPS_SHARED_KEY = 'connected_apps_shared';

export type SharedConnectedApps = Record<string, { organizationId: string }>;

/**
 * Services that run only on the one Leadhood account the super admin shares with every
 * organization (owner, 2026-11-29: HeyGen is the Stone eXpert account for the whole platform).
 * Organizations cannot connect their own account; avatars stay per organization
 * (heygen-avatar-owners).
 */
export const PLATFORM_ONLY_CONNECTED_APPS: ReadonlySet<string> = new Set(['heygen']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidLike(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** Reads the stored value: keeps only provider keys with an organization UUID. */
export function parseSharedConnectedApps(raw: unknown): SharedConnectedApps {
  const out: SharedConnectedApps = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-z0-9_-]{1,40}$/.test(key)) continue;
    const orgId =
      v && typeof v === 'object' ? (v as Record<string, unknown>).organizationId : null;
    if (isUuidLike(orgId)) out[key] = { organizationId: orgId.toLowerCase() };
  }
  return out;
}
