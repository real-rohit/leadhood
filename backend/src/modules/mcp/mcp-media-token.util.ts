import { createHmac, timingSafeEqual } from 'crypto';

type McpMediaPayload = {
  orgId: string;
  key: string;
  exp: number;
};

function mediaSecret(): string {
  return (
    process.env.MCP_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    'ventaiq-mcp-dev-key'
  );
}

function publicApiBase(): string {
  return (
    process.env.API_PUBLIC_URL ||
    process.env.BACKEND_URL ||
    'http://localhost:4000'
  ).replace(/\/+$/, '');
}

/** Short-lived signed download URL — no JWT cookie required (Claude / MCP clients). */
export function buildMcpMediaDownloadUrl(
  orgId: string,
  storageKey: string,
  ttlSeconds = 6 * 60 * 60,
): string {
  const key = storageKey.replace(/^\/+/, '');
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = signMcpMediaToken({ orgId, key, exp });
  return `${publicApiBase()}/api/mcp/media?token=${encodeURIComponent(token)}`;
}

export function signMcpMediaToken(payload: McpMediaPayload): string {
  const body = Buffer.from(
    JSON.stringify({
      orgId: payload.orgId,
      key: payload.key.replace(/^\/+/, ''),
      exp: payload.exp,
    }),
    'utf8',
  ).toString('base64url');
  const sig = createHmac('sha256', mediaSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyMcpMediaToken(token: string): McpMediaPayload | null {
  const raw = String(token || '').trim();
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!body || !sig) return null;

  const expected = createHmac('sha256', mediaSecret())
    .update(body)
    .digest('base64url');
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as McpMediaPayload;
    if (!parsed?.orgId || !parsed?.key || !parsed?.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      orgId: String(parsed.orgId),
      key: String(parsed.key).replace(/^\/+/, ''),
      exp: Number(parsed.exp),
    };
  } catch {
    return null;
  }
}
