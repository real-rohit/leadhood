import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AdminController } from './admin.controller.js';
import {
  MobileAppController,
  MobileAppShareController,
  MobileAppUploadController,
} from './mobile-app.controller.js';
import { MobileAppReleaseModule } from './mobile-app-release.module.js';
import { AdminService } from './admin.service.js';
import { MemberMergeService } from './member-merge.service.js';
import { AdminConsoleService } from './admin-console.service.js';
import { OrgModulesService } from './org-modules.service.js';
import { AiModule } from '../ai/ai.module.js';
import { LeadRuntimeModule } from '../ai/services/lead-runtime/lead-runtime.module.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    AiModule,
    LeadRuntimeModule,
    MobileAppReleaseModule,
  ],
  controllers: [
    AdminController,
    MobileAppController,
    MobileAppShareController,
    MobileAppUploadController,
  ],
  providers: [AdminService, MemberMergeService, AdminConsoleService, OrgModulesService],
})
export class AdminModule {}
