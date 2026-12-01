import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import { sseComment, sseEvent } from '../../assistant/assistant-stream.util.js';
import { STUDIO_ASPECTS } from '../studio.types.js';
import { StudioAgentService, type StudioAgentViewer } from './studio-agent.service.js';
import { StudioRateLimit, StudioRateLimitGuard } from '../credits/studio-rate-limit.guard.js';

class StudioAgentSendDto {
  @IsString() @MaxLength(4000) @IsOptional() text?: string;
  @IsUUID() @IsOptional() confirmPlanId?: string;
  @IsUUID() @IsOptional() cancelPlanId?: string;
  @IsBoolean() @IsOptional() kickoff?: boolean;
  /** The element the person clicked: { type, id, label, value?, field? } (studio-agent-focus.util.ts). */
  @IsObject() @IsOptional() focus?: Record<string, unknown>;
}

class StudioAgentFormFillDto {
  @IsString() @MaxLength(40) @IsOptional() form?: string;
  @IsArray() @ArrayMaxSize(30) fields!: Record<string, unknown>[];
  @IsString() @MaxLength(4000) text!: string;
  @IsObject() @IsOptional() current?: Record<string, unknown>;
  @IsUUID() @IsOptional() projectId?: string;
}

class StudioAgentStartDto {
  @IsString() @MaxLength(2000) prompt!: string;
  @IsIn(STUDIO_ASPECTS as unknown as string[]) @IsOptional() aspect?: string;
  @IsString() @MaxLength(20) @IsOptional() preset?: string;
  @IsString() @MaxLength(10) @IsOptional() language?: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @IsOptional() productIds?: string[];
  @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) @IsOptional() skillIds?: string[];
  @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) @IsOptional() referenceIds?: string[];
  @IsNumber() @IsOptional() targetSeconds?: number;
  @IsString() @MaxLength(20) @IsOptional() tone?: string;
  /** "My script": the exact words to speak (the script is not rewritten). */
  @IsString() @MaxLength(8000) @IsOptional() userScript?: string;
}

/**
 * The studio agent's chat (contract: side-session note studio-agent.md). Same guards as the rest
 * of the studio (marketing permission); persona changes are owner / admin only.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard, StudioRateLimitGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioAgentController {
  constructor(private readonly agent: StudioAgentService) {}

  private viewer(req: any): StudioAgentViewer {
    const v = dashboardViewerFromReq(req);
    return { ...v, permissions: req.membership?.permissions ?? [] };
  }

  @Get('agent/persona')
  persona(@Req() req: any) {
    return this.agent.persona(this.viewer(req).organizationId);
  }

  @Put('agent/persona')
  updatePersona(@Req() req: any, @Body() body: Record<string, unknown>) {
    const v = this.viewer(req);
    return this.agent.updatePersona(v.organizationId, v.role, body ?? {});
  }

  /** "Fill this form from chat": values for the sent fields from what the person said. */
  @Post('agent/form-fill')
  @HttpCode(200)
  formFill(@Req() req: any, @Body() dto: StudioAgentFormFillDto) {
    return this.agent.formFill(this.viewer(req), dto);
  }

  /** Projects that have an agent chat (the others are old videos: offer Recreate). */
  @Get('agent/projects')
  projects(@Req() req: any) {
    return this.agent.threadProjectIds(this.viewer(req).organizationId);
  }

  @Post('agent/start')
  @HttpCode(200)
  start(@Req() req: any, @Body() dto: StudioAgentStartDto) {
    return this.agent.start(this.viewer(req), dto);
  }

  @Get('projects/:id/agent/thread')
  thread(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.agent.thread(this.viewer(req).organizationId, id, {
      limit: limit ? Number(limit) : undefined,
      before: before && /^[0-9a-f-]{36}$/i.test(before) ? before : undefined,
    });
  }

  @Post('projects/:id/agent/messages')
  @HttpCode(200)
  @StudioRateLimit('agent')
  send(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StudioAgentSendDto) {
    return this.agent.send(this.viewer(req), id, dto);
  }

  /**
   * Same turn as POST …/messages as Server-Sent Events: `turn`, `step`, `plan`, `refresh`, then
   * `message` or `error`; the stream then closes. Errors before the turn starts are plain HTTP.
   */
  @Post('projects/:id/agent/messages/stream')
  @StudioRateLimit('agent')
  async stream(
    @Req() req: any,
    @Res() reply: FastifyReply,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StudioAgentSendDto,
  ) {
    const viewer = this.viewer(req);
    await this.agent.assertCanSend(viewer.organizationId, id);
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
    const write = (chunk: string) => {
      if (!open || raw.writableEnded || raw.destroyed) return;
      try {
        raw.write(chunk);
      } catch {
        open = false;
      }
    };
    write(sseComment('open'));
    const heartbeat = setInterval(() => write(sseComment('ping')), 10_000);
    raw.on('close', () => {
      open = false;
      clearInterval(heartbeat);
    });
    try {
      const out = await this.agent.send(viewer, id, dto, (f) => write(sseEvent(f.event, f.data)));
      const message = out.messages[out.messages.length - 1];
      write(sseEvent('message', { message, pendingPlan: out.pendingPlan, canUndo: out.canUndo }));
    } catch (err: any) {
      const res = typeof err?.getResponse === 'function' ? err.getResponse() : null;
      const message =
        (res && typeof res === 'object' && typeof (res as any).message === 'string' && (res as any).message) ||
        String(err?.message || 'Something went wrong');
      write(sseEvent('error', { message: message.slice(0, 300), status: typeof err?.getStatus === 'function' ? err.getStatus() : 500 }));
    } finally {
      clearInterval(heartbeat);
      open = false;
      if (!raw.writableEnded) raw.end();
    }
  }

  @Post('projects/:id/agent/undo')
  @HttpCode(200)
  undo(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.agent.undo(this.viewer(req), id);
  }

  @Post('projects/:id/agent/recreate')
  @HttpCode(200)
  recreate(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.agent.recreate(this.viewer(req), id);
  }
}
