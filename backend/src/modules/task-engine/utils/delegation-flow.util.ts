/**
 * Delegation flow kept on the task's metadata (no extra table): the giver's
 * check of a Done, the doer's ask for more time, the last "how far" update and
 * the follow-up chain. Pure readers, so the work card, the register and the
 * drawer show the same thing.
 */

export interface DoneCheck {
  state: 'pending' | 'ok' | 'sent_back';
  at: string;
  by?: string | null;
  note?: string | null;
}

export interface TimeAsk {
  state: 'pending' | 'approved' | 'rejected';
  dueAt: string;
  reason: string;
  at: string;
  by: string;
  decidedBy?: string | null;
  note?: string | null;
}

export interface ProgressNote {
  note: string;
  at: string;
  by: string;
}

export interface DelegationFlow {
  doneCheck: DoneCheck | null;
  timeAsk: TimeAsk | null;
  lastUpdate: ProgressNote | null;
  remark: string | null;
  followUpOf: string | null;
  nextTaskId: string | null;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const rec = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

export function readDelegationFlow(
  meta: Record<string, unknown> | null | undefined,
): DelegationFlow {
  const m = meta ?? {};
  const c = rec(m.doneCheck);
  const a = rec(m.timeAsk);
  const u = rec(m.lastUpdate);
  return {
    doneCheck:
      c && ['pending', 'ok', 'sent_back'].includes(String(c.state))
        ? {
            state: c.state as DoneCheck['state'],
            at: String(c.at ?? ''),
            by: str(c.by),
            note: str(c.note),
          }
        : null,
    timeAsk:
      a && ['pending', 'approved', 'rejected'].includes(String(a.state))
        ? {
            state: a.state as TimeAsk['state'],
            dueAt: String(a.dueAt ?? ''),
            reason: String(a.reason ?? ''),
            at: String(a.at ?? ''),
            by: String(a.by ?? ''),
            decidedBy: str(a.decidedBy),
            note: str(a.note),
          }
        : null,
    lastUpdate:
      u && str(u.note)
        ? { note: String(u.note), at: String(u.at ?? ''), by: String(u.by ?? '') }
        : null,
    remark: str(m.completionRemark),
    followUpOf: str(m.followUpOf),
    nextTaskId: str(m.nextTaskId),
  };
}

/** Text the doer typed: trimmed, capped; empty → null. */
export function cleanNote(v: unknown, max = 1000): string | null {
  const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
  return s || null;
}
