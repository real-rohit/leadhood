import type {
  EvalReplyPath,
  GoldenScenario,
  ReplyAttempt,
  ReplyPathContext,
} from './eval.types.js';

/**
 * Today's pipeline, as it really ran: the reply the live AI sent at that moment (stored,
 * anonymized, in the fixture). Free and identical on every attempt, so repeated attempts measure
 * only the grader's noise. This is the baseline for chat brain v3. It runs the full live pipeline
 * of the day (classifier, rules, tools, judge, rewrite), which no offline re-draft reproduces.
 */
export class RecordedReplyPath implements EvalReplyPath {
  readonly id = 'recorded';
  readonly label = "Today's pipeline (replies it really sent)";
  readonly deterministic = true;

  estimateReplyCostUsd(_s: GoldenScenario): number {
    return 0;
  }

  async generate(ctx: ReplyPathContext): Promise<ReplyAttempt> {
    const reply = ctx.scenario.recorded?.reply ?? '';
    if (!reply.trim())
      return {
        reply: null,
        costUsd: 0,
        latencyMs: 0,
        skipped: 'No recorded reply in the fixture',
      };
    return {
      reply,
      costUsd: 0,
      latencyMs: 0,
      trace: { delayMinutes: ctx.scenario.recorded.delayMinutes },
    };
  }
}
