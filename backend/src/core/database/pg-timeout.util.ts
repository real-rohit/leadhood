/** PostgreSQL SQLSTATE when statement_timeout cancels a query. */
export const PG_QUERY_CANCELED = '57014';
/** PostgreSQL SQLSTATE when idle_in_transaction_session_timeout fires. */
export const PG_IDLE_IN_TX_TIMEOUT = '25P03';
/** PostgreSQL SQLSTATE when lock_timeout fires. */
export const PG_LOCK_NOT_AVAILABLE = '55P03';

export function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let hop = 0; hop < 4 && current && typeof current === 'object'; hop++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export function isPgTimeoutError(err: unknown): boolean {
  const code = pgErrorCode(err);
  return (
    code === PG_QUERY_CANCELED ||
    code === PG_IDLE_IN_TX_TIMEOUT ||
    code === PG_LOCK_NOT_AVAILABLE
  );
}

/**
 * One log line for a failed DB call. Drizzle wraps the driver error as "Failed query: <sql>
 * params: …" and keeps the real Postgres error (statement timeout, missing column, …) in `cause`,
 * so logging only `err.message` hides why it failed. Returns the root cause with its SQLSTATE and
 * the start of the query.
 */
export function describeDbError(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err);
  const message = String((err as { message?: unknown }).message ?? err);
  let root: unknown = (err as { cause?: unknown }).cause;
  for (let hop = 0; hop < 4 && root && typeof root === 'object'; hop++) {
    const next = (root as { cause?: unknown }).cause;
    if (!next || typeof next !== 'object') break;
    root = next;
  }
  if (!root || typeof root !== 'object') return message;
  const rootMessage = String((root as { message?: unknown }).message ?? root);
  const code = pgErrorCode(err);
  const query = message.startsWith('Failed query:')
    ? message.slice('Failed query:'.length).split('\nparams:')[0].replace(/\s+/g, ' ').trim()
    : '';
  const head = query ? ` | query: ${query.slice(0, 160)}${query.length > 160 ? '…' : ''}` : '';
  return `${rootMessage}${code ? ` (SQLSTATE ${code})` : ''}${head}`;
}
