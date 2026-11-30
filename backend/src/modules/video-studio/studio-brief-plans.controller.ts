import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { StudioBriefPlansService } from './studio-brief-plans.service.js';
import type { StudioActor } from './video-studio.service.js';

class RunBriefPlanDto {
  /** One recipient only (owner / admin, or yourself); omit = every recipient you may run it for. */
  @IsUUID() @IsOptional() userId?: string;
}

/**
 * Morning brief plans (docs/video-studio/scripts-wave.md §1, §3). The plan body is checked key by key
 * in studio-brief-plan.util.ts (validateBriefPlanInput), so it is taken as a plain object here.
 * A member manages plans whose only recipient is themself; owner / admin manage every plan.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioBriefPlansController {
  constructor(private readonly plans: StudioBriefPlansService) {}

  @Get('brief-plans')
  list(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.plans.list(orgId, actor(userId, role));
  }

  @Post('brief-plans')
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.plans.create(orgId, actor(userId, role), body ?? {});
  }

  @Get('brief-plans/:id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.plans.get(orgId, actor(userId, role), id);
  }

  /** Send only the keys to change. */
  @Patch('brief-plans/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.plans.update(orgId, actor(userId, role), id, body ?? {});
  }

  @Delete('brief-plans/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.plans.remove(orgId, actor(userId, role), id);
  }

  /** Today's missing drafts of the plan now (AI script calls; dry run = fakes). */
  @Post('brief-plans/:id/run')
  @HttpCode(HttpStatus.OK)
  run(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RunBriefPlanDto,
  ) {
    return this.plans.runNow(orgId, actor(userId, role), id, dto?.userId);
  }

  /** The caller's drafts of today from all their plans. */
  @Get('morning-brief')
  morningBrief(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.plans.morningBrief(orgId, actor(userId, role));
  }
}

function actor(
  userId: string | undefined,
  role: string | undefined,
): StudioActor {
  return { userId: userId ?? null, role: role ?? null };
}
