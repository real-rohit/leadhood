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
import { Type } from 'class-transformer';
import {
  IsInt,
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
import { SimService, type SimActor } from './sim.service.js';

export class StartSimDto {
  @IsString() @MaxLength(40) persona!: string;
  @IsOptional() @IsString() @MaxLength(60) replyPath?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) maxTurns?: number;
}

function actorFromRequest(req: any): SimActor {
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.user?.role || req?.membership?.role || ''),
    via: 'web',
  };
}

/** Simulated customers (P12) under /ai/evals/sim. Reading = MANAGE_WORKFLOWS; starting = owner / admin. */
@Controller('ai/evals/sim')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class SimController {
  constructor(private readonly sim: SimService) {}

  @Get('personas')
  personas() {
    return this.sim.personas();
  }

  @Get('estimate')
  estimate(
    @Query('persona') persona: string,
    @Query('replyPath') replyPath?: string,
  ) {
    return this.sim.estimate(persona, replyPath || 'brain_v3');
  }

  @Post('runs')
  start(@Request() req: any, @Body() dto: StartSimDto) {
    return this.sim.start(req.organizationId, actorFromRequest(req), dto);
  }

  @Get('runs')
  list(
    @Request() req: any,
    @Query('persona') persona?: string,
    @Query('limit') limit?: string,
  ) {
    return this.sim.list(req.organizationId, {
      persona,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('runs/:id')
  get(@Request() req: any, @Param('id') id: string) {
    return this.sim.get(req.organizationId, id);
  }
}
