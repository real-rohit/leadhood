import type { AiEmployee, EmployeeRun } from '@/services/ai-employees.service';
import type { V2Summary } from '@/services/ai-employees-v2.service';

/**
 * Why an AI employee is not working, from what the system recorded (status, Stop all, holds, its
 * last duty runs) — never from what the model wrote. Owner ask 2026-11-18: "AI employees ko bhi
 * dekhna, wo kaam kar rahe hain ya nahi". The first problem found wins; null = working fine.
 */
export type HealthKind = 'paused' | 'stopped' | 'waiting' | 'budget' | 'credits' | 'failed' | 'capped' | 'idle';
/** The one-click fix each problem gets. */
export type HealthFix = 'resume' | 'resume_all' | 'approve' | 'budget' | 'open_runs' | 'run_now';

export type EmployeeHealth = { kind: HealthKind; fix: HealthFix; at?: string | null; error?: string; holds?: number };

/** System runs (digest, weekly sample) are not the employee's own work. */
const SYSTEM_RUNS = new Set(['daily_digest', 'weekly_sample']);
/** No duty run for this long while duties are on = idle. */
export const IDLE_AFTER_MS = 36 * 3_600_000;
/** An old failure stops mattering once the employee has done well since; and after this long. */
const RECENT_MS = 48 * 3_600_000;

export function employeeHealth(e: AiEmployee, summary: V2Summary | null, runs: EmployeeRun[], now = Date.now()): EmployeeHealth | null {
  if (e.status === 'paused') return { kind: 'paused', fix: 'resume' };
  if (summary?.stoppedAt) return { kind: 'stopped', fix: 'resume_all', at: summary.stoppedAt };
  const holds = summary?.pendingHolds ?? 0;
  if (holds > 0) return { kind: 'waiting', fix: 'approve', holds };

  const own = runs.filter((r) => !SYSTEM_RUNS.has(r.dutyKind)).sort((a, z) => z.startedAt.localeCompare(a.startedAt));
  const last = own.find((r) => r.status !== 'queued' && r.status !== 'running' && r.status !== 'skipped');
  if (last && now - new Date(last.startedAt).getTime() < RECENT_MS) {
    const stopped = last.outcome?.stopped ?? '';
    if (stopped === 'ai_credits') return { kind: 'credits', fix: 'open_runs', at: last.startedAt };
    if (last.status === 'budget' || stopped === 'budget') return { kind: 'budget', fix: 'budget', at: last.startedAt };
    if (last.status === 'failed') return { kind: 'failed', fix: 'open_runs', at: last.startedAt, error: (last.error ?? '').slice(0, 160) };
    // A run stopped at its per-run limit with nothing written: the boss got no report.
    if (stopped.startsWith('cap:') && !(last.outcome?.text ?? '').trim()) return { kind: 'capped', fix: 'open_runs', at: last.startedAt };
  }

  const dutiesOn = (e.duties ?? []).some((d) => d.on);
  const lastAt = e.lastRunAt ?? own[0]?.startedAt ?? null;
  const since = lastAt ? new Date(lastAt).getTime() : new Date(e.createdAt).getTime();
  if (dutiesOn && now - since > IDLE_AFTER_MS) return { kind: 'idle', fix: 'run_now', at: lastAt };
  return null;
}
