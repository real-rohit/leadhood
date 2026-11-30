import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { WorkTargetsModule } from '../work-targets/work-targets.module.js';
import { MorningEmController } from './morning-em.controller.js';
import { MorningEmGroupService } from './morning-em-group.service.js';
import { MorningEmService } from './morning-em.service.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    WorkTargetsModule,
    TasksModule,
    NotificationsModule,
  ],
  controllers: [MorningEmController],
  providers: [MorningEmService, MorningEmGroupService],
  exports: [MorningEmService, MorningEmGroupService],
})
export class MorningEmModule {}
