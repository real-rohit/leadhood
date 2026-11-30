import type { AiTuneupSettings, TuneupWeekday } from './ai-tuneup.types.js';

export const AI_TUNEUP_DEFAULT_SETTINGS: AiTuneupSettings = {
  enabled: true,
  weekday: 1,
  hour: 9,
  recipients: 'owners_admins',
  whatsapp: false,
  notifierInstanceId: null,
  reminder: true,
  anchorWeekStart: null,
};

const isUuidish = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Saved JSON (any shape, any age) → a complete, validated settings object. */
export function resolveTuneupSettings(raw: unknown): AiTuneupSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const weekday = Number(r.weekday);
  const hour = Number(r.hour);
  const recipients = Array.isArray(r.recipients)
    ? r.recipients.filter(isUuidish).map((s) => s.trim())
    : 'owners_admins';
  const anchor = typeof r.anchorWeekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.anchorWeekStart) ? r.anchorWeekStart : null;
  return {
    enabled: r.enabled !== false,
    weekday: (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 ? weekday : 1) as TuneupWeekday,
    hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9,
    recipients,
    whatsapp: r.whatsapp === true,
    notifierInstanceId: isUuidish(r.notifierInstanceId) ? r.notifierInstanceId : null,
    reminder: r.reminder !== false,
    anchorWeekStart: anchor,
  };
}
