/**
 * Device signatures (WS8 plan §4). Pure: node:crypto only.
 *
 * The extension makes a non-extractable ECDSA P-256 key with WebCrypto and sends only the public JWK.
 * WebCrypto signs ECDSA as raw r||s (IEEE P1363, 64 bytes), so verification uses that encoding.
 *
 * Signed strings (UTF-8, '\n' between parts):
 * - every HTTP call: `${METHOD}\n${path}\n${ts}\n${sha256hex(body)}` (path without query string)
 * - pairing:         `pair\n${thumbprint}\n${ts}`
 * - socket hello:    `device-hello\n${deviceId}\n${nonce}`
 */
import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
  type KeyObject,
} from 'node:crypto';
import { NONCE_BYTES, SIG_SKEW_S } from './device.constants.js';

export interface P256PublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

export function base64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function fromBase64url(s: string): Buffer {
  const str = String(s || '');
  if (!B64URL.test(str)) throw new Error('not base64url');
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

export const sha256hex = (data: string | Buffer | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');

/** A P-256 public JWK with only the four public members, or null (private `d`, other curves refused). */
export function normalizePublicJwk(input: unknown): P256PublicJwk | null {
  if (!input || typeof input !== 'object') return null;
  const j = input as Record<string, unknown>;
  if (j.kty !== 'EC' || j.crv !== 'P-256') return null;
  if ('d' in j) return null;
  const x = String(j.x ?? '');
  const y = String(j.y ?? '');
  if (!B64URL.test(x) || !B64URL.test(y)) return null;
  try {
    if (fromBase64url(x).length !== 32 || fromBase64url(y).length !== 32)
      return null;
  } catch {
    return null;
  }
  const jwk: P256PublicJwk = { kty: 'EC', crv: 'P-256', x, y };
  try {
    importPublicJwk(jwk);
  } catch {
    return null;
  }
  return jwk;
}

export function importPublicJwk(jwk: P256PublicJwk): KeyObject {
  return createPublicKey({ key: { ...jwk }, format: 'jwk' });
}

/** RFC 7638 thumbprint (required members in lexicographic order, no spaces), base64url. */
export function jwkThumbprint(jwk: P256PublicJwk): string {
  const canonical = `{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`;
  return base64url(createHash('sha256').update(canonical, 'utf8').digest());
}

/** The string an HTTP call signs. `path` is the request path without the query string. */
export function canonicalRequest(
  method: string,
  path: string,
  ts: string | number,
  body: string | Buffer | Uint8Array | null | undefined,
): string {
  const p = String(path || '').split('?')[0];
  return `${String(method || '').toUpperCase()}\n${p}\n${ts}\n${sha256hex(body ?? '')}`;
}

export const pairString = (thumbprint: string, ts: string | number) =>
  `pair\n${thumbprint}\n${ts}`;

export const helloString = (deviceId: string, nonce: string) =>
  `device-hello\n${deviceId}\n${nonce}`;

/** ECDSA-SHA256 over `data` with raw r||s `sigB64url`. Never throws. */
export function verifySignature(
  jwk: P256PublicJwk | Record<string, unknown>,
  data: string,
  sigB64url: string,
): boolean {
  try {
    const sig = fromBase64url(sigB64url);
    if (sig.length !== 64) return false;
    const key = importPublicJwk(jwk as P256PublicJwk);
    return verify(
      'sha256',
      Buffer.from(data, 'utf8'),
      { key, dsaEncoding: 'ieee-p1363' },
      sig,
    );
  } catch {
    return false;
  }
}

/** The order of the P-256 group. */
const P256_N = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');

/**
 * The replay key of a raw r||s signature. ECDSA signatures are malleable: (r, n−s) verifies too,
 * so the key uses the low form of s (min(s, n−s)); a rewritten copy of a seen signature has the
 * same key. WebCrypto signs with either form, so high-s signatures are not refused.
 */
export function signatureReplayKey(sigB64url: string): string | null {
  try {
    const sig = fromBase64url(sigB64url);
    if (sig.length !== 64) return null;
    const r = sig.subarray(0, 32).toString('hex');
    const s = BigInt(`0x${sig.subarray(32).toString('hex')}`);
    const low = s > P256_N / BigInt(2) ? P256_N - s : s;
    return sha256hex(`${r}:${low.toString(16).padStart(64, '0')}`);
  } catch {
    return null;
  }
}

/** Is a unix-seconds timestamp within ±SIG_SKEW_S of now? */
export function tsWithinSkew(
  ts: string | number | undefined,
  nowMs = Date.now(),
  skewS = SIG_SKEW_S,
): boolean {
  const s = String(ts ?? '');
  if (!/^\d{9,11}$/.test(s)) return false;
  return Math.abs(nowMs / 1000 - Number(s)) <= skewS;
}

export const newNonce = (bytes = NONCE_BYTES) => base64url(randomBytes(bytes));

/** Timing-safe compare of two hex / base64url strings. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(String(b ?? ''), 'utf8');
  if (x.length !== y.length || !x.length) return false;
  return timingSafeEqual(x, y);
}
