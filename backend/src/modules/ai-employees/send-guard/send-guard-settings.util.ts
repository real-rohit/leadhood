/**
 * Send guard settings (plan §4 "Customer send guard", decisions D8 and D13). Stored in
 * `organizations.settings.aiSendGuard`; every field has a default, so an org that never saved
 * anything gets the plan's numbers. The web Budget tab and `update_ai_send_guard_settings` (WS5)
 * write this object; this file only reads and validates it. Pure: no Nest, no database.
 */

export interface SendGuardSettings {
  /** D13: MCP-key sends check only the 24 h window. On by default. */
  mcpKeyWindowCheck: boolean;
  /** Quiet hours in the org timezone, "HH:MM". From > to means the window crosses midnight. */
  quietHours: { from: string; to: string };
  /** AI sends to one lead per org day (create_followup counts). */
  perLeadPerDay: number;
  /** AI sends per AI employee (or per member for the Agent) per org day. */
  perEmployeePerDay: number;
  /** The same cap when the send goes out on an Evolution (WhatsApp Web) number. */
  perEmployeePerDayEvolution: number;
  /** Outreach messages to one vendor per org day. */
  perVendorPerDay: number;
  /** Meta messaging tier: unique business-initiated recipients per 24 h. */
  metaTier: number;
  /** Share of the Meta tier the whole org (bot + broadcasts + employees) may use. */
  metaTierShare: number;
  /** A bot reply this recent makes the chat the bot's ("one voice"). */
  botRecentReplyMinutes: number;
  /** In quiet hours a reply to a customer who wrote this recently is Ask, not a deny. */
  quietHoursRecentCustomerMinutes: number;
}

export const DEFAULT_SEND_GUARD_SETTINGS: SendGuardSettings = {
  mcpKeyWindowCheck: true,
  quietHours: { from: '21:00', to: '09:00' },
  perLeadPerDay: 2,
  perEmployeePerDay: 30,
  perEmployeePerDayEvolution: 15,
  perVendorPerDay: 1,
  metaTier: 250,
  metaTierShare: 0.5,
  botRecentReplyMinutes: 10,
  quietHoursRecentCustomerMinutes: 30,
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback;
};

/** organizations.settings → full settings, defaults for anything missing or malformed. */
export function resolveSendGuardSettings(
  orgSettings: Record<string, unknown> | null | undefined,
): SendGuardSettings {
  const raw = (orgSettings?.aiSendGuard ?? {}) as Record<string, unknown>;
  const d = DEFAULT_SEND_GUARD_SETTINGS;
  const qh = (raw.quietHours ?? {}) as Record<string, unknown>;
  const share = Number(raw.metaTierShare);
  return {
    mcpKeyWindowCheck:
      typeof raw.mcpKeyWindowCheck === 'boolean'
        ? raw.mcpKeyWindowCheck
        : d.mcpKeyWindowCheck,
    quietHours: {
      from:
        typeof qh.from === 'string' && HHMM.test(qh.from)
          ? qh.from
          : d.quietHours.from,
      to:
        typeof qh.to === 'string' && HHMM.test(qh.to) ? qh.to : d.quietHours.to,
    },
    perLeadPerDay: int(raw.perLeadPerDay, 0, 20, d.perLeadPerDay),
    perEmployeePerDay: int(raw.perEmployeePerDay, 0, 500, d.perEmployeePerDay),
    perEmployeePerDayEvolution: int(
      raw.perEmployeePerDayEvolution,
      0,
      200,
      d.perEmployeePerDayEvolution,
    ),
    perVendorPerDay: int(raw.perVendorPerDay, 0, 10, d.perVendorPerDay),
    metaTier: int(raw.metaTier, 0, 1_000_000, d.metaTier),
    metaTierShare:
      Number.isFinite(share) && share > 0 && share <= 1
        ? share
        : d.metaTierShare,
    botRecentReplyMinutes: int(
      raw.botRecentReplyMinutes,
      0,
      120,
      d.botRecentReplyMinutes,
    ),
    quietHoursRecentCustomerMinutes: int(
      raw.quietHoursRecentCustomerMinutes,
      0,
      240,
      d.quietHoursRecentCustomerMinutes,
    ),
  };
}

/** Org-wide cap on unique business-initiated WhatsApp recipients per 24 h. */
export function orgRecipientCap(s: SendGuardSettings): number {
  return Math.floor(s.metaTier * s.metaTierShare);
}

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Minutes since local midnight of `at` in `timeZone`. */
export function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (h % 24) * 60 + m;
}

/** Is `at` inside the quiet hours (from inclusive, to exclusive) in the org timezone? */
export function inQuietHours(
  at: Date,
  timeZone: string,
  quiet: { from: string; to: string },
): boolean {
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (from === to) return false;
  const now = localMinutes(at, timeZone);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** "2026-11-10" for `at` in the org timezone: the key of an org day. */
export function orgDayKey(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
