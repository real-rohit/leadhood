import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** Prod host the dev setup script points SSH at (the AWS EC2 box running Coolify). */
export const DEFAULT_PROD_HOST = '';
export const DEFAULT_COOLIFY_URL = '';
/** The device code lives this long; the dev token the script gets lives DEV_TOKEN_TTL_MS. */
export const DEVICE_CODE_TTL_MS = 10 * 60 * 1000;
export const DEV_TOKEN_TTL_MS = 60 * 60 * 1000;
export const DEV_TOKEN_PREFIX = 'vdt_';
/** The host sync request must be signed within this many seconds of the server clock. */
export const HOST_SIGNATURE_SKEW_S = 300;

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');

/** Device code the script keeps secret and polls with. */
export function newDeviceCode(): string {
  return randomBytes(32).toString('base64url');
}

export function newDevToken(): string {
  return DEV_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

// No 0/O/1/I/L: the developer types the code if the link does not open.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** "ABCD-EFGH" */
export function newUserCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** What a person typed → the stored form, or null when it cannot be a code. */
export function normalizeUserCode(input: unknown): string | null {
  const raw = String(input ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (raw.length !== 8 || [...raw].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

const SSH_KEY_TYPES = new Set([
  'ssh-ed25519',
  'sk-ssh-ed25519@openssh.com',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ecdsa-sha2-nistp256@openssh.com',
  'ssh-rsa',
]);

export type ParsedSshKey = { type: string; key: string; comment: string | null; line: string; fingerprint: string };

/**
 * One OpenSSH public key line ("ssh-ed25519 AAAA… comment") → its parts and the SHA256
 * fingerprint `ssh-keygen -lf` prints. Refuses options (from=, command=), private keys, more
 * than one line, and RSA under 3072 bits. The comment is cleaned so it cannot break the
 * authorized_keys line.
 */
export function parseSshPublicKey(input: unknown): ParsedSshKey {
  const text = String(input ?? '').trim();
  if (!text) throw new Error('The public key is empty.');
  if (/PRIVATE KEY/.test(text)) throw new Error('That is a private key. Send only the .pub file.');
  if (/[\r\n]/.test(text)) throw new Error('Send one public key line only.');
  const parts = text.split(/\s+/);
  const [type, key, ...rest] = parts;
  if (!SSH_KEY_TYPES.has(type)) throw new Error(`Unsupported key type "${type}". Use ed25519 (ssh-keygen -t ed25519).`);
  if (!/^[A-Za-z0-9+/]+={0,3}$/.test(key || '')) throw new Error('The key part is not valid base64.');
  const blob = Buffer.from(key, 'base64');
  // The blob starts with the key type as an SSH string; it must match the declared type.
  if (blob.length < 4) throw new Error('The key is too short.');
  const typeLen = blob.readUInt32BE(0);
  if (typeLen > 64 || blob.length < 4 + typeLen || blob.subarray(4, 4 + typeLen).toString('ascii') !== type) {
    throw new Error('The key does not match its type.');
  }
  if (type === 'ssh-ed25519' && blob.length !== 51) throw new Error('This is not a valid ed25519 key.');
  if (type === 'ssh-rsa') {
    // ssh-rsa blob: string type, mpint e, mpint n
    let o = 4 + typeLen;
    const eLen = blob.readUInt32BE(o);
    o += 4 + eLen;
    const nLen = blob.readUInt32BE(o);
    const bits = (nLen - (blob[o + 4] === 0 ? 1 : 0)) * 8;
    if (bits < 3072) throw new Error('RSA keys must be at least 3072 bits. Use ed25519 instead.');
  }
  const comment = rest.join(' ').replace(/[^\w@.+\-: ]/g, '').trim().slice(0, 120) || null;
  const fingerprint = 'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
  return { type, key, comment, line: `${type} ${key}`, fingerprint };
}

/** One authorized_keys line for a developer: no agent/port forwarding to other hosts, tagged. */
export function authorizedKeysLine(publicKey: string, tag: string): string {
  const safeTag = tag.replace(/[^\w@.+\-]/g, '_').slice(0, 80);
  return `no-agent-forwarding,no-X11-forwarding ${publicKey} ventaiq-dev:${safeTag}`;
}

/** HMAC the prod host signs its key-sync request with: hex(HMAC-SHA256(secret, "<ts>\n<host>")). */
export function hostRequestSignature(secret: string, ts: string, host: string): string {
  return createHmac('sha256', secret).update(`${ts}\n${host}`).digest('hex');
}

/** HMAC over the response body so the host can check what it writes came from us. */
export function hostBodySignature(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/**
 * Checks the host's signed request. Returns null when fine, else why it was refused.
 * `nowS` is injectable for tests.
 */
export function checkHostSignature(
  secret: string | undefined,
  ts: unknown,
  host: unknown,
  signature: unknown,
  nowS = Math.floor(Date.now() / 1000),
): string | null {
  if (!secret || secret.length < 32) return 'not_configured';
  const t = String(ts ?? '');
  const h = String(host ?? '');
  if (!/^\d{9,12}$/.test(t) || !h || h.length > 100) return 'bad_request';
  if (Math.abs(nowS - Number(t)) > HOST_SIGNATURE_SKEW_S) return 'stale';
  return safeEqualHex(hostRequestSignature(secret, t, h), String(signature ?? '')) ? null : 'bad_signature';
}

/** Domains a passkey can belong to (WebAuthn RP ids). Env DEV_PASSKEY_RP_IDS overrides. */
export function passkeyRpIds(env?: string): string[] {
  const list = (env || 'ventaiq.ai,ventaiq.si,ventaiq.in,localhost')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(list)];
}

/**
 * The RP id for a browser Origin: the allowed domain the origin's host is, or ends with
 * (app.ventaiq.ai → ventaiq.ai). Null for an origin we do not make passkeys for.
 */
export function rpIdForOrigin(origin: unknown, allowed: string[]): { rpId: string; origin: string } | null {
  let url: URL;
  try {
    url = new URL(String(origin ?? ''));
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) return null;
  const rpId = allowed
    .filter((d) => host === d || host.endsWith(`.${d}`))
    .sort((a, b) => b.length - a.length)[0];
  return rpId ? { rpId, origin: url.origin } : null;
}

/** Clean client info the script sends (hostname, os, user) for the approve screen. */
export function cleanClientInfo(input: unknown): Record<string, string> {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const k of ['hostname', 'os', 'user', 'tool']) {
    const v = typeof src[k] === 'string' ? (src[k] as string).replace(/[^\w@.+\-: /()]/g, '').trim().slice(0, 80) : '';
    if (v) out[k] = v;
  }
  return out;
}
