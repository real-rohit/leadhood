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
import { VastuService } from './vastu.service.js';
import {
  CreateVastuProjectDto,
  MakeVastuRenderDto,
  MakeVastuRoomStoneDto,
  MakeVastuTexturesDto,
  ReadVastuObjectDto,
  ReadVastuSurroundingsDto,
  ReadVastuPlanDto,
  UpdateVastuProjectDto,
  UpdateVastuSettingsDto,
  UploadVastuImageDto,
  VastuAgentDto,
} from './dto/vastu.dto.js';

/** Vastu Map (opt-in module): drafts, plan reading and Google lookups. Every route except /config is 403 when the module is off. */
@Controller('vastu')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.USE_VASTU)
export class VastuController {
  constructor(private readonly service: VastuService) {}

  @Get('config')
  config(@CurrentUser('organizationId') orgId: string) {
    return this.service.config(orgId);
  }

  @Get('models')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  models(@CurrentUser('organizationId') orgId: string) {
    return this.service.listModels(orgId);
  }

  @Patch('settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  updateSettings(@CurrentUser('organizationId') orgId: string, @Body() dto: UpdateVastuSettingsDto) {
    return this.service.updateSettings(orgId, dto.aiModel);
  }

  /** A product photo as a texture for the 3D view (this org's products only). */
  @Get('texture/:productId')
  texture(
    @CurrentUser('organizationId') orgId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Query('i') i?: string,
  ) {
    const index = Math.max(0, Math.min(20, parseInt(i || '0', 10) || 0));
    return this.service.productTexture(orgId, productId, index);
  }

  @Get('roads')
  roads(@CurrentUser('organizationId') orgId: string, @Query('points') points: string) {
    return this.service.roads(orgId, points);
  }

  @Get('geocode')
  geocode(@CurrentUser('organizationId') orgId: string, @Query('q') q: string) {
    return this.service.geocode(orgId, q);
  }

  /** Today's building material / labour prices for the plot's city (web search), cached per city for 7 days. */
  @Get('rates')
  rates(@CurrentUser('organizationId') orgId: string, @Query('lat') lat: string, @Query('lng') lng: string) {
    return this.service.localRates(orgId, lat, lng);
  }

  @Post('read-plan')
  readPlan(@CurrentUser('organizationId') orgId: string, @Body() dto: ReadVastuPlanDto) {
    return this.service.readPlan(orgId, dto);
  }

  /** Furniture photo → kind, colour and size for the 3D view (org AI key, Vastu model). */
  @Post('read-object')
  readObject(@CurrentUser('organizationId') orgId: string, @Body() dto: ReadVastuObjectDto) {
    return this.service.readObject(orgId, dto);
  }

  /** A satellite square around the plot → roads, trees, parks for the generated 3D surroundings. */
  @Post('read-surroundings')
  readSurroundings(@CurrentUser('organizationId') orgId: string, @Body() dto: ReadVastuSurroundingsDto) {
    return this.service.readSurroundings(orgId, dto);
  }

  /** A photo of a house front → facade spec for the 3D view ("make it like this photo"). */
  /** Vastu AI agent: one turn (reply and/or tool calls the browser runs on the project). */
  @Post('agent')
  agent(@CurrentUser('organizationId') orgId: string, @Body() dto: VastuAgentDto) {
    return this.service.agent(orgId, dto);
  }

  /** A photo attached in the agent chat → what it shows, for the agent. */
  @Post('agent/photo')
  agentPhoto(@CurrentUser('organizationId') orgId: string, @Body() dto: ReadVastuObjectDto) {
    return this.service.readAgentPhoto(orgId, dto);
  }

  @Post('read-facade')
  readFacade(@CurrentUser('organizationId') orgId: string, @Body() dto: ReadVastuObjectDto) {
    return this.service.readFacade(orgId, dto);
  }

  /** "See this stone in my room": a room photo with its floor / wall / counter changed to a stone. */
  @Post('room-stone')
  roomStone(@CurrentUser('organizationId') orgId: string, @Body() dto: MakeVastuRoomStoneDto) {
    return this.service.roomStone(orgId, dto);
  }

  /** Photoreal image of a 3D view (Nano Banana from a screenshot). */
  @Post('render')
  makeRender(@CurrentUser('organizationId') orgId: string, @Body() dto: MakeVastuRenderDto) {
    return this.service.makeRender(orgId, dto);
  }

  /** Real material textures (Nano Banana) for an object made from a photo. */
  @Post('object-textures')
  makeTextures(@CurrentUser('organizationId') orgId: string, @Body() dto: MakeVastuTexturesDto) {
    return this.service.makeTextures(orgId, dto);
  }

  @Get('projects')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.service.list(orgId, search, cursor);
  }

  @Get('projects/:id')
  get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(orgId, id);
  }

  @Post('projects')
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateVastuProjectDto,
  ) {
    return this.service.create(orgId, userId, dto);
  }

  @Patch('projects/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVastuProjectDto,
  ) {
    return this.service.update(orgId, userId, id, dto);
  }

  @Post('projects/:id/duplicate')
  duplicate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.duplicate(orgId, userId, id);
  }

  @Delete('projects/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(orgId, userId, id);
  }

  /** Public read-only link: creates the token once, then returns the same one. */
  @Post('projects/:id/share')
  share(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.share(orgId, id);
  }

  @Delete('projects/:id/share')
  unshare(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.unshare(orgId, id);
  }

  @Post('projects/:id/images')
  uploadImage(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadVastuImageDto,
  ) {
    return this.service.uploadImage(orgId, id, dto);
  }
}
