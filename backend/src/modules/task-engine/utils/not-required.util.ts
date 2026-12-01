import type {
  StepSkipMode,
  TaskEngineSettings,
} from '../../../core/database/schema/task_engine.js';

/**
 * What pressing "Not required" on a chain step does (docs/task-engine-phase2-plan.md
 * §3.3), from the step's skip mode and the org's rules:
 *
 * - refuse            the step can't be skipped
 * - skip_now          closed as skipped at once, no confirmation (Phase 1 behaviour)
 * - pending_open_next closed as skipped, chain moves on, PC confirms afterwards
 * - pending_wait      stays open, chain waits until the PC approves
 */
export type NotRequiredAction =
  'refuse' | 'skip_now' | 'pending_open_next' | 'pending_wait';

export function notRequiredAction(
  skipMode: StepSkipMode | null | undefined,
  rules: Pick<
    TaskEngineSettings['notRequired'],
    'needsConfirm' | 'whilePending'
  >,
): NotRequiredAction {
  if (skipMode === 'off') return 'refuse';
  if (skipMode === 'confirm_first') return 'pending_wait';
  if (!rules.needsConfirm) return 'skip_now';
  return rules.whilePending === 'wait' ? 'pending_wait' : 'pending_open_next';
}

export type NotRequiredStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'escalated'
  /** The doer did the step after all, before the PC answered. */
  | 'withdrawn';

/** metadata.notRequired on a task. */
export interface NotRequiredRecord {
  status: NotRequiredStatus;
  reason: string;
  note?: string | null;
  by: string;
  at: string;
  /** Whether the chain already moved on when it was asked. */
  movedOn: boolean;
  decidedBy?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  escalatedAt?: string | null;
}

export function readNotRequired(
  metadata: Record<string, unknown> | null | undefined,
): NotRequiredRecord | null {
  const raw = metadata?.notRequired;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.status !== 'string' || typeof r.reason !== 'string') return null;
  return r as unknown as NotRequiredRecord;
}

/** Still waiting for a PC answer (escalated ones too). */
export function isNotRequiredOpen(record: NotRequiredRecord | null): boolean {
  return record?.status === 'pending' || record?.status === 'escalated';
}

/** Who may approve or reject: rule list, else the PC list, else managers decide. */
export function notRequiredDeciders(settings: TaskEngineSettings): string[] {
  return settings.notRequired.confirmUserIds.length
    ? settings.notRequired.confirmUserIds
    : settings.roles.pcUserIds;
}
