import { promises as fsp } from 'node:fs';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { RedisService } from '../../../core/redis/redis.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import {
  MOCK_VOICES,
  MockAvatarSpeechProvider,
  type AvatarSpeech,
  type AvatarSpeechProvider,
} from '../avatar/avatar-speech.util.js';
import { resolveSettings } from '../studio-settings.util.js';
import { studioAiDryRun, type StudioTtsProviderId } from '../studio.types.js';
import { discardTtsAudio } from './tts-provider.interface.js';
import { findTtsModel, ttsModels } from './tts-price-table.js';
import { StudioTtsRegistry } from './tts.registry.js';

/** Paid avatar voice clips one org may make per day (every preview is one). */
export const AVATAR_PAID_SPEECH_PER_DAY = 60;

/**
 * Avatar mode speech (AVATAR_SPEECH_PROVIDER) over the Studio TTS registry. The sample voices
 * (`MOCK_VOICES`) are always the free mock. An ElevenLabs voice (listed when the org saved a key)
 * is paid: the caller must confirm the estimated cost (`confirmCostUsd`), the org spend caps are
 * checked, and at most AVATAR_PAID_SPEECH_PER_DAY clips are made a day. A dry run is always free.
 */
@Injectable()
export class StudioTtsAvatarSpeechProvider implements AvatarSpeechProvider {
  private readonly logger = new Logger(StudioTtsAvatarSpeechProvider.name);
  readonly id = 'studio-tts';
  private readonly mock = new MockAvatarSpeechProvider();

  constructor(
    private readonly registry: StudioTtsRegistry,
    private readonly database: DatabaseService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /** The provider this org's avatar voices come from. */
  async providerFor(orgId?: string | null): Promise<StudioTtsProviderId> {
    if (!orgId || studioAiDryRun()) return 'mock';
    const eleven = this.registry.get('elevenlabs');
    return (await this.registry.available(eleven, orgId))
      ? 'elevenlabs'
      : 'mock';
  }

  async voices(
    orgId?: string | null,
  ): Promise<Array<{ id: string; label: string; paid?: boolean }>> {
    const free = MOCK_VOICES.map((v) => ({ ...v }));
    if ((await this.providerFor(orgId)) === 'mock' || !orgId) return free;
    try {
      const list = await this.registry.get('elevenlabs').listVoices(orgId);
      return [
        ...free,
        ...list.map((v) => ({
          id: v.id,
          label: `${v.name} (Premium, paid)`, // white label: no provider name
          paid: true,
        })),
      ];
    } catch (err) {
      this.logger.warn(
        `ElevenLabs voices not listed for org ${orgId}: ${(err as Error).message}`,
      );
      return free;
    }
  }

  /** Estimated cost of one paid avatar clip for this text (0 for a sample voice). */
  estimateUsd(text: string, voiceId: string, model: string): number {
    if (!voiceId || MOCK_VOICES.some((v) => v.id === voiceId)) return 0;
    const spec = findTtsModel('elevenlabs', model);
    return spec ? (text.length / 1000) * spec.usdPer1kChars : 0;
  }

  async getSpeech(
    text: string,
    voiceId: string,
    orgId?: string | null,
    opts: { confirmCostUsd?: number } = {},
  ): Promise<AvatarSpeech> {
    // Sample voices are the free mock, whatever key the org saved.
    if (!voiceId || MOCK_VOICES.some((v) => v.id === voiceId))
      return this.mock.getSpeech(text, voiceId || MOCK_VOICES[0].id);
    const provider = await this.providerFor(orgId);
    if (provider === 'mock' || !orgId)
      throw new BadRequestException(
        'This voice is not available. Pick one of the sample voices.',
      );
    const orgSettings: Record<string, unknown> = await orgSettingsCached(
      this.database.db,
      orgId,
    ).catch(() => ({}));
    const settings = resolveSettings(orgSettings.videoStudio);
    const model = findTtsModel('elevenlabs', settings.faceless.ttsModel)
      ? settings.faceless.ttsModel
      : ttsModels('elevenlabs')[0].id;
    const estimateUsd = this.estimateUsd(text, voiceId, model);
    const confirmed = Number(opts.confirmCostUsd);
    if (!(Number.isFinite(confirmed) && confirmed + 1e-6 >= estimateUsd)) {
      throw new BadRequestException({
        code: 'studio_cost_confirm_needed',
        estimateUsd: Math.round(estimateUsd * 10000) / 10000,
        message: 'This ElevenLabs voice uses AI credits for this script. Confirm the cost to make it.',
      });
    }
    await this.countPaidClip(orgId);
    const result = await this.registry.get('elevenlabs').synthesize(orgId, {
      text,
      voiceId,
      model,
    });
    try {
      return {
        provider: result.dryRun ? 'mock' : 'elevenlabs',
        audio: await fsp.readFile(result.audioPath),
        mimeType: result.mime,
        durationMs: result.durationMs,
        words: result.words,
      };
    } finally {
      await discardTtsAudio(result.audioPath);
    }
  }

  /** One more paid clip today; refuses past the daily limit (atomic per org). */
  private async countPaidClip(orgId: string): Promise<void> {
    if (!this.redis) return;
    const key = `studio:avatar:paid-speech:${orgId}:${new Date().toISOString().slice(0, 10)}`;
    const client = this.redis.getClient();
    const used = await client.incr(key);
    if (used === 1) await client.expire(key, 26 * 3600);
    if (used > AVATAR_PAID_SPEECH_PER_DAY) {
      throw new HttpException(
        `Today's limit of ${AVATAR_PAID_SPEECH_PER_DAY} paid avatar voice clips is used. Use a sample voice or try again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
