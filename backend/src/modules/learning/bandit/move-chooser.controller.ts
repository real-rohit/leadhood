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
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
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
import { MoveChooserRewardsService } from './move-chooser-rewards.service.js';
import { MoveChooserService } from './move-chooser.service.js';
import type { MoveChooserActor } from './move-chooser.types.js';

export class MoveChooserSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50)
  explorationCapPercent?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(365)
  halfLifeDays?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(500)
  minPerArm?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pauseAfterHarms?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(6)
  @Max(168)
  fastWindowHours?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(3)
  @Max(120)
  slowWindowDays?: number;
}

export class CreateMoveGroupDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsArray() @ArrayMaxSize(6) @IsUUID('all', { each: true }) itemIds!: string[];
  @IsOptional() @IsUUID() defaultItemId?: string;
}

export class UpdateMoveGroupDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('all', { each: true })
  addItemIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsUUID('all', { each: true })
  removeItemIds?: string[];
  @IsOptional() @IsUUID() defaultItemId?: string;
  @IsOptional() @IsBoolean() archive?: boolean;
}

export class PromoteMoveDto {
  @IsUUID() winnerItemId!: string;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export function moveChooserActorFromReq(req: any): MoveChooserActor {
  const v = dashboardViewerFromReq(req);
  return {
    organizationId: v.organizationId,
    userId: v.userId ?? null,
    role: v.role,
    kind: v.role === 'owner' ? 'owner' : 'staff',
    via: 'web',
  };
}

/**
 * Move chooser (chat brain v3, P13) under /learning/move-chooser. Reading needs MANAGE_WORKFLOWS (as
 * the other AI training results); every change is owner / admin and a person (checked in the services,
 * shared with MCP). The web page is P10's; these are the fields it reads.
 */
@Controller('learning/move-chooser')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class MoveChooserController {
  constructor(
    private readonly chooser: MoveChooserService,
    private readonly rewards: MoveChooserRewardsService,
  ) {}

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.chooser.settings.get(
      moveChooserActorFromReq(req).organizationId,
    );
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: MoveChooserSettingsDto) {
    return this.chooser.settings.update(
      moveChooserActorFromReq(req),
      stripUnsetDtoFields(dto),
    );
  }

  @Get('groups')
  groups(@Req() req: any, @Query('status') status?: string) {
    const list = (status ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return this.chooser.listGroups(
      moveChooserActorFromReq(req).organizationId,
      list.length ? list : undefined,
    );
  }

  @Post('groups')
  createGroup(@Req() req: any, @Body() dto: CreateMoveGroupDto) {
    return this.chooser.createGroup(moveChooserActorFromReq(req), dto);
  }

  @Get('groups/:id')
  group(@Req() req: any, @Param('id') id: string) {
    return this.chooser.getGroup(
      moveChooserActorFromReq(req).organizationId,
      id,
    );
  }

  @Patch('groups/:id')
  updateGroup(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateMoveGroupDto,
  ) {
    return this.chooser.updateGroup(
      moveChooserActorFromReq(req),
      id,
      stripUnsetDtoFields(dto),
    );
  }

  @Post('groups/:id/items/:itemId/resume')
  resume(
    @Req() req: any,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ) {
    return this.chooser.resumeArm(moveChooserActorFromReq(req), id, itemId);
  }

  @Post('groups/:id/promote')
  promote(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: PromoteMoveDto,
  ) {
    return this.chooser.promote(
      moveChooserActorFromReq(req),
      id,
      dto.winnerItemId,
      dto.reason,
    );
  }

  @Get('report')
  report(@Req() req: any, @Query('groupId') groupId?: string) {
    return this.chooser.report(
      moveChooserActorFromReq(req).organizationId,
      groupId || null,
    );
  }

  @Get('conversations/:conversationId/choices')
  choices(@Req() req: any, @Param('conversationId') conversationId: string) {
    return this.chooser.choicesForConversation(
      moveChooserActorFromReq(req).organizationId,
      conversationId,
    );
  }

  @Post('recompute')
  recompute(@Req() req: any) {
    return this.rewards.runNow(moveChooserActorFromReq(req));
  }
}
