import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { safeOutboundSendAuditFromRequest } from '../inbox/utils/outbound-send-audit.util.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { MarketingMaterialsService } from './marketing-materials.service.js';
import {
  CreateMarketingMaterialDto,
  SendMarketingMaterialDto,
  UpdateMarketingMaterialDto,
} from './dto/marketing-material.dto.js';

@Controller('marketing-materials')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class MarketingMaterialsController {
  constructor(private readonly service: MarketingMaterialsService) {}

  @Get()
  @RequirePermissions(Permission.READ_PRODUCTS)
  list(@CurrentUser('organizationId') orgId: string) {
    return this.service.list(orgId);
  }

  @Post()
  @RequirePermissions(Permission.MANAGE_MARKETING)
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateMarketingMaterialDto,
  ) {
    return this.service.create(orgId, userId ?? null, dto);
  }

  /** Inbox (web + mobile): an agent sends this item into a chat they can access. */
  @Post(':id/send')
  @RequirePermissions(Permission.WRITE_INBOX)
  send(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMarketingMaterialDto,
    @Req() req: FastifyRequest,
  ) {
    return this.service.sendToConversation(
      orgId,
      { userId, role },
      id,
      dto,
      safeOutboundSendAuditFromRequest(req),
    );
  }

  @Patch(':id')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMarketingMaterialDto,
  ) {
    return this.service.update(orgId, id, dto);
  }

  @Delete(':id')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(orgId, id);
  }
}
