import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { DesktopPrefsController } from './desktop-prefs.controller.js';
import { DesktopPrefsService } from './desktop-prefs.service.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [DesktopPrefsController],
  providers: [DesktopPrefsService],
  exports: [DesktopPrefsService],
})
export class DesktopPrefsModule {}
