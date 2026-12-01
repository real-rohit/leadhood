/**
 * Recurrence helpers for Workplace tasks.
 * Rule shape:
 * {
 *   frequency: 'once' | 'daily' | 'weekly' | 'monthly' | 'custom',
 *   interval?: number,
 *   count?: number,
 *   until?: string (ISO),
 *   byWeekday?: number[], // 0=Sun..6=Sat
 *   customDates?: string[], // ISO dates
 *   dueOffsetHours?: number
 * }
 */

export type TaskRecurrenceRule = {
  frequency: 'once' | 'daily' | 'weekly' | 'monthly' | 'custom';
  interval?: number;
  count?: number;
  until?: string;
  byWeekday?: number[];
  customDates?: string[];
  dueOffsetHours?: number;
};

export function parseRecurrenceRule(
  raw: unknown,
): TaskRecurrenceRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const frequency = String(r.frequency || 'once');
  if (
    !['once', 'daily', 'weekly', 'monthly', 'custom'].includes(frequency)
  ) {
    return null;
  }
  return {
    frequency: frequency as TaskRecurrenceRule['frequency'],
    interval: typeof r.interval === 'number' ? r.interval : 1,
    count: typeof r.count === 'number' ? r.count : undefined,
    until: typeof r.until === 'string' ? r.until : undefined,
    byWeekday: Array.isArray(r.byWeekday)
      ? r.byWeekday.map((n) => Number(n)).filter((n) => !Number.isNaN(n))
      : undefined,
    customDates: Array.isArray(r.customDates)
      ? r.customDates.map((d) => String(d))
      : undefined,
    dueOffsetHours:
      typeof r.dueOffsetHours === 'number' ? r.dueOffsetHours : undefined,
  };
}

/** Next due date after `fromDue` for the given rule, or null if series ended. */
export function nextDueAt(
  rule: TaskRecurrenceRule,
  fromDue: Date,
  occurrenceIndex: number,
): Date | null {
  if (rule.frequency === 'once') return null;

  const interval = Math.max(1, rule.interval || 1);
  const nextIndex = occurrenceIndex + 1;

  if (rule.count != null && nextIndex >= rule.count) return null;

  let next: Date;

  if (rule.frequency === 'custom' && rule.customDates?.length) {
    const sorted = [...rule.customDates]
      .map((d) => new Date(d))
      .filter((d) => !Number.isNaN(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());
    const after = sorted.find((d) => d.getTime() > fromDue.getTime());
    if (!after) return null;
    next = after;
  } else if (rule.frequency === 'daily') {
    next = new Date(fromDue);
    next.setUTCDate(next.getUTCDate() + interval);
  } else if (rule.frequency === 'weekly') {
    next = new Date(fromDue);
    if (rule.byWeekday?.length) {
      // Advance day-by-day until we hit an allowed weekday, after at least `interval` weeks boundary.
      next.setUTCDate(next.getUTCDate() + 1);
      let guard = 0;
      while (guard++ < 370) {
        const weekDiff = Math.floor(
          (next.getTime() - fromDue.getTime()) / (7 * 24 * 3600 * 1000),
        );
        if (
          rule.byWeekday.includes(next.getUTCDay()) &&
          weekDiff >= interval - 1
        ) {
          break;
        }
        next.setUTCDate(next.getUTCDate() + 1);
      }
    } else {
      next.setUTCDate(next.getUTCDate() + 7 * interval);
    }
  } else if (rule.frequency === 'monthly') {
    next = new Date(fromDue);
    next.setUTCMonth(next.getUTCMonth() + interval);
  } else {
    return null;
  }

  if (rule.until) {
    const until = new Date(rule.until);
    if (!Number.isNaN(until.getTime()) && next.getTime() > until.getTime()) {
      return null;
    }
  }

  return next;
}

export function delayHours(params: {
  dueAt: Date | null;
  completedAt?: Date | null;
  now?: Date;
}): number | null {
  if (!params.dueAt) return null;
  const end = params.completedAt || params.now || new Date();
  const ms = end.getTime() - params.dueAt.getTime();
  if (ms <= 0) return 0;
  return Math.round((ms / (1000 * 60 * 60)) * 10) / 10;
}

/** Forced category on every MCP `create_task` so staff can filter them. */
export const MCP_TASK_CATEGORY = 'MCP';

export function isMcpTaskCategory(
  category: string | null | undefined,
): boolean {
  return (category || '').trim().toLowerCase() === MCP_TASK_CATEGORY.toLowerCase();
}

export function taskTypeLabel(taskType: string | null | undefined): string {
  if (taskType === 'sourcing_request') return 'Sourcing';
  if (taskType === 'mcp') return 'MCP';
  if (taskType === 'human_owned_follow_up') return 'Workplace';
  if (taskType === 'escalation_follow_up' || taskType === 'ai_escalation') {
    return 'AI Escalation';
  }
  if (taskType === 'human_escalation') return 'Human Escalation';
  if (taskType === 'office') return 'Office';
  if (taskType === 'agent') return 'Agent';
  return taskType || 'Task';
}

/** Office = owner/manager-created only (`type=office`). */
export function isOfficeTaskBucket(type?: string | null): boolean {
  return type === 'office';
}

export function isMcpTaskBucket(type?: string | null): boolean {
  return (type || '').trim().toLowerCase() === 'mcp';
}

/**
 * Agent bucket = AI escalations + system human follow-ups (not owner-created).
 * Empty / "all" is NOT an agent bucket — callers must treat that as no type filter.
 * `escalation_follow_up` is AI-only (not the merged agent bucket).
 */
export function isAgentTaskBucket(type?: string | null): boolean {
  return type === 'agent';
}

export function isAiEscalationBucket(type?: string | null): boolean {
  return type === 'ai_escalation' || type === 'escalation_follow_up';
}

export function isHumanEscalationBucket(type?: string | null): boolean {
  return type === 'human_escalation';
}

export type TaskSegment =
  | 'open'
  | 'pending'
  | 'done_on_time'
  | 'done_delayed';

export function classifySegment(row: {
  status: string;
  dueAt: Date | null;
  completedAt: Date | null;
  now?: Date;
}): TaskSegment | null {
  const now = row.now || new Date();
  const open = ['todo', 'in_progress', 'blocked'].includes(row.status);
  if (open) {
    if (row.dueAt && row.dueAt < now) return 'pending';
    return 'open';
  }
  if (row.status !== 'done') return null;
  if (row.dueAt && row.completedAt && row.completedAt > row.dueAt) {
    return 'done_delayed';
  }
  return 'done_on_time';
}
