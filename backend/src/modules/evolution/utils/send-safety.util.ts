/**
 * WhatsApp Web (Evolution) send safety: the deaf-number watchdog and the send burst guard.
 * Saved in organizations.settings.whatsappSendSafety; every field has a default, so an org that
 * never opened the setting gets both switched on with the limits below.
 */
export interface WhatsappSendSafetySettings {
  /** Watch for numbers that look connected while WhatsApp acks none of their sends. */
  deafWatchdog: boolean;
  /** Slow down bursts from one number instead of firing them at WhatsApp at once. */
  burstGuard: boolean;
  /** Messages per minute to one chat before the rest wait their turn. */
  perChatPerMinute: number;
  /** Messages per minute from one number (all chats) before the rest wait. */
  perNumberPerMinute: number;
  /** The same text (20+ characters) from one number in 10 minutes before the rest wait. */
  sameTextPer10Min: number;
}

export const SEND_SAFETY_DEFAULTS: WhatsappSendSafetySettings = {
  deafWatchdog: true,
  burstGuard: true,
  perChatPerMinute: 8,
  perNumberPerMinute: 20,
  sameTextPer10Min: 5,
};

export const SEND_SAFETY_LIMITS = {
  perChatPerMinute: { min: 1, max: 60 },
  perNumberPerMinute: { min: 1, max: 120 },
  sameTextPer10Min: { min: 1, max: 100 },
} as const;

type LimitKey = keyof typeof SEND_SAFETY_LIMITS;

function clampInt(value: unknown, key: LimitKey): number | undefined {
  const n =
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  const { min, max } = SEND_SAFETY_LIMITS[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** The saved setting with defaults filled in (bad saved values fall back to the default). */
export function resolveSendSafety(
  orgSettings: unknown,
): WhatsappSendSafetySettings {
  const raw =
    ((orgSettings as Record<string, any>) || {}).whatsappSendSafety || {};
  return {
    deafWatchdog:
      typeof raw.deafWatchdog === 'boolean'
        ? raw.deafWatchdog
        : SEND_SAFETY_DEFAULTS.deafWatchdog,
    burstGuard:
      typeof raw.burstGuard === 'boolean'
        ? raw.burstGuard
        : SEND_SAFETY_DEFAULTS.burstGuard,
    perChatPerMinute:
      clampInt(raw.perChatPerMinute, 'perChatPerMinute') ??
      SEND_SAFETY_DEFAULTS.perChatPerMinute,
    perNumberPerMinute:
      clampInt(raw.perNumberPerMinute, 'perNumberPerMinute') ??
      SEND_SAFETY_DEFAULTS.perNumberPerMinute,
    sameTextPer10Min:
      clampInt(raw.sameTextPer10Min, 'sameTextPer10Min') ??
      SEND_SAFETY_DEFAULTS.sameTextPer10Min,
  };
}

/** Only the fields the caller sent, cleaned; unknown and unset fields are dropped. */
export function cleanSendSafetyPatch(
  patch: unknown,
): Partial<WhatsappSendSafetySettings> {
  const p = (patch as Record<string, unknown>) || {};
  const out: Partial<WhatsappSendSafetySettings> = {};
  if (typeof p.deafWatchdog === 'boolean') out.deafWatchdog = p.deafWatchdog;
  if (typeof p.burstGuard === 'boolean') out.burstGuard = p.burstGuard;
  for (const key of Object.keys(SEND_SAFETY_LIMITS) as LimitKey[]) {
    const v = clampInt(p[key], key);
    if (v !== undefined) out[key] = v;
  }
  return out;
}
