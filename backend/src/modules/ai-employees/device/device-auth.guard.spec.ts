import { webcrypto } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { DeviceAuthGuard, signedBodyOf } from './device-auth.guard.js';
import { base64url, canonicalRequest, normalizePublicJwk } from './device-crypto.util.js';
import { fakeDb } from './test-utils/fake-device-db.js';

const subtle = webcrypto.subtle;

async function keypair() {
  const pair = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;
  const jwk = normalizePublicJwk(await subtle.exportKey('jwk', pair.publicKey))!;
  const sign = async (s: string) =>
    base64url(new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(s))));
  return { jwk, sign };
}

const ORG = 'o1';
const USER = 'u1';
const DEVICE_ID = '22222222-2222-2222-2222-222222222222';

async function setup(over: {
  actor?: Record<string, unknown> | null;
  key?: Record<string, unknown> | null;
  device?: Record<string, unknown> | null;
  role?: string | null;
  blocked?: boolean;
  replayOk?: boolean;
} = {}) {
  const { jwk, sign } = await keypair();
  const device = over.device === null ? null : { id: DEVICE_ID, organizationId: ORG, userId: USER, publicKey: jwk, revokedAt: null, ...(over.device ?? {}) };
  const keyRow = over.key === null ? [] : [{ clientType: 'capture', name: 'Leadhood Capture OAuth · abc.chromiumapp.org', scopes: ['leads.write', 'products.write', 'browser_bridge'], revokedAt: null, ...(over.key ?? {}) }];
  const { database } = fakeDb([keyRow]);
  const authn = {
    authenticate: jest.fn().mockResolvedValue(
      over.actor === null ? null : { organizationId: ORG, userId: USER, role: 'owner', apiKeyId: 'k1', clientType: 'capture', ...(over.actor ?? {}) },
    ),
  };
  const moduleRef = { get: jest.fn().mockReturnValue(authn) };
  const registry = {
    get: jest.fn().mockResolvedValue(device),
    claimSignature: jest.fn().mockResolvedValue(over.replayOk ?? true),
    revokeAllForUser: jest.fn().mockResolvedValue(1),
  };
  const role = over.role === undefined ? 'owner' : over.role;
  const access = {
    memberRole: jest.fn().mockResolvedValue(role),
    memberState: jest.fn().mockResolvedValue({ role, blocked: !!over.blocked }),
  };
  const guard = new DeviceAuthGuard({ getAllAndOverride: () => false } as never, moduleRef as never, database, registry as never, access as never);
  const body = '{"panelOpen":true}';
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await sign(canonicalRequest('POST', '/api/device/pull', ts, body));
  const req = {
    method: 'POST',
    url: '/api/device/pull?x=1',
    headers: { authorization: 'Bearer t', 'x-viq-device': DEVICE_ID, 'x-viq-ts': ts, 'x-viq-sig': sig },
    rawBody: Buffer.from(body),
    body: JSON.parse(body),
  };
  return { guard, req, registry, access, sign, ts };
}

const expect401 = async (p: Promise<unknown>, error = 'device_auth') => {
  await expect(p).rejects.toBeInstanceOf(UnauthorizedException);
  await p.catch((e: UnauthorizedException) => expect(e.getResponse()).toMatchObject({ error }));
};

describe('DeviceAuthGuard', () => {
  it('accepts a signed call from the key member’s own device', async () => {
    const { guard, req } = await setup();
    const ctx = await guard.authenticate(req as never, false);
    expect(ctx).toMatchObject({ organizationId: ORG, userId: USER, role: 'owner', apiKeyId: 'k1' });
    expect(ctx.device?.id).toBe(DEVICE_ID);
  });

  it('refuses a non-capture key', async () => {
    const { guard, req } = await setup({ actor: { clientType: 'claude' } });
    await expect401(guard.authenticate(req as never, false), 'token_invalid');
  });

  it('refuses a legacy capture key (name only, other client type)', async () => {
    const { guard, req } = await setup({ key: { clientType: 'custom', name: 'x.chromiumapp.org' } });
    await expect401(guard.authenticate(req as never, false), 'token_invalid');
  });

  it('refuses a capture key without browser_bridge, whatever its name or other scopes (R7)', async () => {
    // A token from before R7: the OAuth name alone no longer opens the bridge.
    const old = await setup({ key: { scopes: ['leads.write', 'products.write'] } });
    await expect401(old.guard.authenticate(old.req as never, false), 'token_invalid');
    // `*` never implies the bridge.
    const star = await setup({ key: { scopes: ['*'] } });
    await expect401(star.guard.authenticate(star.req as never, false), 'token_invalid');
    const none = await setup({ key: { scopes: null } });
    await expect401(none.guard.authenticate(none.req as never, false), 'token_invalid');
    const ok = await setup({ key: { name: 'Something else', scopes: ['browser_bridge'] } });
    await expect(ok.guard.authenticate(ok.req as never, false)).resolves.toBeTruthy();
  });

  it('a revoked device gets device_revoked', async () => {
    const { guard, req } = await setup({ device: { revokedAt: new Date() } });
    await expect401(guard.authenticate(req as never, false), 'device_revoked');
  });

  it('another member’s device is refused', async () => {
    const { guard, req } = await setup({ device: { userId: 'someone-else' } });
    await expect401(guard.authenticate(req as never, false));
  });

  it('a removed member is refused and their devices revoked', async () => {
    const { guard, req, registry } = await setup({ role: null });
    await expect401(guard.authenticate(req as never, false), 'token_invalid');
    expect(registry.revokeAllForUser).toHaveBeenCalledWith(ORG, USER, 'member_removed');
  });

  it('a blocked member is refused and their devices revoked as blocked', async () => {
    const { guard, req, registry } = await setup({ role: null, blocked: true });
    await expect401(guard.authenticate(req as never, false), 'token_invalid');
    expect(registry.revokeAllForUser).toHaveBeenCalledWith(ORG, USER, 'member_blocked');
  });

  it('timestamp skew over 120 s is refused', async () => {
    const { guard, req, sign } = await setup();
    const old = String(Math.floor(Date.now() / 1000) - 200);
    req.headers['x-viq-ts'] = old;
    req.headers['x-viq-sig'] = await sign(canonicalRequest('POST', '/api/device/pull', old, req.rawBody));
    await expect401(guard.authenticate(req as never, false));
  });

  it('a tampered body is refused', async () => {
    const { guard, req } = await setup();
    req.rawBody = Buffer.from('{"panelOpen":false}');
    await expect401(guard.authenticate(req as never, false));
  });

  it('a replayed signature is refused', async () => {
    const { guard, req } = await setup({ replayOk: false });
    await expect401(guard.authenticate(req as never, false));
  });

  it('the pairing route needs the proof headers only', async () => {
    const { guard, req } = await setup({ device: null });
    (req.headers as Record<string, string>)['x-viq-pair-sig'] = 'proof';
    const ctx = await guard.authenticate(req as never, true);
    expect(ctx.pairProof).toEqual({ sig: 'proof', ts: req.headers['x-viq-ts'] });
    expect(ctx.device).toBeUndefined();
  });

  it('signs raw upload bytes when the body is a buffer', () => {
    const buf = Buffer.from([1, 2, 3]);
    expect(signedBodyOf({ method: 'POST', url: '/', headers: {}, body: buf })).toBe(buf);
    expect(signedBodyOf({ method: 'POST', url: '/', headers: {}, body: {} })).toBe('');
  });
});
