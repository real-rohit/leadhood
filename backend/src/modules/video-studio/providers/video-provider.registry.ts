import { STUDIO_TRUST_ERRORS } from '../studio-trust.messages.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import {
  studioAiDryRun,
  type StudioAspect,
  type StudioVideoModel,
  type StudioVideoProviderId,
  type StudioVideoProviderInfo,
} from '../studio.types.js';
import { FalVideoProvider } from './fal.provider.js';
import { FlowVideoProvider } from './flow.provider.js';
import { HeygenVideoProvider } from './heygen.provider.js';

/** Picker name of the presenter clips made on Leadhood's own account (FR-24). */
const PLATFORM_PRESENTER_LABEL = STUDIO_TRUST_ERRORS.platformLabel;
import { HiggsfieldVideoProvider } from './higgsfield.provider.js';
import { MockVideoProvider } from './mock.provider.js';
import {
  findModelSpec,
  modelMismatch,
  providerModelSpecs,
  toPublicModel,
  type StudioVideoModelSpec,
} from './price-table.js';
import { ReplicateVideoProvider } from './replicate.provider.js';
import { RunwayVideoProvider } from './runway.provider.js';
import { VeoVideoProvider } from './veo.provider.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import {
  veoModeMismatch,
  veoModeSeconds,
  type VeoMode,
} from './veo-modes.util.js';
import {
  baseModelId,
  isDryRunJobId,
  parseDryRunJobId,
  prepareVideoRequest,
} from './video-provider.util.js';

/** Providers shown in settings, in this order (mock is added in a dry run only). */
export const STUDIO_VIDEO_PROVIDER_ORDER: StudioVideoProviderId[] = [
  'flow',
  'veo',
  'fal',
  'replicate',
  'runway',
  'higgsfield',
  'heygen',
];

/**
 * Tried, in this order, when the chosen provider cannot make the clip. Higgsfield is not here
 * (it spends its own API balance, so only when picked). HeyGen is not here: it
 * makes avatar presenter clips, so it is used only when someone picks it. Google Flow is not here
 * either: it spends the member's own Google credits, so it is used only when picked (or preferred
 * while their Chrome is online). When Flow is picked, the paid Veo API is tried after it only
 * with the `flowFallbackToVeo` setting.
 */
export const STUDIO_VIDEO_FALLBACK_ORDER: StudioVideoProviderId[] = [
  'veo',
  'fal',
  'replicate',
  'runway',
];

export interface StudioVideoChoice {
  videoProvider?: string | null;
  videoModel?: string | null;
  /** Google Flow settings (organizations.settings.videoStudio.flow). */
  flowPreferWhenOnline?: boolean;
  flowFallbackToVeo?: boolean;
}

export interface StudioVideoNeed {
  aspect?: StudioAspect;
  /** A product photo (or other still) will be sent as the first frame. */
  hasReferenceImage?: boolean;
  /** The member the clip is made for (Google Flow runs in their own Chrome). */
  userId?: string | null;
}

export interface StudioVideoResolution {
  provider: StudioVideoProvider;
  model: StudioVideoModel;
  /** True when this is not the provider + model saved in the settings. */
  fallback: boolean;
  /** Why the saved choice was not used (for the cost confirm and logs). */
  reason?: string;
}

const isProviderId = (v: unknown): v is StudioVideoProviderId =>
  typeof v === 'string' && /^[a-z][a-z0-9_-]{1,30}$/.test(v);

/**
 * The one door to the AI video providers. Feature code asks for a provider here and never
 * builds one itself.
 *
 * Dry run (studioAiDryRun(), env VIDEO_STUDIO_AI_DRY_RUN=true): every provider counts as
 * available, start() only checks the request and returns a placeholder job, and poll() makes
 * the placeholder clip locally. Nothing reaches a provider and every cost is 0. A dry-run job
 * id is always answered locally, whatever the env says at poll time.
 */
@Injectable()
export class StudioVideoProviderRegistry {
  private readonly logger = new Logger(StudioVideoProviderRegistry.name);
  /** Built on first use, never in the constructor (see `guarded`). */
  private built: Map<StudioVideoProviderId, StudioVideoProvider> | null = null;
  private readonly base: StudioVideoProvider[];
  private readonly added: StudioVideoProvider[] = [];
  /** Providers another module added with register() (e.g. Google Flow), in the order added. */
  private readonly extra: StudioVideoProviderId[] = [];

  constructor(
    veo: VeoVideoProvider,
    fal: FalVideoProvider,
    replicate: ReplicateVideoProvider,
    runway: RunwayVideoProvider,
    heygen: HeygenVideoProvider,
    private readonly mock: MockVideoProvider,
    private readonly flow: FlowVideoProvider,
    @Optional() higgsfield?: HiggsfieldVideoProvider,
  ) {
    this.base = [
      flow,
      veo,
      fal,
      replicate,
      runway,
      ...(higgsfield ? [higgsfield] : []),
      heygen,
      mock,
    ];
  }

  /**
   * The guarded providers by id. Built lazily: providers that reach AiCoreService through
   * forwardRef (Veo, fal, Replicate, Runway) are handed to this constructor as half-built objects
   * whose fields (`id`) are not set yet, so a map built in the constructor had them under
   * `undefined` and `get('veo')` failed in production (2026-11-12). By the first call they are whole.
   */
  private get guarded(): Map<StudioVideoProviderId, StudioVideoProvider> {
    if (this.built) return this.built;
    const map = new Map<StudioVideoProviderId, StudioVideoProvider>();
    const missing: string[] = [];
    for (const provider of [...this.base, ...this.added]) {
      if (isProviderId(provider?.id))
        map.set(provider.id, provider.delegates ? provider : this.guard(provider));
      else missing.push(provider?.constructor?.name ?? 'unknown');
    }
    // Keep it only when every provider was whole; otherwise try again on the next call.
    if (!missing.length) this.built = map;
    else
      this.logger.warn(`Video providers not ready yet: ${missing.join(', ')}`);
    return map;
  }

  /**
   * Adds a provider from another module (call it in onModuleInit). It shows in list(), in the
   * "Generate with" picker and in get(); it is never a silent fallback (resolve() only uses it
   * when it is the saved choice). Dry run guards it like every other provider.
   */
  register(provider: StudioVideoProvider): void {
    if (!isProviderId(provider?.id) || this.guarded.has(provider.id)) {
      throw new Error(
        `Video provider "${String(provider?.id)}" cannot be registered`,
      );
    }
    this.added.push(provider);
    this.built = null;
    this.extra.push(provider.id);
  }

  /** Ids of every provider, in picker order (mock in a dry run only). */
  ids(): StudioVideoProviderId[] {
    const have = this.guarded;
    return [
      ...STUDIO_VIDEO_PROVIDER_ORDER,
      ...this.extra,
      ...(studioAiDryRun() ? (['mock'] as const) : []),
    ].filter((id) => have.has(id));
  }

  /** The price credits are charged at (System Console table for Veo), else the table estimate. */
  async quote(
    provider: StudioVideoProvider,
    modelId: string,
    seconds: number,
    mode?: VeoMode,
  ): Promise<number> {
    if (provider.quoteUsd) {
      try {
        return await provider.quoteUsd(modelId, seconds, mode);
      } catch (err) {
        this.logger.warn(
          `${provider.label} price lookup failed: ${(err as Error)?.message || err}`,
        );
      }
    }
    return provider.estimateUsd(modelId, seconds);
  }

  /**
   * The org's clips with this provider run on a key it saved itself (0 credits). False in a dry
   * run, for providers without keys, and when the check fails (credits are then charged: never
   * too little).
   */
  async ownKey(provider: StudioVideoProvider, orgId: string): Promise<boolean> {
    if (studioAiDryRun() || !provider.ownKey) return false;
    try {
      return (await provider.ownKey(orgId)) === true;
    } catch (err) {
      this.logger.warn(
        `${provider.label} key owner check failed: ${(err as Error)?.message || err}`,
      );
      return false;
    }
  }

  /** Why the provider cannot be used by this org now (null when it can). */
  async unavailableReason(
    provider: StudioVideoProvider,
    orgId: string,
  ): Promise<string | null> {
    if (await this.available(provider, orgId)) return null;
    try {
      const why = provider.unavailableReason
        ? await provider.unavailableReason(orgId)
        : null;
      if (why) return why;
    } catch {
      /* fall through */
    }
    return provider.id === 'mock'
      ? 'The test placeholder works in a dry run only.'
      : `${provider.label} is not set up for this organization.`;
  }

  /** The provider can be used by this org (and member) now. Never throws. */
  async usable(
    provider: StudioVideoProvider,
    orgId: string,
    userId?: string | null,
  ): Promise<boolean> {
    return this.available(provider, orgId, userId);
  }

  /** A provider by id. Throws for an unknown id. */
  get(id: string): StudioVideoProvider {
    const provider = isProviderId(id) ? this.guarded.get(id) : undefined;
    // Ids are checked against the map, so a made-up id is still refused.
    if (!provider) {
      throw new BadRequestException(
        `"${String(id)}" is not an AI video provider`,
      );
    }
    return provider;
  }

  /** Every provider with its models and whether this org can use it now (for the settings card). */
  async list(
    orgId: string,
    userId?: string | null,
  ): Promise<StudioVideoProviderInfo[]> {
    const ids = this.ids();
    return Promise.all(
      ids.map(async (id) => {
        const provider = this.get(id);
        // FR-24: on Leadhood's platform account the provider is never named to the customer.
        const platform =
          provider instanceof HeygenVideoProvider &&
          (await provider.usesPlatform(orgId).catch(() => false));
        return {
          id,
          label: platform ? PLATFORM_PRESENTER_LABEL : provider.label,
          available: await this.available(provider, orgId, userId),
          models: platform
            ? provider
                .models()
                .map((m) => ({ ...m, label: PLATFORM_PRESENTER_LABEL }))
            : provider.models(),
        };
      }),
    );
  }

  /**
   * The provider + model to make a clip with: the saved choice when it works for this clip,
   * else the cheapest fitting model of the saved provider, else the first fallback provider
   * that has a key and a fitting model. Throws a readable error when nothing can make it.
   * The caller estimates the cost on the returned provider + model and shows it before start.
   */
  async resolve(
    orgId: string,
    settings: StudioVideoChoice | null | undefined,
    need: StudioVideoNeed = {},
  ): Promise<StudioVideoResolution> {
    const wantedId =
      isProviderId(settings?.videoProvider) &&
      this.guarded.has(settings.videoProvider)
        ? settings.videoProvider
        : null;
    const wantedModel = String(settings?.videoModel || '').trim();
    const userId = need.userId ?? null;
    const preferFlow =
      wantedId !== 'flow' &&
      settings?.flowPreferWhenOnline === true &&
      !studioAiDryRun() &&
      (await this.flow.isOnline(orgId, userId).catch(() => false));
    if (wantedId === 'tier') return this.resolveTier(orgId, wantedModel, need);
    const order: StudioVideoProviderId[] =
      wantedId === 'flow'
        ? [
            'flow',
            ...(settings?.flowFallbackToVeo === true ? (['veo'] as const) : []),
          ]
        : [
            ...(preferFlow ? (['flow'] as const) : []),
            ...(wantedId ? [wantedId] : []),
            ...STUDIO_VIDEO_FALLBACK_ORDER.filter((id) => id !== wantedId),
          ];
    const reasons: string[] = [];

    const have = this.guarded;
    for (const id of order.filter((x) => have.has(x))) {
      const provider = this.get(id);
      const saved = id === wantedId;
      if (!(await this.available(provider, orgId, userId))) {
        reasons.push(
          id === 'heygen'
            ? 'HeyGen is not connected'
            : id === 'mock'
              ? 'The test placeholder works in a dry run only'
              : id === 'flow'
                ? 'Google Flow needs the Leadhood Capture extension connected in your Chrome (and Flow on in the Studio settings)'
                : `${provider.label} has no key saved`,
        );
        continue;
      }
      if (id === 'flow' && preferFlow && !saved) {
        // Preferred because the member's Chrome is online: the cheapest Flow model that fits.
        const fitting = this.cheapestFitting(providerModelSpecs('flow'), need);
        if (fitting) {
          return {
            provider,
            model: toPublicModel(fitting),
            fallback: false,
            reason:
              'Your Chrome is online, so Google Flow makes this clip with your Google AI plan',
          };
        }
        continue;
      }
      const specs = providerModelSpecs(id);
      const savedSpec = saved
        ? findModelSpec(id, baseModelId(id, wantedModel))
        : null;
      if (savedSpec) {
        const mismatch = modelMismatch(savedSpec, need);
        if (!mismatch) {
          return {
            provider,
            // Keep what was saved (a HeyGen id may carry the avatar look).
            model: { ...toPublicModel(savedSpec), id: wantedModel },
            fallback: false,
          };
        }
        reasons.push(mismatch);
      } else if (saved && wantedModel) {
        reasons.push(`"${wantedModel}" is not a ${provider.label} model`);
      }
      const fitting = this.cheapestFitting(specs, need);
      if (fitting) {
        return {
          provider,
          model: toPublicModel(fitting),
          fallback: true,
          reason: reasons.join('. ') || undefined,
        };
      }
      if (!savedSpec)
        reasons.push(`${provider.label} has no model for this clip`);
    }

    throw new BadRequestException(
      wantedId === 'flow'
        ? `Google Flow cannot make this clip. ${reasons.join('. ')}.`
        : `No AI video provider can make this clip. ${reasons.join('. ')}. ` +
            'Add a key in Settings → AI or pick another provider in the Studio settings.',
    );
  }

  /**
   * A quality tier: only that tier (its engines fall back inside it, never to another tier or a
   * raw provider). No tier saved: the cheapest tier this org can use. Errors name no provider.
   */
  private async resolveTier(
    orgId: string,
    tierId: string,
    need: StudioVideoNeed,
  ): Promise<StudioVideoResolution> {
    const provider = this.get('tier');
    const userId = need.userId ?? null;
    const fits = async (spec: StudioVideoModelSpec) =>
      !modelMismatch(spec, need) &&
      (provider.modelAvailable
        ? await provider.modelAvailable(orgId, spec.id, userId).catch(() => false)
        : await this.available(provider, orgId, userId));
    const saved = tierId ? findModelSpec('tier', tierId) : null;
    if (saved) {
      if (await fits(saved)) {
        return { provider, model: toPublicModel(saved), fallback: false };
      }
      throw new BadRequestException(
        'This quality cannot make the clip right now. Try again in a few minutes or pick another quality.',
      );
    }
    const specs = providerModelSpecs('tier').sort(
      (a, b) => a.usdPerSecond - b.usdPerSecond,
    );
    for (const spec of specs) {
      if (await fits(spec)) {
        return { provider, model: toPublicModel(spec), fallback: !!tierId };
      }
    }
    throw new BadRequestException(
      'No video quality can make this clip right now. Try again in a few minutes.',
    );
  }

  private cheapestFitting(
    specs: StudioVideoModelSpec[],
    need: StudioVideoNeed,
  ): StudioVideoModelSpec | null {
    return (
      specs
        .filter((spec) => !modelMismatch(spec, need))
        // A stable sort: models of the same price keep their table order.
        .sort((a, b) => a.usdPerSecond - b.usdPerSecond)[0] ?? null
    );
  }

  private async available(
    provider: StudioVideoProvider,
    orgId: string,
    userId?: string | null,
  ): Promise<boolean> {
    try {
      return await provider.isAvailable(orgId, userId);
    } catch (err) {
      this.logger.warn(
        `${provider.label} availability check failed for org ${orgId}: ${(err as Error)?.message || err}`,
      );
      return false;
    }
  }

  /** Wraps a provider so a dry run never reaches it. */
  private guard(real: StudioVideoProvider): StudioVideoProvider {
    const mock = this.mock;
    return {
      id: real.id,
      label: real.label,
      logsOwnUsage: real.logsOwnUsage === true,
      ...(real.picker ? { picker: real.picker } : {}),
      ...(real.quoteUsd
        ? {
            quoteUsd: (modelId: string, seconds: number, mode?: VeoMode) =>
              studioAiDryRun()
                ? Promise.resolve(0)
                : real.quoteUsd!(baseModelId(real.id, modelId), seconds, mode),
          }
        : {}),
      ...(real.unavailableReason
        ? {
            unavailableReason: (orgId: string) =>
              real.unavailableReason!(orgId),
          }
        : {}),
      ...(real.ownKey
        ? { ownKey: (orgId: string) => real.ownKey!(orgId) }
        : {}),
      ...(real.waitsForPersonMs
        ? { waitsForPersonMs: real.waitsForPersonMs }
        : {}),
      models: () => real.models(),
      estimateUsd: (modelId, seconds) =>
        real.estimateUsd(baseModelId(real.id, modelId), seconds),
      isAvailable: async (orgId, userId) => {
        if (studioAiDryRun()) return true;
        // The placeholder provider is for dry runs and tests only.
        if (real.id === 'mock') return false;
        return real.isAvailable(orgId, userId);
      },
      start: async (
        orgId: string,
        req: StudioVideoStartRequest,
      ): Promise<StudioVideoStartResult> => {
        if (studioAiDryRun()) {
          // The same checks as a real start, then a placeholder of the same shape and length.
          const prepared = prepareVideoRequest(real.id, {
            ...req,
            modelId: baseModelId(real.id, req?.modelId),
          });
          let seconds = prepared.seconds;
          if (real.id === 'veo' && req.veo) {
            // The same Veo mode checks as a real start.
            const mismatch = veoModeMismatch(prepared.spec.id, {
              mode: req.veo.mode,
              aspect: prepared.aspect,
              referenceCount: req.veo.referenceImages?.length ?? 0,
              hasFirstFrame: !!req.referenceImage,
              hasLastFrame: !!req.veo.lastFrame,
              extendVideoUri: req.veo.extendVideoUri,
            });
            if (mismatch) throw new BadRequestException(mismatch);
            seconds = veoModeSeconds(req.veo.mode, seconds);
          }
          return mock.startAs(real.id, prepared, seconds);
        }
        if (real.id === 'mock') {
          throw new BadRequestException(
            'The test placeholder works in a dry run only',
          );
        }
        return real.start(orgId, req);
      },
      poll: async (
        orgId: string,
        modelId: string,
        jobId: string,
      ): Promise<StudioVideoPollResult> => {
        if (isDryRunJobId(jobId)) {
          if (parseDryRunJobId(jobId)) {
            const done = await mock.poll(orgId, modelId, jobId);
            // A dry-run Veo clip gets a stand-in file uri so Extend can be tried end to end.
            return real.id === 'veo' && done.video
              ? {
                  ...done,
                  videoUri: `https://generativelanguage.googleapis.com/v1beta/files/dry-run-${jobId.replace(/[^\w-]/g, '').slice(-24)}`,
                }
              : done;
          }
          // AiCoreService's own "dry-run/veo/…" names are answered by it without a network call.
          if (real.id === 'veo') return real.poll(orgId, modelId, jobId);
          return { done: true, error: 'Unknown dry-run clip', costUsd: 0 };
        }
        if (studioAiDryRun()) {
          return {
            done: true,
            error:
              'Dry run is on: this clip was not checked with the provider.',
            costUsd: 0,
          };
        }
        return real.poll(orgId, modelId, jobId);
      },
    };
  }
}
