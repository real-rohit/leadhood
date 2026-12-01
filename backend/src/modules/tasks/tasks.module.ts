import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AiModule } from '../ai/ai.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { EscalationTaskService } from './escalation-task.service.js';
import { EscalationTaskBackfillService } from './escalation-task-backfill.service.js';
import { TaskAgentBriefService } from './task-agent-brief.service.js';
import { PersonalTaskRemindersService } from './personal-task-reminders.service.js';
import { TasksController } from './tasks.controller.js';
import { TaskDueRemindersWorker } from './task-due-reminders.worker.js';
import { TasksViewAsService } from './tasks-view-as.service.js';

@Module({
  imports: [
    DatabaseModule,
    RealtimeModule,
    AuthModule,
    NotificationsModule,
    OrganizationsModule,
    forwardRef(() => AiModule),
  ],
  controllers: [TasksController],
  providers: [
    PersonalTaskRemindersService,
    EscalationTaskService,
    EscalationTaskBackfillService,
    TaskAgentBriefService,
    TaskDueRemindersWorker,
    TasksViewAsService,
  ],
  exports: [EscalationTaskService, PersonalTaskRemindersService, TaskAgentBriefService],
})
export class TasksModule {}
