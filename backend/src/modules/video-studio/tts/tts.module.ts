import { Module, forwardRef } from '@nestjs/common';
import { AiModule } from '../../ai/ai.module.js';
import { StudioTtsAvatarSpeechProvider } from './avatar-speech.adapter.js';
import { ElevenLabsTtsProvider } from './elevenlabs-tts.provider.js';
import { MockTtsProvider } from './mock-tts.provider.js';
import { GeminiTtsProvider } from './gemini-tts.provider.js';
import { StudioTtsRegistry } from './tts.registry.js';

/**
 * Video Studio text-to-speech (faceless narration, voice clones, avatar voices). Used by
 * VideoStudioModule and VideoStudioAvatarModule; contract: docs/video-studio/faceless-wave.md.
 */
@Module({
  imports: [forwardRef(() => AiModule)],
  providers: [
    ElevenLabsTtsProvider,
    GeminiTtsProvider,
    MockTtsProvider,
    StudioTtsRegistry,
    StudioTtsAvatarSpeechProvider,
  ],
  exports: [StudioTtsRegistry, StudioTtsAvatarSpeechProvider],
})
export class VideoStudioTtsModule {}
