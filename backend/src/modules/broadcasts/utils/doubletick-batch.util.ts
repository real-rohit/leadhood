export type ReadyBatch<T> =
  | { kind: 'ready'; recipients: T[] }
  | { kind: 'wait'; delayMs: number }
  | { kind: 'empty' };

/**
 * Up to `size` recipients whose send window is open, in queue order. If no
 * one is in-window, delay until the soonest window opens.
 */
export function pickReadyBatch<T>(
  recipients: T[],
  delayMsOf: (row: T) => number,
  size: number,
): ReadyBatch<T> {
  if (!recipients.length) return { kind: 'empty' };
  const ready: T[] = [];
  let minDelay = Number.POSITIVE_INFINITY;
  for (const row of recipients) {
    const delay = Math.max(0, Number(delayMsOf(row)) || 0);
    if (delay === 0) {
      ready.push(row);
      if (ready.length >= size) break;
    } else if (delay < minDelay) {
      minDelay = delay;
    }
  }
  if (ready.length) return { kind: 'ready', recipients: ready };
  return {
    kind: 'wait',
    delayMs: Number.isFinite(minDelay) ? minDelay : 60_000,
  };
}

/**
 * FAILED reasons about the sending account rather than the number: wallet
 * balance, Meta messaging-limit tier, throughput / rate limits (Meta 130429,
 * 131056, 131048) or a temporary outage. Retrying later can succeed.
 */
const ACCOUNT_LEVEL_FAILURE_RE =
  /balance|wallet|insufficient|recharge|fund|credit|limit|throughput|too many|\brate\b|throttl|try again|temporar|unavailable|timeout|130429|131056|131048|131000/i;

export function isAccountLevelFailure(message: string): boolean {
  return ACCOUNT_LEVEL_FAILURE_RE.test(message);
}

export function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Run `fn` over `rows` with at most `limit` in flight; results keep order. */
export async function mapWithConcurrency<T, R>(
  rows: T[],
  limit: number,
  fn: (row: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(rows.length);
  let next = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, limit), rows.length) },
    async () => {
      while (next < rows.length) {
        const index = next++;
        results[index] = await fn(rows[index], index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

export type DoubletickBatchItemResult =
  | { ok: true; messageId: string | null; raw: unknown }
  /**
   * `retryable`: the provider said FAILED without any reason. In practice
   * that is a burst DoubleTick did not take, so it is retried, not failed.
   */
  | { ok: false; error: string; retryable: boolean; raw: unknown };

const FAILED_STATUSES = new Set(['FAILED', 'FAILURE', 'ERROR', 'REJECTED']);

function digits(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '');
}

function itemMessageId(item: any): string | null {
  const id = item?.messageId ?? item?.id ?? item?.message_id;
  return id ? String(id) : null;
}

function itemError(
  item: any,
): { error: string; retryable: boolean } | null {
  const status = String(item?.status ?? '').toUpperCase();
  const err = item?.error ?? item?.errors;
  if (!err && !FAILED_STATUSES.has(status)) return null;
  const detail =
    (typeof err === 'string' && err) ||
    err?.message ||
    (Array.isArray(err) &&
      err
        .map((e: any) => (typeof e === 'string' ? e : e?.message))
        .filter(Boolean)
        .join('; ')) ||
    item?.errorMessage ||
    item?.message ||
    item?.failMessage ||
    item?.reason ||
    item?.failureReason;
  if (detail) return { error: String(detail), retryable: false };
  // Keep the raw entry so the real cause is visible on the dashboard.
  let raw = '';
  try {
    raw = JSON.stringify(item).slice(0, 500);
  } catch {
    raw = String(item);
  }
  return {
    error: `Provider returned status ${status || 'error'} without a reason: ${raw}`,
    retryable: true,
  };
}

/**
 * Map a bulk template response back to the messages we sent, in order.
 * DoubleTick documents `{ messages: [{ status: SENT | ENQUEUED | FAILED,
 * recipient, messageId, errorMessage }] }` (v2 reference; v1's guide shows
 * one such object unwrapped). ENQUEUED means accepted and queued — it will
 * be delivered. Other array placements are tolerated too. Entries are
 * matched by our messageId, then recipient phone, then position. A message
 * with no entry counts as sent — the request itself was accepted.
 */
export function parseDoubletickBatchResult(
  data: unknown,
  sent: Array<{ to: string; messageId?: string }>,
): DoubletickBatchItemResult[] {
  const body = data as any;
  const items: any[] = Array.isArray(body?.messages)
    ? body.messages
    : Array.isArray(body?.data?.messages)
      ? body.data.messages
      : Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body)
          ? body
          : body && typeof body === 'object' && (body.recipient || body.to)
            ? [body]
            : [];
  const byId = new Map<string, any>();
  const byPhone = new Map<string, any>();
  for (const item of items) {
    const id = itemMessageId(item);
    if (id && !byId.has(id)) byId.set(id, item);
    const phone = digits(item?.to ?? item?.recipient ?? item?.phone);
    if (phone && !byPhone.has(phone)) byPhone.set(phone, item);
  }
  const positional = items.length === sent.length;
  return sent.map(({ to, messageId }, index) => {
    const item =
      (messageId ? byId.get(messageId) : undefined) ??
      byPhone.get(digits(to)) ??
      (positional ? items[index] : undefined);
    if (!item) return { ok: true, messageId: messageId ?? null, raw: data };
    const failure = itemError(item);
    if (failure) return { ok: false, ...failure, raw: item };
    return { ok: true, messageId: messageId ?? itemMessageId(item), raw: item };
  });
}
