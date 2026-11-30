import { Body, Controller, Get, Headers, HttpCode, Logger, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import type { TradeMediaRef } from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { TradeCloseService } from './trade-close.service.js';
import { TradeRazorpayService } from './trade-razorpay.service.js';

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Close routes (/trading/...): reconfirm, PI + payment link, payments, PO, Razorpay keys. */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeCloseController {
  constructor(
    private readonly trading: TradingService,
    private readonly close: TradeCloseService,
    private readonly razorpay: TradeRazorpayService,
  ) {}

  @Post('deals/:id/reconfirm')
  @HttpCode(200)
  async reconfirm(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: { dryRun?: boolean }) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.close.reconfirmVendor(orgId, id, { dryRun: body?.dryRun === true });
  }

  /** The vendor's answer, entered by a person (A's parser calls the service directly). */
  @Post('deals/:id/reconfirm-reply')
  @HttpCode(200)
  async reconfirmReply(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { confirmed?: boolean; rate?: number; stockQty?: number },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.close.onReconfirmReply(orgId, id, { confirmed: body?.confirmed !== false, rate: num(body?.rate), stockQty: num(body?.stockQty), actorUserId: userId });
  }

  @Post('deals/:id/close')
  @HttpCode(200)
  async closeDeal(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: { dryRun?: boolean }) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.close.closeDeal(orgId, id, { dryRun: body?.dryRun === true });
  }

  @Get('deals/:id/payments')
  async payments(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.close.listPayments(orgId, id);
  }

  /** Bank-transfer screenshot → accounts verify task only. */
  @Post('deals/:id/payment-proof')
  @HttpCode(200)
  async paymentProof(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { media?: TradeMediaRef[]; note?: string; amount?: number },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.close.paymentProof(orgId, id, { media: Array.isArray(body?.media) ? body.media.slice(0, 10) : [], note: body?.note ?? null, amount: num(body?.amount) });
  }

  /** Send the PO again / after an approval problem (only after the advance). */
  @Post('deals/:id/po')
  @HttpCode(200)
  async po(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: { dryRun?: boolean }) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.close.sendPo(orgId, id, { dryRun: body?.dryRun === true });
  }

  /** The org's own Razorpay keys. Secrets are stored encrypted and never returned. */
  @Post('razorpay-keys')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  saveKeys(@CurrentUser('organizationId') orgId: string, @Body() body: { keyId?: string; keySecret?: string; webhookSecret?: string }) {
    return this.razorpay.saveKeys(orgId, body ?? {});
  }
}

/** Razorpay → trading payment links (org's own account). Set in the org's Razorpay Dashboard → Webhooks. */
@Controller('webhooks/razorpay/trading')
export class TradeRazorpayWebhookController {
  private readonly logger = new Logger(TradeRazorpayWebhookController.name);

  constructor(private readonly close: TradeCloseService) {}

  @Post(':orgId')
  async receive(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
    @Body() payload: unknown,
    @Res() res: FastifyReply,
  ) {
    const out = await this.close.handleWebhook(orgId, req.rawBody, signature, eventId, payload).catch((e: Error) => {
      this.logger.error(`trading Razorpay webhook failed: ${e.message}`);
      return { status: 500, body: undefined };
    });
    if (out.status === 401) this.logger.warn(`Rejected trading Razorpay webhook for ${orgId}: bad signature`);
    return res.status(out.status).send(out.body ?? {});
  }
}
