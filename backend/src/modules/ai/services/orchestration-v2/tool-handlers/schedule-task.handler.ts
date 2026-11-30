/**
 * AI orchestration redesign — `schedule_task`, a new Act-loop tool giving the AI access to the
 * Calendar (§10j; see ai-orchestration-redesign/06-current-state-and-resume-guide.md). The owner's
 * ask: "calendar should be accessible to ai so if ai want to schedule some work it can."
 *
 * Deliberately distinct from `schedule_followup` (schedule-followup.handler.ts): that tool nudges the
 * LEAD again later ("kal batata hu"), stored as a `lead_followups` row and never shown as a task.
 * This tool is for work a HUMAN needs to do — "send a quote by Friday", "site visit Tuesday", "call
 * back once stock is confirmed" — stored as a `tasks` row via `EscalationTaskService`, which is what
 * the Calendar page already renders (it merges `lead_followups` + `tasks`, see calendar.service.ts) —
 * so this tool needed no new calendar-side plumbing, only a new way to write into the table it already
 * reads.
 *
 * Same free-text time parsing as `schedule_followup`, reusing `resolveFutureFollowupDueAt` — the LLM
 * has no "today's date" in its system prompt, so it's given free text and the server resolves it.
 */
import type { EscalationTaskService } from '../../../../tasks/escalation-task.service.js';
import { resolveFutureFollowupDueAt } from '../../../../followups/utils/resolve-followup-due-at.util.js';

export interface ScheduleTaskDeps {
  tasks: Pick<EscalationTaskService, 'createAiInitiatedTask'>;
}

export interface ScheduleTaskContext {
  organizationId: string;
  leadId?: string | null;
  conversationId?: string | null;
  assignedUserId?: string | null;
}

export type ScheduleTaskResult =
  | { success: true; message: string }
  | { success: false; error: string };

export async function executeScheduleTask(
  deps: ScheduleTaskDeps,
  ctx: ScheduleTaskContext,
  toolArgumentsJson: string | undefined,
): Promise<ScheduleTaskResult> {
  try {
    const args = JSON.parse(toolArgumentsJson || '{}');
    const whenText = typeof args?.whenText === 'string' ? args.whenText.trim() : '';
    const title = typeof args?.title === 'string' ? args.title.trim() : '';
    const description = typeof args?.description === 'string' ? args.description.trim() : '';

    if (!whenText) {
      return { success: false, error: 'schedule_task requires a non-empty "whenText".' };
    }
    if (!title) {
      return { success: false, error: 'schedule_task requires a non-empty "title".' };
    }

    const dueAt = resolveFutureFollowupDueAt(whenText);

    const task = await deps.tasks.createAiInitiatedTask({
      organizationId: ctx.organizationId,
      leadId: ctx.leadId,
      conversationId: ctx.conversationId,
      assignedUserId: ctx.assignedUserId,
      title,
      description: description || undefined,
      dueAt,
    });

    if (!task) {
      return { success: false, error: 'Could not create the task.' };
    }

    return {
      success: true,
      message: `Task "${title}" added to the calendar, due ${dueAt.toLocaleString()}.`,
    };
  } catch (e: any) {
    return { success: false, error: e?.message || 'schedule_task failed' };
  }
}
