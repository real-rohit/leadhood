/**
 * Attended / online rules (WS8 plan §6 "Attended gate", server side). Pure, so the matrix is tested
 * without Redis or a database. The extension checks the same thing again locally and wins.
 */
import { ATTENDED_MS, ONLINE_MS, PANEL_SEEN_MS } from './device.constants.js';

export interface PresenceFacts {
  /** Redis `device:on:<id>` (socket hello / heartbeat) time, ms. */
  presenceAt?: number | null;
  /** browser_devices.last_pull_at, ms. */
  lastPullAt?: number | null;
  /** Is the device revoked? */
  revoked?: boolean;
  /** The live session (ended_at IS NULL), if any. */
  session?: {
    panelSeenAt?: number | null;
    lastClickAt?: number | null;
    endedAt?: number | null;
  } | null;
}

export type PresenceState = 'offline' | 'online' | 'attended';

/** The device can be reached (socket presence or a recent pull). */
export function deviceReachable(f: PresenceFacts, now = Date.now()): boolean {
  if (f.revoked) return false;
  const seen = Math.max(f.presenceAt ?? 0, f.lastPullAt ?? 0);
  return seen > 0 && now - seen < ONLINE_MS;
}

/**
 * isOnline for AI commands: reachable AND a live session whose panel was seen in the last 60 s AND
 * whose last local click is under 30 min old.
 */
export function deviceAttended(f: PresenceFacts, now = Date.now()): boolean {
  if (!deviceReachable(f, now)) return false;
  const s = f.session;
  if (!s || s.endedAt) return false;
  const panel = s.panelSeenAt ?? 0;
  const click = s.lastClickAt ?? 0;
  return panel > 0 && now - panel < PANEL_SEEN_MS && click > 0 && now - click < ATTENDED_MS;
}

export function presenceState(f: PresenceFacts, now = Date.now()): PresenceState {
  if (deviceAttended(f, now)) return 'attended';
  return deviceReachable(f, now) ? 'online' : 'offline';
}

/** Minutes left on an attended session (for the panel timer), 0 when not attended. */
export function attendedMinutesLeft(lastClickAt: number | null | undefined, now = Date.now()): number {
  if (!lastClickAt) return 0;
  return Math.max(0, Math.ceil((ATTENDED_MS - (now - lastClickAt)) / 60_000));
}
