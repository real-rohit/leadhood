import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { NotificationsModule } from '../../notifications/notifications.module.js';
import { OperationsModule } from '../../operations/operations.module.js';
import { SalesModule } from '../sales.module.js';
import { SalesValueAskService } from './sales-value-ask.service.js';
import { SalesValueController } from './sales-value.controller.js';
import { SalesValueDigestService } from './sales-value-digest.service.js';
import { SalesValueService } from './sales-value.service.js';

/**
 * Sale values (package S3): estimates, the group bot's one question, confirm list and reminder,
 * currency settings, the sale-form helper. Builds on SalesModule; nothing imports this module back
 * (the group bot reaches it through shared/group-bot/group-bot-hooks.ts, MCP through ModuleRef).
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    SalesModule,
    OperationsModule,
    NotificationsModule,
  ],
  controllers: [SalesValueController],
  providers: [SalesValueService, SalesValueAskService, SalesValueDigestService],
  exports: [SalesValueService, SalesValueDigestService],
})
export class SalesValueModule {}
