import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { BillingService } from './billing.service.js';
import { BillingRefundsService } from './billing-refunds.service.js';
import { PlanLimitsService } from './plan-limits.service.js';
import { BillingPlansService } from './billing-plans.service.js';
import { LandingProofService } from './landing-proof.service.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { isValidRazorpayWebhook, razorpayEnv } from './razorpay.client.js';

/** Settings → Plan & Billing (owner). Paths sit under /billing/ so a locked workspace can still pay. */
@Controller('billing')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_BILLING)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('status')
  status(@Request() req: any) {
    return this.billing.status(req.organizationId);
  }

  /** { plan: starter | growth, interval: monthly | yearly } → Razorpay Checkout options. */
  @Post('checkout')
  @HttpCode(200)
  checkout(@Request() req: any, @Body() body: { plan?: unknown; interval?: unknown }) {
    return this.billing.checkout(
      req.organizationId,
      req.user?.userId ?? req.user?.id ?? null,
      body?.plan,
      body?.interval,
    );
  }

  /** Razorpay Checkout handler response (payment id, subscription id, signature). */
  @Post('verify')
  @HttpCode(200)
  verify(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.billing.verify(req.organizationId, body ?? {});
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Request() req: any) {
    return this.billing.refresh(req.organizationId);
  }

  @Post('cancel')
  @HttpCode(200)
  cancel(@Request() req: any) {
    return this.billing.cancel(req.organizationId);
  }

  /** Undo a cancel while the plan still runs. */
  @Post('resume')
  @HttpCode(200)
  resume(@Request() req: any) {
    return this.billing.resume(req.organizationId, req.user?.userId ?? req.user?.id ?? null);
  }
}

/** System Console: plans priced for one workspace (super admin). */
@Controller('admin/organizations/:id/billing')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  status(@Param('id') id: string) {
    return this.billing.status(id);
  }

  /** { currency: INR | USD }: the price list this workspace pays from (India = INR, others = USD). */
  @Put('currency')
  setCurrency(@Param('id') id: string, @Body() body: { currency?: unknown }) {
    return this.billing.setCurrency(id, body?.currency);
  }

  /** { name, price (₹ before GST, or US$), currency?, interval, users?, whatsappNumbers? } → Razorpay payment link. */
  @Post('custom-plan')
  @HttpCode(200)
  customPlan(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.billing.createCustomPlanLink(id, body ?? {});
  }
}

/** Plan limits for the Team and WhatsApp pages (any member): grey out Add when the plan is full. */
@Controller('plan-limits')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class PlanLimitsController {
  constructor(private readonly planLimits: PlanLimitsService) {}

  @Get()
  async get(@Request() req: any) {
    const [limits, usage] = await Promise.all([
      this.planLimits.limits(req.organizationId),
      this.planLimits.usage(req.organizationId),
    ]);
    const seats = usage.users + usage.pendingInvites;
    return {
      limits,
      usage,
      canAddUser: limits.users === null || seats < limits.users,
      canAddWhatsappNumber: limits.whatsappNumbers === null || usage.whatsappNumbers < limits.whatsappNumbers,
    };
  }
}

/** System Console: plans, website proof and the Razorpay wallet. */
@Controller('admin/billing')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminRefundsController {
  constructor(
    private readonly refunds: BillingRefundsService,
    private readonly plans: BillingPlansService,
    private readonly proof: LandingProofService,
  ) {}

  /** System Console → Website proof: the rules and every workspace's 30-day AI numbers. */
  @Get('landing-proof')
  getLandingProof() {
    return this.proof.forSuperAdmin();
  }

  /** { minAiMessages?, minChats?, maxShown?, namedOrgIds?, hiddenOrgIds? } */
  @Put('landing-proof')
  saveLandingProof(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.proof.save(body, req.user?.userId ?? req.user?.id ?? null);
  }

  /** System Console → Plans: prices and limits in use, and the shipped defaults. */
  @Get('plans')
  getPlans() {
    return this.plans.forSuperAdmin();
  }

  /** { plans: { starter?: { monthly, yearly, users, whatsappNumbers }, growth?, business? } } */
  @Put('plans')
  savePlans(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.plans.save(body, req.user?.userId ?? req.user?.id ?? null);
  }

  @Delete('plans')
  resetPlans() {
    return this.plans.reset();
  }

  /** Razorpay balance + refund credits (automatic refunds are paid from it) and the top-up account. */
  @Get('wallet')
  wallet() {
    return this.refunds.wallet();
  }

  @Put('wallet/topup-account')
  setTopupAccount(@Request() req: any, @Body() body: Record<string, string | undefined>) {
    return this.refunds.setTopupAccount(body, req.user?.userId ?? req.user?.id ?? null);
  }
}

/** Website pricing section (no sign-in): the plans as the super admin set them. */
@Controller('public/billing-plans')
export class PublicBillingPlansController {
  constructor(private readonly plans: BillingPlansService) {}

  /** ?currency=USD gives the price list for visitors outside India (default INR). */
  @Get()
  list(@Query('currency') currency?: string) {
    return this.plans.publicPlans(typeof currency === 'string' ? currency.toUpperCase() : undefined);
  }
}

/** Website home page (no sign-in): real 30-day numbers from businesses on Leadhood. */
@Controller('public/landing-proof')
export class PublicLandingProofController {
  constructor(private readonly proof: LandingProofService) {}

  @Get()
  get() {
    return this.proof.publicProof();
  }
}

/** Razorpay → Leadhood subscription events. Set in Razorpay Dashboard → Webhooks. */
@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
  private readonly logger = new Logger(RazorpayWebhookController.name);

  constructor(private readonly billing: BillingService) {}

  @Post()
  async receive(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Body() payload: any,
    @Res() res: FastifyReply,
  ) {
    if (!isValidRazorpayWebhook(req.rawBody, signature, razorpayEnv().webhookSecret)) {
      this.logger.warn('Rejected Razorpay webhook with missing/invalid signature');
      return res.status(401).send();
    }
    try {
      await this.billing.handleWebhook(payload);
    } catch (error: any) {
      // Non-2xx makes Razorpay retry, which is what we want when the database hiccups.
      this.logger.error(`Razorpay webhook failed: ${error.message}`);
      return res.status(500).send();
    }
    return res.status(200).send({ ok: true });
  }
}
