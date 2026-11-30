/**
 * Pure helpers of the Video Studio credit runs (PRD v2.1 FR-08, FR-25, FR-26, FR-27, FR-31).
 * The services (studio-credits.service.ts, studio-events.service.ts) do the database work.
 */

export const STUDIO_RUN_KINDS = ['process', 'render', 'clip', 'translation'] as const;
export type StudioRunKind = (typeof STUDIO_RUN_KINDS)[number];

export const STUDIO_RUN_OPEN = ['queued', 'running'] as const;
export type StudioRunStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** ai_usage_logs.operation_type of a refund line (its credits are negative). */
export const STUDIO_REFUND_OPERATION = 'video_studio_refund';

/** A run the queue has not moved for this long is stuck: the sweeper stops it and refunds it. */
export const STUDIO_RUN_STUCK_MS = 20 * 60 * 1000;

/** Credit accounts a refund gives back (the same ones that count against the org). */
export const REFUNDABLE_BILLED_BY = ['platform', 'exempt'] as const;

/** Error code saved on a run the sweeper stopped. */
export const STUDIO_RUN_STUCK_CODE = 'stuck';

/**
 * The idempotency key of one confirmed run: what the client sent (a uuid made when the person
 * pressed the button), trimmed to the column; a missing or unusable key gets a fresh one (no dedupe).
 */
export function normalizeIdempotencyKey(raw: unknown, fallback: () => string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s && s.length <= 120 && /^[A-Za-z0-9:_\-.]+$/.test(s)) return s;
  return `auto:${fallback()}`;
}

export interface UsageLine {
  billedBy: string | null;
  credits: number;
}

/**
 * What a refund gives back, per credit account: the sum of the positive, metered charges of the
 * run, minus what was already refunded. Rounded to 4 places like the ledger.
 */
export function refundLines(lines: UsageLine[], alreadyRefunded = 0): Array<{ billedBy: string; credits: number }> {
  const by = new Map<string, number>();
  for (const l of lines) {
    const c = Number(l.credits) || 0;
    if (c <= 0) continue;
    const b = String(l.billedBy ?? '');
    if (!(REFUNDABLE_BILLED_BY as readonly string[]).includes(b)) continue;
    by.set(b, (by.get(b) ?? 0) + c);
  }
  let skip = Math.max(0, alreadyRefunded);
  const out: Array<{ billedBy: string; credits: number }> = [];
  for (const [billedBy, total] of by) {
    const take = Math.min(skip, total);
    skip -= take;
    const credits = Math.round((total - take) * 10_000) / 10_000;
    if (credits > 0) out.push({ billedBy, credits });
  }
  return out;
}

/** Sum of the positive charges (what the run really cost). */
export function chargedCredits(lines: UsageLine[]): number {
  const n = lines.reduce((s, l) => s + Math.max(0, Number(l.credits) || 0), 0);
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Place of a job in the line (1 = next to start). BullMQ keeps waiting jobs newest first and
 * takes from the end, so the last id is #1. Null when the job is not waiting.
 */
export function queuePosition(waitingNewestFirst: string[], jobId: string | null | undefined): number | null {
  if (!jobId) return null;
  const idx = waitingNewestFirst.indexOf(jobId);
  if (idx < 0) return null;
  return waitingNewestFirst.length - idx;
}

/** Stage of a running job for the progress line: the edit step, or the render's phase. */
export function progressStage(status: string, step: string | null | undefined, progress: number): string | null {
  if (status === 'rendering') {
    if (progress < 3) return 'preparing';
    if (progress < 90) return 'rendering';
    return 'saving';
  }
  if (status === 'processing') return step ?? null;
  return null;
}

/** Percentile (0..1) of a list of numbers; null when empty. */
export function percentile(values: number[], p: number): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const rank = Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1));
  return v[rank];
}

/** Events the web / app may send (the others are written by the server only). */
export const STUDIO_CLIENT_EVENTS = ['step_opened', 'step_done', 'whatsapp_share'] as const;
export const STUDIO_SERVER_EVENTS = [
  'project_created',
  'script_done',
  'run_confirmed',
  'run_failed',
  'refund',
  'first_video_rendered',
  'estimate_vs_actual',
] as const;
export type StudioEventName =
  | (typeof STUDIO_CLIENT_EVENTS)[number]
  | (typeof STUDIO_SERVER_EVENTS)[number];

/** The funnel of the Super Admin section, in order. */
export const STUDIO_FUNNEL = ['created', 'script', 'confirmed', 'rendered', 'shared'] as const;

/** Estimate vs actual gap in % (positive = cost more than shown). Null without an estimate. */
export function estimateGapPct(estimate: number, actual: number): number | null {
  if (!(estimate > 0)) return null;
  return Math.round(((actual - estimate) / estimate) * 1000) / 10;
}

/** Top-up packs that expire within `days` (for "X credits expire on <date>"). */
export function expiringPacks(
  packs: Array<{ creditsLeft: number; expiresAt: Date | string | null }>,
  now: Date,
  days = 30,
): Array<{ credits: number; expiresAt: string }> {
  const until = now.getTime() + days * 24 * 3600 * 1000;
  return packs
    .filter((p) => p.expiresAt && p.creditsLeft > 0)
    .map((p) => ({ credits: Math.round(p.creditsLeft * 100) / 100, at: new Date(p.expiresAt as Date) }))
    .filter((p) => p.at.getTime() > now.getTime() && p.at.getTime() <= until)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((p) => ({ credits: p.credits, expiresAt: p.at.toISOString() }));
}
