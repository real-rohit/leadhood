import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service.js';
import { PlatformSettingsService } from './platform-settings.service.js';
import {
  OrganizationsRepository,
  UsersRepository,
  ConversationsRepository,
  MessagesRepository,
  LeadsRepository,
  TasksRepository,
  NotificationsRepository,
} from './repositories/index.js';

const repositories = [
  OrganizationsRepository,
  UsersRepository,
  ConversationsRepository,
  MessagesRepository,
  LeadsRepository,
  TasksRepository,
  NotificationsRepository,
];

@Global()
@Module({
  providers: [DatabaseService, PlatformSettingsService, ...repositories],
  exports: [DatabaseService, PlatformSettingsService, ...repositories],
})
export class DatabaseModule {}
