/** Retry explicit throttling responses; never blindly retry ambiguous send failures. */
export function doubletickThrottleDelayMs(
  error: unknown,
  now = Date.now(),
): number | null {
  const response = (
    error as {
      response?: {
        status?: number;
        data?: { error?: { code?: number } };
        headers?: Record<string, unknown>;
      };
    }
  )?.response;
  const code = Number(response?.data?.error?.code);
  if (response?.status !== 429 && code !== 130429 && code !== 131056)
    return null;
  const header = response?.headers?.['retry-after'];
  if (header !== undefined && header !== null && String(header).trim()) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.max(1000, seconds * 1000);
    const date = Date.parse(String(header));
    if (Number.isFinite(date)) return Math.max(1000, date - now);
  }
  return 60_000;
}

/**
 * A failed send's `error.message` is just axios's generic "Request failed
 * with status code 422" — the actual reason DoubleTick/Meta gave lives in the
 * HTTP response body. Pull the most specific string out of the common shapes
 * (Meta's `{error:{message, error_data:{details}}}`, DoubleTick's own
 * `{message}`/`{errors:[...]}`) so the dashboard shows why, not just that.
 */
export function doubletickErrorMessage(error: unknown): string {
  const response = (error as { response?: { status?: number; data?: unknown } })
    ?.response;
  const data = response?.data as
    | {
        error?: { message?: string; error_data?: { details?: string } };
        message?: string;
        errors?: Array<{ message?: string } | string>;
      }
    | string
    | undefined;
  const candidates: unknown[] = [
    typeof data === 'object' ? data?.error?.error_data?.details : undefined,
    typeof data === 'object' ? data?.error?.message : undefined,
    typeof data === 'object' ? data?.message : undefined,
    Array.isArray((data as { errors?: unknown })?.['errors'])
      ? (data as { errors: Array<{ message?: string } | string> }).errors
          .map((e) => (typeof e === 'string' ? e : e?.message))
          .filter(Boolean)
          .join('; ')
      : undefined,
    typeof data === 'string' ? data : undefined,
  ];
  const detail = candidates.find(
    (c): c is string => typeof c === 'string' && c.trim().length > 0,
  );
  const fallback =
    (error as { message?: string })?.message ||
    (typeof error === 'string' ? error : 'Unknown error');
  if (!detail) return fallback;
  return response?.status ? `${detail} (HTTP ${response.status})` : detail;
}

/**
 * postgres.js formats a failed query's error as "Failed query: <sql> params:
 * [...]" — useful in server logs, never safe or meaningful to show on the
 * dashboard (it's not a WhatsApp/provider rejection, and it leaks schema).
 * Any other raw-SQL-looking message (insert/update/delete/select ...) is
 * caught the same way in case it reaches here from elsewhere uncaught.
 */
const RAW_QUERY_LEAK_RE =
  /^(failed query:|insert into |update "|delete from |select .* from )/i;

export function sanitizeFailureMessage(message: string): string {
  const trimmed = message.trim();
  if (RAW_QUERY_LEAK_RE.test(trimmed)) {
    return 'Internal error while sending (not a WhatsApp/provider rejection) — contact support if this repeats';
  }
  return message;
}
