import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { CustomDashboardsController } from './custom-dashboards.controller.js';
import { CustomDashboardsService } from './custom-dashboards.service.js';
import { DashboardDesksController } from './dashboard-desks.controller.js';
import { DashboardDesksService } from './dashboard-desks.service.js';
import { DashboardThemeMigrationService } from './dashboard-theme-migration.service.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [CustomDashboardsController, DashboardDesksController],
  providers: [
    CustomDashboardsService,
    DashboardDesksService,
    DashboardThemeMigrationService,
  ],
  exports: [CustomDashboardsService, DashboardDesksService],
})
export class CustomDashboardsModule {}
