import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

/**
 * AES-256-GCM for LinkedIn / YouTube OAuth tokens at rest. Set SOCIAL_TOKEN_ENCRYPTION_KEY in
 * production; changing it later means every connected account has to reconnect.
 */
function key(): Buffer {
  const secret =
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    'ventaiq-social-dev-key';
  return createHash('sha256').update(`social-tokens:${secret}`).digest();
}

export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}

/** Null when missing or unreadable (wrong key / tampered) — the caller asks for a reconnect. */
export function decryptToken(
  payload: string | null | undefined,
): string | null {
  if (!payload) return null;
  try {
    const [version, ivB, tagB, dataB] = payload.split('.');
    if (version !== 'v1' || !ivB || !tagB || !dataB) return null;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key(),
      Buffer.from(ivB, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** Shape of a value written by encryptToken ("v1.<iv>.<tag>.<data>"). Meta tokens never contain a dot. */
const ENCRYPTED_TOKEN = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function isEncryptedToken(value: string | null | undefined): boolean {
  return typeof value === 'string' && ENCRYPTED_TOKEN.test(value);
}

/** META_PAGE_TOKEN_ENCRYPTION=off keeps new Page tokens plain (reads still open encrypted ones). */
export function pageTokenEncryptionOn(): boolean {
  return !/^(off|false|0)$/i.test(String(process.env.META_PAGE_TOKEN_ENCRYPTION || '').trim());
}

/**
 * A Page token as it is saved (messenger_instances / instagram_instances.page_access_token):
 * encrypted, unless it is blank or already encrypted.
 */
export function sealStoredToken(value: string): string {
  if (!value || isEncryptedToken(value) || !pageTokenEncryptionOn()) return value;
  return encryptToken(value);
}

/**
 * A saved Page token as the code uses it: decrypted when it carries the encrypted marker, as it
 * is otherwise (rows saved before encryption). Unreadable (wrong key) reads as "no token".
 */
export function openStoredToken(value: string): string {
  if (!isEncryptedToken(value)) return value;
  return decryptToken(value) ?? '';
}

/** For the one-off encryption script and health checks: what a saved Page token value is. */
export function storedTokenState(
  value: string | null | undefined,
): 'empty' | 'plain' | 'encrypted' | 'unreadable' {
  if (!value) return 'empty';
  if (!isEncryptedToken(value)) return 'plain';
  return decryptToken(value) ? 'encrypted' : 'unreadable';
}
