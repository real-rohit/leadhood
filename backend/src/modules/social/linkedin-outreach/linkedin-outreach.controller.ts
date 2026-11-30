import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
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
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import { LinkedinOutreachService } from './linkedin-outreach.service.js';
import {
  DAILY_MAX,
  DAILY_MIN,
  IMPORT_MAX,
  LINKEDIN_SOURCES,
  PAUSE_MAX,
  PAUSE_MIN,
  WEEKLY_MAX,
  WEEKLY_MIN,
} from './linkedin-outreach.util.js';

class LinkedinSettingsDto {
  @IsInt() @Min(DAILY_MIN) @Max(DAILY_MAX) @IsOptional() dailyLimit?: number;
  @IsInt() @Min(WEEKLY_MIN) @Max(WEEKLY_MAX) @IsOptional() weeklyLimit?: number;
  @IsInt() @Min(PAUSE_MIN) @Max(PAUSE_MAX) @IsOptional() pauseSeconds?: number;
  @IsBoolean() @IsOptional() createLeads?: boolean;
  @IsString() @MaxLength(800) @IsOptional() guidance?: string;
}

class AddPersonDto {
  @IsString() @MaxLength(200) name!: string;
  @IsString() @MaxLength(500) @IsOptional() profileUrl?: string;
  @IsString() @MaxLength(300) @IsOptional() title?: string;
  @IsString() @MaxLength(300) @IsOptional() company?: string;
  @IsString() @MaxLength(120) @IsOptional() city?: string;
  @IsString() @MaxLength(300) @IsOptional() project?: string;
  @IsString() @MaxLength(1000) @IsOptional() notes?: string;
  @IsIn(LINKEDIN_SOURCES) @IsOptional() source?: string;
}

class ImportDto {
  @IsArray()
  @ArrayMaxSize(IMPORT_MAX)
  @IsObject({ each: true })
  rows!: Record<string, unknown>[];
  @IsIn(LINKEDIN_SOURCES) @IsOptional() source?: string;
}

class MarkDto {
  @IsIn(['sent', 'skipped', 'accepted', 'messaged']) result!: string;
  @IsString() @MaxLength(2000) @IsOptional() text?: string;
}

class ProfileDto {
  @IsString() @MaxLength(500) url!: string;
}

/**
 * Social Media → LinkedIn: builders' owners and purchase heads to connect with, with AI notes. The
 * person presses LinkedIn's own Send button (the extension only fills the note box). Same service as MCP.
 */
@Controller('social/linkedin')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class LinkedinOutreachController {
  constructor(private readonly linkedin: LinkedinOutreachService) {}

  @Get()
  overview(@CurrentUser('organizationId') orgId: string) {
    return this.linkedin.overview(orgId);
  }

  @Get('items')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    return this.linkedin.list(orgId, { status, q, limit: Number(limit) || undefined });
  }

  @Patch('settings')
  settings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: LinkedinSettingsDto,
  ) {
    return this.linkedin.updateSettings(orgId, role, definedOnly({ ...body }));
  }

  @Post('items')
  add(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: AddPersonDto,
  ) {
    return this.linkedin.add(orgId, userId, { ...body });
  }

  @Post('import')
  importPeople(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: ImportDto,
  ) {
    return this.linkedin.importPeople(orgId, userId, body.rows, body.source);
  }

  @Post('items/:id/claim')
  claim(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.linkedin.claim(orgId, userId, id);
  }

  @Post('items/:id/redraft')
  redraft(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.linkedin.redraft(orgId, id);
  }

  @Post('items/:id/message-drafts')
  message(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.linkedin.draftMessage(orgId, id);
  }

  @Post('items/:id/profile')
  profile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProfileDto,
  ) {
    return this.linkedin.setProfile(orgId, id, body.url);
  }

  @Post('items/:id/mark')
  mark(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MarkDto,
  ) {
    return this.linkedin.mark(orgId, { userId, role }, id, body);
  }
}
