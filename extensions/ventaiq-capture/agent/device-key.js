// VentaIQ Capture 1.8.0 — this browser's device key (WS8 plan §4).
// "Connect this browser" in the side panel makes a non-extractable ECDSA P-256 key with WebCrypto.
// The CryptoKeyPair lives in IndexedDB (viq-device / keys); a structured clone keeps the private key
// non-extractable, so not even this extension can read it out. Only the public JWK goes to VentaIQ.
// Every /api/device/* call is signed with it, on top of the capture sign-in token.
//
// Signed strings (UTF-8, '\n' between parts), the same as device-crypto.util.ts on the server:
//   HTTP call: `${METHOD}\n${path}\n${ts}\n${sha256hex(body)}`  (path as sent, no query string)
//   pairing:   `pair\n${thumbprint}\n${ts}`
//   socket:    `device-hello\n${deviceId}\n${nonce}`
// WebCrypto ECDSA signatures are raw r||s (64 bytes), sent base64url.
const VentaiqDeviceKey = (() => {
  const DB = 'viq-device';
  const STORE = 'keys';
  const KEY = 'current';

  // background.js functions (the sign-in); a spec may replace them with configure().
  const deps = {
    accessToken: () => globalThis.accessToken(),
    refresh: () => globalThis.refreshTokens(),
    signedOut: () => globalThis.signedOut(),
    fetch: (...a) => fetch(...a),
    subtle: () => crypto.subtle,
    idb: () => globalThis.indexedDB,
  };
  function configure(over) {
    Object.assign(deps, over || {});
  }

  // ───────── encoding ─────────
  const utf8 = (s) => new TextEncoder().encode(String(s));
  function b64url(bytes) {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function sha256hex(data) {
    const bytes = typeof data === 'string' ? utf8(data) : data instanceof Uint8Array ? data : new Uint8Array(data || []);
    return hex(await deps.subtle().digest('SHA-256', bytes));
  }

  /** RFC 7638 thumbprint of a P-256 public JWK (crv, kty, x, y in that order), base64url. */
  async function thumbprint(jwk) {
    const canonical = `{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`;
    return b64url(await deps.subtle().digest('SHA-256', utf8(canonical)));
  }

  const canonicalRequest = (method, path, ts, bodyHashHex) => `${String(method).toUpperCase()}\n${String(path).split('?')[0]}\n${ts}\n${bodyHashHex}`;
  const pairString = (tp, ts) => `pair\n${tp}\n${ts}`;
  const helloString = (deviceId, nonce) => `device-hello\n${deviceId}\n${nonce}`;

  // ───────── IndexedDB ─────────
  function db() {
    return new Promise((resolve, reject) => {
      const req = deps.idb().open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idb(mode, fn) {
    const d = await db();
    try {
      return await new Promise((resolve, reject) => {
        const tx = d.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      d.close();
    }
  }
  const load = () => idb('readonly', (s) => s.get(KEY));
  const save = (rec) => idb('readwrite', (s) => s.put(rec, KEY));
  const remove = () => idb('readwrite', (s) => s.delete(KEY));

  let cache;
  async function record() {
    if (cache !== undefined) return cache;
    try {
      cache = (await load()) || null;
    } catch {
      cache = null;
    }
    return cache;
  }

  /** The paired device of this browser (no key material): {deviceId, apiBase, name, thumbprint, pairedAt} or null. */
  async function current() {
    const r = await record();
    if (!r || !r.deviceId || !r.keyPair) return null;
    return { deviceId: r.deviceId, apiBase: r.apiBase, name: r.name, thumbprint: r.thumbprint, pairedAt: r.pairedAt };
  }

  async function signWith(privateKey, str) {
    const sig = await deps.subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, utf8(str));
    return b64url(sig);
  }

  async function sign(str) {
    const r = await record();
    if (!r || !r.keyPair) throw Object.assign(new Error('This browser is not connected to VentaIQ.'), { code: 'not_paired' });
    return signWith(r.keyPair.privateKey, str);
  }

  async function readBody(res) {
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return { message: text.slice(0, 300) };
    }
  }

  function errorCode(body) {
    if (!body) return '';
    if (typeof body.error === 'string') return body.error;
    if (body.error && typeof body.error.code === 'string') return body.error.code;
    if (typeof body.code === 'string') return body.code;
    return '';
  }

  function httpError(res, body) {
    const msg = (body && ((body.error && body.error.message) || body.message)) || `${res.status} ${res.statusText || ''}`.trim();
    const err = new Error(Array.isArray(msg) ? msg.join(', ') : String(msg));
    err.status = res.status;
    err.code = errorCode(body);
    err.body = body;
    return err;
  }

  /**
   * Pairs this browser (a trusted click in the panel). A new key every time; an older key of this
   * browser is replaced only after VentaIQ accepted the new one.
   */
  async function pair({ name, extVersion, capabilities, grantedOrigins }) {
    const s = await deps.accessToken();
    const kp = await deps.subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const full = await deps.subtle().exportKey('jwk', kp.publicKey);
    const publicKey = { kty: 'EC', crv: 'P-256', x: full.x, y: full.y };
    const tp = await thumbprint(publicKey);
    const ts = Math.floor(Date.now() / 1000);
    const pairSig = await signWith(kp.privateKey, pairString(tp, ts));
    const body = JSON.stringify({ publicKey, name: String(name || 'Chrome').slice(0, 80), extVersion, capabilities: capabilities || {}, grantedOrigins: grantedOrigins || [] });
    const res = await deps.fetch(`${s.apiBase}/api/device/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${s.token}`,
        'x-viq-ts': String(ts),
        'x-viq-pair-sig': pairSig,
      },
      body,
    });
    const out = await readBody(res);
    if (!res.ok) throw httpError(res, out);
    if (!out || typeof out.deviceId !== 'string') throw new Error('VentaIQ did not return a device id.');
    const rec = { deviceId: out.deviceId, apiBase: s.apiBase, name: String(name || 'Chrome').slice(0, 80), thumbprint: tp, pairedAt: Date.now(), keyPair: kp };
    await save(rec);
    cache = rec;
    return current();
  }

  /** Deletes the key of this browser (Disconnect, or VentaIQ said the device was revoked). */
  async function forget() {
    cache = null;
    await remove().catch(() => undefined);
  }

  /**
   * A signed POST to /api/device/*. body: an object (JSON) or {raw: Uint8Array, contentType}.
   * 401 {error:'device_auth'} → err.code 'device_auth' (the key stays; the panel says "Reconnect
   * this browser"). 401 {error:'device_revoked'} → the key is deleted. Any other 401 is the sign-in:
   * one refresh, then signed out.
   */
  async function signedFetch(path, body, opts = {}) {
    const rec = await record();
    if (!rec || !rec.keyPair) throw Object.assign(new Error('This browser is not connected to VentaIQ.'), { code: 'not_paired' });
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = await deps.accessToken();
      if (s.apiBase !== rec.apiBase) throw Object.assign(new Error('This browser was connected to another VentaIQ server. Connect it again.'), { code: 'other_server' });
      const url = new URL(`${s.apiBase}${path}`);
      const raw = body && body.raw instanceof Uint8Array;
      const payload = raw ? body.raw : utf8(JSON.stringify(body == null ? {} : body));
      const ts = Math.floor(Date.now() / 1000);
      const sig = await signWith(rec.keyPair.privateKey, canonicalRequest('POST', url.pathname, ts, await sha256hex(payload)));
      const res = await deps.fetch(url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': raw ? body.contentType || 'application/octet-stream' : 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${s.token}`,
          'x-viq-device': rec.deviceId,
          'x-viq-ts': String(ts),
          'x-viq-sig': sig,
          ...(opts.headers || {}),
        },
        body: payload,
      });
      // 1.10.0: a binary answer (a Flow job's reference photo) comes back as bytes.
      if (res.ok && opts.binary) return { bytes: new Uint8Array(await res.arrayBuffer()), mime: (res.headers.get('content-type') || '').split(';')[0] };
      const out = await readBody(res);
      if (res.ok) return out;
      const err = httpError(res, out);
      if (res.status === 401) {
        if (err.code === 'device_revoked') {
          await forget();
          throw err;
        }
        if (err.code === 'device_auth') throw err;
        if (attempt === 0 && s.refreshToken && (await deps.refresh())) continue;
        await deps.signedOut();
        err.code = 'signed_out';
      }
      throw err;
    }
    throw Object.assign(new Error('VentaIQ sign-in expired. Press Connect again.'), { code: 'signed_out' });
  }

  return { configure, current, pair, sign, signedFetch, forget, thumbprint, sha256hex, b64url, canonicalRequest, pairString, helloString };
})();
