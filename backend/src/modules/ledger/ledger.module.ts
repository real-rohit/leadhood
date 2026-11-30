import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { LedgerArchiveService } from './ledger-archive.service.js';
import { LedgerController } from './ledger.controller.js';
import { LedgerListeners } from './ledger.listeners.js';
import { LedgerSettingsService } from './ledger-settings.service.js';
import { LedgerService } from './ledger.service.js';

/**
 * Experience ledger (chat brain v3 P1). Global so any service can take `LedgerService` as an
 * @Optional() dependency without an import cycle; it imports nothing from the AI / inbox graph
 * (listeners hear in-process events, the AI mistake helpers use the plain outbox functions).
 */
@Global()
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [LedgerController],
  providers: [
    LedgerService,
    LedgerSettingsService,
    LedgerArchiveService,
    LedgerListeners,
  ],
  exports: [LedgerService, LedgerSettingsService, LedgerArchiveService],
})
export class LedgerModule {}
