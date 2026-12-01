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
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { DISCOVERY_FAMILIES } from './discovery-eval.types.js';
import {
  DiscoveryEvalService,
  type DiscoveryActor,
} from './discovery-eval.service.js';

/** Start (or estimate) a product search test run. Every field is optional; default: today's engine, every case, 2 USD. */
export class StartDiscoveryEvalDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  engine?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(DISCOVERY_FAMILIES.length)
  @IsIn([...DISCOVERY_FAMILIES], { each: true })
  families?: string[];

  @IsOptional()
  @IsIn(['text', 'photo', 'voice'])
  modality?: string;

  @IsOptional()
  @IsIn(['high', 'medium', 'low'])
  minConfidence?: 'high' | 'medium' | 'low';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(5)
  budgetUsd?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

function actorFromRequest(req: any): DiscoveryActor {
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.user?.role || req?.membership?.role || ''),
    via: 'web',
  };
}

/**
 * Product search tests (discovery test set, D6). Reading needs MANAGE_WORKFLOWS; starting and
 * stopping a run is owner / admin only (DiscoveryEvalService.assertCanRun, shared with MCP).
 */
@Controller('ai/evals/discovery')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class DiscoveryEvalController {
  constructor(private readonly evals: DiscoveryEvalService) {}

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
    @Query('family') family?: string,
    @Query('onlyFailed') onlyFailed?: string,
  ) {
    return this.evals.get(req.organizationId, id, {
      family: family || undefined,
      onlyFailed: onlyFailed === 'true',
    });
  }

  @Post('estimate')
  estimate(@Request() req: any, @Body() body: StartDiscoveryEvalDto) {
    return this.evals.estimate(req.organizationId, body);
  }

  @Post('runs')
  start(@Request() req: any, @Body() body: StartDiscoveryEvalDto) {
    return this.evals.start(req.organizationId, actorFromRequest(req), body);
  }

  @Post('runs/:id/cancel')
  cancel(@Request() req: any, @Param('id') id: string) {
    return this.evals.cancel(req.organizationId, actorFromRequest(req), id);
  }
}
