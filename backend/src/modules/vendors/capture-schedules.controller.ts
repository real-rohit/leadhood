import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { CaptureSchedulesService } from './capture-schedules.service.js';
import type { ScheduleInput } from './capture-schedule.util.js';

/**
 * Capture schedules (Web capture page → Schedules). MCP: list_capture_schedules, save_capture_schedule,
 * pause_capture_schedule, delete_capture_schedule, run_capture_schedule_now, list_capture_schedule_runs,
 * get_capture_schedule_settings, update_capture_schedule_settings.
 */
@Controller('capture/schedules')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class CaptureSchedulesController {
  constructor(private readonly schedules: CaptureSchedulesService) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.schedules.list(orgId);
  }

  @Get('runs')
  runs(
    @CurrentUser('organizationId') orgId: string,
    @Query('scheduleId') scheduleId?: string,
    @Query('limit') limit?: string,
    @Query('days') days?: string,
  ) {
    return this.schedules.runs(orgId, { scheduleId: scheduleId || undefined, limit: Number(limit) || undefined, days: Number(days) || undefined });
  }

  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.schedules.getSettings(orgId);
  }

  @Patch('settings')
  updateSettings(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Body() body: Record<string, unknown>) {
    return this.schedules.updateSettings(orgId, role, body ?? {});
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: ScheduleInput & { userId?: string },
  ) {
    const { id: _id, ...rest } = (body ?? {}) as ScheduleInput & { id?: unknown };
    return this.schedules.save(orgId, userId, role, rest, { fromWeb: true });
  }

  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() body: ScheduleInput & { userId?: string },
  ) {
    return this.schedules.save(orgId, userId, role, { ...(body ?? {}), id }, { fromWeb: true });
  }

  @Post(':id/pause')
  pause(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Param('id') id: string, @Body() body: { paused?: boolean }) {
    return this.schedules.setPaused(orgId, role, id, body?.paused !== false);
  }

  @Post(':id/run')
  runNow(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Param('id') id: string) {
    return this.schedules.runNow(orgId, role, id);
  }

  @Delete(':id')
  remove(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Param('id') id: string) {
    return this.schedules.remove(orgId, role, id);
  }
}
