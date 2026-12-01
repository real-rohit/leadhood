import { createHmac, randomInt, timingSafeEqual } from 'crypto';

/** WhatsApp login / sign-up codes: limits (owner spec 2026-11-17). */
export const WA_OTP_TTL_SECONDS = 10 * 60;
/** Codes one number may ask for in 15 minutes. */
export const WA_OTP_MAX_PER_PHONE = 5;
export const WA_OTP_PHONE_WINDOW_SECONDS = 15 * 60;
/** Codes one network (IP) may ask for in an hour, for any numbers. */
export const WA_OTP_MAX_PER_IP = 15;
export const WA_OTP_IP_WINDOW_SECONDS = 60 * 60;
/** Wait between two codes for the same number. */
export const WA_OTP_RESEND_GAP_SECONDS = 30;
/** Wrong tries on one code before it stops working. */
export const WA_OTP_MAX_ATTEMPTS = 5;
/** Code checks one network may make in an hour (stops guessing across many numbers). */
export const WA_OTP_MAX_VERIFY_PER_IP = 40;
/** How long the "phone proved" pass for the sign-up form lasts. */
export const WA_SIGNUP_PASS_SECONDS = 30 * 60;

export const otpKeys = {
  code: (phone: string) => `waotp:code:${phone}`,
  phoneCount: (phone: string) => `waotp:rl:phone:${phone}`,
  ipCount: (ip: string) => `waotp:rl:ip:${ip}`,
  gap: (phone: string) => `waotp:gap:${phone}`,
  verifyIp: (ip: string) => `waotp:vrl:ip:${ip}`,
  signupPass: (id: string) => `waotp:pass:${id}`,
};

export function newOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function pepper(): string {
  return process.env.JWT_SECRET || 'ventaiq-wa-otp-dev';
}

/** Only this hash is stored (never the code). Bound to the phone so a hash is useless elsewhere. */
export function hashOtpCode(phone: string, code: string): string {
  return createHmac('sha256', pepper())
    .update(`wa-otp:${phone}:${code}`)
    .digest('hex');
}

/** Constant-time compare of two hex hashes. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(String(a || ''), 'hex');
  const y = Buffer.from(String(b || ''), 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** "91•••••43210" style hint for the screen (never the full number in logs). */
export function phoneHint(phone: string): string {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length < 6) return '•••';
  return `+${d.slice(0, 2)} ••••• ${d.slice(-5)}`;
}

export type StoredOtp = { h: string; a: number; e: number };

export function parseStoredOtp(raw: string | null): StoredOtp | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredOtp>;
    if (typeof v.h !== 'string' || typeof v.e !== 'number') return null;
    return { h: v.h, a: Number(v.a) || 0, e: v.e };
  } catch {
    return null;
  }
}

/** The WhatsApp text (Evolution / WhatsApp Web numbers; Cloud API numbers use the auth template). */
export function whatsappOtpText(code: string): string {
  return `*Leadhood code*\n${code} is your Leadhood code. It works for 10 minutes. Do not share it with anyone.`;
}

/**
 * Error codes the web reads (the message stays a fixed English sentence for translation).
 * `otp_unavailable` = the code could not be sent: the page falls back to the password form.
 */
export const OTP_UNAVAILABLE_MESSAGE =
  'We could not send a code on WhatsApp right now. Please use your email and password instead.';
