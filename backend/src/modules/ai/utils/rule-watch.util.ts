import type { AiRuleWatchVerdict } from '../../../core/database/schema/ai_training.js';

/**
 * Rule watch after approval (self-improving rules, Phase C — docs/ai/self-improving-rules-design.md).
 * Pure helpers: the mistake rate and the verdict the daily check gives a watched rule.
 */

/** Days before approval the baseline covers. */
export const RULE_WATCH_BASELINE_DAYS = 14;
/** Checks run this many days after approval. */
export const RULE_WATCH_CHECK_DAYS = { '7d': 7, '14d': 14 } as const;
export type RuleWatchStage = keyof typeof RULE_WATCH_CHECK_DAYS;
/** "Working" = the cluster's rate fell by at least this share. */
export const RULE_WATCH_WORKING_DROP = 0.5;
/** Fewer Validate blocks than this naming the rule is noise, never "regressed". */
export const RULE_WATCH_MIN_REGRESSION_BLOCKS = 3;

/** Mistakes per 100 AI replies, 2 decimals; null when there were no AI replies. */
export function ratePer100(count: number, replies: number): number | null {
  if (!replies || replies <= 0) return null;
  return Math.round((Math.max(0, count) / replies) * 10_000) / 100;
}

export interface RuleWatchNumbers {
  stage: RuleWatchStage;
  /** Cluster mistakes / AI replies in the 14 days before approval. */
  baselineCount: number;
  baselineReplies: number;
  /** Validate blocks naming this rule in the 14 days before approval. */
  baselineBlocks: number;
  /** Same numbers since approval. */
  count: number;
  replies: number;
  blocks: number;
  /** AI replies since approval whose decisionTrace.rulesUsed has this rule. */
  selected: number;
}

export type RuleWatchAction =
  | 'none'
  | 'mark_fixed'
  | 'propose_update'
  | 'propose_deactivate'
  | 'log_not_selected';

export interface RuleWatchDecision {
  verdict: AiRuleWatchVerdict;
  reason: string;
  action: RuleWatchAction;
  rate: number | null;
  baselineRate: number | null;
}

const fmt = (n: number | null) => (n === null ? '–' : String(n));

/**
 * Verdict for one check. Order matters: no data → not selected → regressed → working →
 * not working → partly better (keep watching at 7d, close at 14d).
 */
export function decideRuleWatchVerdict(n: RuleWatchNumbers): RuleWatchDecision {
  const baselineRate = ratePer100(n.baselineCount, n.baselineReplies);
  const rate = ratePer100(n.count, n.replies);
  const base = { rate, baselineRate };
  const final = n.stage === '14d';

  if (n.replies <= 0) {
    return {
      ...base,
      verdict: final ? 'closed' : 'watching',
      reason: 'No AI replies since approval, nothing to compare yet.',
      action: 'none',
    };
  }
  if (n.selected <= 0) {
    return {
      ...base,
      verdict: 'not_selected',
      reason: `The rule was not used in any of ${n.replies} AI replies since approval: it is not being picked (tags / selection).`,
      action: 'log_not_selected',
    };
  }
  const blocksBefore = ratePer100(n.baselineBlocks, n.baselineReplies) ?? 0;
  const blocksAfter = ratePer100(n.blocks, n.replies) ?? 0;
  if (n.blocks >= RULE_WATCH_MIN_REGRESSION_BLOCKS && blocksAfter > blocksBefore) {
    return {
      ...base,
      verdict: 'regressed',
      reason: `Validate blocked drafts for breaking this rule more often: ${blocksBefore} → ${blocksAfter} per 100 AI replies (${n.blocks} blocks since approval).`,
      action: 'propose_deactivate',
    };
  }
  if (!n.baselineCount || baselineRate === null || baselineRate <= 0) {
    // Nothing to compare against: no repeat = working, any repeat = not working.
    return n.count === 0
      ? { ...base, verdict: 'working', reason: 'No mistakes of this kind before or since approval.', action: 'mark_fixed' }
      : {
          ...base,
          verdict: 'not_working',
          reason: `${n.count} mistakes of this kind since approval (${fmt(rate)} per 100 AI replies), none in the 14 days before.`,
          action: 'propose_update',
        };
  }
  const after = rate ?? 0;
  const drop = (baselineRate - after) / baselineRate;
  if (drop >= RULE_WATCH_WORKING_DROP) {
    return {
      ...base,
      verdict: 'working',
      reason: `Mistakes fell ${Math.round(drop * 100)}%: ${baselineRate} → ${after} per 100 AI replies.`,
      action: 'mark_fixed',
    };
  }
  if (after >= baselineRate) {
    return {
      ...base,
      verdict: 'not_working',
      reason: `Mistakes did not go down: ${baselineRate} → ${after} per 100 AI replies.`,
      action: 'propose_update',
    };
  }
  return {
    ...base,
    verdict: final ? 'closed' : 'watching',
    reason: `Mistakes fell ${Math.round(drop * 100)}% (${baselineRate} → ${after} per 100 AI replies), less than half.`,
    action: 'none',
  };
}

/** Rationale shown on the follow-up proposal card: numbers + up to 3 recent examples. */
export function ruleWatchRationale(p: {
  ruleName: string;
  verdict: AiRuleWatchVerdict;
  reason: string;
  approvedAt: Date;
  examples: { description: string; evidence?: string | null }[];
}): string {
  const head =
    p.verdict === 'regressed'
      ? `Rule watch: "${p.ruleName}" made things worse since it was approved on ${p.approvedAt.toISOString().slice(0, 10)}. Proposing to switch it off.`
      : `Rule watch: "${p.ruleName}" did not fix the mistake it was approved for on ${p.approvedAt.toISOString().slice(0, 10)}. Please rewrite it.`;
  const lines = [head, p.reason];
  const examples = p.examples.slice(0, 3);
  if (examples.length) {
    lines.push('Recent examples:');
    examples.forEach((e, i) => {
      const ev = e.evidence ? ` — ${e.evidence.replace(/\s+/g, ' ').slice(0, 300)}` : '';
      lines.push(`${i + 1}. ${e.description}${ev}`);
    });
  }
  return lines.join('\n');
}

/** Which check is next for a watch (null = done), and whether it is due at `now`. */
export function nextRuleWatchStage(
  w: { approvedAt: Date; check7dAt: Date | null; check14dAt: Date | null },
  now: Date,
): { stage: RuleWatchStage; due: boolean } | null {
  if (w.check14dAt) return null;
  const stage: RuleWatchStage = w.check7dAt ? '14d' : '7d';
  const dueAt = w.approvedAt.getTime() + RULE_WATCH_CHECK_DAYS[stage] * 86_400_000;
  return { stage, due: now.getTime() >= dueAt };
}
