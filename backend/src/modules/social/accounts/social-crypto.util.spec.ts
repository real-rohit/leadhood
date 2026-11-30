import { getTableColumns } from 'drizzle-orm';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import {
  decryptToken,
  encryptToken,
  isEncryptedToken,
  openStoredToken,
  sealStoredToken,
  storedTokenState,
} from './social-crypto.util.js';

const PLAIN = 'EAAGm0PX4ZCpsBAKZCZBexampleTokenZDZD';

describe('Page tokens at rest', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('seals a plain token and opens it again', () => {
    const sealed = sealStoredToken(PLAIN);
    expect(sealed).not.toContain(PLAIN);
    expect(isEncryptedToken(sealed)).toBe(true);
    expect(openStoredToken(sealed)).toBe(PLAIN);
    expect(storedTokenState(sealed)).toBe('encrypted');
  });

  it('reads rows saved before encryption as they are', () => {
    expect(isEncryptedToken(PLAIN)).toBe(false);
    expect(openStoredToken(PLAIN)).toBe(PLAIN);
    expect(storedTokenState(PLAIN)).toBe('plain');
    // An Instagram-login token (IGAA…) and odd values are plain too.
    expect(openStoredToken('IGAAabc_123-xyz')).toBe('IGAAabc_123-xyz');
    expect(openStoredToken('v1.not-a-token')).toBe('v1.not-a-token');
  });

  it('is idempotent: sealing twice does not double-encrypt, blank stays blank', () => {
    const sealed = sealStoredToken(PLAIN);
    expect(sealStoredToken(sealed)).toBe(sealed);
    expect(sealStoredToken('')).toBe('');
    expect(openStoredToken('')).toBe('');
    expect(storedTokenState('')).toBe('empty');
    expect(storedTokenState(null)).toBe('empty');
  });

  it('an encrypted token read with another key is "no token", never the ciphertext', () => {
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = 'key-one';
    const sealed = encryptToken(PLAIN);
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = 'key-two';
    expect(decryptToken(sealed)).toBeNull();
    expect(openStoredToken(sealed)).toBe('');
    expect(storedTokenState(sealed)).toBe('unreadable');
  });

  it('META_PAGE_TOKEN_ENCRYPTION=off keeps new saves plain but still opens encrypted rows', () => {
    const sealed = sealStoredToken(PLAIN);
    process.env.META_PAGE_TOKEN_ENCRYPTION = 'off';
    expect(sealStoredToken(PLAIN)).toBe(PLAIN);
    expect(openStoredToken(sealed)).toBe(PLAIN);
  });

  it('both instance tables save the Page token through the encrypted column', () => {
    for (const table of [instagramInstances, messengerInstances]) {
      const col = getTableColumns(table).pageAccessToken;
      expect(col.getSQLType()).toBe('varchar(65535)');
      const driver = col.mapToDriverValue(PLAIN) as string;
      expect(isEncryptedToken(driver)).toBe(true);
      expect(col.mapFromDriverValue(driver)).toBe(PLAIN);
      expect(col.mapFromDriverValue(PLAIN)).toBe(PLAIN);
    }
  });
});
