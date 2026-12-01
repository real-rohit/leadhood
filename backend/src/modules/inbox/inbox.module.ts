import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { InboxController } from './inbox.controller.js';
import { InboxService } from './inbox.service.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { LeadRuntimeModule } from '../ai/services/lead-runtime/lead-runtime.module.js';
import { ActionCardTokenService } from './services/action-card-token.service.js';
import { ActionCardService } from './services/action-card.service.js';
import { PublicActionCardController } from './public-action-card.controller.js';
import {
  ESCALATION_REMINDER_QUEUE,
  EscalationReminderService,
} from './services/escalation-reminder.service.js';
import { EscalationReminderProcessor } from './workers/escalation-reminder.processor.js';
import { AgentNotifyActivityService } from './services/agent-notify-activity.service.js';
import {
  AI_AUTO_RESUME_QUEUE,
  AiAutoResumeService,
} from './services/ai-auto-resume.service.js';
import { AiAutoResumeProcessor } from './workers/ai-auto-resume.processor.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { BullModule } from '@nestjs/bullmq';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { AiModule } from '../ai/ai.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { AgentReportsModule } from '../agent-reports/agent-reports.module.js';
import { NonCrmCallLinkListener } from './services/non-crm-call-link.listener.js';
import { GroupRecordingRescueService } from './services/group-recording-rescue.service.js';

const inboxProviders: Array<
  | typeof InboxService
  | typeof EscalationReminderService
  | typeof EscalationReminderProcessor
  | typeof AiAutoResumeService
  | typeof AiAutoResumeProcessor
> = [InboxService, EscalationReminderService, AiAutoResumeService];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  inboxProviders.push(EscalationReminderProcessor);
  inboxProviders.push(AiAutoResumeProcessor);
}

@Module({
  imports: [
    DatabaseModule,
    RealtimeModule,
    AuthModule,
    QueueModule,
    NotificationsModule,
    AgentReportsModule,
    forwardRef(() => LeadRuntimeModule),
    forwardRef(() => TasksModule),
    forwardRef(() => FollowupsModule),
    forwardRef(() => AiModule),
    forwardRef(() => LeadsModule),
    CustomersModule,
    OrganizationsModule,
    forwardRef(() => EvolutionModule),
    BullModule.registerQueue(
      { name: ESCALATION_REMINDER_QUEUE },
      { name: AI_AUTO_RESUME_QUEUE },
    ),
  ],
  controllers: [InboxController, PublicActionCardController],
  providers: [
    ...inboxProviders,
    ActionCardTokenService,
    ActionCardService,
    AgentNotifyActivityService,
    NonCrmCallLinkListener,
    GroupRecordingRescueService,
  ],
  exports: [
    InboxService,
    ActionCardTokenService,
    ActionCardService,
    AgentNotifyActivityService,
  ],
})
export class InboxModule {}
