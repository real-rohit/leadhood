import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { SocialContentService } from './social-content.service.js';
import {
  AddVoiceExampleDto,
  DraftOneDto,
  PlanRunDto,
  RewriteDto,
  UpdateContentProfileDto,
} from './content.dto.js';

/**
 * AI content engine. Anyone with manage_marketing can draft and plan; the owner or an admin
 * changes the strategy, voice examples and budget.
 */
@Controller('social/ai')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialContentController {
  constructor(private readonly service: SocialContentService) {}

  @Get('profile')
  profile(@CurrentUser('organizationId') orgId: string) {
    return this.service.getProfile(orgId);
  }

  @Patch('profile')
  updateProfile(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateContentProfileDto,
  ) {
    return this.service.updateProfile(orgId, { userId, role }, dto);
  }

  @Post('voice-examples')
  async addVoiceExample(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: AddVoiceExampleDto,
  ) {
    await this.service.addVoiceExamples(
      orgId,
      { userId, role },
      [dto.text],
      'manual',
    );
    return this.service.getProfile(orgId);
  }

  @Delete('voice-examples/:index')
  removeVoiceExample(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('index', ParseIntPipe) index: number,
  ) {
    return this.service.removeVoiceExample(orgId, { userId, role }, index);
  }

  @Post('voice-examples/import')
  importVoice(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.service.importVoice(orgId, { userId, role });
  }

  /** Queue a planner run; drafts land in "Needs approval" when it finishes. */
  @Post('plan')
  plan(@CurrentUser('organizationId') orgId: string, @Body() dto: PlanRunDto) {
    return this.service.startPlanRun(orgId, dto);
  }

  @Post('draft')
  draft(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: DraftOneDto,
  ) {
    return this.service.draftOne(orgId, dto);
  }

  @Post('rewrite')
  rewrite(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: RewriteDto,
  ) {
    return this.service.rewrite(orgId, dto);
  }
}
