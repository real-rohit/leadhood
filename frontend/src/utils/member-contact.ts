/** Phone-invite logins get a placeholder email (backend shared/auth/phone-login.util.ts). */
const PHONE_LOGIN_DOMAIN = '@phone.ventaiq.invalid';

/** What to show under a member's name: their email, or "+<phone>" for a phone login. */
export function memberContact(m: { email?: string | null; whatsappNumber?: string | null }): string {
  const email = m.email ?? '';
  if (email.toLowerCase().endsWith(PHONE_LOGIN_DOMAIN)) {
    const digits = (m.whatsappNumber || email.split('@')[0]).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }
  return email;
}
