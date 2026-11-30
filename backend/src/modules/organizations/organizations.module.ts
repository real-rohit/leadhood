import { OrgPhoneNumbersService } from './org-phone-numbers.service.js';
import { PlanLimitsModule } from '../billing/plan-limits.module.js';
import { Module } from '@nestjs/common';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationsService } from './organizations.service.js';
import { TaskLoadService } from './task-load.service.js';
import { EscalationRoutingService } from './escalation-routing.service.js';
import { MemberConfigController } from './member-config.controller.js';
import { MemberConfigService } from './member-config.service.js';

import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';

@Module({
  imports: [DatabaseModule, AuthModule, PlanLimitsModule],
  controllers: [OrganizationsController, MemberConfigController],
  providers: [OrganizationsService, EscalationRoutingService, OrgPhoneNumbersService, MemberConfigService, TaskLoadService],
  exports: [OrganizationsService, EscalationRoutingService, OrgPhoneNumbersService, MemberConfigService, TaskLoadService],
})
export class OrganizationsModule {}
