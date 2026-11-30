import { Module } from '@nestjs/common';
import { VideosModule } from '../../videos/videos.module.js';
import { CaptionsOverlayService } from './captions-overlay.service.js';

/**
 * Caption + motion layer for the Video Studio render engine (CaptionsOverlayService). No routes,
 * no workers. The HyperFrames renderer comes from VideosModule, so a box has one instance.
 */
@Module({
  imports: [VideosModule],
  providers: [CaptionsOverlayService],
  exports: [CaptionsOverlayService],
})
export class VideoStudioCaptionsModule {}
