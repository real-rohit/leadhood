import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import { MCP_KEY_PREFIX } from './mcp.constants.js';

function encryptionKey(): Buffer {
  const secret =
    process.env.MCP_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    'ventaiq-mcp-dev-key';
  return createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptSecret(
  payload: string | null | undefined,
): string | null {
  if (!payload) return null;
  try {
    const [ivB, tagB, dataB] = payload.split('.');
    if (!ivB || !tagB || !dataB) return null;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey(),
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

export function hashSecret(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generateMcpApiKey(): {
  raw: string;
  hash: string;
  prefix: string;
} {
  const raw = `${MCP_KEY_PREFIX}${randomBytes(24).toString('base64url')}`;
  return { raw, hash: hashSecret(raw), prefix: raw.slice(0, 16) };
}

export function generateOauthClientId(): string {
  return `viq_${randomBytes(16).toString('hex')}`;
}

export function generateOauthClientSecret(): { raw: string; hash: string } {
  const raw = `viq_secret_${randomBytes(24).toString('base64url')}`;
  return { raw, hash: hashSecret(raw) };
}

export function generateAuthCode(): string {
  return randomBytes(32).toString('base64url');
}

export function pkceS256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  try {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

/** OAuth refresh token (only its hash is stored). */
export function generateRefreshToken(): { raw: string; hash: string } {
  const raw = `viq_rt_${randomBytes(32).toString('base64url')}`;
  return { raw, hash: hashSecret(raw) };
}
