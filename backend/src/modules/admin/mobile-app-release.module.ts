import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { MobileAppReleaseService } from './mobile-app-release.service.js';
import { MobileAppUpdatePushService } from './mobile-app-update-push.service.js';

/** Shared by the Super Admin page and MCP (StorageModule is global). */
@Module({
  imports: [DatabaseModule],
  providers: [MobileAppReleaseService, MobileAppUpdatePushService],
  exports: [MobileAppReleaseService],
})
export class MobileAppReleaseModule {}
