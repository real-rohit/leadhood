import { PlatformMediaLibraryService } from '../platform-media-library/platform-media-library.service.js';
import { PlatformMediaLibraryController } from '../platform-media-library/platform-media-library.controller.js';
import { runsVideoWorkers } from '../../common/video-worker.js';
import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { AiModule } from '../ai/ai.module.js';
import { ConnectedAppsModule } from '../connected-apps/connected-apps.module.js';
import { ProductsModule } from '../products/products.module.js';
import { MarketingGrowthModule } from '../social/growth/marketing-growth.module.js';
import { SocialModule } from '../social/social.module.js';
import { VideosModule } from '../videos/videos.module.js';
import { VideoStudioCaptionsModule } from './captions/video-studio-captions.module.js';
import { WhatsappStatusModule } from '../whatsapp-status/whatsapp-status.module.js';
import { STUDIO_VIDEO_PROVIDERS } from './providers/index.js';
import { StudioBrollService } from './studio-broll.service.js';
import { StudioCleanupService } from './studio-cleanup.service.js';
import { StudioHandoffService } from './studio-handoff.service.js';
import { STUDIO_RENDER_ENGINE } from './studio-render-engine.port.js';
import { StudioVsRenderEngine } from './studio-render-engine.vs.js';
import { StudioFallbackRenderEngine } from './studio-render-fallback.js';
import { StudioRenderService } from './studio-render.service.js';
import { StudioCaptionScriptService } from './studio-caption-script.service.js';
import { StudioScriptService } from './studio-script.service.js';
import { StudioBrainstormController } from './studio-brainstorm.controller.js';
import { StudioBrainstormService } from './studio-brainstorm.service.js';
import { StudioBriefPlansController } from './studio-brief-plans.controller.js';
import { StudioBriefPlansService } from './studio-brief-plans.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { StudioShowcaseService } from './studio-showcase.service.js';
import { StudioTranscribeService } from './studio-transcribe.service.js';
import { StudioUploadController } from './studio-upload.controller.js';
import { StudioAssetUploadController } from './studio-asset-upload.controller.js';
import { StudioUploadService } from './studio-upload.service.js';
import { StudioNarrationService } from './studio-narrate.service.js';
import { StudioVoicesService } from './studio-voices.service.js';
import { StudioAvatarsService } from './studio-avatars.service.js';
import { VideoStudioTtsModule } from './tts/tts.module.js';
import { STUDIO_QUEUE } from './studio.types.js';
import { VideoStudioController } from './video-studio.controller.js';
import {
  StudioPipelineService,
  VideoStudioProcessor,
} from './video-studio.processor.js';
import { VideoStudioService } from './video-studio.service.js';
import { StudioFlowService } from './flow/studio-flow.service.js';
import { StudioFlowWebService } from './flow/studio-flow-web.service.js';
import { StudioFlowController } from './flow/studio-flow.controller.js';
import { StudioFlowDeviceController } from './flow/studio-flow-device.controller.js';
import { STUDIO_FLOW_DEVICE } from './flow/studio-flow-device.port.js';
import { DeviceFlowAdapter } from '../ai-employees/device/device-flow.adapter.js';
import { StudioGuidanceService } from './studio-guidance.service.js';
import { StudioSkillsService } from './skills/studio-skills.service.js';
import { StudioReferencesService } from './references/studio-references.service.js';
import { StudioAssetsService } from './assets/studio-assets.service.js';
import { StudioLibraryController } from './studio-library.controller.js';
import { StudioReviewController } from './review/studio-review.controller.js';
import { StudioReviewService } from './review/studio-review.service.js';
import { StudioReviewStore } from './review/studio-review.store.js';
import { StudioTranslateController } from './translate/studio-translate.controller.js';
import { StudioTranslationService } from './translate/studio-translation.service.js';
import { HeygenTranslationProvider } from './translate/heygen-translation.provider.js';
import { ElevenLabsDubbingProvider } from './translate/elevenlabs-dubbing.provider.js';
import { VideoStudioAvatarModule } from './avatar/avatar.module.js';
import { StudioAvatarClipService } from './avatar/studio-avatar-clip.service.js';
import { StudioImpersonationService } from './studio-impersonation.service.js';
import { StudioConsentsService } from './studio-consents.service.js';
import { StudioDictionaryService } from './studio-dictionary.service.js';
import { StudioWhatsappService } from './studio-whatsapp.service.js';
import { StudioDictionaryAdminController } from './studio-dictionary-admin.controller.js';
import { StudioAvatarClipController } from './avatar/studio-avatar-clip.controller.js';
import { StudioBackgroundService } from './background/studio-background.service.js';
import { StudioBackgroundController } from './background/studio-background.controller.js';
import { StudioAutoEditService } from './auto-edit/studio-auto-edit.service.js';
import { StudioAutoEditController } from './auto-edit/studio-auto-edit.controller.js';
// Quality tiers (Smart Mix / Low price / Good / Best) and their engine routing (tiers/).
import { StudioTiersService } from './tiers/studio-tiers.service.js';
import { TierVideoProvider } from './tiers/tier-video.provider.js';
import { TierTtsProvider } from './tiers/tier-tts.provider.js';
import { AdminStudioTiersController, StudioTiersController } from './tiers/studio-tiers.controller.js';
import { StudioEditQualityService } from './quality/studio-edit-quality.service.js';
import { AdminStudioEditQualityController } from './quality/studio-edit-quality.controller.js';
import { StudioCreditsService } from './credits/studio-credits.service.js';
import { StudioEventsService } from './credits/studio-events.service.js';
import { StudioRateLimitGuard } from './credits/studio-rate-limit.guard.js';
import { StudioAnalyticsAdminController, StudioCreditsController } from './credits/studio-credits.controller.js';

const providers: any[] = [
  VideoStudioService,
  // Platform-wide AI clip library (Super Admin → Media library): Studio saves and reuses clips.
  PlatformMediaLibraryService,
  // Credits of confirmed runs (refunds, idempotency, estimate vs actual), analytics, rate limits.
  StudioCreditsService,
  StudioEventsService,
  StudioRateLimitGuard,
  // New background behind the speaker (background/).
  StudioBackgroundService,
  // "Auto edit with a skill": one video, one skill, one yes (auto-edit/).
  StudioAutoEditService,
  // The steps behind the queue jobs: always here, so local tests can run them without a worker.
  StudioPipelineService,
  StudioScriptService,
  StudioBrainstormService,
  StudioUploadService,
  StudioCleanupService,
  // Morning brief plans + their 10-minute runner (off with DISABLE_BACKGROUND_WORKERS / tests).
  StudioBriefPlansService,
  StudioTranscribeService,
  StudioBrollService,
  StudioShowcaseService,
  StudioRenderService,
  // Caption writing (Hinglish in Roman letters / Hindi in Devanagari) at render time.
  StudioCaptionScriptService,
  // The vs-render ffmpeg engine (render/). STUDIO_RENDER_ENGINE=fallback switches to the small
  // fallback engine (studio-render-fallback.ts) if the real one ever misbehaves on a box.
  {
    provide: STUDIO_RENDER_ENGINE,
    useClass:
      process.env.STUDIO_RENDER_ENGINE === 'fallback'
        ? StudioFallbackRenderEngine
        : StudioVsRenderEngine,
  },
  StudioHandoffService,
  // Faceless: member voices (clones) and the narration step.
  StudioVoicesService,
  StudioNarrationService,
  // Avatar mode: members' saved avatars (stock, photo, VRM).
  StudioAvatarsService,
  // Provider classes + StudioVideoProviderRegistry.
  ...STUDIO_VIDEO_PROVIDERS,
  // Quality tiers: the 'tier' provider routes each clip to the tier's engines (FR-22).
  StudioTiersService,
  StudioEditQualityService,
  TierVideoProvider,
  // Voice tiers (basic / natural / premium / own): the 'tier' TTS provider.
  TierTtsProvider,
  // Google Flow in the member's own Chrome (provider `flow`, module videoStudioFlow).
  StudioFlowService,
  StudioFlowWebService,
  { provide: STUDIO_FLOW_DEVICE, useClass: DeviceFlowAdapter },
  // Skills, reference videos / photos and the guidance they give every AI step.
  StudioGuidanceService,
  StudioSkillsService,
  StudioReferencesService,
  // The person's own pictures / clips in scenes (assets/).
  StudioAssetsService,
  // Review loop: comments, apply comments, versions, QA (review/).
  StudioReviewStore,
  StudioReviewService,
  // "Edit my video" + "Translate" (translate/): HeyGen (Connected Apps), ElevenLabs dubbing, mock.
  StudioTranslationService,
  HeygenTranslationProvider,
  ElevenLabsDubbingProvider,
  // Avatar videos: the presenter clip made on the server (HeyGen or the free Studio presenter).
  StudioAvatarClipService,
  // Trust (PRD v2.1): look-alike block (FR-30), consent records (FR-29), brand words (FR-32).
  StudioImpersonationService,
  StudioConsentsService,
  StudioDictionaryService,
  // "Send on WhatsApp / Status" (FR-33): the 9:16 copy of at most 16 MB + the share log.
  StudioWhatsappService,
];
// The queue worker renders video and may start paid AI clips; local runs never start it.
// Off on the main server when a separate video worker runs them (common/video-worker.ts).
if (runsVideoWorkers()) providers.push(VideoStudioProcessor);

/**
 * AI + Human Video Studio (docs/video-studio/plan.md). OFF for every org until a Super Admin
 * turns the `videoStudio` module on; every route, job and MCP tool checks that flag.
 */
@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    forwardRef(() => AiModule),
    VideosModule,
    VideoStudioCaptionsModule,
    forwardRef(() => SocialModule),
    MarketingGrowthModule,
    forwardRef(() => WhatsappStatusModule),
    ProductsModule,
    ConnectedAppsModule,
    VideoStudioTtsModule,
    NotificationsModule,
    VideoStudioAvatarModule,
    BullModule.registerQueue({ name: STUDIO_QUEUE }),
  ],
  // The upload controller's routes (video-studio/uploads/…) never meet the other's.
  controllers: [
    VideoStudioController,
    StudioUploadController,
    // Raw PUT of an own picture / clip through a signed MCP upload link (no JWT).
    StudioAssetUploadController,
    StudioBrainstormController,
    StudioBriefPlansController,
    StudioFlowController,
    // Signed /api/device/flow/* routes for the Leadhood Capture extension (DeviceAuthGuard).
    StudioFlowDeviceController,
    StudioLibraryController,
    StudioReviewController,
    StudioTranslateController,
    StudioAvatarClipController,
    StudioBackgroundController,
    StudioAutoEditController,
    StudioTiersController,
    AdminStudioTiersController,
    AdminStudioEditQualityController,
    StudioCreditsController,
    StudioAnalyticsAdminController,
    // Super Admin: brand words for every org (FR-32).
    StudioDictionaryAdminController,
    // Super Admin: the platform media library.
    PlatformMediaLibraryController,
  ],
  providers,
  exports: [
    VideoStudioService,
    // The MCP media library tools call it.
    PlatformMediaLibraryService,
    // whatsapp_share and other studio events (trust worker), the Super Admin analytics.
    StudioEventsService,
    StudioCreditsService,
    StudioRateLimitGuard,
    // The MCP studio_*_background tools call it.
    StudioBackgroundService,
    // The MCP studio_auto_edit tool calls it.
    StudioAutoEditService,
    StudioPipelineService,
    StudioVoicesService,
    // The MCP studio_*_avatar tools call it.
    StudioAvatarsService,
    // The MCP studio_brainstorm tool calls it.
    StudioBrainstormService,
    // The MCP brief plan tools call it.
    StudioBriefPlansService,
    // The MCP studio_flow_* tools call it.
    StudioFlowWebService,
    StudioFlowService,
    // The MCP skill / reference / brief tools call them.
    StudioSkillsService,
    StudioReferencesService,
    StudioGuidanceService,
    // The MCP studio review tools call it (comments, apply comments, versions, QA).
    StudioReviewService,
    // The MCP studio_import_video / studio_translate_* tools call it.
    StudioTranslationService,
    // The MCP studio_make_avatar_clip / studio_list_presenters tools call it.
    StudioAvatarClipService,
    // The MCP studio tier tools call them.
    StudioTiersService,
    StudioEditQualityService,
    TierVideoProvider,
    // The MCP consent / brand words tools call them; heygen-videos checks consent with it.
    StudioImpersonationService,
    StudioConsentsService,
    StudioDictionaryService,
  ],
})
export class VideoStudioModule {}
