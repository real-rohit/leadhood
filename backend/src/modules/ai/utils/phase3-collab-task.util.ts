/**
 * Phase 3A — human task allowlist.
 * Soft closing / nurture / infra / terminal outcomes must not flood agents with tasks.
 * Pause may still happen; task creation is gated here.
 */

export const PHASE3A_HUMAN_TASK_CATEGORIES = new Set([
  'angry',
  'handoff',
  'max_retries',
  'stall',
  'window_closed',
  'manual',
  'llm', // angry / arbiter escalation that needs a human
  'approval', // quote/proposal pending approval
]);

/** Categories that pause AI but must NOT create escalation tasks by default. */
export const PHASE3A_NO_TASK_CATEGORIES = new Set(['api_failure']);

/** Auto-lost / 24h-window mute — customer inbound should turn AI back on. */
export function isSilenceMutePause(input: {
  escalationCategory?: string | null;
  aiPauseReason?: string | null;
}): boolean {
  const cat = (input.escalationCategory || '').toLowerCase();
  if (cat === 'window_closed') return true;
  const reason = (input.aiPauseReason || '').toLowerCase();
  return (
    reason.includes('lead_closed_lost') ||
    reason.includes('exceeding 5 automated follow-up') ||
    reason.includes('no_response') ||
    reason.includes('auto-parked') ||
    reason.includes('nurture later')
  );
}

export function instanceCanRunAi(instanceAiMode?: string | null): boolean {
  return instanceAiMode !== 'passive' && instanceAiMode !== 'disabled';
}

/**
 * Customer wrote in. Either AI takes the turn, or an agent gets a task — not both, not neither.
 * Lift mute first when AI can send; only notify the agent if the thread stays paused.
 */
export function planCustomerInboundHandling(input: {
  aiStatus: string;
  instanceAiMode?: string | null;
  silenceMute: boolean;
}): { liftMute: boolean; notifyAgent: boolean; runAi: boolean } {
  const canAi = instanceCanRunAi(input.instanceAiMode);
  const paused =
    input.aiStatus === 'paused_by_system' ||
    input.aiStatus === 'paused_by_human';
  const liftMute = canAi && paused && input.silenceMute;
  const afterStatus = liftMute ? 'active' : input.aiStatus;
  const stillPaused =
    afterStatus === 'paused_by_system' || afterStatus === 'paused_by_human';
  return {
    liftMute,
    notifyAgent: stillPaused,
    runAi: canAi && afterStatus === 'active',
  };
}

export interface CollabTaskGateInput {
  escalationCategory?: string | null;
  aiStatus?: 'paused_by_human' | 'paused_by_system' | string;
  /** Explicit opt-out of task creation (Won/Lost, bot loop, opt-out, etc.). */
  skipTaskCreation?: boolean;
  /** Force task even if category would normally skip. */
  createHumanTask?: boolean;
}

/**
 * Returns whether pauseAi should create/assign a human collab task (escalation_follow_up).
 */
export function shouldCreateHumanCollabTask(
  input: CollabTaskGateInput = {},
): boolean {
  if (input.skipTaskCreation) return false;
  if (input.createHumanTask) return true;

  // Agent-initiated pause = human assist intent
  if (input.aiStatus === 'paused_by_human') return true;

  const category = (input.escalationCategory || '').toLowerCase();
  if (!category) {
    // Unknown system pause without category — do not spam; caller should set category or skip.
    return false;
  }
  if (PHASE3A_NO_TASK_CATEGORIES.has(category)) return false;
  return PHASE3A_HUMAN_TASK_CATEGORIES.has(category);
}

/**
 * Derive a short "Agent should" one-liner from category / diagnosis CTA.
 */
export function buildAgentShouldAction(input: {
  category?: string | null;
  diagnosisCta?: string | null;
  resumeBlocked?: boolean;
  salesMode?: string | null;
}): string {
  if (input.resumeBlocked) {
    return 'Reply manually — resume is blocked until routing is fixed.';
  }
  const cat = (input.category || '').toLowerCase();
  switch (cat) {
    case 'angry':
      return 'Call or reply personally to de-escalate, then add a note and return to AI if safe.';
    case 'handoff':
      return 'Take over the thread — customer asked for a human.';
    case 'approval':
      return 'Review and approve (or reject) the pending quote/proposal.';
    case 'max_retries':
    case 'stall':
      return 'Unblock the stuck field/goal — add a note with the missing fact, or Guide AI then Return to AI.';
    case 'window_closed':
      return 'Bridge via phone/call or approved channel — add a note with what was decided.';
    case 'manual':
      return 'Handle the thread, add a note after any call, then Return to AI when done.';
    case 'llm':
      return 'Review the conversation, reply or call, add a note, then Return to AI if appropriate.';
    default:
      break;
  }
  if (input.salesMode === 'closing') {
    return 'Help close — confirm next step with the customer, note the outcome, Return to AI if soft path continues.';
  }
  if (input.diagnosisCta === 'reviews') {
    return 'Open Reviews and fix the stuck process state.';
  }
  return 'Review context, take the primary action, add a note after any call, then Return to AI when done.';
}
