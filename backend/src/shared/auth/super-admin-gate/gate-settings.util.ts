import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto';

/**
 * Super Admin gate (plan 9.3): pure rules shared by the JWT strategy (elevation check on every
 * request) and the gate module (settings, PIN, OTP, unlock). Stored in platform_settings.
 */
export const GATE_SETTINGS_KEY = 'superAdminGate';
/** Platform setting that names the Leadhood org (sales-funnel workspace); the gate's default org. */
export const SALES_FUNNEL_SETTINGS_KEY = 'sales_funnel';
/** Request header that carries the tab's elevation token. */
export const ELEVATION_HEADER = 'x-super-admin-elevation';

export type GateMethod = 'pin' | 'otp' | 'pin_otp';
export const GATE_METHODS: GateMethod[] = ['pin', 'otp', 'pin_otp'];
export const GATE_ROLES = ['owner', 'admin', 'manager'] as const;

export const MAX_WRONG_TRIES = 5;
export const FIRST_LOCK_MINUTES = 5;
export const MAX_LOCK_MINUTES = 24 * 60;
export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_PER_15_MIN = 3;
export const OTP_MIN_GAP_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const MIN_SESSION_MINUTES = 5;
export const MAX_SESSION_MINUTES = 240;

export interface VerifiedPhone {
  phone: string;
  verifiedAt: string;
  verifiedBy: string | null;
}

export interface SuperAdminGateSettings {
  /** Master switch. Off = no button, no unlock, and every open session stops working. */
  enabled: boolean;
  method: GateMethod;
  /** Org whose header shows the button; null = the Leadhood org (sales-funnel workspace). */
  organizationId: string | null;
  roles: string[];
  sessionMinutes: number;
  pinHash: string | null;
  pinSetAt: string | null;
  pinSetBy: string | null;
  /** Meta Cloud / DoubleTick: approved Authentication-category template (one {{1}} = the code). */
  otpTemplateName: string;
  otpTemplateLanguage: string;
  /** userId → the WhatsApp number a real Super Admin confirmed for that person's codes. */
  verifiedPhones: Record<string, VerifiedPhone>;
}

export const DEFAULT_GATE_SETTINGS: SuperAdminGateSettings = {
  enabled: true,
  method: 'pin',
  organizationId: null,
  roles: ['owner', 'admin'],
  sessionMinutes: 30,
  pinHash: null,
  pinSetAt: null,
  pinSetBy: null,
  otpTemplateName: 'ventaiq_security_code',
  otpTemplateLanguage: 'en',
  verifiedPhones: {},
};

export function parseGateSettings(raw: unknown): SuperAdminGateSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const d = DEFAULT_GATE_SETTINGS;
  const roles = Array.isArray(v.roles)
    ? v.roles.map(String).filter((r) => (GATE_ROLES as readonly string[]).includes(r))
    : d.roles;
  const phones: Record<string, VerifiedPhone> = {};
  if (v.verifiedPhones && typeof v.verifiedPhones === 'object') {
    for (const [userId, p] of Object.entries(v.verifiedPhones as Record<string, any>)) {
      const phone = normalizePhone(p?.phone);
      if (phone) {
        phones[userId] = {
          phone,
          verifiedAt: String(p?.verifiedAt || ''),
          verifiedBy: p?.verifiedBy ? String(p.verifiedBy) : null,
        };
      }
    }
  }
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : d.enabled,
    method: GATE_METHODS.includes(v.method) ? v.method : d.method,
    organizationId: typeof v.organizationId === 'string' && v.organizationId ? v.organizationId : null,
    roles: roles.length ? roles : d.roles,
    sessionMinutes: clampSessionMinutes(v.sessionMinutes),
    pinHash: typeof v.pinHash === 'string' && v.pinHash ? v.pinHash : null,
    pinSetAt: typeof v.pinSetAt === 'string' ? v.pinSetAt : null,
    pinSetBy: typeof v.pinSetBy === 'string' ? v.pinSetBy : null,
    otpTemplateName:
      typeof v.otpTemplateName === 'string' && v.otpTemplateName.trim()
        ? v.otpTemplateName.trim()
        : d.otpTemplateName,
    otpTemplateLanguage:
      typeof v.otpTemplateLanguage === 'string' && v.otpTemplateLanguage.trim()
        ? v.otpTemplateLanguage.trim()
        : d.otpTemplateLanguage,
    verifiedPhones: phones,
  };
}

export function clampSessionMinutes(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_GATE_SETTINGS.sessionMinutes;
  return Math.min(MAX_SESSION_MINUTES, Math.max(MIN_SESSION_MINUTES, n));
}

export const methodNeedsPin = (m: GateMethod) => m === 'pin' || m === 'pin_otp';
export const methodNeedsOtp = (m: GateMethod) => m === 'otp' || m === 'pin_otp';

/** Digits only; Indian 10-digit numbers get 91 in front. Null when it is not a phone number. */
export function normalizePhone(value: unknown): string | null {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export const phoneHint = (phone: string | null | undefined) =>
  phone ? `••${String(phone).slice(-4)}` : null;

/** A 4-digit PIN that is not all one digit or a plain run (1234, 9876). */
export function pinProblem(pin: unknown): string | null {
  const s = String(pin ?? '');
  if (!/^\d{4}$/.test(s)) return 'The PIN must be exactly 4 digits';
  if (/^(\d)\1{3}$/.test(s)) return 'Choose a PIN that is not one digit repeated';
  const d = s.split('').map(Number);
  const up = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const down = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  if (up || down) return 'Choose a PIN that is not a simple sequence like 1234';
  return null;
}

/** Secret mixed into every PIN / code hash, so a leaked DB row alone cannot be brute-forced. */
function pepper(): string {
  return process.env.SUPER_ADMIN_GATE_PEPPER || process.env.JWT_SECRET || 'ventaiq-gate';
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(`${pin}:${pepper()}`, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPin(pin: string, stored: string | null): boolean {
  if (!stored) return false;
  const [kind, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const got = scryptSync(`${String(pin)}:${pepper()}`, salt, 32);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

export function hashOtp(userId: string, code: string): string {
  return createHmac('sha256', pepper()).update(`gate-otp:${userId}:${code}`).digest('hex');
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** Lock length after the Nth lockout (1-based): 5, 10, 20, 40 … minutes, at most a day. */
export function lockMinutes(lockCount: number): number {
  const n = Math.max(1, Math.floor(lockCount));
  return Math.min(MAX_LOCK_MINUTES, FIRST_LOCK_MINUTES * 2 ** (n - 1));
}

/**
 * Which requests made while unlocked are written to the audit log: every change, and every
 * read of the Super Admin console's own APIs. The gate's own status poll is skipped.
 */
export function shouldAuditRequest(method: string, path: string): boolean {
  const p = path.split('?')[0];
  if (/(^|\/)super-admin-gate\/(status|exit)$/.test(p)) return false;
  const m = method.toUpperCase();
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') return true;
  return /(^|\/)(api\/)?admin\//.test(p) && !/(^|\/)admin\/escalations(\/|$)/.test(p);
}
