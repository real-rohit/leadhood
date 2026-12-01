/**
 * Morning next-best-action list (pure part; top-seller deep dive §4.6). Every reason points at a real
 * record (follow-up, promise, proforma, product, prepared follow-up time). No record, no reason.
 */
import {
  MORNING_REASON_KINDS,
  type MorningReason,
} from '../../core/database/schema/episodes.js';
import { MORNING_REASON_WEIGHT } from './contracts.js';
import { zonedParts } from '../../shared/utils/org-timezone.util.js';

export type ReasonRow = {
  leadId: string;
  conversationId: string | null;
  assignedUserId: string | null;
  kind: string;
  ref: string;
  at: Date | string | null;
  detail: string | null;
};

export type LeadActions = {
  leadId: string;
  conversationId: string | null;
  assignedUserId: string | null;
  reasons: MorningReason[];
  priority: number;
};

/** One entry per lead: reasons de-duplicated by ref, ordered by weight; priority = weights summed. */
export function groupReasons(rows: ReasonRow[]): LeadActions[] {
  const kinds = new Set<string>(MORNING_REASON_KINDS);
  const by = new Map<string, LeadActions>();
  for (const r of rows) {
    if (!r.leadId || !kinds.has(r.kind) || !r.ref) continue;
    let a = by.get(r.leadId);
    if (!a) {
      a = {
        leadId: r.leadId,
        conversationId: r.conversationId,
        assignedUserId: r.assignedUserId,
        reasons: [],
        priority: 0,
      };
      by.set(r.leadId, a);
    }
    if (!a.conversationId && r.conversationId)
      a.conversationId = r.conversationId;
    if (a.reasons.some((x) => x.ref === r.ref && x.kind === r.kind)) continue;
    const at = r.at == null ? null : new Date(r.at);
    a.reasons.push({
      kind: r.kind as MorningReason['kind'],
      ref: r.ref,
      at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
      detail: r.detail
        ? String(r.detail).replace(/\s+/g, ' ').trim().slice(0, 140)
        : null,
    });
  }
  for (const a of by.values()) {
    a.reasons.sort(
      (x, y) =>
        MORNING_REASON_WEIGHT[y.kind] - MORNING_REASON_WEIGHT[x.kind] ||
        String(x.at).localeCompare(String(y.at)),
    );
    a.reasons = a.reasons.slice(0, 6);
    a.priority = a.reasons.reduce(
      (n, x) => n + MORNING_REASON_WEIGHT[x.kind],
      0,
    );
  }
  return [...by.values()].sort(
    (a, b) => b.priority - a.priority || a.leadId.localeCompare(b.leadId),
  );
}

/** End of the local day of `now` in a time zone (the last millisecond before local midnight). */
export function endOfLocalDay(now: Date, timeZone: string): Date {
  const p = zonedParts(now, timeZone);
  const elapsed =
    ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 + now.getMilliseconds();
  return new Date(now.getTime() - elapsed + 86_400_000 - 1);
}
