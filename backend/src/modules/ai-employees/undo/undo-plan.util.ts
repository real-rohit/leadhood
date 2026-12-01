/** Undo lasts 7 days (owner decision D12). */
export const EMPLOYEE_UNDO_DAYS = 7;

/** Not an MCP tool: the history service deletes the note row itself (as the Agent's undo does). */
export const DELETE_NOTE = '__delete_lead_note';

export interface UndoableRow {
  id: string;
  kind: string;
  tool: string | null;
  leadId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  undo: Record<string, unknown> | null;
  createdAt: Date;
  erasedAt?: Date | null;
}

export type UndoPlan = { ok: true; tool: string; args: Record<string, unknown> } | { ok: false; reason: 'not_a_write' | 'too_old' | 'erased' | 'no_recipe' | 'already_undone' };

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/**
 * How to revert one journal write (plan §4 "Undo"): the row's own `undo` recipe ({tool, args}) wins;
 * otherwise a revert from `before` for the tools employees use (a note or a task it made is removed,
 * a follow-up it made is cancelled, a reassignment or stage move goes back to the `before` value).
 */
export function undoPlanFor(row: UndoableRow, now = new Date(), alreadyUndone = false): UndoPlan {
  if (row.kind !== 'write') return { ok: false, reason: 'not_a_write' };
  if (row.erasedAt) return { ok: false, reason: 'erased' };
  if (alreadyUndone) return { ok: false, reason: 'already_undone' };
  if (now.getTime() - row.createdAt.getTime() > EMPLOYEE_UNDO_DAYS * 86_400_000) return { ok: false, reason: 'too_old' };
  const recipe = row.undo as { tool?: unknown; args?: unknown } | null;
  if (recipe && typeof recipe.tool === 'string' && recipe.args && typeof recipe.args === 'object') return { ok: true, tool: recipe.tool, args: recipe.args as Record<string, unknown> };
  const before = row.before ?? {};
  const after = row.after ?? {};
  const leadId = row.leadId ?? str(before.leadId) ?? str(after.leadId);
  switch (row.tool) {
    case 'add_lead_note': {
      const noteId = str(after.noteId) ?? str(after.id);
      return noteId ? { ok: true, tool: DELETE_NOTE, args: { noteId } } : { ok: false, reason: 'no_recipe' };
    }
    case 'create_task': {
      const taskId = str(after.taskId) ?? str(after.id);
      return taskId ? { ok: true, tool: 'update_task', args: { taskId, status: 'cancelled' } } : { ok: false, reason: 'no_recipe' };
    }
    case 'create_followup': {
      const followupId = str(after.followupId) ?? str(after.id);
      return followupId ? { ok: true, tool: 'delete_followup', args: { followupId } } : { ok: false, reason: 'no_recipe' };
    }
    case 'assign_lead': {
      const userId = str(before.assignedUserId) ?? str(before.userId);
      return leadId && userId ? { ok: true, tool: 'assign_lead', args: { leadId, userId } } : { ok: false, reason: 'no_recipe' };
    }
    case 'update_lead': {
      const stageId = str(before.stageId);
      return leadId && stageId ? { ok: true, tool: 'update_lead', args: { leadId, stageId } } : { ok: false, reason: 'no_recipe' };
    }
    case 'change_task_due': {
      const taskId = str(before.taskId) ?? str(after.taskId);
      const dueAt = str(before.dueAt);
      return taskId && dueAt ? { ok: true, tool: 'change_task_due', args: { taskId, dueAt } } : { ok: false, reason: 'no_recipe' };
    }
    default:
      return { ok: false, reason: 'no_recipe' };
  }
}
