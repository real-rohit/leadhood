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
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { LeadCartsService, type CartItemInput } from './lead-carts.service.js';
import { WhatsappCommerceService } from './whatsapp-commerce.service.js';

/** Catalog + order in chat: WhatsApp catalog link per number, product messages, carts on leads. */
@Controller('commerce')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class CommerceController {
  constructor(
    private readonly whatsapp: WhatsappCommerceService,
    private readonly carts: LeadCartsService,
  ) {}

  @Get('whatsapp')
  @RequirePermissions(Permission.READ_INBOX)
  status(@CurrentUser('organizationId') orgId: string) {
    return this.whatsapp.status(orgId);
  }

  @Post('whatsapp/:instanceId/connect')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  connect(
    @CurrentUser('organizationId') orgId: string,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Body() body: { cartEnabled?: boolean; catalogVisible?: boolean },
  ) {
    return this.whatsapp.connect(orgId, instanceId, {
      cartEnabled: typeof body?.cartEnabled === 'boolean' ? body.cartEnabled : undefined,
      catalogVisible: typeof body?.catalogVisible === 'boolean' ? body.catalogVisible : undefined,
    });
  }

  @Post('whatsapp/:instanceId/disconnect')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  disconnect(@CurrentUser('organizationId') orgId: string, @Param('instanceId', ParseUUIDPipe) instanceId: string) {
    return this.whatsapp.disconnect(orgId, instanceId);
  }

  @Get('conversations/:conversationId/availability')
  @RequirePermissions(Permission.READ_INBOX)
  availability(
    @CurrentUser('organizationId') orgId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.whatsapp.availability(orgId, conversationId);
  }

  @Post('conversations/:conversationId/send')
  @RequirePermissions(Permission.WRITE_INBOX)
  send(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body()
    body: {
      productIds?: string[];
      catalog?: boolean;
      body?: string;
      header?: string;
      footer?: string;
      providerInstanceId?: string;
    },
  ) {
    return this.whatsapp.send(
      orgId,
      userId,
      {
        conversationId,
        productIds: Array.isArray(body?.productIds) ? body.productIds.map(String) : [],
        catalog: body?.catalog === true,
        body: body?.body,
        header: body?.header,
        footer: body?.footer,
        providerInstanceId: body?.providerInstanceId,
      },
      { userId, role },
    );
  }

  @Get('carts')
  @RequirePermissions(Permission.MANAGE_LEADS)
  listCarts(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('leadId') leadId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.carts.list(orgId, { userId, role }, { leadId: leadId || undefined, status, limit: Number(limit) });
  }

  @Get('carts/:id')
  @RequirePermissions(Permission.MANAGE_LEADS)
  getCart(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.carts.get(orgId, id, { userId, role });
  }

  @Post('carts')
  @RequirePermissions(Permission.MANAGE_LEADS)
  createCart(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { leadId: string; items: CartItemInput[]; note?: string },
  ) {
    return this.carts.createManual(orgId, { userId, role }, {
      leadId: String(body?.leadId || ''),
      items: Array.isArray(body?.items) ? body.items : [],
      note: typeof body?.note === 'string' ? body.note : undefined,
    });
  }

  @Patch('carts/:id')
  @RequirePermissions(Permission.MANAGE_LEADS)
  updateCart(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { items?: CartItemInput[]; note?: string; status?: string },
  ) {
    return this.carts.update(orgId, id, { userId, role }, {
      ...(Array.isArray(body?.items) ? { items: body.items } : {}),
      ...(typeof body?.note === 'string' ? { note: body.note } : {}),
      ...(typeof body?.status === 'string' ? { status: body.status } : {}),
    });
  }

  @Post('carts/:id/proforma')
  @RequirePermissions(Permission.MANAGE_LEADS)
  convert(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { templateId?: string },
  ) {
    return this.carts.convertToProforma(orgId, id, { userId, role }, {
      templateId: typeof body?.templateId === 'string' && body.templateId ? body.templateId : undefined,
    });
  }
}
