import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { DevAccessController } from './dev-access.controller.js';
import { DevAccessService } from './dev-access.service.js';
import { DevelopersAdminController } from './developers-admin.controller.js';
import { PasskeysController } from './passkeys.controller.js';
import { PasskeysService } from './passkeys.service.js';

/** Passkeys + developer access (setup script, prod SSH key sync, System Console → Developers, platform owner only). */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [PasskeysController, DevAccessController, DevelopersAdminController],
  providers: [PasskeysService, DevAccessService],
  exports: [PasskeysService, DevAccessService],
})
export class DevAccessModule {}
