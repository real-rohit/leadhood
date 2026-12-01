import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { StudioTtsModel, StudioTtsProviderId, StudioTtsVoice } from '../studio.types.js';
import { GEMINI_DEFAULT_VOICE, GEMINI_TTS_VOICES } from '../tts/gemini-tts.provider.js';
import { ttsModels } from '../tts/tts-price-table.js';
import type {
  StudioTtsCloneRequest,
  StudioTtsProvider,
  StudioTtsRequest,
  StudioTtsResult,
} from '../tts/tts-provider.interface.js';
import { StudioTtsRegistry } from '../tts/tts.registry.js';
import { StudioTiersService } from './studio-tiers.service.js';
import {
  TIER_MAX_FALLBACKS,
  TIER_PROVIDER_ID,
  VOICE_TIER_ENGINES,
  isVoiceTierId,
  splitTierVoiceId,
  type StudioVoiceTierId,
} from './studio-tiers.util.js';

/** Customer-safe error when no engine of the voice tier could read the text (no provider names). */
export const VOICE_TIER_UNAVAILABLE =
  'This voice cannot read the text right now. Try again in a few minutes or pick another voice.';

const ENGINE_PROVIDERS = ['gemini', 'elevenlabs'] as const;

/**
 * The voice tiers (basic, natural, premium, own) as one TTS provider, `tier`. Voice ids are
 * `<engine>:<engine voice id>` so the picker never names a company. A text is read by the
 * tier's first available, healthy engine; engines of the voice's own provider go first so the
 * voice stays the same, and on a failure the next engine of the same tier reads it with its
 * default voice (at most 2 fallbacks). `own` (a member's clone) never switches to another voice.
 * The engines are the guarded TTS providers, so spend checks and usage rows happen there, at
 * the engine's price. Every engine tried is logged (studio_engine_attempts, tier voice_<id>).
 */
@Injectable()
export class TierTtsProvider implements StudioTtsProvider, OnModuleInit {
  private readonly logger = new Logger(TierTtsProvider.name);
  readonly id = TIER_PROVIDER_ID as StudioTtsProviderId;
  readonly label = 'Leadhood voice';
  readonly canClone = true;
  private defaultVoices = new Map<string, string>();

  constructor(
    private readonly registry: StudioTtsRegistry,
    private readonly store: StudioTiersService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  models(): StudioTtsModel[] {
    return ttsModels(this.id);
  }

  private engine(id: string): StudioTtsProvider | null {
    try {
      return this.registry.get(id);
    } catch {
      return null;
    }
  }

  async isAvailable(orgId: string): Promise<boolean> {
    for (const id of ENGINE_PROVIDERS) {
      const p = this.engine(id);
      if (p && (await this.registry.available(p, orgId))) return true;
    }
    return false;
  }

  /** Stock voices of every engine this org can use, ids prefixed with the engine. */
  async listVoices(orgId: string): Promise<StudioTtsVoice[]> {
    const out: StudioTtsVoice[] = [];
    for (const id of ENGINE_PROVIDERS) {
      const p = this.engine(id);
      if (!p || !(await this.registry.available(p, orgId))) continue;
      const list = await p.listVoices(orgId).catch((err) => {
        this.logger.warn(`Voice tier: ${id} voices not listed: ${(err as Error)?.message || err}`);
        return [] as StudioTtsVoice[];
      });
      for (const v of list) out.push({ ...v, id: `${id}:${v.id}` });
    }
    return out;
  }

  /** The engine voice for a tier voice id (an unprefixed id: a Gemini name, else ElevenLabs). */
  private voiceOf(voiceId: string): { provider: string; voiceId: string } {
    const split = splitTierVoiceId(voiceId);
    if (split && (ENGINE_PROVIDERS as readonly string[]).includes(split.provider)) return split;
    const id = String(voiceId || '').trim();
    return GEMINI_TTS_VOICES.some((v) => v.id === id)
      ? { provider: 'gemini', voiceId: id }
      : { provider: 'elevenlabs', voiceId: id };
  }

  private async defaultVoice(orgId: string, provider: string): Promise<string> {
    if (provider === 'gemini') return GEMINI_DEFAULT_VOICE;
    const hit = this.defaultVoices.get(`${orgId}|${provider}`);
    if (hit) return hit;
    const list = (await this.engine(provider)?.listVoices(orgId).catch(() => [])) ?? [];
    const first = list.find((v) => v.kind === 'stock')?.id ?? list[0]?.id ?? '';
    if (first) this.defaultVoices.set(`${orgId}|${provider}`, first);
    return first;
  }

  async synthesize(orgId: string, req: StudioTtsRequest): Promise<StudioTtsResult> {
    const tier: StudioVoiceTierId = isVoiceTierId(req.model) ? req.model : 'basic';
    const voice = this.voiceOf(req.voiceId);
    const all = VOICE_TIER_ENGINES[tier];
    // The voice's own engine first, so the person hears the voice they picked.
    const ordered = [
      ...all.filter((e) => e.provider === voice.provider),
      ...(tier === 'own' ? [] : all.filter((e) => e.provider !== voice.provider)),
    ];
    const candidates: typeof ordered = [];
    for (const e of ordered) {
      const p = this.engine(e.provider);
      if (!p || !(await this.registry.available(p, orgId))) continue;
      if (!(await this.store.healthy(e.provider))) continue;
      candidates.push(e);
      if (candidates.length > TIER_MAX_FALLBACKS) break;
    }
    const chainId = randomUUID();
    const reasons: string[] = [];
    for (let i = 0; i < candidates.length; i++) {
      const e = candidates[i];
      const engine = this.engine(e.provider)!;
      const voiceId = e.provider === voice.provider ? voice.voiceId : await this.defaultVoice(orgId, e.provider);
      if (!voiceId) continue;
      try {
        const result = await engine.synthesize(orgId, { ...req, model: e.model, voiceId });
        await this.store.logAttempt({ chainId, orgId, tier: `voice_${tier}`, provider: e.provider, model: e.model, attempt: i, status: 'ok' });
        return result;
      } catch (err) {
        const reason = String((err as Error)?.message || err).slice(0, 500);
        reasons.push(`${e.provider}/${e.model}: ${reason}`);
        await this.store.logAttempt({ chainId, orgId, tier: `voice_${tier}`, provider: e.provider, model: e.model, attempt: i, status: 'failed', reason });
        // A spend cap or the person's own limit is not an engine failure: stop, keep its message.
        if ((err as { status?: number })?.status === 403 || /credit|spend|limit/i.test(reason)) throw err;
      }
    }
    this.logger.warn(`Voice tier ${tier} for org ${orgId}: nothing read the text (${reasons.join(' | ') || 'no engine available'})`);
    // The same sentence as VOICE_TIER_UNAVAILABLE, written out so the apps translate it.
    throw new BadRequestException(
      'This voice cannot read the text right now. Try again in a few minutes or pick another voice.',
    );
  }

  /** Clones are made on the engine that clones (Premium); the id keeps the engine prefix. */
  async cloneVoice(orgId: string, req: StudioTtsCloneRequest): Promise<{ providerVoiceId: string; dryRun: boolean }> {
    const engine = this.engine('elevenlabs');
    if (!engine || !(await this.registry.available(engine, orgId))) {
      throw new BadRequestException('Your own voice is not switched on for this organization yet.');
    }
    const made = await engine.cloneVoice(orgId, req);
    return { ...made, providerVoiceId: `elevenlabs:${made.providerVoiceId}` };
  }

  async deleteVoice(orgId: string, providerVoiceId: string): Promise<void> {
    const v = this.voiceOf(providerVoiceId);
    await this.engine(v.provider)?.deleteVoice(orgId, v.voiceId);
  }
}
