import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { PlatformTemplatesService, type PushTarget } from './platform-templates.service.js';
import { PlatformAccessLogService } from './platform-access-log.service.js';
import { PlatformPulseService } from './platform-pulse.service.js';
import type { TemplateMode } from './template-plan.util.js';

type PushBody = PushTarget & { mode?: TemplateMode; version?: number; force?: boolean };

const userIdOf = (req: any): string => String(req?.user?.id ?? '');

/** Super Admin → Platform Control (web). The same services as the platform MCP tools. */
@Controller('platform-control')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class PlatformControlController {
  constructor(
    private readonly templates: PlatformTemplatesService,
    private readonly accessLog: PlatformAccessLogService,
    private readonly pulseService: PlatformPulseService,
  ) {}

  @Get('pulse')
  pulse() {
    return this.pulseService.pulse();
  }

  @Get('areas')
  areas() {
    return { areas: this.templates.areas() };
  }

  @Get('templates')
  list(@Query('area') area?: string, @Query('archived') archived?: string) {
    return this.templates.list({ area: area || undefined, includeArchived: archived === '1' });
  }

  @Post('templates')
  save(@Req() req: any, @Body() body: Parameters<PlatformTemplatesService['save']>[1]) {
    return this.templates.save(userIdOf(req), body || ({} as never));
  }

  @Post('templates/capture')
  capture(@Req() req: any, @Body() body: { area: string; organizationId: string; targetId?: string }) {
    return this.templates.capture(userIdOf(req), body);
  }

  @Get('templates/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.templates.get(id);
  }

  @Post('templates/:id/versions')
  saveVersion(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { payload: unknown; note?: string; name?: string; description?: string },
  ) {
    return this.templates.save(userIdOf(req), { ...body, templateId: id });
  }

  @Post('templates/:id/preview')
  preview(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: PushBody) {
    return this.templates.preview(userIdOf(req), id, body || {});
  }

  @Post('templates/:id/push')
  push(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: PushBody) {
    return this.templates.push(userIdOf(req), id, body || {});
  }

  @Post('templates/:id/sync')
  sync(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: { dryRun?: boolean }) {
    return this.templates.syncLinked(userIdOf(req), id, { dryRun: body?.dryRun === true });
  }

  @Post('templates/:id/rollback/:version')
  rollback(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
    @Body() body: { dryRun?: boolean },
  ) {
    return this.templates.rollback(userIdOf(req), id, version, { dryRun: body?.dryRun === true });
  }

  @Post('templates/:id/archive')
  archive(@Param('id', ParseUUIDPipe) id: string, @Body() body: { archived?: boolean }) {
    return this.templates.archive(id, body?.archived !== false);
  }

  @Post('assignments/:id/detach')
  detach(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.detach(userIdOf(req), id);
  }

  @Post('assignments/:id/refresh')
  refresh(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.refreshOverrides(userIdOf(req), id);
  }

  @Get('organizations/:id/templates')
  orgTemplates(@Param('id', ParseUUIDPipe) id: string) {
    return this.templates.forOrg(id);
  }

  @Get('access-log')
  log(
    @Query('organizationId') organizationId?: string,
    @Query('channel') channel?: string,
    @Query('before') before?: string,
    @Query('days') days?: string,
  ) {
    return this.accessLog.list({
      organizationId: organizationId || undefined,
      channel,
      before,
      days: Number(days) || undefined,
    });
  }
}
