import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  EvalReplyPath,
  GoldenScenario,
  ReplyAttempt,
  ReplyPathContext,
} from '../../ai-eval/core/eval.types.js';
import { textCallCostUsd } from '../utils/ai-call-cost.util.js';
import {
  businessPriceLines,
  businessTimingLines,
  cataloguePriceLines,
  MAX_GROUNDING_LINES,
} from '../../ai-eval/core/grounding.js';
import { BrainV3Service } from './brain-v3.service.js';
import {
  BRAIN_CONFIG_PROVIDER,
  type BrainConfig,
  type BrainConfigProvider,
} from './contracts.js';

/**
 * Brain v3 as a golden-set reply path ("brain_v3"): one v3 draft per scenario attempt, on the
 * org's saved v3 config (or one passed in, e.g. the P2 seed). Never sends, never writes a lead.
 */
export class BrainV3EvalReplyPath implements EvalReplyPath {
  readonly id = 'brain_v3';
  readonly label =
    'Chat brain v3 (one Sonnet 5.5 loop, briefing + handbook + tools)';
  readonly deterministic = false;
  private readonly configs = new Map<string, BrainConfig>();

  constructor(
    private readonly brain: Pick<BrainV3Service, 'draftEval'>,
    private readonly configProvider: BrainConfigProvider,
    private readonly fixedConfig?: BrainConfig,
  ) {}

  /** About 2.5 rounds of ~7k prompt tokens (mostly cached) and ~400 out on Sonnet 5.5. */
  estimateReplyCostUsd(_s: GoldenScenario): number {
    const round = textCallCostUsd('claude', 'claude-sonnet-5-5', {
      promptTokens: 7000,
      completionTokens: 400,
      totalTokens: 7400,
      cachedTokens: 5500,
    } as any);
    return Math.round(round * 2.5 * 1e5) / 1e5;
  }

  private async config(orgId: string): Promise<BrainConfig> {
    if (this.fixedConfig) return this.fixedConfig;
    let c = this.configs.get(orgId);
    if (!c) {
      c = await this.configProvider.load(orgId);
      this.configs.set(orgId, c);
    }
    return c;
  }

  async generate({
    organizationId,
    scenario,
  }: ReplyPathContext): Promise<ReplyAttempt> {
    const config = await this.config(organizationId);
    if (!config.briefing.trim()) {
      return {
        reply: null,
        costUsd: 0,
        latencyMs: 0,
        skipped: 'no_brain_v3_briefing',
      };
    }
    const r = await this.brain.draftEval({
      organizationId,
      history: scenario.history,
      customerTurn: scenario.customerTurn,
      facts: scenario.facts,
      mode: scenario.mode,
      config,
    });
    return {
      reply: r.reply,
      costUsd: r.costUsd,
      latencyMs: r.latencyMs,
      trace: r.trace,
      groundingFacts: groundingFactsFor(config, r.trace),
      teamContacts: (config.teamContacts ?? []).map(
        (c) => `${c.name || 'Team'}: ${c.phone}${c.role ? ` (${c.role})` : ''}`,
      ),
      timingFacts: businessTimingLines([
        config.briefing,
        ...config.handbook.map((t) => t.body),
      ]),
    };
  }
}

/**
 * Price lines this draft really had: the rates its own catalogue searches returned and the price
 * lines of the briefing / handbook it was given. The grader treats a matching price as supported.
 */
export function groundingFactsFor(
  config: Pick<BrainConfig, 'briefing' | 'handbook'>,
  trace: Record<string, any> | null | undefined,
): string[] {
  return [
    ...cataloguePriceLines((trace?.catalogPrices ?? []) as any[]),
    ...businessPriceLines([
      config.briefing,
      ...config.handbook.map((t) => t.body),
    ]),
  ].slice(0, MAX_GROUNDING_LINES);
}

/** Registers "brain_v3" with P0's eval registry when both modules are loaded. */
@Injectable()
export class BrainV3EvalRegistrar implements OnModuleInit {
  private readonly logger = new Logger(BrainV3EvalRegistrar.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  async onModuleInit(): Promise<void> {
    try {
      // Loaded lazily: a static import would tie AiModule's files to AiEvalModule's (import cycle).
      const { EvalReplyPathRegistry } =
        await import('../../ai-eval/reply-path.registry.js');
      const registry = this.moduleRef.get(EvalReplyPathRegistry, {
        strict: false,
      });
      if (!registry) return;
      const brain = this.moduleRef.get(BrainV3Service, { strict: false });
      const configs = this.moduleRef.get<BrainConfigProvider>(
        BRAIN_CONFIG_PROVIDER,
        { strict: false },
      );
      registry.register(new BrainV3EvalReplyPath(brain, configs));
    } catch (err: any) {
      this.logger.warn(
        `brain_v3 eval path not registered: ${err?.message || err}`,
      );
    }
  }
}
