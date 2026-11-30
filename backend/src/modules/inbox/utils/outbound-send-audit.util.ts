/**
 * Client fingerprint stored on outbound CRM messages so we can tell
 * mobile / web / action-card / system apart when a weird send happens.
 */

export const OUTBOUND_CLIENTS = [
  'mobile',
  'web',
  'action_card',
  'system',
  'system_agent',
  'unknown',
] as const;

export type OutboundClient = (typeof OUTBOUND_CLIENTS)[number];

export type OutboundSendAudit = {
  client: OutboundClient;
  clientIp?: string;
  userAgent?: string;
  deviceId?: string;
};

type HeaderBag = Record<string, unknown> | undefined;

function headerValue(
  headers: HeaderBag,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const direct = headers[name] ?? headers[name.toLowerCase()];
  const raw = Array.isArray(direct) ? direct[0] : direct;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed || undefined;
}

function clip(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  return value.length <= max ? value : value.slice(0, max);
}

function parseClient(raw: string | undefined): OutboundClient | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase().replace(/-/g, '_');
  return (OUTBOUND_CLIENTS as readonly string[]).includes(normalized)
    ? (normalized as OutboundClient)
    : undefined;
}

function inferClientFromUserAgent(ua: string | undefined): OutboundClient | undefined {
  if (!ua) return undefined;
  const lower = ua.toLowerCase();
  if (lower.includes('dart/') || lower.startsWith('dio/')) return 'mobile';
  return undefined;
}

export function clientIpFromRequest(req: {
  headers?: HeaderBag;
  ip?: string;
}): string | undefined {
  const xff = headerValue(req.headers, 'x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return clip(first, 64);
  }
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return clip(req.ip.trim(), 64);
  }
  return undefined;
}

export function outboundSendAuditFromRequest(
  req: { headers?: HeaderBag; ip?: string },
  forcedClient?: OutboundClient,
): OutboundSendAudit {
  const ua = clip(headerValue(req?.headers, 'user-agent'), 180);
  const deviceId = clip(headerValue(req?.headers, 'x-device-id'), 64);
  const headerClient = parseClient(headerValue(req?.headers, 'x-client'));
  const client =
    forcedClient ||
    headerClient ||
    inferClientFromUserAgent(ua) ||
    'unknown';

  const audit: OutboundSendAudit = { client };
  const ip = clientIpFromRequest(req || {});
  if (ip) audit.clientIp = ip;
  if (ua) audit.userAgent = ua;
  if (deviceId) audit.deviceId = deviceId;
  return audit;
}

/** Never throw — send path must not fail because fingerprinting broke. */
export function safeOutboundSendAuditFromRequest(
  req: { headers?: HeaderBag; ip?: string } | undefined,
  forcedClient?: OutboundClient,
): OutboundSendAudit | undefined {
  try {
    return outboundSendAuditFromRequest(req || {}, forcedClient);
  } catch {
    return undefined;
  }
}

export function fillOutboundSendAudit(
  extraMetadata: Record<string, unknown> | undefined,
  userId: string,
): OutboundSendAudit {
  const existing = parseClient(
    typeof extraMetadata?.client === 'string'
      ? extraMetadata.client
      : undefined,
  );
  const client: OutboundClient =
    existing ||
    (userId === 'system' || userId === 'system_agent'
      ? userId
      : extraMetadata?.sentVia === 'action_card'
        ? 'action_card'
        : 'unknown');

  const audit: OutboundSendAudit = { client };
  if (typeof extraMetadata?.clientIp === 'string' && extraMetadata.clientIp) {
    audit.clientIp = clip(extraMetadata.clientIp, 64);
  }
  if (typeof extraMetadata?.userAgent === 'string' && extraMetadata.userAgent) {
    audit.userAgent = clip(extraMetadata.userAgent, 180);
  }
  if (typeof extraMetadata?.deviceId === 'string' && extraMetadata.deviceId) {
    audit.deviceId = clip(extraMetadata.deviceId, 64);
  }
  return audit;
}

export function outboundContentPreview(content: string, max = 80): string {
  const flat = String(content || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return '';
  return flat.length <= max ? flat : `${flat.slice(0, max)}…`;
}
