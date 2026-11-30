import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { StudioDictionaryService } from './studio-dictionary.service.js';

/** Super Admin: the Video Studio brand / pronunciation words every org gets (FR-32). */
@Controller('admin/video-studio/dictionary')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class StudioDictionaryAdminController {
  constructor(private readonly dictionary: StudioDictionaryService) {}

  @Get()
  async get() {
    return { entries: await this.dictionary.platformEntries() };
  }

  /** { entries: [{ word, say?, heard?: [] }] } replaces the whole list. */
  @Put()
  save(@CurrentUser('id') userId: string, @Body() body: { entries?: unknown }) {
    return this.dictionary.savePlatform(userId ?? null, body?.entries ?? []);
  }
}
