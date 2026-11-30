import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TeamController } from './team.controller.js';
import { TeamService } from './team.service.js';
import { AuthModule } from '../../shared/auth/auth.module.js';

import { DatabaseModule } from '../../core/database/database.module.js';
import { PlanLimitsModule } from '../billing/plan-limits.module.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    PlanLimitsModule,
    // Phone invites: the link goes out from the org's WhatsApp number.
    BullModule.registerQueue({ name: 'outbound-messages' }),
  ],
  controllers: [TeamController],
  providers: [TeamService],
  exports: [TeamService],
})
export class TeamModule {}
