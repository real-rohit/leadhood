/**
 * P14 on the P0 golden set: the follow-up drafter as an eval reply path ('followup_v3'). It answers only the
 * follow-up scenarios (mode 'followup'); reply scenarios are skipped. The scenario's chat and facts stand in
 * for the customer file (fixtures carry no lead row), so this measures the drafter itself: what it writes
 * from what is known. No Nest, no DB.
 */
import type {
  EvalReplyPath,
  GoldenScenario,
  ReplyAttempt,
  ReplyPathContext,
} from '../../../ai-eval/core/eval.types.js';
import type { CustomerLanguage, DraftTurn } from '../contracts.js';
import { draftFollowup, type DraftModel } from '../followup-drafter.core.js';
import {
  customerLanguage,
  slotsAnsweredInChat,
} from '../followup-context.util.js';
import { unansweredOutboundTexts } from '../../utils/followup-silence.util.js';

export function draftInputFromScenario(s: GoldenScenario) {
  const chat: DraftTurn[] = [
    ...s.history,
    ...s.customerTurn.map((t) => ({
      role: 'customer' as const,
      text: t,
      minutesBefore: 0,
    })),
  ]
    .filter((m) => m.role !== 'system' && m.text?.trim())
    .map((m) => ({
      role:
        m.role === 'customer' ? 'customer' : m.role === 'ai' ? 'ai' : 'staff',
      text: m.text,
    }));
  const language: CustomerLanguage = s.language ?? customerLanguage(chat);
  return {
    customerName: null,
    rawName: null,
    language,
    customerFileText: s.facts.length
      ? `<customer_file>\n${s.facts.map((f) => `- ${f}`).join('\n')}\n</customer_file>`
      : '',
    dealSummary: '',
    preparedText: '',
    nextMove: null,
    known: slotsAnsweredInChat(chat),
    chat,
    unanswered: unansweredOutboundTexts(
      chat.map((m) => ({
        senderType:
          m.role === 'customer' ? 'customer' : m.role === 'ai' ? 'ai' : 'user',
        content: m.text,
        isInternal: false,
      })),
    ),
    plannedIdea: null,
    trueReason: null,
    productName: null,
    ruleBlock: '',
    businessName: null,
  };
}

export class FollowupV3ReplyPath implements EvalReplyPath {
  readonly id = 'followup_v3';
  readonly label = 'P14 follow-up drafter (customer file, code checks)';
  readonly deterministic = false;

  constructor(
    private readonly modelFor: (organizationId: string) => DraftModel,
  ) {}

  estimateReplyCostUsd(s: GoldenScenario): number {
    // About 2.5k tokens in and 250 out on Sonnet 5.5, sometimes twice.
    return s.mode === 'followup' ? 0.016 : 0;
  }

  async generate(ctx: ReplyPathContext): Promise<ReplyAttempt> {
    if (ctx.scenario.mode !== 'followup')
      return {
        reply: null,
        costUsd: 0,
        latencyMs: 0,
        skipped: 'Not a follow-up scenario',
      };
    const start = Date.now();
    const d = await draftFollowup(
      draftInputFromScenario(ctx.scenario),
      this.modelFor(ctx.organizationId),
    );
    return {
      reply: d.message || null,
      costUsd: d.costUsd,
      latencyMs: Date.now() - start,
      ...(d.message ? {} : { skipped: 'Drafter wrote nothing' }),
      trace: {
        model: d.model,
        attempts: d.attempts,
        hits: d.hits,
        reasonGiven: d.reasonGiven,
        language: d.language,
      },
    };
  }
}
