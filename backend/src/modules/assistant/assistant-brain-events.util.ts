/**
 * The Brain edit trail (addendum B1 `assistant_brain_events`): every memory change, org / member
 * setting change, schedule toggle and undo writes one row with before / after. History reads them.
 */
import { assistantBrainEvents } from '../../core/database/schema/index.js';
import type { BrainEventKind } from './assistant.types.js';

type Db = { insert: (table: typeof assistantBrainEvents) => { values: (v: typeof assistantBrainEvents.$inferInsert) => Promise<unknown> } };

export type BrainEventInput = {
  organizationId: string;
  /** The member; null = org-level (shown on every member's History under "Org setting"). */
  userId: string | null;
  kind: BrainEventKind;
  byUserId: string | null;
  ref?: Record<string, unknown>;
  before?: unknown;
  after?: unknown;
};

export async function writeBrainEvent(db: Db, input: BrainEventInput): Promise<void> {
  await db.insert(assistantBrainEvents).values({
    organizationId: input.organizationId,
    userId: input.userId,
    kind: input.kind,
    byUserId: input.byUserId,
    ref: input.ref ?? {},
    before: input.before ?? null,
    after: input.after ?? null,
  });
}

/** Org-level AI Agent settings the Brain page reads beyond `resolveWatchSettings()` (addendum C). */
export type BrainOrgSettings = {
  memberMemoryEdit: boolean;
  ownerSeesMemberMemory: boolean;
  leadMemoryWrites: boolean;
  copilotRules: string[];
  meta: Record<string, { byUserId: string; at: string } | undefined>;
};

export function readBrainOrgSettings(settings: Record<string, unknown> | null | undefined): BrainOrgSettings {
  const w = (settings?.assistantWatch && typeof settings.assistantWatch === 'object' ? settings.assistantWatch : {}) as Record<string, unknown>;
  const meta = (settings?.assistantWatchMeta && typeof settings.assistantWatchMeta === 'object' ? settings.assistantWatchMeta : {}) as BrainOrgSettings['meta'];
  const rules = Array.isArray(w.copilotRules) ? w.copilotRules.filter((r): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 10) : [];
  return {
    memberMemoryEdit: w.memberMemoryEdit !== false,
    ownerSeesMemberMemory: w.ownerSeesMemberMemory !== false,
    leadMemoryWrites: w.leadMemoryWrites === true,
    copilotRules: rules.map((r) => r.replace(/\s+/g, ' ').trim().slice(0, 240)),
    meta,
  };
}
