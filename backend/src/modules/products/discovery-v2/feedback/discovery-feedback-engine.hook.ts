import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { guidanceFor } from '../discovery-v2.service.js';
import type {
  DiscoveryV2Input,
  DiscoveryV2Result,
  ResultLot,
} from '../discovery-v2.types.js';
import {
  applyStep,
  planStep,
  type StepOutcome,
} from './correction-step.util.js';
import { DiscoveryFeedbackService } from './discovery-feedback.service.js';
import { requestKey } from './request-key.util.js';

type SearchFn = (input: DiscoveryV2Input) => Promise<DiscoveryV2Result>;
type After = (
  input: DiscoveryV2Input,
  result: DiscoveryV2Result,
  original: SearchFn,
) => Promise<DiscoveryV2Result>;

const WRAPPED = Symbol.for('ventaiq.discoveryFeedback.wrapped');

/**
 * Put the correction step after engine v2's search, on the engine instance itself, so every caller
 * gets it the same way: the search_products tool (port), the owner's "test a request" box, MCP and
 * the D6 test runner. The engine's own logic is untouched; `original` is the unwrapped search.
 * Wrapping twice is a no-op.
 */
export function wrapEngine(
  engine: { search: SearchFn },
  after: After,
): boolean {
  const e = engine as any;
  if (e[WRAPPED]) return false;
  const original: SearchFn = e.search.bind(engine);
  e.search = async (input: DiscoveryV2Input) =>
    after(input, await original(input), original);
  e[WRAPPED] = true;
  return true;
}

/**
 * Teach product search (D5): the bounded correction step and the record of what an AI chat search
 * showed (for the feedback buttons). Any failure here returns the engine's result unchanged.
 */
@Injectable()
export class DiscoveryFeedbackEngineHook implements OnApplicationBootstrap {
  private readonly logger = new Logger(DiscoveryFeedbackEngineHook.name);

  constructor(private readonly feedback: DiscoveryFeedbackService) {}

  onApplicationBootstrap() {
    const engine = this.feedback.engine();
    if (!engine) {
      this.logger.warn(
        'Engine v2 not loaded: search feedback has no correction step',
      );
      return;
    }
    wrapEngine(engine, (input, result, original) =>
      this.after(input, result, original),
    );
  }

  async after(
    input: DiscoveryV2Input,
    result: DiscoveryV2Result,
    original: SearchFn,
  ): Promise<DiscoveryV2Result> {
    if (result?.engine !== 'v2') return result;
    const t0 = Date.now();
    let out = result;
    let outcome: StepOutcome | null = null;
    try {
      const s = await this.feedback.settings(input.organizationId);
      if (!s.active) return result;
      if (s.useCorrections) {
        const stepped = await this.step(input, result, original);
        out = stepped.result;
        outcome = stepped.outcome;
      }
      if (input.source !== 'test' && input.conversationId)
        void this.feedback
          .recordSearch(input, out, outcome)
          .catch((e) =>
            this.logger.warn(`record search failed: ${e?.message || e}`),
          );
    } catch (e: any) {
      this.logger.warn(
        `correction step failed, engine result kept: ${e?.message || e}`,
      );
      return result;
    }
    if (out.trace?.timingsMs) out.trace.timingsMs.feedback = Date.now() - t0;
    return out;
  }

  async step(
    input: DiscoveryV2Input,
    result: DiscoveryV2Result,
    original: SearchFn,
  ) {
    const key = requestKey(result.askedFor || input.query);
    const pairs = await this.feedback.stepPairs(input.organizationId);
    const plan = planStep(key, pairs);
    const shown = new Set(result.lots.map((l) => l.productId));
    const extra: ResultLot[] = [];
    // A corrected lot the engine did not return: ask the engine for that lot by name (facts only, no model).
    for (const p of plan.positives.filter((x) => !shown.has(x.productId))) {
      const name = (
        await this.feedback.productNames(input.organizationId, [p.productId])
      ).get(p.productId);
      if (!name) continue;
      try {
        const r = await original({
          organizationId: input.organizationId,
          query: name,
          conversation: [{ who: 'customer', text: name }],
          preferredProductIds: [p.productId],
          reranker: 'rules',
          source: 'test',
        });
        const lot = r.lots.find((l) => l.productId === p.productId);
        if (lot) extra.push(lot);
      } catch (e: any) {
        this.logger.warn(`corrected lot lookup failed: ${e?.message || e}`);
      }
    }
    const req = result.trace.requirement;
    const unmet = plan.positives.length
      ? await this.feedback.statedMustMisses(
          input.organizationId,
          plan.positives.map((p) => p.productId),
          req,
        )
      : new Map<string, string>();
    const { result: next, outcome } = applyStep(
      result,
      key,
      plan,
      extra,
      (answerType, lots) =>
        guidanceFor(
          answerType,
          req,
          lots,
          answerType === result.answerType ? result.notStocked : [],
          answerType === result.answerType ? result.question : null,
        ),
      unmet,
    );
    const view = outcome.lines.length ? outcome : null;
    (next.trace as any).feedback = view;
    (next as any).feedbackStep = view
      ? {
          lines: view.lines,
          changed: view.changed,
          answerTypeBefore: view.answerTypeBefore,
          answerTypeAfter: view.answerTypeAfter,
        }
      : null;
    return { result: next, outcome };
  }
}
