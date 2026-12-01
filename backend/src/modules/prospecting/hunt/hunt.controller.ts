import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { sseComment, sseEvent } from '../../assistant/assistant-stream.util.js';
import type { ProspectingActor } from '../prospecting.service.js';
import { ScrapingdogService } from '../scrapingdog.service.js';
import { HuntService } from './hunt.service.js';

class CreateHuntDto {
  @IsString() @MaxLength(300) query!: string;
  @IsString() @MaxLength(200) @IsOptional() name?: string;
  @IsString() @Matches(/^[a-zA-Z]{2}$/) @IsOptional() country?: string;
  @IsInt() @Min(5) @Max(60) @IsOptional() maxCompanies?: number;
  @IsInt() @Min(50) @Max(2000) @IsOptional() creditBudget?: number;
  @IsBoolean() @IsOptional() start?: boolean;
}

class DraftHuntDto {
  @IsString() @MaxLength(1000) @IsOptional() goal?: string;
  @IsString() @MaxLength(300) @IsOptional() website?: string;
}

class ReviewOpenersDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('4', { each: true }) ids!: string[];
  @IsIn(['approved', 'rejected', 'draft']) status!: string;
}

class MonitorDto {
  @IsInt() @Min(1) @Max(168) @IsOptional() everyHours?: number;
  @IsInt() @Min(1) @Max(100) @IsOptional() minScore?: number;
  @IsBoolean() @IsOptional() enabled?: boolean;
}

/**
 * Leadhood hunts: a plain-English hunt run by an agent on Scrapingdog's APIs, scored companies
 * with their signals, signal-cited openers waiting for approval, monitors and Scrapingdog usage.
 */
@Controller('marketing/prospecting')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class HuntController {
  constructor(
    private readonly hunts: HuntService,
    private readonly scrapingdog: ScrapingdogService,
  ) {}

  private actor(user: any): ProspectingActor {
    return { organizationId: user.organizationId, userId: user.id ?? user.userId ?? null, role: user.role };
  }

  @Post('hunts/draft')
  draft(@CurrentUser('organizationId') orgId: string, @Body() dto: DraftHuntDto) {
    return this.hunts.draft(orgId, dto);
  }

  @Get('hunts')
  list(@CurrentUser('organizationId') orgId: string) {
    return this.hunts.listWithSamples(orgId);
  }

  @Post('hunts')
  create(@CurrentUser() user: any, @Body() dto: CreateHuntDto) {
    return this.hunts.create(this.actor(user), { ...dto });
  }

  @Get('hunts/:id')
  async get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    const readOrg = await this.hunts.readOrgForList(orgId, id);
    const hunt = await this.hunts.get(readOrg, id);
    return readOrg === orgId ? hunt : { ...hunt, sample: true, monitor: null };
  }

  @Post('hunts/:id/start')
  start(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.hunts.start(orgId, id);
  }

  @Post('hunts/:id/pause')
  pause(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.hunts.pause(orgId, id);
  }

  @Delete('hunts/:id')
  remove(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.hunts.remove(orgId, id);
  }

  @Get('hunts/:id/events')
  async events(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Query('after') after?: string) {
    return this.hunts.events(await this.hunts.readOrgForList(orgId, id), id, Number(after) || 0);
  }

  /**
   * The step log as Server-Sent Events: `step` for each new event, `status` when the hunt's
   * status changes, then `end` once the run stops. Polls the log every second.
   */
  @Get('hunts/:id/stream')
  async stream(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('after') after: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    let seq = Number(after) || 0;
    orgId = await this.hunts.readOrgForList(orgId, id);
    const first = await this.hunts.events(orgId, id, seq);
    reply.hijack();
    const raw = reply.raw;
    const preset = reply.getHeaders() as Record<string, string | string[] | number>;
    raw.writeHead(200, {
      ...preset,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
    let open = true;
    raw.on('close', () => (open = false));
    const write = (chunk: string) => {
      if (open && !raw.writableEnded && !raw.destroyed) raw.write(chunk);
    };
    write(sseComment('open'));
    let status = '';
    let batch = first;
    const started = Date.now();
    while (open && Date.now() - started < 15 * 60_000) {
      for (const e of batch.events) {
        write(sseEvent('step', e));
        seq = Math.max(seq, e.seq);
      }
      if (batch.status !== status) {
        status = batch.status;
        write(sseEvent('status', { status }));
      }
      if (status !== 'building') break;
      await new Promise((r) => setTimeout(r, 1000));
      write(sseComment('ping'));
      batch = await this.hunts.events(orgId, id, seq);
    }
    write(sseEvent('end', { status }));
    if (!raw.writableEnded) raw.end();
  }

  @Get('hunts/:id/companies')
  async companies(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Query('minScore') minScore?: string) {
    const readOrg = await this.hunts.readOrgForList(orgId, id);
    return this.hunts.companies(readOrg, id, { minScore: minScore ? Number(minScore) : undefined });
  }

  @Get('companies/:cid/brief')
  async brief(@CurrentUser('organizationId') orgId: string, @Param('cid', ParseUUIDPipe) cid: string) {
    return this.hunts.brief(await this.hunts.readOrgForCompany(orgId, cid), cid);
  }

  @Post('hunts/:id/write-openers')
  writeOpeners(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.hunts.writeOpeners(orgId, id);
  }

  @Post('hunts/:id/openers/review')
  review(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewOpenersDto) {
    return this.hunts.reviewOpeners(this.actor(user), id, dto.ids, dto.status);
  }

  @Patch('hunts/:id/monitor')
  saveMonitor(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MonitorDto) {
    return this.hunts.saveMonitor(this.actor(user), id, { ...dto });
  }

  @Delete('hunts/:id/monitor')
  deleteMonitor(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.hunts.deleteMonitor(orgId, id);
  }

  @Post('hunts/:id/monitor/run')
  runMonitor(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.hunts.runMonitorNow(orgId, id);
  }

  /** Scrapingdog usage: calls and credits per endpoint, cost per lead, cache hits. */
  @Get('scrapingdog/usage')
  async usage(@CurrentUser('organizationId') orgId: string, @Query('days') days?: string, @Query('listId') listId?: string) {
    const list = listId && /^[0-9a-f-]{36}$/i.test(listId) ? listId : undefined;
    // A demo hunt's own usage is read from the demo org; the org-wide panel stays the caller's own.
    const readOrg = list ? await this.hunts.readOrgForList(orgId, list) : orgId;
    return this.scrapingdog.usage(readOrg, { days: days ? Number(days) : undefined, listId: list });
  }

  @Get('scrapingdog/calls')
  calls(@CurrentUser('organizationId') orgId: string, @Query('limit') limit?: string) {
    return this.scrapingdog.recentCalls(orgId, Number(limit) || 50);
  }
}
