import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AiModule } from '../ai/ai.module.js';
import { CustomDashboardsModule } from '../custom-dashboards/custom-dashboards.module.js';
import { CustomWidgetsAdminController, CustomWidgetsController } from './custom-widgets.controller.js';
import { CustomWidgetsService } from './custom-widgets.service.js';
import { CustomWidgetsBackfillService } from './custom-widgets-backfill.service.js';

/** Widget Studio: custom widgets made with AI (data bridge: mcp/mcp-widget-bridge.controller.ts). */
@Module({
  imports: [DatabaseModule, AuthModule, CustomDashboardsModule, forwardRef(() => AiModule)],
  controllers: [CustomWidgetsController, CustomWidgetsAdminController],
  providers: [CustomWidgetsService, CustomWidgetsBackfillService],
  exports: [CustomWidgetsService, CustomWidgetsBackfillService],
})
export class CustomWidgetsModule {}
