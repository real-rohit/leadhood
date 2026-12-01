/**
 * AI orchestration redesign — `schedule_followup`, a new Act-loop tool (not an extraction of existing
 * inline code, unlike the other 7 handlers in this folder). See
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10b for the full design rationale.
 *
 * Purpose: the customer gives an EXPLICIT near-term follow-up instruction — "kal batata hu", "call me
 * at 5pm", "remind me next Monday" — during an otherwise normal, still-active conversation. This is
 * deliberately narrow and does NOT overlap with `park_for_later` (which clears active goals, flips
 * sales mode to nurturing, and is scoped to the customer deferring the DEAL, not just naming a time to
 * talk again) or with the passive background scanners in the followups module (which handle silence,
 * not an explicit customer ask). All three converge on the same underlying mechanism
 * (`lead_followups` via `FollowupsService.scheduleFollowupWithQueue`), just with different triggers.
 *
 * The LLM is given free text, not an ISO timestamp — its system prompt does not currently include
 * today's date, so asking it to compute "tomorrow" as an ISO date itself would be guesswork. The
 * server resolves the free text via `resolveFutureFollowupDueAt` (moved to
 * followups/utils/resolve-followup-due-at.util.ts specifically to be reusable here — see that file's
 * header for the "tomorrow"/"kal" parsing gap fixed alongside this tool).
 *
 * Reuses `FollowupsService.createAiInitiatedFollowup` as an opaque dependency — it already enforces
 * at-most-one-scheduled-follow-up-per-lead (cancels any prior scheduled one) and the won/lost +
 * WhatsApp-instance-follow-ups-disabled guards, so an explicit customer-requested time correctly
 * supersedes whatever generic cadence a background scanner had already queued.
 */
import type { FollowupsService } from '../../../../followups/followups.service.js';
import { resolveFutureFollowupDueAt } from '../../../../followups/utils/resolve-followup-due-at.util.js';

export interface ScheduleFollowupDeps {
  followups: Pick<FollowupsService, 'createAiInitiatedFollowup'>;
}

export interface ScheduleFollowupContext {
  organizationId: string;
  leadId: string;
  conversationId?: string | null;
}

export type ScheduleFollowupResult =
  | { success: true; message: string }
  | { success: false; error: string };

export async function executeScheduleFollowup(
  deps: ScheduleFollowupDeps,
  ctx: ScheduleFollowupContext,
  toolArgumentsJson: string | undefined,
): Promise<ScheduleFollowupResult> {
  try {
    const args = JSON.parse(toolArgumentsJson || '{}');
    const whenText = typeof args?.whenText === 'string' ? args.whenText.trim() : '';
    const reason = typeof args?.reason === 'string' ? args.reason.trim() : '';

    if (!whenText) {
      return { success: false, error: 'schedule_followup requires a non-empty "whenText".' };
    }
    if (!reason) {
      return { success: false, error: 'schedule_followup requires a non-empty "reason".' };
    }

    const dueAt = resolveFutureFollowupDueAt(whenText);

    const followup = await deps.followups.createAiInitiatedFollowup({
      organizationId: ctx.organizationId,
      leadId: ctx.leadId,
      conversationId: ctx.conversationId || undefined,
      subject: 'Customer-requested follow-up',
      aiRationale: reason,
      dueAt,
      plannedMessage: null,
    });

    if (!followup) {
      return {
        success: false,
        error:
          'Could not schedule — lead may be in a won/lost stage, or follow-ups are disabled for this number.',
      };
    }

    return {
      success: true,
      message: `Follow-up scheduled for ${dueAt.toLocaleString()}. Do not schedule another one unless the customer gives a new time.`,
    };
  } catch (e: any) {
    return { success: false, error: e?.message || 'schedule_followup failed' };
  }
}
