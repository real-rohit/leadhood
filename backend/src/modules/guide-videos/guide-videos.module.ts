import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import {
  GuideVideosAdminController,
  GuideVideosController,
  GuideVideosPublicController,
  GuideVideosUploadController,
} from './guide-videos.controller.js';
import { GuideVideosService } from './guide-videos.service.js';

/** "How it works" tutorial videos per feature, platform (web / app) and language. */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [GuideVideosPublicController, GuideVideosController, GuideVideosAdminController, GuideVideosUploadController],
  providers: [GuideVideosService],
  exports: [GuideVideosService],
})
export class GuideVideosModule {}
