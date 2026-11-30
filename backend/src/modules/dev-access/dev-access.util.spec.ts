import { generateKeyPairSync } from 'node:crypto';
import {
  authorizedKeysLine,
  checkHostSignature,
  cleanClientInfo,
  hostRequestSignature,
  newUserCode,
  normalizeUserCode,
  parseSshPublicKey,
  rpIdForOrigin,
} from './dev-access.util.js';

const RSA_2048 = 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDDshS2wlGQ9txHe4ejJ0NqmXm07zbDNf5LOZ9/7fk2CwHyeR4SU3ctfk+57bEkvdc7XQq4XhPLrobhWvNQ/9lDbBiNVCXT9VsPVRZ+qhPNKEvYrlGizjgqHVthqq9/lKVMSi6cBwqzNK2gis19v0wXpgImKfydeWBc8TLCc4dhnavoT89JI6mxpOEw/GoXtDmplBV9bcEWuvQ6aa9PgHpzE22pIZQYrzmzwdgiDNvyrqyahM9LpqpuT3oB8MIuL26HjDbeN/uui3/J3DGxgYdhFB9x5n37vCkXxv2s6Sk6za/WU1zp2pc3ETuSt1T5vNnhkHNkfTFD6MMQ9pYjW9rR';
const RSA_3072 = 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQDBO8l9v6JdjE0ZzQa+PArgVGRRYa0LM59GdNWa4mmDEbP9tuoWTdhXfBRx0rbskx6hjw8Dd0TNUbN4WM3jLCWU/bgI8DyMjxdpbF/YCwr1lVqyf2YGKpwB3vHrpIxFn1QCny2U/AClTxu1FH0lHHkBqEPPUgiKl0tZJRB+LvJaslWKhMl2iMANUp75gu5K8X6w3EvdhoSOefkwnoSno2LKfJXgkQCch2u786LyZ8DFA6VqZUgUAgjtfOycCEoYzAsyBmQrSRxlriAEOKH/bkmK80gSsZlcw/yAqNKTi4N0X3TQSRWjKl83HRcPKwrLmB5i/EpkN0jP4fQ/k6o6JDmnxs7peNrTmePnb4D4vKg9ehhiEWSLVPQdXYRgQXuGHuJ/0sa0pVQOMGvrVA9SRBD81ahAuuQn+xA7EtKPF6MDUPGBJCnQDWWTDfDEvXJlVqyv3ftNFNJoHpoZerNgTjhY1FZQQ0eGF2fuBEV39UpkqTViOimrlJPrDgpL7CewEaU=';
const ECDSA = 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEzXHOSMsD835mNoSja8ROmEMdd4mBGhaNahLX3gd9Hrw3tKIi+XaK7bXIthy8806H9SnSu2komzI9EnrirvJqA=';

/** An OpenSSH "ssh-ed25519 AAAA…" line for a fresh key. */
function ed25519Line(comment = 'dev@laptop') {
  const { publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const str = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, b.length]), b]);
  const blob = Buffer.concat([str(Buffer.from('ssh-ed25519')), str(raw)]);
  return `ssh-ed25519 ${blob.toString('base64')} ${comment}`;
}

describe('dev access helpers', () => {
  it('parses an ed25519 key and gives the ssh-keygen fingerprint', () => {
    // Fingerprint checked with `ssh-keygen -lf` for this fixed key.
    const line =
      'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOH9kHNvcPyF12u1jydcmZVRFqX4wKVjsYdL5HpJg5F5 test@example';
    const k = parseSshPublicKey(line);
    expect(k.type).toBe('ssh-ed25519');
    expect(k.comment).toBe('test@example');
    expect(k.line).toBe(line.replace(' test@example', ''));
    expect(k.fingerprint).toBe('SHA256:Q2xi9Apj42/Q3qStWsdbQPDGhfDLoWiOndszFAHZQmQ');
    expect(parseSshPublicKey(ed25519Line()).fingerprint).not.toBe(k.fingerprint);
  });

  it('refuses private keys, options, two lines, bad types and mismatched blobs', () => {
    expect(() => parseSshPublicKey('-----BEGIN OPENSSH PRIVATE KEY-----')).toThrow(/private key/);
    expect(() => parseSshPublicKey(`command="rm -rf /" ${ed25519Line()}`)).toThrow(/Unsupported key type/);
    expect(() => parseSshPublicKey(`${ed25519Line()}\n${ed25519Line()}`)).toThrow(/one public key/);
    expect(() => parseSshPublicKey('ssh-dss AAAAB3NzaC1kc3M=')).toThrow(/Unsupported/);
    const ed = ed25519Line().split(' ')[1];
    expect(() => parseSshPublicKey(`ecdsa-sha2-nistp256 ${ed}`)).toThrow(/does not match/);
    expect(() => parseSshPublicKey('')).toThrow(/empty/);
  });

  it('takes RSA from 3072 bits and ECDSA keys', () => {
    expect(parseSshPublicKey(RSA_3072).type).toBe('ssh-rsa');
    expect(() => parseSshPublicKey(RSA_2048)).toThrow(/3072/);
    expect(parseSshPublicKey(ECDSA).type).toBe('ecdsa-sha2-nistp256');
  });

  it('cleans the comment so it cannot break authorized_keys', () => {
    const k = parseSshPublicKey(ed25519Line('a"b,c$(x)'));
    expect(k.comment).toBe('abcx');
    expect(authorizedKeysLine(k.line, 'dev"x@ventaiq.ai')).toBe(
      `no-agent-forwarding,no-X11-forwarding ${k.line} ventaiq-dev:dev_x@ventaiq.ai`,
    );
  });

  it('makes and normalizes user codes', () => {
    const c = newUserCode();
    expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(normalizeUserCode(c.toLowerCase().replace('-', ' '))).toBe(c);
    expect(normalizeUserCode('ABCD-EFG')).toBeNull();
    expect(normalizeUserCode('ABCD-EFG0')).toBeNull(); // 0 is not in the alphabet
  });

  it('checks the host signature, clock skew and missing secret', () => {
    const secret = 'x'.repeat(40);
    const now = 1_800_000_000;
    const ts = String(now);
    const sig = hostRequestSignature(secret, ts, 'prod-1');
    expect(checkHostSignature(secret, ts, 'prod-1', sig, now)).toBeNull();
    expect(checkHostSignature(secret, ts, 'prod-2', sig, now)).toBe('bad_signature');
    expect(checkHostSignature(secret, ts, 'prod-1', sig, now + 301)).toBe('stale');
    expect(checkHostSignature(secret, 'abc', 'prod-1', sig, now)).toBe('bad_request');
    expect(checkHostSignature('short', ts, 'prod-1', sig, now)).toBe('not_configured');
    expect(checkHostSignature(undefined, ts, 'prod-1', sig, now)).toBe('not_configured');
  });

  it('picks the passkey domain for an origin', () => {
    const allowed = ['ventaiq.ai', 'ventaiq.si', 'localhost'];
    expect(rpIdForOrigin('https://app.ventaiq.ai', allowed)).toEqual({ rpId: 'ventaiq.ai', origin: 'https://app.ventaiq.ai' });
    expect(rpIdForOrigin('https://ventaiq.si', allowed)?.rpId).toBe('ventaiq.si');
    expect(rpIdForOrigin('http://localhost:3000', allowed)).toEqual({ rpId: 'localhost', origin: 'http://localhost:3000' });
    expect(rpIdForOrigin('http://app.ventaiq.ai', allowed)).toBeNull(); // https only
    expect(rpIdForOrigin('https://evilventaiq.ai', allowed)).toBeNull();
    expect(rpIdForOrigin('https://crm.customer.com', allowed)).toBeNull();
    expect(rpIdForOrigin(undefined, allowed)).toBeNull();
  });

  it('keeps only safe client info fields', () => {
    expect(cleanClientInfo({ hostname: 'mac;rm', os: 'Darwin 25', evil: 'x', user: 7 })).toEqual({ hostname: 'macrm', os: 'Darwin 25' });
  });
});
