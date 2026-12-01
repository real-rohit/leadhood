import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteBlogPlanService } from './site-blog-plan.service.js';

export class BlogTargetDto {
  @IsInt() @Min(0) @Max(3) postsPerWeek!: number;
}

export class SharePostDto {
  /** The post's public address, as the dashboard shows it. */
  @IsString() @MaxLength(500) url!: string;
}

/** G9.3: the blog calendar, sharing and refresh hints. */
@Controller('sites/me/blog-plan')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteBlogPlanController {
  constructor(private readonly plan: SiteBlogPlanService) {}

  @Get()
  overview(@CurrentUser('organizationId') orgId: string) {
    return this.plan.overview(orgId);
  }

  @Put('target')
  setTarget(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: BlogTargetDto,
  ) {
    return this.plan.setTarget(orgId, dto.postsPerWeek);
  }

  @Post('posts/:id/share')
  share(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SharePostDto,
  ) {
    return this.plan.share(
      orgId,
      { userId: userId ?? null, role },
      id,
      dto.url,
    );
  }

  @Post('posts/:id/fresh')
  fresh(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.plan.markFresh(orgId, id);
  }
}
