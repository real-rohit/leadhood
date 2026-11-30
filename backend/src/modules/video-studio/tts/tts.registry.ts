import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  STUDIO_OPS,
  studioAiDryRun,
  type StudioTtsProviderId,
  type StudioTtsProviderInfo,
} from '../studio.types.js';
import { ElevenLabsTtsProvider } from './elevenlabs-tts.provider.js';
import { GeminiTtsProvider } from './gemini-tts.provider.js';
import { DRY_RUN_VOICE_PREFIX, MockTtsProvider } from './mock-tts.provider.js';
import type {
  StudioTtsCloneRequest,
  StudioTtsProvider,
  StudioTtsRequest,
  StudioTtsResult,
} from './tts-provider.interface.js';
import { estimateTtsUsd } from './tts-price-table.js';

/** Providers shown in settings, in this order (mock is added in a dry run only). */
export const STUDIO_TTS_PROVIDER_ORDER: StudioTtsProviderId[] = ['gemini', 'elevenlabs'];

export const isTtsProviderId = (v: unknown): v is StudioTtsProviderId =>
  v === 'elevenlabs' || v === 'gemini' || v === 'tier' || v === 'mock';

/**
 * The one door to the TTS providers. Feature code asks for a provider here and never builds one.
 *
 * - Dry run (studioAiDryRun(), env VIDEO_STUDIO_AI_DRY_RUN=true): every provider counts as
 *   available and every call goes to the mock (local audio, cost 0, clone id
 *   `dry-run-voice-<id>`). Nothing reaches a provider.
 * - Outside a dry run the mock is not available (tests only).
 * - A paid call is checked first with AiCoreService.assertStudioSpendAllowed and logged after
 *   with logExternalMediaUsage (STUDIO_OPS.tts / voiceClone), so it counts toward the caps.
 */
@Injectable()
export class StudioTtsRegistry {
  private readonly logger = new Logger(StudioTtsRegistry.name);
  private readonly guarded = new Map<StudioTtsProviderId, StudioTtsProvider>();

  constructor(
    elevenlabs: ElevenLabsTtsProvider,
    private readonly mock: MockTtsProvider,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    @Optional() gemini?: GeminiTtsProvider,
  ) {
    for (const p of [elevenlabs, mock, ...(gemini ? [gemini] : [])]) this.guarded.set(p.id, this.guard(p));
  }

  /** A provider by id. Throws for an unknown id. */
  get(id: string): StudioTtsProvider {
    const provider = isTtsProviderId(id) ? this.guarded.get(id) : undefined;
    if (!provider) {
      throw new BadRequestException(`"${String(id)}" is not a voice provider`);
    }
    return provider;
  }

  /**
   * Adds the voice tiers provider (TierTtsProvider, video-studio module). It only routes to the
   * guarded providers here, so it is not guarded again (no double spend check or usage row).
   */
  register(provider: StudioTtsProvider): void {
    if (!isTtsProviderId(provider?.id) || this.guarded.has(provider.id)) {
      throw new Error(`Voice provider "${String(provider?.id)}" cannot be registered`);
    }
    this.guarded.set(provider.id, provider);
  }

  /**
   * The providers this org can pick (settings, the Voice step, MCP). White label (FR-07): once
   * the voice tiers are registered, customers see only them (and the test voice in a dry run).
   */
  async list(orgId: string): Promise<StudioTtsProviderInfo[]> {
    if (!this.guarded.has('tier')) return this.listAll(orgId);
    return this.infos(orgId, ['tier', ...(studioAiDryRun() ? (['mock'] as const) : [])]);
  }

  /** Every provider, the tiers included (checking saved choices; Super Admin). */
  async listAll(orgId: string): Promise<StudioTtsProviderInfo[]> {
    return this.infos(orgId, [
      ...(this.guarded.has('tier') ? (['tier'] as const) : []),
      ...STUDIO_TTS_PROVIDER_ORDER,
      ...(studioAiDryRun() ? (['mock'] as const) : []),
    ]);
  }

  private async infos(orgId: string, wanted: StudioTtsProviderId[]): Promise<StudioTtsProviderInfo[]> {
    const ids = wanted.filter((id) => this.guarded.has(id));
    return Promise.all(
      ids.map(async (id) => {
        const p = this.get(id);
        return {
          id,
          label: p.label,
          available: await this.available(p, orgId),
          models: p.models(),
          canClone: p.canClone,
        };
      }),
    );
  }

  async available(provider: StudioTtsProvider, orgId: string) {
    try {
      return await provider.isAvailable(orgId);
    } catch (err) {
      this.logger.warn(
        `${provider.label} availability check failed for org ${orgId}: ${(err as Error)?.message || err}`,
      );
      return false;
    }
  }

  /** Wraps a provider so a dry run never reaches it and paid calls are capped and logged. */
  private guard(real: StudioTtsProvider): StudioTtsProvider {
    const mock = this.mock;
    const ai = this.ai;
    // One price for the quote and the charge: a System Console "vendor:model" row when there is
    // one, else `tableUsd` (the price table, or the provider's own cost of the call).
    const priced = async (model: string, chars: number, tableUsd: number) => {
      try {
        return await ai.mediaQuoteUsd(real.id, model, { characters: chars }, tableUsd);
      } catch {
        return tableUsd;
      }
    };
    // The org's own ElevenLabs key (Settings → AI): it pays ElevenLabs, so 0 credits ('byok').
    // A failed check counts as Leadhood's key: credits are charged, never too little.
    const ownKey = async (orgId: string) => {
      if (real.id !== 'elevenlabs' || typeof ai.videoProviderKeyInfo !== 'function') return false;
      try {
        return (await ai.videoProviderKeyInfo(orgId, 'elevenlabs'))?.ownKey === true;
      } catch {
        return false;
      }
    };
    const testOnly = () =>
      new BadRequestException('The test voice works in a dry run only');
    return {
      id: real.id,
      label: real.label,
      canClone: real.canClone,
      models: () => real.models(),
      isAvailable: async (orgId) => {
        if (studioAiDryRun()) return true;
        if (real.id === 'mock') return false;
        return real.isAvailable(orgId);
      },
      listVoices: async (orgId) => {
        if (studioAiDryRun()) return mock.listVoices();
        if (real.id === 'mock') return [];
        return real.listVoices(orgId);
      },
      synthesize: async (
        orgId: string,
        req: StudioTtsRequest,
      ): Promise<StudioTtsResult> => {
        if (studioAiDryRun()) return mock.synthesize(orgId, req);
        if (real.id === 'mock') throw testOnly();
        const chars = String(req?.text ?? '').trim().length;
        const own = await ownKey(orgId);
        await ai.assertStudioSpendAllowed(
          orgId,
          await priced(req?.model, chars, estimateTtsUsd(real.id, req?.model, chars)),
          STUDIO_OPS.tts,
          { ownKey: own },
        );
        const started = Date.now();
        let result: Awaited<ReturnType<typeof real.synthesize>>;
        try {
          result = await real.synthesize(orgId, req);
        } catch (err) {
          // The provider billed the call but something after it failed: the spend still counts.
          const raw = Number((err as { billedUsd?: unknown })?.billedUsd);
          const billedUsd = raw > 0 ? await priced(req.model, chars, raw) : 0;
          if (billedUsd > 0) {
            await ai
              .logExternalMediaUsage(orgId, {
                operationType: STUDIO_OPS.tts,
                provider: real.id,
                model: req.model,
                costUsd: billedUsd,
                latencyMs: Date.now() - started,
                meta: { chars, failedAfterBilling: true },
                ownKey: own,
              })
              .catch(() => undefined);
          }
          throw err;
        }
        // Charged on the characters really read out (the provider's own cost when it has one).
        const costUsd = result.dryRun
          ? 0
          : await priced(req.model, result.chars, Number(result.costUsd) || 0);
        result = { ...result, costUsd };
        await ai
          .logExternalMediaUsage(orgId, {
            operationType: STUDIO_OPS.tts,
            provider: real.id,
            model: req.model,
            costUsd,
            latencyMs: Date.now() - started,
            meta: { chars: result.chars, characters: result.chars, durationMs: result.durationMs },
            ownKey: own,
          })
          .catch((err) =>
            this.logger.warn(
              `TTS usage not logged for org ${orgId}: ${(err as Error).message}`,
            ),
          );
        return result;
      },
      cloneVoice: async (orgId: string, req: StudioTtsCloneRequest) => {
        if (studioAiDryRun()) return mock.cloneVoice(orgId, req);
        if (real.id === 'mock') throw testOnly();
        await ai.assertStudioSpendAllowed(orgId, 0, STUDIO_OPS.voiceClone);
        const started = Date.now();
        const result = await real.cloneVoice(orgId, req);
        await ai
          .logExternalMediaUsage(orgId, {
            operationType: STUDIO_OPS.voiceClone,
            provider: real.id,
            model: 'instant_voice_clone',
            // Instant Voice Clone is part of the ElevenLabs plan: no per-call price.
            costUsd: 0,
            latencyMs: Date.now() - started,
          })
          .catch(() => undefined);
        return result;
      },
      deleteVoice: async (orgId: string, providerVoiceId: string) => {
        // A dry-run clone exists nowhere; a dry run never reaches a provider.
        if (String(providerVoiceId ?? '').startsWith(DRY_RUN_VOICE_PREFIX))
          return;
        if (studioAiDryRun() || real.id === 'mock') return;
        await real.deleteVoice(orgId, providerVoiceId);
      },
    };
  }
}
