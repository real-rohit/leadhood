/**
 * Pure helpers for scripts/reclassify-segments-backfill.ts (no DB, testable).
 */
import { claudeCallCostUsd } from '../../modules/ai/utils/claude-pricing.util.js';
import { geminiCallCostUsd } from '../../modules/ai/utils/gemini-pricing.util.js';

export interface BackfillArgs {
  org: string | null;
  days: number;
  batch: number;
  sleepMs: number;
  maxUsd: number;
  limit: number | null;
  mode: 'dry-run' | 'run' | 'undo';
  undoMarker: string | null;
  allowRemote: boolean;
  concurrency: number;
  skipDoneSince: Date | null;
}

export const BACKFILL_DEFAULTS = { days: 60, batch: 25, sleepMs: 500, maxUsd: 5, concurrency: 1 } as const;

function numArg(argv: string[], flag: string, fallback: number): number {
  const at = argv.indexOf(flag);
  if (at < 0) return fallback;
  const n = Number(argv[at + 1]);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} needs a non-negative number`);
  return n;
}

function strArg(argv: string[], flag: string): string | null {
  const at = argv.indexOf(flag);
  if (at < 0) return null;
  const v = argv[at + 1];
  if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
}

export function parseBackfillArgs(argv: string[]): BackfillArgs {
  const undoMarker = strArg(argv, '--undo');
  const run = argv.includes('--run');
  if (run && undoMarker) throw new Error('--run and --undo cannot be combined');
  const limitRaw = argv.indexOf('--limit') >= 0 ? numArg(argv, '--limit', 0) : null;
  const skipRaw = strArg(argv, '--skip-done-since');
  const skipDoneSince = skipRaw ? new Date(skipRaw) : null;
  if (skipDoneSince && Number.isNaN(skipDoneSince.getTime())) throw new Error('--skip-done-since needs an ISO date');
  return {
    org: strArg(argv, '--org'),
    days: numArg(argv, '--days', BACKFILL_DEFAULTS.days),
    batch: Math.max(1, numArg(argv, '--batch', BACKFILL_DEFAULTS.batch)),
    sleepMs: numArg(argv, '--sleep-ms', BACKFILL_DEFAULTS.sleepMs),
    maxUsd: numArg(argv, '--max-usd', BACKFILL_DEFAULTS.maxUsd),
    limit: limitRaw && limitRaw > 0 ? Math.floor(limitRaw) : null,
    mode: undoMarker ? 'undo' : run ? 'run' : 'dry-run',
    undoMarker,
    allowRemote: argv.includes('--allow-remote'),
    concurrency: Math.min(16, Math.max(1, Math.floor(numArg(argv, '--concurrency', BACKFILL_DEFAULTS.concurrency)))),
    skipDoneSince,
  };
}

/** Local = the URL points at localhost / 127.0.0.1 / ::1 (an SSH tunnel to prod counts as local too). */
export function isLocalDatabaseUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  return /localhost|127\.0\.0\.1|\[::1\]/i.test(url);
}

/** YYYYMMDD stamp used in the backup table name and the nurture_meta marker. */
export function dateStamp(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

export function backupTableName(stamp: string): string {
  if (!/^\d{8}$/.test(stamp)) throw new Error('stamp must be YYYYMMDD');
  return `leads_segment_backup_${stamp}`;
}

export function backfillMarker(stamp: string): string {
  return `segment-backfill-${stamp}`;
}

/** Assumed tokens per classifier call (the prompt carries chat history, types, facts). */
export const ASSUMED_TOKENS = { prompt: 6000, completion: 300 } as const;

/** USD for one classifier call on the given route. Unknown providers price like Gemini's default. */
export function perCallCostUsd(provider: string | null, model: string | null): number {
  const m = model || '';
  const usage = { promptTokens: ASSUMED_TOKENS.prompt, completionTokens: ASSUMED_TOKENS.completion };
  if ((provider || '').toLowerCase() === 'claude' || /claude/i.test(m)) return claudeCallCostUsd(m, usage);
  return geminiCallCostUsd(m, usage);
}

export function estimateCostUsd(count: number, provider: string | null, model: string | null): number {
  return Math.max(0, count) * perCallCostUsd(provider, model);
}

export interface SegmentRow {
  segment_id: string | null;
  segment_slug: string | null;
  segment_classification_status: string | null;
}

/** "slug (provisional)" / "slug" / "(none)" → count. */
export function breakdownBySegment(rows: SegmentRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const base = r.segment_id ? r.segment_slug || r.segment_id : '(none)';
    const key = r.segment_classification_status === 'provisional' ? `${base} (provisional)` : base;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export interface ChangeTally {
  processed: number;
  changed: number;
  transitions: Record<string, number>;
  leftProvisional: number;
  conflicts: number;
  skipped: number;
  errors: number;
}

export function emptyTally(): ChangeTally {
  return { processed: 0, changed: 0, transitions: {}, leftProvisional: 0, conflicts: 0, skipped: 0, errors: 0 };
}

export function recordTransition(t: ChangeTally, from: string | null, to: string | null): void {
  const key = `${from ?? '(none)'} -> ${to ?? '(none)'}`;
  t.transitions[key] = (t.transitions[key] ?? 0) + 1;
  t.changed += 1;
}

export function formatUsd(n: number): string {
  return `$${n.toFixed(4)}`;
}
