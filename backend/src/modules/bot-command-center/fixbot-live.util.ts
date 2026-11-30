/** Pure helpers for the FixBot side of the Bot Command Center (validation, ids, status). */

export const FIXBOT_HEARTBEAT_KEY = 'fixbot_heartbeat';
export const FIXBOT_LIVE_HEARTBEAT_KEY = 'fixbot_live_heartbeat';
/** FixBot polls prod every 30 s; three missed beats = the PC is off, asleep or offline. */
export const FIXBOT_OFFLINE_AFTER_MS = 3 * 60_000;
export const AGENT_HUES = ['terracotta', 'teal', 'ochre', 'indigo', 'rose', 'moss'] as const;

const THREAD_ID = /^[\w-]{1,64}$/;
const JOB_ID = /^[\w-]{1,64}$/;

export function isThreadId(v: unknown): v is string {
  return typeof v === 'string' && THREAD_ID.test(v);
}
export function isJobId(v: unknown): v is string {
  return typeof v === 'string' && JOB_ID.test(v);
}

/** A new web thread id: `web-YYYYMMDD-HHMMSS-xxxx` (sorts by time, safe in a file name). */
export function newWebThreadId(now = new Date(), rand = Math.random): string {
  const p = now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const r = Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0');
  return `web-${p}-${r}`;
}

export function cleanText(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '';
}

/** Minutes until expiry → Date, or null for a permanent agent. 5 min … 90 days. */
export function agentExpiry(minutes: unknown, now = Date.now()): Date | null {
  if (minutes === null || minutes === undefined || minutes === '' || minutes === 0) return null;
  const n = Math.round(Number(minutes));
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(now + Math.min(Math.max(n, 5), 90 * 24 * 60) * 60_000);
}

export function pickHue(v: unknown, fallbackIndex = 0): (typeof AGENT_HUES)[number] {
  return (AGENT_HUES as readonly string[]).includes(String(v)) ? (v as (typeof AGENT_HUES)[number]) : AGENT_HUES[fallbackIndex % AGENT_HUES.length];
}

/** Repeat every N minutes (30 min … 30 days) or null. */
export function repeatMinutes(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || v === 0) return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.max(n, 30), 30 * 24 * 60);
}

/** When a check should run: a valid date not more than 1 year ahead; past dates mean "now". */
export function checkRunAt(v: unknown, now = Date.now()): Date | null {
  const t = typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : NaN;
  if (!Number.isFinite(t)) return null;
  if (t > now + 366 * 86_400_000) return null;
  return new Date(Math.max(t, now));
}

export type BotPresence = 'working' | 'idle' | 'paused' | 'limited' | 'offline';

/** What FixBot is doing right now, from its heartbeat (written every tick by bot.mjs). */
export function presenceOf(
  hb: { at?: string; running?: unknown[]; paused?: boolean; limitUntil?: string | null } | null,
  updatedAt: Date | string | null,
  now = Date.now(),
): BotPresence {
  const at = hb?.at ? new Date(hb.at).getTime() : updatedAt ? new Date(updatedAt).getTime() : 0;
  if (!at || now - at > FIXBOT_OFFLINE_AFTER_MS) return 'offline';
  if (hb?.limitUntil && new Date(hb.limitUntil).getTime() > now) return 'limited';
  if (Array.isArray(hb?.running) && hb!.running.length) return 'working';
  if (hb?.paused) return 'paused';
  return 'idle';
}
