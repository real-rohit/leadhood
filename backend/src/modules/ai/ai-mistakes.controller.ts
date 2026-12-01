import { Body, Controller, Get, Param, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { AiMistakesService } from './services/ai-mistakes.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';

/** AI mistake log (self-improving rules, Phase A). Same permission as the AI rules screen. */
@Controller('ai/mistakes')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class AiMistakesController {
  constructor(private readonly mistakes: AiMistakesService) {}

  @Get()
  list(
    @Request() req: any,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('source') source?: string,
    @Query('clusterKey') clusterKey?: string,
    @Query('sinceDays') sinceDays?: string,
    @Query('limit') limit?: string,
  ) {
    return this.mistakes.list(req.organizationId, {
      status,
      kind,
      source,
      clusterKey,
      sinceDays: sinceDays ? Number(sinceDays) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('clusters')
  clusters(
    @Request() req: any,
    @Query('days') days?: string,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('source') source?: string,
  ) {
    return this.mistakes.clusters(req.organizationId, {
      days: days ? Number(days) : undefined,
      status,
      kind,
      source,
    });
  }

  @Post()
  log(
    @Request() req: any,
    @Body()
    body: {
      description: string;
      conversationId?: string;
      messageId?: string;
      kind?: string;
      clusterKey?: string;
      evidence?: string;
    },
  ) {
    return this.mistakes.log(req.organizationId, { ...body, source: 'manual' });
  }

  @Patch(':id')
  update(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      kind?: string;
      clusterKey?: string;
      status?: string;
      description?: string;
      /** AI Tune-up label: confirmed | false_positive | unsure. */
      reviewVerdict?: string;
    },
  ) {
    return this.mistakes.update(req.organizationId, id, { ...body, reviewedBy: req.user?.id ?? null });
  }
}
