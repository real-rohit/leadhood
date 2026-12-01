import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SocialPostsService } from './social-posts.service.js';
import {
  CreateSocialPostDto,
  ListSocialPostsQueryDto,
  RejectSocialPostDto,
  SubmitSocialPostDto,
  UpdateSocialPostDto,
  UpdateSocialSettingsDto,
} from './dto/social-post.dto.js';

/**
 * Social media publishing. Anyone with manage_marketing drafts and submits; the owner or an
 * admin approves (when approval is on) and changes settings.
 */
@Controller('social')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialPostsController {
  constructor(private readonly service: SocialPostsService) {}

  @Get('channels')
  channels(@CurrentUser('organizationId') orgId: string) {
    return this.service.listChannels(orgId);
  }

  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.service.getSettings(orgId);
  }

  @Patch('settings')
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateSocialSettingsDto,
  ) {
    return this.service.updateSettings(orgId, { userId, role }, dto);
  }

  @Get('posts')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query() query: ListSocialPostsQueryDto,
  ) {
    return this.service.list(orgId, query);
  }

  @Post('posts')
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateSocialPostDto,
  ) {
    return this.service.create(orgId, { userId: userId ?? null, role }, dto);
  }

  @Get('posts/:id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(orgId, id);
  }

  @Patch('posts/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSocialPostDto,
  ) {
    return this.service.update(orgId, id, dto);
  }

  @Delete('posts/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(orgId, id);
  }

  @Post('posts/:id/submit')
  submit(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitSocialPostDto,
  ) {
    return this.service.submit(
      orgId,
      { userId: userId ?? null, role },
      id,
      dto.scheduledAt,
    );
  }

  @Post('posts/:id/approve')
  approve(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.approve(orgId, { userId: userId ?? null, role }, id);
  }

  @Post('posts/:id/reject')
  reject(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectSocialPostDto,
  ) {
    return this.service.reject(
      orgId,
      { userId: userId ?? null, role },
      id,
      dto.reason,
    );
  }

  @Post('posts/:id/unschedule')
  unschedule(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.unschedule(orgId, id);
  }

  @Post('posts/:id/retry')
  retry(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.retry(orgId, id);
  }
}
