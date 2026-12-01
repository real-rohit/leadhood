export type ReadyPick<T> =
  | { kind: 'ready'; recipient: T }
  | { kind: 'wait'; delayMs: number }
  | { kind: 'empty' };

/**
 * First recipient whose send window is open. If everyone is waiting,
 * delay until the soonest window (so a US overlap lead does not block
 * an India number that is already in-window).
 */
export function pickReadyRecipient<T>(
  recipients: T[],
  delayMsOf: (row: T) => number,
): ReadyPick<T> {
  if (!recipients.length) return { kind: 'empty' };
  let minDelay = Number.POSITIVE_INFINITY;
  for (const row of recipients) {
    const delay = Math.max(0, Number(delayMsOf(row)) || 0);
    if (delay === 0) return { kind: 'ready', recipient: row };
    if (delay < minDelay) minDelay = delay;
  }
  return {
    kind: 'wait',
    delayMs: Number.isFinite(minDelay) ? minDelay : 60_000,
  };
}
