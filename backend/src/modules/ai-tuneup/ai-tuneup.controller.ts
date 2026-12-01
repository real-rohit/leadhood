import { Body, Controller, Get, Param, Patch, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { TuneupCompleteDto, TuneupDecisionDto, TuneupSettingsDto, TuneupSkipDto } from './ai-tuneup.dto.js';
import { AiTuneupService } from './ai-tuneup.service.js';
import type { TuneupActor } from './ai-tuneup.types.js';

/** JWT user → actor. The role guard already resolved super admin "View tenant" to owner. */
export function actorFromRequest(req: any): TuneupActor {
  return { userId: req?.user?.id ?? null, role: String(req?.user?.role || req?.membership?.role || ''), via: 'web' };
}

/**
 * Weekly AI Tune-up. Reading needs MANAGE_WORKFLOWS (admins and managers); acting is owner/admin
 * only, enforced in the service (assertCanAct) so the MCP tools share the same rule.
 */
@Controller('ai/tuneup')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class AiTuneupController {
  constructor(private readonly tuneup: AiTuneupService) {}

  @Get()
  getCurrent(@Request() req: any, @Query('refresh') refresh?: string, @Query('week') week?: string) {
    return this.tuneup.getCurrent(req.organizationId, actorFromRequest(req), {
      refresh: refresh === '1' || refresh === 'true',
      week: week ? Number(week) : undefined,
    });
  }

  @Get('history')
  history(@Request() req: any, @Query('weeks') weeks?: string) {
    return this.tuneup.history(req.organizationId, weeks ? Number(weeks) : undefined);
  }

  @Get('prompt')
  prompt(@Request() req: any) {
    return this.tuneup.prompt(req.organizationId);
  }

  @Get('settings')
  getSettings(@Request() req: any) {
    return this.tuneup.getSettings(req.organizationId);
  }

  @Put('settings')
  updateSettings(@Request() req: any, @Body() body: TuneupSettingsDto) {
    return this.tuneup.updateSettings(req.organizationId, actorFromRequest(req), body);
  }

  @Post('tasks/:key/refresh')
  refreshTask(@Request() req: any, @Param('key') key: string) {
    return this.tuneup.refreshTask(req.organizationId, key, actorFromRequest(req));
  }

  @Patch('tasks/:key/decision')
  decide(@Request() req: any, @Param('key') key: string, @Body() body: TuneupDecisionDto) {
    return this.tuneup.decide(req.organizationId, key, body, actorFromRequest(req));
  }

  @Post('tasks/:key/complete')
  complete(@Request() req: any, @Param('key') key: string, @Body() body: TuneupCompleteDto) {
    return this.tuneup.complete(req.organizationId, key, body, actorFromRequest(req));
  }

  @Post('tasks/:key/skip')
  skip(@Request() req: any, @Param('key') key: string, @Body() body: TuneupSkipDto) {
    return this.tuneup.skip(req.organizationId, key, body.reason, actorFromRequest(req));
  }
}
