/**
 * Local-dev safety switch for every outbound message (WhatsApp via Evolution or
 * DoubleTick, Messenger, Instagram). A developer's .env may point at the real
 * Evolution / DoubleTick servers; with WHATSAPP_SEND_DISABLED=true nothing leaves
 * this process except to numbers in WHATSAPP_SEND_ALLOWLIST (comma-separated,
 * any format — compared on digits, last 10 when longer). Unset in production.
 *
 * A blocked send throws, so callers record a failure instead of a fake "sent".
 */
export class OutboundBlockedError extends Error {
  constructor(to: string) {
    super(
      `Outbound blocked by WHATSAPP_SEND_DISABLED (local dev) — ${to || 'recipient'} is not in WHATSAPP_SEND_ALLOWLIST`,
    );
    this.name = 'OutboundBlockedError';
  }
}

const truthy = (v: string | undefined) =>
  /^(1|true|yes|on)$/i.test(String(v ?? '').trim());

const digits = (v: string) =>
  String(v ?? '')
    .split('@')[0]
    .replace(/\D/g, '');

function sameNumber(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.length >= 10 && b.length >= 10 && a.slice(-10) === b.slice(-10);
}

/** Whether sends are blocked in this process (WHATSAPP_SEND_DISABLED). */
export function outboundSendDisabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return truthy(env.WHATSAPP_SEND_DISABLED);
}

/**
 * Throws OutboundBlockedError when sends are disabled and `to` (a phone / JID, or
 * a Messenger / Instagram id) is not allow-listed. A no-op when not disabled.
 */
export function assertOutboundAllowed(
  to: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!outboundSendDisabled(env)) return;
  const want = digits(to ?? '');
  const allowed = String(env.WHATSAPP_SEND_ALLOWLIST ?? '')
    .split(',')
    .map((x) => digits(x))
    .filter(Boolean);
  if (want && allowed.some((a) => sameNumber(a, want))) return;
  throw new OutboundBlockedError(String(to ?? ''));
}
