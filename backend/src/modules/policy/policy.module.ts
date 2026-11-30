import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { PolicyController } from './policy.controller.js';
import { PolicyGateService } from './policy-gate.service.js';
import { PolicyService } from './policy.service.js';

/**
 * Policy store, enforcing gate and negotiation engine (chat brain v3 P3). Global so brain v3 (P4) can take
 * `PolicyGateService` @Optional() without an import cycle. Imports nothing from the AI / inbox graph; the
 * ledger comes from the global LedgerModule.
 */
@Global()
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [PolicyController],
  providers: [PolicyService, PolicyGateService],
  exports: [PolicyService, PolicyGateService],
})
export class PolicyModule {}
