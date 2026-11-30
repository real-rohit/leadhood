/**
 * Command queue rules (WS8 plan §6 "Idempotency rules"). Pure, so they are tested without a database.
 */
import { createHash } from 'node:crypto';
import {
  ARGS_TEXT_MAX,
  COMMAND_DEAD_STATUSES,
  LEASE_GRACE_MS,
  RECIPE_RESULT_MAX_BYTES,
  RESULT_MAX_BYTES,
  T0_BROWSER_TOOLS,
  type CommandKind,
  type CommandStatus,
} from './device.constants.js';

/** API keys and tokens that must never be stored or shown (Anthropic, Google, Meta, OpenAI, Leadhood MCP). */
const SECRET_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /EAA[A-Za-z0-9]{20,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /viq_mcp_[A-Za-z0-9_-]{8,}/g,
];
const SECRET_KEYS = /^(password|passcode|otp|pin|cvv|cvc|token|secret|apikey|api_key|authorization)$/i;

export function stripSecretsText(s: string): string {
  let out = s;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[removed]');
  return out;
}

/** Deep copy with secret-looking strings removed and secret-named keys dropped. */
export function stripSecrets<T>(value: T, depth = 0): T {
  if (depth > 12) return null as T;
  if (typeof value === 'string') return stripSecretsText(value) as T;
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v, depth + 1)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.test(k)) continue;
      out[k] = stripSecrets(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

/** Args as stored on the command row: secrets stripped, typed text over 200 chars truncated. */
export function redactArgs(args: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const clean = stripSecrets(args ?? {}) as Record<string, unknown>;
  if (typeof clean.text === 'string' && clean.text.length > ARGS_TEXT_MAX)
    clean.text = `${clean.text.slice(0, ARGS_TEXT_MAX)}…`;
  return clean;
}

/** Result as stored: secrets stripped, at most 64 KB of JSON (else a marker with the size). */
export function trimResult(result: unknown, maxBytes: number = RESULT_MAX_BYTES): unknown {
  if (result === undefined) return null;
  const clean = stripSecrets(result);
  let json: string;
  try {
    json = JSON.stringify(clean) ?? 'null';
  } catch {
    return { _unserializable: true };
  }
  if (Buffer.byteLength(json, 'utf8') <= maxBytes) return clean;
  return { _trimmed: true, bytes: Buffer.byteLength(json, 'utf8'), preview: json.slice(0, 4000) };
}

/**
 * A browser_run_recipe result keeps its rows (the server saves them from the stored result): up to
 * RECIPE_RESULT_MAX_BYTES, and over that whole pages are dropped from the end (`truncatedPages`)
 * instead of losing every row behind a marker.
 */
export function trimRecipeResult(result: { data?: unknown } & Record<string, unknown>): unknown {
  const whole = trimResult(result, RECIPE_RESULT_MAX_BYTES);
  if (!(whole && typeof whole === 'object' && '_trimmed' in whole)) return whole;
  const data = (result.data ?? {}) as Record<string, unknown>;
  const pages = Array.isArray(data.pages) ? [...(data.pages as unknown[])] : [];
  let dropped = 0;
  while (pages.length) {
    pages.pop();
    dropped++;
    const next = trimResult({ ...result, data: { ...data, pages, truncatedPages: dropped } }, RECIPE_RESULT_MAX_BYTES);
    if (!(next && typeof next === 'object' && '_trimmed' in next)) return next;
  }
  return whole;
}

/** Stable hash of a posted result (ok + error + data), used to tell a re-post from a different answer. */
export function resultHashOf(posted: { ok: boolean; data?: unknown; error?: string | null }): string {
  const stable = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.keys(v as object)
          .sort()
          .map((k) => [k, stable((v as Record<string, unknown>)[k])]),
      );
    return v;
  };
  return createHash('sha256')
    .update(JSON.stringify(stable({ ok: !!posted.ok, error: posted.error ?? null, data: stripSecrets(posted.data ?? null) })))
    .digest('hex');
}

/**
 * A result arrived for a command that is no longer open (the UPDATE matched 0 rows): what to answer.
 * - same hash as the stored one → 200 {duplicate:true}
 * - cancelled / expired / lost, or a different answer → 409 {state}
 */
export function lateResultAnswer(
  existing: { status: CommandStatus; resultHash: string | null } | null,
  postedHash: string,
): { http: 200; duplicate: true } | { http: 409; state: string } | { http: 404 } {
  if (!existing) return { http: 404 };
  if (existing.resultHash && existing.resultHash === postedHash) return { http: 200, duplicate: true };
  return { http: 409, state: existing.status };
}

/** What `send` does when the idem key already exists. */
export function existingCommandAction(
  status: CommandStatus,
): 'return_stored' | 'wait' | 'lost' {
  if (status === 'done' || status === 'failed') return 'return_stored';
  if (status === 'queued' || status === 'leased') return 'wait';
  return 'lost';
}

/**
 * Only probes, T0 tools and scheduled reads (read-only, rows saved by key) may be leased once more
 * after `lost`; T1+ never.
 */
export function mayRelease(cmd: { kind: CommandKind; tool: string | null; attempts: number }): boolean {
  if (cmd.attempts >= 2) return false;
  if (cmd.kind === 'probe' || cmd.kind === 'schedule') return true;
  return cmd.kind === 'tool' && !!cmd.tool && T0_BROWSER_TOOLS.has(cmd.tool);
}

/** The lease end for a command leased now. */
export const leaseUntil = (now: number, timeoutMs: number) => new Date(now + timeoutMs + LEASE_GRACE_MS);

/** A command's outcome for the engine's effectExists port (R4). */
export function outcomeOf(
  row: { status: CommandStatus; result: unknown } | null,
): { status: 'done' | 'lost' | 'none'; result?: unknown } {
  if (!row) return { status: 'none' };
  if (row.status === 'done') return { status: 'done', result: row.result };
  if ((COMMAND_DEAD_STATUSES as readonly string[]).includes(row.status) || row.status === 'leased')
    return { status: 'lost' };
  // queued (never started) or failed (nothing happened on the page): safe to run again.
  return { status: 'none' };
}
