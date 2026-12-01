import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { AuthModule } from '../../shared/auth/auth.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { CommandCenterService } from './command-center.service';
import { LeadsModule } from '../leads/leads.module';

@Module({
  imports: [DatabaseModule, AuthModule, LeadsModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, CommandCenterService],
  exports: [AnalyticsService, CommandCenterService],
})
export class AnalyticsModule {}
