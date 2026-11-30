import { Body, Controller, Delete, Get, Param, Patch, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { PlatformMediaLibraryService } from './platform-media-library.service.js';

/** Super Admin → Media library: the platform-wide store of AI clips Studio reuses. */
@Controller('admin/media-library')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class PlatformMediaLibraryController {
  constructor(private readonly library: PlatformMediaLibraryService) {}

  @Get()
  list(
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.library.list({ status, q, limit: Number(limit), offset: Number(offset) });
  }

  @Get('stats')
  stats() {
    return this.library.stats();
  }

  /** { saveEnabled?, reuseEnabled?, threshold? } */
  @Put('settings')
  saveSettings(@CurrentUser('id') userId: string, @Body() body: Record<string, unknown>) {
    return this.library.saveSettings(
      {
        ...(typeof body?.saveEnabled === 'boolean' ? { saveEnabled: body.saveEnabled } : {}),
        ...(typeof body?.reuseEnabled === 'boolean' ? { reuseEnabled: body.reuseEnabled } : {}),
        ...(body?.threshold !== undefined ? { threshold: Number(body.threshold) } : {}),
      },
      userId ?? null,
    );
  }

  /** { status: 'active' | 'hidden' } */
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: { status?: unknown }) {
    return this.library.setStatus(id, body?.status);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.library.remove(id);
  }
}
