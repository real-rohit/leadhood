import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import { videoStudioEnabled } from '../video-studio-flags.js';
import {
  AVATAR_SPEECH_PROVIDER,
  MAX_SCRIPT_CHARS,
  MOCK_VOICES,
  cleanWordTimings,
  type AvatarSpeechProvider,
} from './avatar-speech.util.js';
import {
  AVATAR_ASPECTS,
  MAX_TAKE_BYTES,
  arollEntryForTake,
  looksLikeVideo,
  type TakeMeta,
} from './avatar-take.util.js';

export const AVATAR_MODULE_KEY = 'videoStudioAvatar';

/**
 * Avatar mode of the Video Studio. The avatar is drawn and recorded in the browser; the server makes
 * the voice (getSpeech) and stores the finished clip as an R2 take for Timeline v1.
 */
@Injectable()
export class AvatarService {
  private readonly logger = new Logger(AvatarService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Inject(AVATAR_SPEECH_PROVIDER)
    private readonly speech: AvatarSpeechProvider,
  ) {}

  /**
   * Off unless a Super Admin turned on BOTH the Video Studio (`videoStudio`) and its avatar mode
   * (`videoStudioAvatar`); both are off for every org by default. A failed settings read counts
   * as off.
   */
  async isEnabled(orgId: string): Promise<boolean> {
    const settings = await orgSettingsCached(this.database.db, orgId).catch(
      () => null,
    );
    return settings
      ? videoStudioEnabled(settings) && isModuleOn(settings, AVATAR_MODULE_KEY)
      : false;
  }

  async assertEnabled(orgId: string) {
    if (!(await this.isEnabled(orgId))) {
      throw new ForbiddenException(
        'Avatar video is not turned on for this organization. A Leadhood Super Admin can turn on the Video Studio and its avatar mode.',
      );
    }
  }

  async options(orgId: string) {
    const provider = this.speech.providerFor
      ? await this.speech.providerFor(orgId)
      : this.speech.id;
    const voices = this.speech.voices
      ? await this.speech.voices(orgId)
      : provider === 'mock'
        ? MOCK_VOICES
        : [];
    return {
      enabled: await this.isEnabled(orgId),
      provider,
      voices,
      aspects: AVATAR_ASPECTS,
    };
  }

  async speak(
    orgId: string,
    text: string,
    voiceId: string,
    opts: { confirmCostUsd?: number } = {},
  ) {
    await this.assertEnabled(orgId);
    const script = text.trim();
    if (!script) throw new BadRequestException('Write a script first.');
    if (script.length > MAX_SCRIPT_CHARS)
      throw new BadRequestException(
        `The script can be at most ${MAX_SCRIPT_CHARS} characters.`,
      );
    const r = await this.speech.getSpeech(script, voiceId, orgId, opts);
    return {
      provider: r.provider,
      durationMs: Math.round(r.durationMs),
      words: cleanWordTimings(r.words),
      visemes: r.visemes,
      audioBase64: r.audio ? r.audio.toString('base64') : null,
      mimeType: r.mimeType,
    };
  }

  async saveTake(orgId: string, body: Buffer, meta: TakeMeta) {
    await this.assertEnabled(orgId);
    if (body.length > MAX_TAKE_BYTES)
      throw new BadRequestException('The clip is too big (120 MB at most).');
    if (!looksLikeVideo(body, meta.mimeType))
      throw new BadRequestException('This file is not a WebM or MP4 video.');
    const ext = meta.mimeType === 'video/mp4' ? 'mp4' : 'webm';
    const name = this.storage.buildUniqueFileName(
      `${meta.avatar}-${meta.aspect.replace(':', 'x')}.${ext}`,
      meta.mimeType,
    );
    const takeKey = this.storage.buildObjectKey(
      'products',
      orgId,
      'video-studio',
      'avatar-takes',
      name,
    );
    await this.storage.uploadBuffer(takeKey, body, meta.mimeType);
    this.logger.log(
      `avatar take saved org=${orgId} key=${takeKey} bytes=${body.length}`,
    );
    return {
      takeKey,
      url: this.storage.getPublicUrl(takeKey),
      aroll: arollEntryForTake(takeKey, meta.durationMs),
    };
  }
}
