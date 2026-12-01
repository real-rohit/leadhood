import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { EscalationsController } from './escalations.controller.js';
import { EscalationsService } from './escalations.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { HandoverContextService } from './handover-context/handover-context.service.js';
import { HandoverContextListener } from './handover-context/handover-context.listener.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    forwardRef(() => InboxModule),
    TasksModule,
    forwardRef(() => FollowupsModule),
    NotificationsModule,
  ],
  controllers: [EscalationsController],
  // HandoverContext*: chat brain v3 P14 (off unless settings.followupsV3 turns it on).
  providers: [EscalationsService, HandoverContextService, HandoverContextListener],
  exports: [EscalationsService, HandoverContextService],
})
export class EscalationsModule {}
