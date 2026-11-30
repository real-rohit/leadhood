import {
  processTemplateChanges,
  type ProcessChangeAction,
} from '../../../core/database/schema/task_engine.js';

/** Who made a setup change: the web screen, MCP, or the engine itself. */
export interface ChangeWho {
  userId: string | null;
  via: 'web' | 'mcp' | 'system';
}

/**
 * One row of the setup history (G6). `templateId` null = a change outside a
 * chain (a group, settings, a checklist, a bulk action) named by its target.
 */
export async function writeSetupChange(
  db: { insert: (t: typeof processTemplateChanges) => any },
  orgId: string,
  who: ChangeWho,
  row: {
    action: ProcessChangeAction;
    scope: 'chain' | 'group' | 'settings' | 'checklist' | 'bulk';
    templateId?: string | null;
    targetId?: string | null;
    targetName?: string | null;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    effects?: Record<string, unknown>;
  },
) {
  await db.insert(processTemplateChanges).values({
    organizationId: orgId,
    templateId: row.templateId ?? null,
    scope: row.scope,
    targetId: row.targetId ?? null,
    targetName: row.targetName ?? null,
    actorId: who.userId,
    via: who.via,
    action: row.action,
    before: row.before ?? null,
    after: row.after ?? null,
    effects: row.effects ?? {},
  });
}

/** Only the keys whose value differs, as before / after; null when nothing does. */
export function changedKeys(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: readonly string[],
) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of keys) {
    if (JSON.stringify(before[k] ?? null) === JSON.stringify(after[k] ?? null))
      continue;
    b[k] = before[k] ?? null;
    a[k] = after[k] ?? null;
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}
