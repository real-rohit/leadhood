import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { PitchesService } from './pitches.service.js';
import { PitchWebsiteService } from './pitch-website.service.js';
import { CreatePitchDto, CreatePitchFromWebsiteDto, UpdatePitchDto } from './dto/pitch.dto.js';
import { PITCH_BLOCK_TYPES, PITCH_COMMON_FIELDS } from './pitch-blocks.js';

/** Digital pitches (opt-in module). Every route except /config is 403 when the module is off. */
@Controller('pitches')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class PitchesController {
  constructor(
    private readonly service: PitchesService,
    private readonly website: PitchWebsiteService,
  ) {}

  @Get('config')
  config(@CurrentUser('organizationId') orgId: string) {
    return this.service.config(orgId);
  }

  /** The block catalog (types, fields, limits) for the editor. */
  @Get('block-types')
  async blockTypes(@CurrentUser('organizationId') orgId: string) {
    await this.service.assertEnabled(orgId);
    return { common: PITCH_COMMON_FIELDS, types: PITCH_BLOCK_TYPES };
  }

  @Get()
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.service.list(orgId, { search, status, cursor });
  }

  @Get(':id')
  get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(orgId, id);
  }

  /** How visitors read the pitch; `days` limits it to recent visits. */
  @Get(':id/analytics')
  analytics(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('days') days?: string,
  ) {
    return this.service.analytics(orgId, id, days ? Number(days) : undefined);
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreatePitchDto,
  ) {
    return this.service.create(orgId, userId, dto);
  }

  /** A draft pitch made from the client's website link: the site is read and the AI writes the page. */
  @Post('from-website')
  fromWebsite(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreatePitchFromWebsiteDto,
  ) {
    return this.website.create(orgId, userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePitchDto,
  ) {
    return this.service.update(orgId, userId, id, dto);
  }

  @Post(':id/duplicate')
  duplicate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.duplicate(orgId, userId, id);
  }

  @Delete(':id')
  remove(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(orgId, id);
  }
}
