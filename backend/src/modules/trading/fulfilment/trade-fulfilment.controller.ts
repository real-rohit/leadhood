import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import type { TradeMediaRef } from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { SHIPMENT_ACTIONS, TradeFulfilmentService, type ShipmentAction } from './trade-fulfilment.service.js';

/** Fulfilment routes (/trading/...): shipment (QC, transport, dispatch, tracking, delivery) and complaints. */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeFulfilmentController {
  constructor(
    private readonly trading: TradingService,
    private readonly fulfilment: TradeFulfilmentService,
  ) {}

  @Get('deals/:id/shipment')
  async get(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.fulfilment.getShipment(orgId, id);
  }

  /** Body: { action: request_qc | qc_photos | customer_qc_ok | transport_rfq | transport | dispatch | tracking | delivered, ...fields }. */
  @Post('deals/:id/shipment')
  @HttpCode(200)
  async update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown> & { action?: string },
  ) {
    const action = String(body?.action ?? '') as ShipmentAction;
    if (!SHIPMENT_ACTIONS.includes(action)) throw new BadRequestException('Unknown shipment action.');
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.fulfilment.update(orgId, id, action, body ?? {}, userId);
  }

  /**
   * One QC photo as raw bytes (Content-Type: application/octet-stream; ?mimeType=&fileName=)
   * → { storageKey, url, mediaType }. Then POST deals/:id/shipment { action: qc_photos, photos }.
   */
  @Post('deals/:id/qc-photo')
  @HttpCode(200)
  async uploadQcPhoto(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mimeType') mimeType: string | undefined,
    @Query('fileName') fileName: string | undefined,
    @Body() body: unknown,
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.fulfilment.uploadQcPhoto(orgId, id, { buffer: body, mimeType, fileName });
  }

  @Post('deals/:id/complaints')
  @HttpCode(200)
  async complaint(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { description?: string; photos?: TradeMediaRef[]; fault?: string; claimAmount?: number; notifyCustomer?: boolean },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.fulfilment.complaint(orgId, id, {
      description: body?.description ?? null,
      photos: Array.isArray(body?.photos) ? body.photos.slice(0, 20) : [],
      fault: body?.fault ?? null,
      claimAmount: Number(body?.claimAmount) || null,
      notifyCustomer: body?.notifyCustomer === true,
    });
  }
}
