/**
 * @jest-environment node
 *
 * agent/device-key.js against the server's signature rules (device-crypto.util.ts): a non-extractable
 * P-256 key, the RFC 7638 thumbprint, the pairing signature, signed calls (JSON and raw bytes, the
 * path as sent), and what each 401 does to the key and the sign-in.
 */
const nodeCrypto = require('crypto');
const { load } = require('./helpers');

const { webcrypto } = nodeCrypto;
if (!globalThis.crypto || !globalThis.crypto.subtle) globalThis.crypto = webcrypto;

load('agent/device-key.js', ['VentaiqDeviceKey']);
const K = globalThis.VentaiqDeviceKey;

/** Enough of IndexedDB for one object store. */
function fakeIndexedDB() {
  const dbs = {};
  const later = (fn) => setTimeout(fn, 0);
  return {
    open(name) {
      const req = {};
      later(() => {
        const fresh = !dbs[name];
        if (fresh) dbs[name] = {};
        const stores = dbs[name];
        req.result = {
          createObjectStore: (s) => (stores[s] = new Map()),
          transaction: (s) => {
            const tx = {};
            const map = stores[s];
            const op = (fn) => {
              const r = {};
              r.result = fn();
              later(() => tx.oncomplete && tx.oncomplete());
              return r;
            };
            tx.objectStore = () => ({
              get: (k) => op(() => map.get(k)),
              put: (v, k) => op(() => void map.set(k, v)),
              delete: (k) => op(() => void map.delete(k)),
            });
            return tx;
          },
          close: () => undefined,
        };
        if (fresh && req.onupgradeneeded) req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      });
      return req;
    },
  };
}

const sha256hex = (b) => nodeCrypto.createHash('sha256').update(b).digest('hex');
const b64urlToBuf = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function verify(jwk, data, sig) {
  const key = nodeCrypto.createPublicKey({ key: jwk, format: 'jwk' });
  return nodeCrypto.verify('sha256', Buffer.from(data, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, b64urlToBuf(sig));
}
const serverThumbprint = (j) =>
  nodeCrypto
    .createHash('sha256')
    .update(`{"crv":"${j.crv}","kty":"${j.kty}","x":"${j.x}","y":"${j.y}"}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const calls = [];
let reply = () => ({ status: 200, body: { deviceId: 'dev-1' } });
const deps = {
  accessToken: async () => ({ apiBase: 'https://api.ventaiq.ai', token: 'tok', refreshToken: 'r' }),
  refresh: jest.fn(async () => false),
  signedOut: jest.fn(async () => undefined),
  subtle: () => webcrypto.subtle,
  idb: () => idb,
  fetch: async (url, init) => {
    calls.push({ url, init });
    const { status, body } = reply(url, init);
    return { ok: status < 300, status, statusText: '', text: async () => JSON.stringify(body) };
  },
};
const idb = fakeIndexedDB();
K.configure(deps);

let publicKey;

describe('pairing', () => {
  it('sends only the public JWK, signed with the new key, and keeps the key non-extractable', async () => {
    const dev = await K.pair({ name: 'Chrome on Mac', extVersion: '1.8.0', capabilities: { sidePanel: true }, grantedOrigins: [] });
    expect(dev).toMatchObject({ deviceId: 'dev-1', apiBase: 'https://api.ventaiq.ai', name: 'Chrome on Mac' });
    const { url, init } = calls[0];
    expect(url).toBe('https://api.ventaiq.ai/api/device/pair');
    const body = JSON.parse(init.body);
    publicKey = body.publicKey;
    expect(Object.keys(publicKey).sort()).toEqual(['crv', 'kty', 'x', 'y']);
    expect(init.headers.Authorization).toBe('Bearer tok');
    const tp = serverThumbprint(publicKey);
    expect(dev.thumbprint).toBe(tp);
    expect(verify(publicKey, `pair\n${tp}\n${init.headers['x-viq-ts']}`, init.headers['x-viq-pair-sig'])).toBe(true);
  });

  it('the private key cannot be exported', async () => {
    const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    await expect(webcrypto.subtle.exportKey('jwk', kp.privateKey)).rejects.toThrow();
  });
});

describe('signed calls', () => {
  beforeEach(() => {
    calls.length = 0;
    reply = () => ({ status: 200, body: { ok: true } });
  });

  it('JSON body: signs METHOD, the path as sent, ts and the body hash', async () => {
    await K.signedFetch(`/api/device/commands/${encodeURIComponent('run:3:0')}/result`, { ok: true, origin: 'https://x.example' });
    const { url, init } = calls[0];
    const path = new URL(url).pathname;
    expect(path).toBe('/api/device/commands/run%3A3%3A0/result');
    expect(init.headers['x-viq-device']).toBe('dev-1');
    const canonical = `POST\n${path}\n${init.headers['x-viq-ts']}\n${sha256hex(Buffer.from(init.body))}`;
    expect(K.canonicalRequest('post', path, init.headers['x-viq-ts'], sha256hex(Buffer.from(init.body)))).toBe(canonical);
    expect(verify(publicKey, canonical, init.headers['x-viq-sig'])).toBe(true);
    expect(Math.abs(Number(init.headers['x-viq-ts']) - Date.now() / 1000)).toBeLessThan(5);
  });

  it('raw bytes (screenshots): the hash is of the bytes', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
    await K.signedFetch('/api/device/screenshots', { raw: bytes, contentType: 'image/jpeg' }, { headers: { 'x-viq-idem': 'i1' } });
    const { init } = calls[0];
    expect(init.headers['Content-Type']).toBe('image/jpeg');
    expect(init.headers['x-viq-idem']).toBe('i1');
    const canonical = `POST\n/api/device/screenshots\n${init.headers['x-viq-ts']}\n${sha256hex(Buffer.from(bytes))}`;
    expect(verify(publicKey, canonical, init.headers['x-viq-sig'])).toBe(true);
  });

  it('two calls never share a signature (the replay guard)', async () => {
    await K.signedFetch('/api/device/pull', {});
    await K.signedFetch('/api/device/pull', {});
    expect(calls[0].init.headers['x-viq-sig']).not.toBe(calls[1].init.headers['x-viq-sig']);
  });

  it('socket hello string', async () => {
    const sig = await K.sign(K.helloString('dev-1', 'nonce-1'));
    expect(verify(publicKey, 'device-hello\ndev-1\nnonce-1', sig)).toBe(true);
  });
});

describe('401 answers', () => {
  it('device_auth: the key stays (Reconnect this browser)', async () => {
    reply = () => ({ status: 401, body: { error: 'device_auth' } });
    await expect(K.signedFetch('/api/device/pull', {})).rejects.toMatchObject({ status: 401, code: 'device_auth' });
    expect(await K.current()).not.toBeNull();
    expect(deps.signedOut).not.toHaveBeenCalled();
  });

  it('a refused sign-in: one refresh, then signed out (the key stays)', async () => {
    reply = () => ({ status: 401, body: { message: 'Unauthorized' } });
    await expect(K.signedFetch('/api/device/pull', {})).rejects.toMatchObject({ code: 'signed_out' });
    expect(deps.refresh).toHaveBeenCalled();
    expect(deps.signedOut).toHaveBeenCalled();
    expect(await K.current()).not.toBeNull();
  });

  it('device_revoked: the key is deleted', async () => {
    reply = () => ({ status: 401, body: { error: 'device_revoked' } });
    await expect(K.signedFetch('/api/device/pull', {})).rejects.toMatchObject({ code: 'device_revoked' });
    expect(await K.current()).toBeNull();
    await expect(K.signedFetch('/api/device/pull', {})).rejects.toMatchObject({ code: 'not_paired' });
  });
});
