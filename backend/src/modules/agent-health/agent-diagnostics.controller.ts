import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { OrgAuthenticatedRequest } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { AgentDiagnosticsService } from './agent-diagnostics.service.js';

export class CreateMobileDiagnosticDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  kind!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  appBuild?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceLabel?: string;

  @IsObject()
  payload!: Record<string, unknown>;
}

@Controller('agent-health/diagnostics')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AgentDiagnosticsController {
  constructor(private readonly diagnostics: AgentDiagnosticsService) {}

  /** Any signed-in member writes their own phone's report. */
  @Post()
  @HttpCode(HttpStatus.OK)
  create(
    @Req() req: OrgAuthenticatedRequest,
    @Body() body: CreateMobileDiagnosticDto,
  ) {
    return this.diagnostics.save({
      organizationId: req.organizationId,
      userId: req.user!.id,
      kind: body.kind,
      appBuild: body.appBuild,
      deviceLabel: body.deviceLabel,
      payload: body.payload,
    });
  }

  @Get()
  @RequireRole('owner', 'admin', 'manager')
  list(
    @Req() req: OrgAuthenticatedRequest,
    @Query('agentId') agentId?: string,
    @Query('kind') kind?: string,
    @Query('limit') limit?: string,
  ) {
    return this.diagnostics.list(
      req.organizationId,
      {
        userId: req.user!.id,
        role: req.membership?.role || req.user?.role || 'manager',
      },
      { agentId, kind, limit: limit ? Number(limit) : undefined },
    );
  }
}
