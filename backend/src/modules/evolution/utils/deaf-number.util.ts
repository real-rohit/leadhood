/**
 * Deaf-number detector (incident 2026-11-15): Evolution kept numbers "open" while WhatsApp sent
 * them nothing back, so every send stayed PENDING with no server ack and no replies came in.
 * Pure logic so it can be tested; the watchdog service feeds it counts from the messages table.
 */

export type AckHealth = 'ok' | 'deaf' | 'needs_relink';

/** Look at sends from the last 30 minutes that are at least 5 minutes old. */
export const DEAF_WINDOW_MS = 30 * 60 * 1000;
export const DEAF_MIN_AGE_MS = 5 * 60 * 1000;
/** At least this many sends in the window, and none acked, before we call a number deaf. */
export const DEAF_MIN_SENDS = 5;
/** At most one automatic restart per number per hour. */
export const RESTART_COOLDOWN_MS = 60 * 60 * 1000;
/**
 * A number on "needs re-link" still gets a restart every 2 hours (incident 2026-11-20: a number
 * marked on 11-18 got one restart, then stayed dead for two days while agents kept "sending" and
 * customers' chats never came in). Re-link alerts repeat once a day until it is fixed.
 */
export const RELINK_RETRY_MS = 2 * 60 * 60 * 1000;
export const RELINK_REALERT_MS = 24 * 60 * 60 * 1000;

export interface AckStats {
  /** Our outbound sends in the window (old enough to have an ack by now). */
  sent: number;
  /** Of those, how many WhatsApp acked (server ack, delivered or read). */
  acked: number;
  /** Customer messages that came in on this number in the window: proof that it works. */
  received?: number;
  /**
   * Silence check (incident 2026-11-20, second round): a busy number went dead while nobody sent
   * from Leadhood, so the send-based check had nothing to judge. `inboundRecent` = incoming
   * messages (chats, groups) in the last 90 minutes; `inboundBefore` = in the 3 hours before
   * that; `quietHours` = local night, when silence means nothing.
   */
  inboundRecent?: number;
  inboundBefore?: number;
  quietHours?: boolean;
  /**
   * Lag check (incident 2026-11-20/21): the group number stayed "Connected" and its sends were
   * acked, but incoming messages trickled in 10–18 hours late, so group posts (stock photos →
   * products) never reached the bot in time. `inboundLate` = incoming messages that reached us in
   * the last 90 minutes but were sent more than LATE_INBOUND_MS earlier. The two counts above hold
   * only on-time messages.
   */
  inboundLate?: number;
  /**
   * Long-silence check (incident 2026-11-24): the group number kept sending (bot replies were
   * acked) but received nothing for hours, longer than the 3-hour baseline, so `inboundBefore`
   * was 0 too and it never flagged. `inboundDay` = incoming messages in the 48 hours before the
   * last 90 minutes; `sentRecent` = our own sends that went out in the last 90 minutes.
   */
  inboundDay?: number;
  sentRecent?: number;
}

/** An incoming message that reaches us this long after it was sent is "late" (not live). */
export const LATE_INBOUND_MS = 30 * 60 * 1000;
/** At least this many late messages and no on-time one in 90 min: the number lags behind. */
export const LAGGING_MIN_LATE = 3;

/** Messages only arrive hours late (a backlog trickling in): the session is stuck. */
export function isLagging(stats: AckStats): boolean {
  return (
    (stats.inboundRecent ?? 0) === 0 &&
    (stats.inboundLate ?? 0) >= LAGGING_MIN_LATE
  );
}

/** A number that got at least this many messages in the 3 h before, then none for 90 min. */
export const SILENT_RECENT_MS = 90 * 60 * 1000;
export const SILENT_BEFORE_MS = 3 * 60 * 60 * 1000;
export const SILENT_MIN_BEFORE = 8;
/** After a restart, give the number this long to show messages again before calling it broken. */
export const SILENT_RESTART_GRACE_MS = 45 * 60 * 1000;

/**
 * 22:00–08:00 in India (our customers' numbers): chats and groups go quiet on their own, so the
 * silence check sleeps. The send-based check still runs.
 */
export function isQuietHours(now: Date): boolean {
  const istHour = (now.getUTCHours() + now.getUTCMinutes() / 60 + 5.5) % 24;
  return istHour >= 22 || istHour < 8;
}

/** Long silence: this many incoming messages in the 48 h before, and this many sends meanwhile. */
export const SILENT_DAY_MS = 48 * 60 * 60 * 1000;
export const SILENT_MIN_DAY = 100;
export const SILENT_MIN_SENT = 10;

export function isSilent(stats: AckStats): boolean {
  if (stats.quietHours || stats.inboundRecent !== 0) return false;
  if ((stats.inboundBefore ?? 0) >= SILENT_MIN_BEFORE) return true;
  // A busy number that keeps sending but hears nothing back: people answer a live number.
  return (
    (stats.inboundDay ?? 0) >= SILENT_MIN_DAY &&
    (stats.sentRecent ?? 0) >= SILENT_MIN_SENT
  );
}

export interface AckHealthState {
  ackHealth: AckHealth | null;
  deafSince: Date | null;
  lastAutoRestartAt: Date | null;
}

export type DeafAction =
  /** Healthy, or not enough sends to judge: nothing to save. */
  | { kind: 'none' }
  /** Acks came back after a problem: clear the state and say so. */
  | { kind: 'recovered' }
  /** First detection: restart the number on Evolution, alert owners. */
  | { kind: 'restart' }
  /** Still deaf after a restart: ask for a new QR scan, alert again. */
  | { kind: 'needs_relink' }
  /** Long on "needs re-link": try another restart (every 2 h), keep the state. */
  | { kind: 'retry_restart' }
  /** Already deaf and alerted, waiting (cooldown or waiting for a re-link): just keep it. */
  | { kind: 'wait' };

export function isDeaf(stats: AckStats): boolean {
  return stats.sent >= DEAF_MIN_SENDS && stats.acked === 0;
}

/**
 * What the watchdog does for one number on one run.
 * - Any ack in the window → healthy (recovered if it had a problem).
 * - Too few sends to judge → keep what we have (no flapping on quiet numbers).
 * - Deaf with no prior problem → restart (unless one ran in the last hour).
 * - Deaf after a restart we did → needs re-link.
 */
export function decideDeafAction(
  state: AckHealthState,
  stats: AckStats,
  now: Date,
): DeafAction {
  const hadProblem =
    state.ackHealth === 'deaf' || state.ackHealth === 'needs_relink';
  // An ack, or a customer message that came in on this number, means it works. Not while its
  // incoming messages only arrive hours late: sends still get acked then, but nothing comes in.
  const lagging = isLagging(stats);
  if (
    !lagging &&
    (stats.acked > 0 ||
      (stats.received ?? 0) > 0 ||
      (stats.inboundRecent ?? 0) > 0)
  )
    return hadProblem ? { kind: 'recovered' } : { kind: 'none' };

  if (state.ackHealth === 'needs_relink') {
    // Still broken, or nobody sends any more to tell: a restart is cheap and has revived such
    // numbers before, so retry one every few hours. A new QR scan clears the state anyway.
    const lastTry = state.lastAutoRestartAt?.getTime() ?? 0;
    return now.getTime() - lastTry >= RELINK_RETRY_MS
      ? { kind: 'retry_restart' }
      : { kind: 'wait' };
  }
  const deafBySends = isDeaf(stats);
  if (!deafBySends && !isSilent(stats) && !lagging) return { kind: 'none' };
  // Silence alone: a restart needs time before new messages can show it worked.
  if (
    !deafBySends &&
    state.lastAutoRestartAt &&
    now.getTime() - state.lastAutoRestartAt.getTime() < SILENT_RESTART_GRACE_MS
  )
    return { kind: 'wait' };
  const recentRestart = Boolean(
    state.lastAutoRestartAt &&
    now.getTime() - state.lastAutoRestartAt.getTime() < RESTART_COOLDOWN_MS,
  );
  // A restart already ran for this problem: the session itself is broken.
  const restartedForThis = Boolean(
    state.ackHealth === 'deaf' &&
    state.lastAutoRestartAt &&
    (!state.deafSince || state.lastAutoRestartAt >= state.deafSince),
  );
  // Restarted for this problem, or less than an hour ago for an earlier one: re-link, not another
  // restart. A deaf number whose restart never went through (Evolution did not answer) tries again.
  if (restartedForThis || recentRestart) return { kind: 'needs_relink' };
  return { kind: 'restart' };
}
