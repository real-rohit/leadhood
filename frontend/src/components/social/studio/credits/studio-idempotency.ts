/**
 * Idempotency keys of paid Video Studio starts (PRD v2.1 FR-26). The same start (same video,
 * same action, same confirmed amount) within a short window reuses its key, so a double click,
 * a second tab press or a network retry is one run and one charge on the server.
 */
const WINDOW_MS = 20_000;
const recent = new Map<string, { key: string; at: number }>();

function newKey(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    /* old browser */
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Key for one confirmed start; `scope` names it (e.g. "process:<projectId>:<step>:<usd>"). */
export function studioIntentKey(scope: string, now = Date.now()): string {
  for (const [k, v] of recent) if (now - v.at > WINDOW_MS) recent.delete(k);
  const hit = recent.get(scope);
  if (hit && now - hit.at <= WINDOW_MS) return hit.key;
  const key = newKey();
  recent.set(scope, { key, at: now });
  return key;
}

/** Forget a scope (a start the server refused, e.g. "confirm the cost": the next try is new). */
export function forgetStudioIntent(scope: string): void {
  recent.delete(scope);
}
