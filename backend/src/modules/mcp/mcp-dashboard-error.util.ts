/**
 * A database failure surfaced as the tool error ("Failed query: <30 KB of SQL>…"). Dashboard pages
 * print the message as is, so the viewer saw raw SQL; they get a plain sentence, the log keeps the cause.
 */
const DB_FAILURE = /^(Failed query:|DrizzleQueryError|error: |canceling statement|could not )/i;

export const DASHBOARD_DATA_FAILED = 'This data could not be loaded right now. Try again in a minute.';

/** The error text a dashboard page may show: never SQL, never a wall of text. */
export function dashboardToolMessage(raw: string): string {
  if (DB_FAILURE.test(raw) || raw.length > 600) return DASHBOARD_DATA_FAILED;
  return raw;
}
