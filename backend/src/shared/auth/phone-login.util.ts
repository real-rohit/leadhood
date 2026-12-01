import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service';
import { users } from '../../core/database/schema/users';
import { normalizeSignupPhone } from './dto/register.dto';

/**
 * Logins made from a phone invite (most MSME salesmen have no email). The users table needs an
 * email, so such a login gets a placeholder that can never receive mail (.invalid is a reserved
 * TLD) and the person logs in with their phone number + password.
 */
const PHONE_LOGIN_DOMAIN = 'phone.ventaiq.invalid';

export function phoneLoginEmail(digits: string): string {
  return `${digits}@${PHONE_LOGIN_DOMAIN}`;
}

export function isPhoneLoginEmail(email: string | null | undefined): boolean {
  return String(email || '')
    .toLowerCase()
    .endsWith(`@${PHONE_LOGIN_DOMAIN}`);
}

/** The phone of a placeholder login email (null for a real email). */
export function phoneOfLoginEmail(
  email: string | null | undefined,
): string | null {
  if (!isPhoneLoginEmail(email)) return null;
  return String(email).split('@')[0] || null;
}

/** Digits with country code when the text is a phone number (no "@"), else null. */
export function phoneFromIdentifier(
  identifier: string | null | undefined,
): string | null {
  const raw = String(identifier ?? '').trim();
  if (!raw || raw.includes('@')) return null;
  if (/[a-z]/i.test(raw)) return null;
  return normalizeSignupPhone(raw);
}

type Db = DatabaseService['db'];

/**
 * The login that belongs to this phone: the phone-invite login first, else the one active user
 * whose own WhatsApp number (profile) is this phone. Null when none, or when several people share
 * the number (they log in with their email).
 */
export async function findUserByPhone(db: Db, digits: string) {
  const local =
    digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : null;
  const profileDigits = sql`regexp_replace(coalesce(${users.profile}->>'whatsappNumber', ''), '\\D', '', 'g')`;
  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        isNull(users.deletedAt),
        or(
          eq(users.email, phoneLoginEmail(digits)),
          sql`${profileDigits} = ${digits}`,
          local ? sql`${profileDigits} = ${local}` : sql`false`,
        ),
      ),
    )
    .limit(5);
  const own = rows.find((u) => u.email === phoneLoginEmail(digits));
  if (own) return own;
  return rows.length === 1 ? rows[0] : null;
}

/** How many active logins use this phone (placeholder email or own WhatsApp number). */
export async function countUsersByPhone(
  db: Db,
  digits: string,
): Promise<number> {
  const local =
    digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : null;
  const profileDigits = sql`regexp_replace(coalesce(${users.profile}->>'whatsappNumber', ''), '\D', '', 'g')`;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        isNull(users.deletedAt),
        or(
          eq(users.email, phoneLoginEmail(digits)),
          sql`${profileDigits} = ${digits}`,
          local ? sql`${profileDigits} = ${local}` : sql`false`,
        ),
      ),
    )
    .limit(5);
  return rows.length;
}
