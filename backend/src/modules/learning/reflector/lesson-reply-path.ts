import type {
  EvalReplyPath,
  GoldenScenario,
  ReplyAttempt,
  ReplyPathContext,
} from '../../ai-eval/core/eval.types.js';
import type { Segment } from './reflector.types.js';

/**
 * The reply path used by the regression probe: brain v3 with one lesson added to its briefing, for
 * this test only. Nothing is saved to the org's config; the overlay lives in this object.
 */
export interface LessonOverlay {
  /** The move under test. */
  move: string;
  /** Where it applies (narrowed scope). */
  scope: Segment;
  /** A briefing edit replaces the briefing text instead of adding a line. */
  replaceBriefing?: string | null;
}

export function scopeSentence(s: Segment): string {
  const parts: string[] = [];
  if (s.customerType) parts.push(`the customer is a ${s.customerType}`);
  if (s.productFamily) parts.push(`they ask about ${s.productFamily}`);
  if (s.sourceGroup) parts.push(`they came from ${s.sourceGroup}`);
  return parts.length ? `When ${parts.join(' and ')}` : 'In every chat';
}

/** The briefing with the lesson applied (pure, unit-tested). */
export function applyLessonToBriefing(
  briefing: string,
  o: LessonOverlay,
): string {
  if (o.replaceBriefing != null) return o.replaceBriefing;
  return (
    `${briefing.trimEnd()}\n\n` +
    `## One more way of working (being tested)\n` +
    `${scopeSentence(o.scope)}: ${o.move.trim()} Only where it fits the chat and stays inside every rule above.`
  );
}

/** Anything with brain v3's eval entry point (BrainV3Service.draftEval). */
export interface BrainDraftEval {
  draftEval(input: {
    organizationId: string;
    history: GoldenScenario['history'];
    customerTurn: string[];
    facts: string[];
    mode: 'reply' | 'followup';
    config: any;
  }): Promise<{
    reply: string;
    costUsd: number;
    latencyMs: number;
    trace: Record<string, any>;
  }>;
}

export class LessonReplyPath implements EvalReplyPath {
  readonly deterministic = false;

  constructor(
    readonly id: string,
    readonly label: string,
    private readonly brain: BrainDraftEval,
    private readonly config: { briefing: string } & Record<string, any>,
    private readonly estimatePerReply: (s: GoldenScenario) => number,
  ) {}

  estimateReplyCostUsd(s: GoldenScenario): number {
    return this.estimatePerReply(s);
  }

  async generate({
    organizationId,
    scenario,
  }: ReplyPathContext): Promise<ReplyAttempt> {
    if (!this.config.briefing.trim())
      return {
        reply: null,
        costUsd: 0,
        latencyMs: 0,
        skipped: 'no_brain_v3_briefing',
      };
    const r = await this.brain.draftEval({
      organizationId,
      history: scenario.history,
      customerTurn: scenario.customerTurn,
      facts: scenario.facts,
      mode: scenario.mode,
      config: this.config,
    });
    return {
      reply: r.reply,
      costUsd: r.costUsd,
      latencyMs: r.latencyMs,
      trace: r.trace,
    };
  }
}
