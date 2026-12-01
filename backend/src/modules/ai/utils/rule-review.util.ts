import {
  RULE_AUDIENCES,
  type RuleAudience,
} from '../../../core/database/schema/ai_training.js';

/**
 * Rule-change proposals in the AI Brain pending queue (Galti Zero audit via MCP). Pure helpers:
 * what a proposal must carry, and which rules approving it switches off.
 */
export type RuleReviewAction = 'create' | 'update' | 'merge' | 'deactivate';
export const RULE_REVIEW_ACTIONS: readonly RuleReviewAction[] = [
  'create',
  'update',
  'merge',
  'deactivate',
];

/** null = valid, else the message for the caller. */
export function ruleReviewInputError(input: {
  action: string;
  proposedRule?: string | null;
  targetRuleId?: string | null;
  mergeRuleIds?: string[];
  audience?: string | null;
}): string | null {
  if (!RULE_REVIEW_ACTIONS.includes(input.action as RuleReviewAction)) {
    return 'action must be create | update | merge | deactivate';
  }
  if (
    input.action !== 'deactivate' &&
    !String(input.proposedRule ?? '').trim()
  ) {
    return 'proposedRule (rule text) is required';
  }
  if (input.action !== 'create' && !input.targetRuleId) {
    return 'targetRuleId is required for update / merge / deactivate';
  }
  if (
    input.action === 'merge' &&
    !(input.mergeRuleIds ?? []).some((x) => x && x !== input.targetRuleId)
  ) {
    return 'merge needs mergeRuleIds (the rules to fold into targetRuleId)';
  }
  if (
    input.audience &&
    !RULE_AUDIENCES.includes(input.audience as RuleAudience)
  ) {
    return 'audience must be all | domestic | international';
  }
  return null;
}

/** Rules approving switches off: deactivate = target + extras; merge = extras, never the target. */
export function ruleReviewOffIds(
  action: RuleReviewAction,
  targetRuleId: string | null | undefined,
  mergeRuleIds: (string | null | undefined)[] | null | undefined,
): string[] {
  const extras = (mergeRuleIds ?? []).filter((x): x is string => !!x);
  const ids =
    action === 'deactivate'
      ? [targetRuleId, ...extras].filter((x): x is string => !!x)
      : action === 'merge'
        ? extras.filter((x) => x !== targetRuleId)
        : [];
  return [...new Set(ids)];
}

/**
 * The target rule was edited after the proposal was made (its text no longer matches the snapshot
 * taken then): approving would silently overwrite that edit. Old proposals without a snapshot pass.
 */
export function targetChangedSinceProposal(
  snapshot: string | null | undefined,
  current: string | null | undefined,
): boolean {
  if (snapshot === undefined || snapshot === null) return false;
  return snapshot.trim() !== (current ?? '').trim();
}
