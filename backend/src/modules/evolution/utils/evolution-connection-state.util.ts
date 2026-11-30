export type WhatsappInstanceStatus =
  | 'QR_REQUIRED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DISCONNECTED';

export function mapEvolutionStateToStatus(
  evolutionState: string | undefined | null,
): WhatsappInstanceStatus {
  if (evolutionState === 'open') return 'CONNECTED';
  if (evolutionState === 'close') return 'DISCONNECTED';
  if (evolutionState === 'connecting') return 'CONNECTING';
  return 'CONNECTING';
}

export function extractConnectionStateFromWebhook(
  payload: Record<string, any>,
): string | undefined {
  return payload.data?.state ?? payload.state ?? payload.data?.status;
}

/**
 * WhatsApp close codes that end the session for good: 401 = logged out (device removed from the
 * phone, or WhatsApp dropped it), 403 = forbidden / banned. The number needs a new QR scan.
 * Other codes (408, 428, 440, 503, 515) are network or restart blips that reconnect on their own.
 */
export function isLoggedOutReason(code: unknown): boolean {
  const n = Number(code);
  return n === 401 || n === 403;
}

/** The time Evolution sent the event (payload.date_time), or null when missing / not a date. */
export function connectionEventTime(payload: Record<string, any>): string | null {
  const raw = payload?.date_time;
  if (typeof raw !== 'string') return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** What we keep in whatsapp_instances.metadata about the connection. */
export interface ConnectionMeta {
  /** Evolution time of the event that last changed the status. Older events are stale. */
  connectionEventAt?: string;
  /** Set when WhatsApp logged the number out; cleared when it is open again. */
  loggedOutAt?: string;
}

export type ConnectionDecision =
  | { action: 'skip'; why: string }
  | { action: 'set'; status: WhatsappInstanceStatus; loggedOut: boolean };

/**
 * Decide what one CONNECTION_UPDATE webhook does to the saved status.
 * - Events older than the one that last changed the status are skipped: webhooks are queued and
 *   can be processed late, and a late "open" must not undo a newer logout.
 * - A close with 401/403 marks the number logged out (DISCONNECTED).
 * - "connecting" never overrides CONNECTED (normal reconnect blips) or a logout (Evolution keeps
 *   sending "connecting" for a logged-out number until a new QR is scanned).
 */
export function decideConnectionWebhook(input: {
  state: string;
  statusReason?: unknown;
  eventAt: string | null;
  currentStatus: string;
  meta: ConnectionMeta | null | undefined;
}): ConnectionDecision {
  const { state, statusReason, eventAt, currentStatus } = input;
  const meta = input.meta ?? {};
  if (eventAt && meta.connectionEventAt && eventAt < meta.connectionEventAt) {
    return { action: 'skip', why: 'stale' };
  }

  if (state === 'close' && isLoggedOutReason(statusReason)) {
    if (currentStatus === 'DISCONNECTED' && meta.loggedOutAt) return { action: 'skip', why: 'same' };
    return { action: 'set', status: 'DISCONNECTED', loggedOut: true };
  }

  if (state === 'connecting') {
    if (currentStatus === 'CONNECTED') return { action: 'skip', why: 'reconnect blip' };
    if (meta.loggedOutAt) return { action: 'skip', why: 'logged out' };
  }

  const status = mapEvolutionStateToStatus(state);
  // A plain close keeps an earlier logout mark; only "open" clears it.
  const loggedOut = state === 'open' ? false : Boolean(meta.loggedOutAt);
  if (status === currentStatus && loggedOut === Boolean(meta.loggedOutAt)) {
    return { action: 'skip', why: 'same' };
  }
  return { action: 'set', status, loggedOut };
}

/**
 * Status to save from Evolution's fetchInstances row, for the periodic safety net (webhooks get
 * lost when Evolution is down). Returns null when the row says nothing certain.
 * - "open" → CONNECTED.
 * - "close", or not open with a 401/403 last disconnect → DISCONNECTED (needs a QR scan).
 * - "connecting" with any other reason → null (a reconnect in progress).
 */
export function statusFromEvolutionInstance(row: {
  connectionStatus?: string | null;
  disconnectionReasonCode?: unknown;
}): WhatsappInstanceStatus | null {
  const s = row?.connectionStatus;
  if (s === 'open') return 'CONNECTED';
  if (s === 'close') return 'DISCONNECTED';
  if (s && isLoggedOutReason(row.disconnectionReasonCode)) return 'DISCONNECTED';
  return null;
}
