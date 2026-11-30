import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { ScreenViewsController } from './screen-views.controller.js';
import { ScreenViewsService } from './screen-views.service.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [ScreenViewsController],
  providers: [ScreenViewsService],
  exports: [ScreenViewsService],
})
export class ScreenViewsModule {}
