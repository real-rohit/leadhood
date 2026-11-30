import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { StartEvalDto } from './ai-eval.dto.js';
import { AiEvalService, type EvalActor } from './ai-eval.service.js';

function actorFromRequest(req: any): EvalActor {
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.user?.role || req?.membership?.role || ''),
    via: 'web',
  };
}

/**
 * AI test results (golden-set evaluations). Reading needs MANAGE_WORKFLOWS; starting and stopping
 * a run is owner / admin only (AiEvalService.assertCanRun, shared with the MCP tools).
 */
@Controller('ai/evals')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class AiEvalController {
  constructor(private readonly evals: AiEvalService) {}

  @Get('overview')
  overview(@Request() req: any) {
    return this.evals.overview(actorFromRequest(req));
  }

  @Get('runs')
  list(@Request() req: any, @Query('limit') limit?: string) {
    return this.evals.list(
      req.organizationId,
      limit ? Number(limit) : undefined,
    );
  }

  @Get('runs/:id')
  get(
    @Request() req: any,
    @Param('id') id: string,
    @Query('pattern') pattern?: string,
  ) {
    return this.evals.get(req.organizationId, id, {
      pattern: pattern || undefined,
    });
  }

  @Post('estimate')
  estimate(@Request() req: any, @Body() body: StartEvalDto) {
    return this.evals.estimate(req.organizationId, body);
  }

  @Post('runs')
  start(@Request() req: any, @Body() body: StartEvalDto) {
    return this.evals.start(req.organizationId, actorFromRequest(req), body);
  }

  @Post('runs/:id/cancel')
  cancel(@Request() req: any, @Param('id') id: string) {
    return this.evals.cancel(req.organizationId, actorFromRequest(req), id);
  }
}
