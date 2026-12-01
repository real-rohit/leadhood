import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  registerModelSpecs,
  snapModelSeconds,
  type StudioVideoModelSpec,
} from '../providers/price-table.js';
import { StudioVideoProviderRegistry } from '../providers/video-provider.registry.js';
import {
  discardProviderVideo,
  type StudioVideoPollResult,
  type StudioVideoProvider,
  type StudioVideoStartRequest,
  type StudioVideoStartResult,
} from '../providers/video-provider.interface.js';
import { isDryRunJobId } from '../providers/video-provider.util.js';
import {
  STUDIO_OPS,
  type StudioAspect,
  type StudioVideoModel,
  type StudioVideoProviderId,
} from '../studio.types.js';
import { StudioTiersService } from './studio-tiers.service.js';
import {
  CLIP_TIER_LABELS,
  CLIP_TIER_LINES,
  TIER_MAX_FALLBACKS,
  TIER_PRICE_SECONDS,
  TIER_PROVIDER_ID,
  TIER_UNAVAILABLE_MESSAGE,
  TierExhaustedError,
  defaultTiersConfig,
  engineSpec,
  routeTierStart,
  tierCandidates,
  tierCredits,
  type StudioClipTierConfig,
  type StudioTierEngine,
} from './studio-tiers.util.js';

const ALL: StudioAspect[] = ['9:16', '1:1', '16:9'];
const JOB_PREFIX = 'tier:';
const PRICE_CACHE_MS = 60_000;

/**
 * The quality tiers as one video provider (`tier`, tool ids `tier:<tier>`). Its models are the
 * four tiers; a clip starts on the tier's first enabled, healthy engine that fits, and when an
 * engine fails to start, is offline, or its clip fails / is refused at poll time, the next engine
 * of the same tier is tried (at most 2 fallbacks, FR-22). Every engine tried is logged in
 * studio_engine_attempts. The org pays the tier price quoted (creditsPer5s); the engine's own
 * cost is kept for the Super Admin margin view.
 *
 * Credits: the tier writes the usage row itself (logsOwnUsage). An engine that logs its own row
 * (Veo through AiCoreService) is topped up to the tier price, so the total equals the quote.
 */
@Injectable()
export class TierVideoProvider implements StudioVideoProvider, OnModuleInit {
  private readonly logger = new Logger(TierVideoProvider.name);
  readonly id = TIER_PROVIDER_ID as StudioVideoProviderId;
  readonly label = 'Leadhood';
  readonly logsOwnUsage = true;
  readonly delegates = true;
  readonly picker = {
    costKind: 'credits' as const,
    speed: 'medium' as const,
    needs: [] as string[],
    description: 'Leadhood picks the best engine for this quality and switches if one is busy.',
  };
  private tiers: StudioClipTierConfig[] = defaultTiersConfig().tiers;
  private creditsPerUsd = 0;
  private pricedAt = 0;

  constructor(
    private readonly registry: StudioVideoProviderRegistry,
    private readonly store: StudioTiersService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  onModuleInit(): void {
    registerModelSpecs(this.id, () => this.specs());
    this.registry.register(this);
    void this.refresh().catch(() => undefined);
  }

  private async refresh(): Promise<void> {
    if (Date.now() - this.pricedAt < PRICE_CACHE_MS) return;
    this.tiers = (await this.store.config()).tiers;
    this.creditsPerUsd = await this.ai.estimateCredits(1).catch(() => 0);
    this.pricedAt = Date.now();
  }

  private specs(): StudioVideoModelSpec[] {
    return this.tiers
      .filter((t) => t.enabled)
      .map((t) => ({
        provider: this.id,
        id: t.id,
        label: CLIP_TIER_LABELS[t.id],
        family: 'tier',
        usdPerSecond: this.usdFor(t, TIER_PRICE_SECONDS) / TIER_PRICE_SECONDS,
        minSeconds: TIER_PRICE_SECONDS,
        maxSeconds: 2 * TIER_PRICE_SECONDS,
        secondsOptions: [TIER_PRICE_SECONDS, 2 * TIER_PRICE_SECONDS],
        aspects: ALL,
        imageToVideo: true,
        textToVideo: true,
      }));
  }

  models(): StudioVideoModel[] {
    return this.specs().map(({ provider: _p, ...m }) => m);
  }

  /** Charge-equivalent USD of the tier price (credits ÷ credits per USD). */
  private usdFor(tier: StudioClipTierConfig, seconds: number): number {
    const credits = tierCredits(tier, seconds);
    if (this.creditsPerUsd > 0) return Math.round((credits / this.creditsPerUsd) * 10_000) / 10_000;
    // Credits are off: the first engine's own price (nothing is charged in credits anyway).
    const first = tier.engines.find((e) => e.enabled);
    const spec = first ? engineSpec(first) : null;
    return spec ? Math.round(snapModelSeconds(spec, seconds) * spec.usdPerSecond * 10_000) / 10_000 : 0;
  }

  private tierOf(id: string): StudioClipTierConfig | undefined {
    return this.tiers.find((t) => t.id === id);
  }

  estimateUsd(modelId: string, seconds: number): number {
    const tier = this.tierOf(modelId);
    return tier ? this.usdFor(tier, seconds) : 0;
  }

  async quoteUsd(modelId: string, seconds: number): Promise<number> {
    await this.refresh();
    return this.estimateUsd(modelId, seconds);
  }

  private async engineState(orgId: string, userId: string | null | undefined) {
    const states = new Map<string, { available: boolean; healthy: boolean }>();
    return async (tier: StudioClipTierConfig) => {
      for (const e of tier.engines) {
        const key = `${e.provider}|${e.model}`;
        if (states.has(key) || !e.enabled) continue;
        let available = false;
        try {
          available = await this.registry.usable(this.registry.get(e.provider), orgId, userId);
        } catch {
          available = false;
        }
        states.set(key, {
          available,
          healthy: available ? await this.store.healthy(e.provider) : false,
        });
      }
      return (e: StudioTierEngine) =>
        states.get(`${e.provider}|${e.model}`) ?? { available: false, healthy: false };
    };
  }

  private async candidates(
    orgId: string,
    tier: StudioClipTierConfig,
    need: { aspect?: StudioAspect; hasReferenceImage?: boolean },
    userId: string | null | undefined,
    tried: Array<{ provider: string; model: string }> = [],
  ): Promise<StudioTierEngine[]> {
    const states = await this.engineState(orgId, userId);
    return tierCandidates(tier, need, await states(tier), tried);
  }

  async isAvailable(orgId: string, userId?: string | null): Promise<boolean> {
    await this.refresh();
    for (const t of this.tiers) {
      if (await this.modelAvailable(orgId, t.id, userId)) return true;
    }
    return false;
  }

  async modelAvailable(orgId: string, tierId: string, userId?: string | null): Promise<boolean> {
    await this.refresh();
    const tier = await this.store.visibleFor(orgId, tierId);
    if (!tier) return false;
    return (await this.candidates(orgId, tier, {}, userId)).length > 0;
  }

  async unavailableReason(orgId: string): Promise<string | null> {
    return (await this.isAvailable(orgId)) ? null : TIER_UNAVAILABLE_MESSAGE;
  }

  /** The tier's credits for this clip, for the cost confirm. */
  async creditsFor(tierId: string, seconds: number): Promise<number> {
    await this.refresh();
    const tier = this.tierOf(tierId);
    return tier ? tierCredits(tier, seconds) : 0;
  }

  /** The English line saying what a tier is good for (no provider names). */
  lineOf(tierId: string): string {
    return CLIP_TIER_LINES[tierId as keyof typeof CLIP_TIER_LINES] ?? '';
  }

  private startEngine(orgId: string, e: StudioTierEngine, req: StudioVideoStartRequest) {
    const provider = this.registry.get(e.provider);
    const spec = engineSpec(e);
    const seconds = spec ? snapModelSeconds(spec, req.seconds) : req.seconds;
    const { veo, referenceImage, ...rest } = req;
    return provider.start(orgId, {
      ...rest,
      modelId: e.model,
      seconds,
      ...(referenceImage && (!spec || spec.imageToVideo) ? { referenceImage } : {}),
      ...(veo && e.provider === 'veo' ? { veo } : {}),
    });
  }

  /** The request kept for a restart after a poll failure (no file bytes, only links). */
  private storable(req: StudioVideoStartRequest): Record<string, unknown> {
    const link = (r: unknown) => (r && typeof r === 'object' && 'url' in (r as any) ? { url: (r as any).url } : undefined);
    return {
      ...req,
      referenceImage: link(req.referenceImage),
      ...(req.veo
        ? {
            veo: {
              ...req.veo,
              referenceImages: (req.veo.referenceImages ?? []).map(link).filter(Boolean),
              lastFrame: link(req.veo.lastFrame),
            },
          }
        : {}),
    };
  }

  /** Starts the tier's next engines (after `tried`); logs each failure. Throws when none starts. */
  private async route(
    orgId: string,
    chainId: string,
    tier: StudioClipTierConfig,
    req: StudioVideoStartRequest,
    tried: Array<{ provider: string; model: string }>,
  ): Promise<StudioVideoStartResult> {
    const candidates = await this.candidates(
      orgId,
      tier,
      { aspect: req.aspect, hasReferenceImage: !!req.referenceImage },
      req.requestedBy,
      tried,
    );
    const credits = tierCredits(tier, req.seconds);
    let attempt = tried.length;
    const routed = await routeTierStart(
      candidates,
      (e) => this.startEngine(orgId, e, req),
      async (entry) => {
        if (entry.ok) return;
        await this.store.logAttempt({
          chainId,
          orgId,
          tier: tier.id,
          provider: entry.provider,
          model: entry.model,
          attempt: attempt++,
          status: 'failed',
          reason: entry.reason,
        });
      },
    );
    await this.store.logAttempt({
      chainId,
      orgId,
      tier: tier.id,
      provider: routed.engine.provider,
      model: routed.engine.model,
      attempt: attempt,
      status: 'started',
      jobId: String(routed.result.jobId || ''),
      request: this.storable(req),
      creditsQuoted: credits,
    });
    return { jobId: `${JOB_PREFIX}${chainId}`, dryRun: routed.result.dryRun === true };
  }

  async start(orgId: string, req: StudioVideoStartRequest): Promise<StudioVideoStartResult> {
    await this.refresh();
    const tier = await this.store.visibleFor(orgId, req.modelId);
    if (!tier || !tier.enabled) throw new BadRequestException('Pick a video quality from the list.');
    try {
      return await this.route(orgId, randomUUID(), tier, req, []);
    } catch (err) {
      if (err instanceof TierExhaustedError) {
        this.logger.warn(`Studio tier ${tier.id} for org ${orgId}: no engine started (${err.reasons.join(' | ')})`);
        throw new BadRequestException(TIER_UNAVAILABLE_MESSAGE);
      }
      throw err;
    }
  }

  async poll(orgId: string, modelId: string, jobId: string): Promise<StudioVideoPollResult> {
    const chainId = jobId.startsWith(JOB_PREFIX) ? jobId.slice(JOB_PREFIX.length) : '';
    if (!/^[0-9a-f-]{36}$/i.test(chainId)) {
      return { done: true, error: TIER_UNAVAILABLE_MESSAGE, costUsd: 0 };
    }
    const rows = await this.store.chain(chainId);
    const current = rows[0];
    if (!current || current.status === 'failed' || !current.jobId) {
      return { done: true, error: TIER_UNAVAILABLE_MESSAGE, costUsd: 0 };
    }
    const engine = this.registry.get(current.provider);
    const result = await engine.poll(orgId, current.model, current.jobId);
    if (!result.done) return { done: false };

    if (result.error || !result.video) {
      await discardProviderVideo(result.video);
      await this.store.finish(current.id, 'failed', { reason: result.error || 'no clip returned' });
      const tier = this.tierOf(current.tier) ?? (await this.store.tier(current.tier));
      const tried = rows.map((r) => ({ provider: r.provider, model: r.model }));
      if (tier && current.request && rows.length <= TIER_MAX_FALLBACKS) {
        try {
          await this.route(orgId, chainId, tier, current.request as unknown as StudioVideoStartRequest, tried);
          return { done: false }; // the next engine is making it now
        } catch (err) {
          if (!(err instanceof TierExhaustedError)) throw err;
        }
      }
      return { done: true, error: TIER_UNAVAILABLE_MESSAGE, costUsd: 0 };
    }

    await this.refresh();
    const dryRun = isDryRunJobId(current.jobId);
    const credits = Number(current.creditsQuoted) || 0;
    const tierUsd = dryRun
      ? 0
      : this.creditsPerUsd > 0
        ? Math.round((credits / this.creditsPerUsd) * 10_000) / 10_000
        : Math.max(0, Number(result.costUsd) || 0);
    const providerCostUsd = dryRun ? 0 : Math.max(0, Number(result.costUsd) || 0);
    const closed = await this.store.finish(current.id, 'ok', { providerCostUsd });
    if (!dryRun && closed) {
      // An engine that logged its own row (Veo) already charged its cost: add the rest of the tier price.
      const charge = engine.logsOwnUsage ? Math.max(0, tierUsd - providerCostUsd) : tierUsd;
      if (charge > 0) {
        await this.ai
          .logExternalMediaUsage(orgId, {
            operationType: STUDIO_OPS.aiVideo,
            provider: TIER_PROVIDER_ID,
            model: `studio-tier:${current.tier}`,
            costUsd: charge,
            meta: {
              tier: current.tier,
              tierCredits: credits,
              engine: `${current.provider}/${current.model}`,
              providerCostUsd,
              fallbacks: rows.length - 1,
              ...(engine.logsOwnUsage ? { topUp: true } : {}),
            },
            userId: (current.request as any)?.requestedBy ?? null,
          })
          .catch((err) => this.logger.error(`Studio tier usage log failed: ${(err as Error)?.message || err}`));
      }
    }
    return { ...result, costUsd: tierUsd };
  }
}
