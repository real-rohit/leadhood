import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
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
import { stripUnsetDtoFields } from '../../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import { BriefingTunerService } from './briefing-tuner.service.js';
import { ReflectorService } from './reflector.service.js';
import type { ReflectorActor } from './reflector-settings.service.js';

export class SegmentDto {
  @IsOptional() @IsString() @MaxLength(120) customerType?: string;
  @IsOptional() @IsString() @MaxLength(120) productFamily?: string;
  @IsOptional() @IsString() @MaxLength(120) sourceGroup?: string;
}

export class RunReflectorDto {
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @IsObject() segment?: SegmentDto;
}

export class BriefingRunDto {
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class StartRegressionDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3) repeats?: number;
}

export class ReflectorSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) dayOfWeek?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(23) hour?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(500)
  minSample?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(3)
  @Max(200)
  minPerOutcome?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(14)
  @Max(365)
  lookbackDays?: number;
  @IsOptional() @IsBoolean() autoRegression?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  regressionScenarioLimit?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  regressionRepeats?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  regressionBudgetUsd?: number;
  @IsOptional() @IsIn(['added', 'strict']) hardLimitMode?: 'added' | 'strict';
  @IsOptional() @IsBoolean() briefingRunEnabled?: boolean;
}

export function reflectorActorFromReq(req: any): ReflectorActor {
  const v = dashboardViewerFromReq(req);
  return {
    organizationId: v.organizationId,
    userId: v.userId ?? null,
    role: v.role,
    kind: v.role === 'owner' ? 'owner' : 'staff',
    via: 'web',
  };
}

const list = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Reflector and lesson tests (chat brain v3, P12) under /learning/reflector. Reading needs
 * MANAGE_WORKFLOWS (as AI test results); running for real, paid tests and settings are owner / admin
 * (checked in the services, shared with MCP). Pages are P10's; these are the API fields they read.
 */
@Controller('learning/reflector')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class ReflectorController {
  constructor(
    private readonly reflector: ReflectorService,
    private readonly tuner: BriefingTunerService,
  ) {}

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.reflector.settings.get(
      reflectorActorFromReq(req).organizationId,
    );
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: ReflectorSettingsDto) {
    return this.reflector.settings.update(
      reflectorActorFromReq(req),
      stripUnsetDtoFields(dto),
    );
  }

  @Post('runs')
  run(@Req() req: any, @Body() dto: RunReflectorDto) {
    return this.reflector.run(reflectorActorFromReq(req), {
      dryRun: dto.dryRun !== false,
      segment: dto.segment ?? null,
    });
  }

  @Get('runs')
  listRuns(
    @Req() req: any,
    @Query('kind') kind?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reflector.listRuns(reflectorActorFromReq(req).organizationId, {
      kind: kind === 'briefing' ? 'briefing' : 'reflector',
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('runs/:id')
  getRun(@Req() req: any, @Param('id') id: string) {
    return this.reflector.getRun(reflectorActorFromReq(req).organizationId, id);
  }

  @Get('lessons')
  lessons(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
  ) {
    return this.reflector.listLessons(
      reflectorActorFromReq(req).organizationId,
      {
        status: list(status),
        kind: kind || undefined,
      },
    );
  }

  @Get('lessons/:id')
  lesson(@Req() req: any, @Param('id') id: string) {
    return this.reflector.getLesson(
      reflectorActorFromReq(req).organizationId,
      id,
    );
  }

  @Post('lessons/:id/regression')
  regression(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: StartRegressionDto,
  ) {
    return this.reflector.startRegression(reflectorActorFromReq(req), id, {
      limit: dto.limit,
      repeats: dto.repeats,
    });
  }

  /** For the approval queue (P10): lesson tests keyed by candidate id. `?candidateIds=a,b,c`. */
  @Get('lesson-tests')
  lessonTests(@Req() req: any, @Query('candidateIds') ids?: string) {
    return this.reflector.lessonTestsForCandidates(
      reflectorActorFromReq(req).organizationId,
      list(ids),
    );
  }

  @Post('briefing-runs')
  briefingRun(@Req() req: any, @Body() dto: BriefingRunDto) {
    return this.tuner.run(reflectorActorFromReq(req), {
      dryRun: dto?.dryRun !== false,
    });
  }
}
