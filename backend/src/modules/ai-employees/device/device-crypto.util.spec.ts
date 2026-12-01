import { webcrypto } from 'node:crypto';
import {
  base64url,
  canonicalRequest,
  fromBase64url,
  helloString,
  jwkThumbprint,
  normalizePublicJwk,
  pairString,
  safeEqual,
  signatureReplayKey,
  tsWithinSkew,
  verifySignature,
  type P256PublicJwk,
} from './device-crypto.util.js';

const subtle = webcrypto.subtle;

async function newKey() {
  // Same call as the extension: non-extractable private key, public key exported as JWK.
  const pair = (await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  )) as webcrypto.CryptoKeyPair;
  const jwk = (await subtle.exportKey('jwk', pair.publicKey)) as Record<string, unknown>;
  const sign = async (s: string) =>
    base64url(
      new Uint8Array(
        await subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          pair.privateKey,
          new TextEncoder().encode(s),
        ),
      ),
    );
  return { jwk, sign };
}

describe('device-crypto.util', () => {
  it('verifies a WebCrypto signature over the canonical request', async () => {
    const { jwk, sign } = await newKey();
    const pub = normalizePublicJwk(jwk) as P256PublicJwk;
    expect(pub).toBeTruthy();
    const body = JSON.stringify({ panelOpen: true });
    const ts = Math.floor(Date.now() / 1000);
    const data = canonicalRequest('post', '/api/device/pull?x=1', ts, body);
    expect(data.startsWith('POST\n/api/device/pull\n')).toBe(true);
    const sig = await sign(data);
    expect(verifySignature(pub, data, sig)).toBe(true);
  });

  it('refuses a tampered body, path or timestamp', async () => {
    const { jwk, sign } = await newKey();
    const pub = normalizePublicJwk(jwk) as P256PublicJwk;
    const ts = Math.floor(Date.now() / 1000);
    const sig = await sign(canonicalRequest('POST', '/api/device/pull', ts, '{"a":1}'));
    expect(verifySignature(pub, canonicalRequest('POST', '/api/device/pull', ts, '{"a":2}'), sig)).toBe(false);
    expect(verifySignature(pub, canonicalRequest('POST', '/api/device/stop', ts, '{"a":1}'), sig)).toBe(false);
    expect(verifySignature(pub, canonicalRequest('POST', '/api/device/pull', ts + 1, '{"a":1}'), sig)).toBe(false);
    expect(verifySignature(pub, canonicalRequest('POST', '/api/device/pull', ts, '{"a":1}'), 'bad!')).toBe(false);
  });

  it('refuses another key', async () => {
    const a = await newKey();
    const b = await newKey();
    const s = helloString('dev-1', 'nonce');
    expect(verifySignature(normalizePublicJwk(b.jwk)!, s, await a.sign(s))).toBe(false);
  });

  it('thumbprint is stable and ignores extra members', async () => {
    const { jwk } = await newKey();
    const pub = normalizePublicJwk({ ...jwk, ext: true, key_ops: ['verify'] })!;
    expect(jwkThumbprint(pub)).toBe(jwkThumbprint(normalizePublicJwk(jwk)!));
    expect(jwkThumbprint(pub)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('RFC 7638 thumbprint of a known key', () => {
    // RFC 7638 §3.1 uses RSA; for EC we check the canonical member order instead.
    const jwk: P256PublicJwk = { kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43) };
    const t1 = jwkThumbprint(jwk);
    const t2 = jwkThumbprint({ y: jwk.y, x: jwk.x, crv: 'P-256', kty: 'EC' });
    expect(t1).toBe(t2);
  });

  it('normalizePublicJwk refuses private keys, other curves and junk', async () => {
    const { jwk } = await newKey();
    expect(normalizePublicJwk({ ...jwk, d: 'secret' })).toBeNull();
    expect(normalizePublicJwk({ ...jwk, crv: 'P-384' })).toBeNull();
    expect(normalizePublicJwk({ kty: 'RSA' })).toBeNull();
    expect(normalizePublicJwk(null)).toBeNull();
    expect(normalizePublicJwk({ kty: 'EC', crv: 'P-256', x: 'zz', y: 'zz' })).toBeNull();
  });

  it('pair string proves possession', async () => {
    const { jwk, sign } = await newKey();
    const pub = normalizePublicJwk(jwk)!;
    const ts = Math.floor(Date.now() / 1000);
    const s = pairString(jwkThumbprint(pub), ts);
    expect(verifySignature(pub, s, await sign(s))).toBe(true);
  });

  it('timestamp skew is ±120 s', () => {
    const now = 1_800_000_000_000;
    expect(tsWithinSkew(1_800_000_000, now)).toBe(true);
    expect(tsWithinSkew(1_800_000_000 - 120, now)).toBe(true);
    expect(tsWithinSkew(1_800_000_000 - 121, now)).toBe(false);
    expect(tsWithinSkew(1_800_000_000 + 121, now)).toBe(false);
    expect(tsWithinSkew('abc', now)).toBe(false);
    expect(tsWithinSkew(undefined, now)).toBe(false);
  });

  it('a rewritten (r, n-s) copy of a signature still verifies but has the same replay key', async () => {
    const { jwk, sign } = await newKey();
    const data = canonicalRequest('POST', '/api/device/holds/h1/decide', String(Math.floor(Date.now() / 1000)), '{}');
    const sig = await sign(data);
    const raw = fromBase64url(sig);
    const n = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
    const s = BigInt(`0x${raw.subarray(32).toString('hex')}`);
    const flipped = Buffer.concat([raw.subarray(0, 32), Buffer.from((n - s).toString(16).padStart(64, '0'), 'hex')]);
    const twin = base64url(flipped);
    expect(twin).not.toBe(sig);
    expect(verifySignature(jwk, data, twin)).toBe(true);
    expect(signatureReplayKey(twin)).toBe(signatureReplayKey(sig));
    expect(signatureReplayKey('short')).toBeNull();
  });

  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'ab')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
  });
});
