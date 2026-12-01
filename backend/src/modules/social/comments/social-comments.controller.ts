import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { SocialCommentsService } from './social-comments.service.js';

class ReplyDto {
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  publicText?: string;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  privateText?: string;
}

class StatusDto {
  @IsIn(['new', 'handled', 'ignored'])
  status!: 'new' | 'handled' | 'ignored';
}

class AutoReplyDto {
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsIn(['ai', 'template'])
  @IsOptional()
  mode?: 'ai' | 'template';

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  publicText?: string;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  privateText?: string;
}

class WhatsappHandoffDto {
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsUUID()
  @IsOptional()
  instanceId?: string;
}

class CommentSettingsDto {
  @IsBoolean()
  @IsOptional()
  createLeads?: boolean;

  @IsIn(['intent', 'all'])
  @IsOptional()
  mode?: 'intent' | 'all';

  @ValidateNested()
  @Type(() => AutoReplyDto)
  @IsOptional()
  autoReply?: AutoReplyDto;

  @ValidateNested()
  @Type(() => WhatsappHandoffDto)
  @IsOptional()
  whatsappHandoff?: WhatsappHandoffDto;
}

class BackfillDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  @IsOptional()
  days?: number;
}

/** Comments on connected Facebook Pages / Instagram accounts: list, reply, capture settings. */
@Controller('social/comments')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialCommentsController {
  constructor(private readonly comments: SocialCommentsService) {}

  @Get()
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('status') status?: string,
    @Query('intent') intent?: string,
    @Query('channel') channel?: string,
    @Query('kind') kind?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.comments.list(orgId, {
      status:
        status === 'new' || status === 'handled' || status === 'ignored'
          ? status
          : 'all',
      intent:
        intent === 'lead' || intent === 'question' || intent === 'other'
          ? intent
          : undefined,
      channel: channel === 'facebook' || channel === 'instagram' ? channel : undefined,
      kind: kind === 'comment' || kind === 'mention' ? kind : undefined,
      limit: Number(limit),
      offset: Number(offset),
    });
  }

  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.comments.getSettings(orgId);
  }

  @Put('settings')
  saveSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CommentSettingsDto,
  ) {
    return this.comments.saveSettings(orgId, { role }, dto);
  }

  /** WhatsApp Web numbers that can send the first message after an Instagram / Facebook chat. */
  @Get('handoff-numbers')
  handoffNumbers(@CurrentUser('organizationId') orgId: string) {
    return this.comments.handoffNumbers(orgId);
  }

  /** DoubleTick only: the first-message template's Meta status. */
  @Get('handoff-template')
  handoffTemplate(@CurrentUser('organizationId') orgId: string) {
    return this.comments.handoffTemplateStatus(orgId);
  }

  @Get('backfill')
  lastBackfill(@CurrentUser('organizationId') orgId: string) {
    return this.comments.lastBackfill(orgId);
  }

  /** Fetch and answer comments from the last few days that arrived before capture was on. */
  @Post('backfill')
  backfill(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() dto: BackfillDto,
  ) {
    return this.comments.queueBackfill(orgId, { role }, dto.days ?? 7);
  }

  /** AI draft for one comment; the person edits it and presses Send. */
  @Post(':id/draft')
  draft(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.comments.draftReply(orgId, id);
  }

  @Post(':id/reply')
  reply(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplyDto,
  ) {
    return this.comments.reply(orgId, userId ?? null, id, dto);
  }

  @Post(':id/status')
  status(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusDto,
  ) {
    return this.comments.setStatus(orgId, id, dto.status);
  }

  @Post(':id/lead')
  createLead(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.comments.createLead(orgId, id);
  }
}
