import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { FcmPushService } from './fcm-push.service.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';

@Module({
  imports: [DatabaseModule, RealtimeModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, FcmPushService],
  exports: [NotificationsService, FcmPushService],
})
export class NotificationsModule {}
