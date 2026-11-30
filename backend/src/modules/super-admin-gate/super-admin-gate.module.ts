import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import {
  AdminSuperAdminGateController,
  SuperAdminGateController,
} from './super-admin-gate.controller.js';
import { SuperAdminGateService } from './super-admin-gate.service.js';

/** Plan 9.3: PIN / WhatsApp OTP gate to the Super Admin console from the Leadhood org. */
@Module({
  imports: [DatabaseModule, AuthModule, BullModule.registerQueue({ name: 'outbound-messages' })],
  controllers: [SuperAdminGateController, AdminSuperAdminGateController],
  providers: [SuperAdminGateService],
  exports: [SuperAdminGateService],
})
export class SuperAdminGateModule {}
