import { Module } from '@nestjs/common';
import { AvatarController } from './avatar.controller.js';
import { AvatarService } from './avatar.service.js';
import { AvatarRendersService } from './avatar-renders.service.js';
import { AvatarRenderService } from './render/avatar-render.service.js';
import { AVATAR_SPEECH_PROVIDER } from './avatar-speech.util.js';
import { StudioTtsAvatarSpeechProvider } from '../tts/avatar-speech.adapter.js';
import { VideoStudioTtsModule } from '../tts/tts.module.js';

/**
 * Video Studio → Avatar mode. Behind the Super Admin module `videoStudioAvatar` (off by default).
 * Speech comes from the Studio TTS registry: ElevenLabs when the org saved a key, the free mock
 * otherwise and in a dry run (VIDEO_STUDIO_AI_DRY_RUN=true).
 */
@Module({
  imports: [VideoStudioTtsModule],
  controllers: [AvatarController],
  providers: [
    AvatarService,
    AvatarRendersService,
    AvatarRenderService,
    {
      provide: AVATAR_SPEECH_PROVIDER,
      useExisting: StudioTtsAvatarSpeechProvider,
    },
  ],
  exports: [AvatarService, AvatarRendersService, AvatarRenderService],
})
export class VideoStudioAvatarModule {}
