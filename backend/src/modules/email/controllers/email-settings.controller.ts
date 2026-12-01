import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import {
  EmailAdminService,
  canManageOrgMail,
  type EmailActor,
} from '../services/email-admin.service.js';
import { EmailInboundService } from '../services/email-inbound.service.js';
import { EmailComposeService } from '../services/email-compose.service.js';
import { EmailForwardingService } from '../services/email-forwarding.service.js';
import { EmailDeliverabilityService } from '../services/email-deliverability.service.js';
import { forwardingGuides } from '../utils/forwarding-guides.util.js';

function actorOf(user: any): EmailActor {
  return {
    userId: user.id,
    organizationId: user.organizationId || null,
    role: user.role || null,
    isSuperAdmin: !!user.isSuperAdmin,
  };
}

/**
 * Email addresses + domains. Super admin: every org and the mail domains.
 * Org owner: create / edit / delete the org's addresses (incl. member mailboxes).
 * Member: sees their own mailbox, turns forwarding on/off.
 */
@Controller('email')
@UseGuards(JwtAuthGuard)
export class EmailSettingsController {
  constructor(
    private readonly admin: EmailAdminService,
    private readonly inbound: EmailInboundService,
    private readonly compose: EmailComposeService,
    private readonly forwarding: EmailForwardingService,
    private readonly deliverability: EmailDeliverabilityService,
  ) {}

  @Get('domains')
  listDomains(@CurrentUser() user: any) {
    return this.admin.listDomains(actorOf(user));
  }

  @Post('domains')
  createDomain(
    @CurrentUser() user: any,
    @Body() body: { domain: string; organizationId?: string | null },
  ) {
    return this.admin.createDomain(actorOf(user), body);
  }

  @Patch('domains/:id')
  updateDomain(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body()
    body: {
      active?: boolean;
      relayUrl?: string | null;
      relayMode?: 'fallback' | 'always';
      rotateDkim?: boolean;
    },
  ) {
    return this.admin.updateDomain(actorOf(user), id, body);
  }

  @Delete('domains/:id')
  deleteDomain(@CurrentUser() user: any, @Param('id') id: string) {
    return this.admin.deleteDomain(actorOf(user), id);
  }

  /** Super admin: register / refresh the domain in Amazon SES. */
  @Post('domains/:id/ses-sync')
  syncDomainSes(@CurrentUser() user: any, @Param('id') id: string) {
    return this.admin.syncDomainSes(actorOf(user), id);
  }

  @Get('domains/:id/dns')
  dns(@CurrentUser() user: any, @Param('id') id: string) {
    return this.admin.dnsRecords(actorOf(user), id);
  }

  /** ?organizationId= for super admin (omit = every org). */
  @Get('addresses')
  listAddresses(
    @CurrentUser() user: any,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.admin.listAddresses(actorOf(user), organizationId || undefined);
  }

  @Get('addresses/me')
  async myMailbox(@CurrentUser() user: any) {
    return {
      mailbox: await this.admin.getUserMailbox(user.id, user.organizationId),
    };
  }

  @Post('addresses')
  createAddress(@CurrentUser() user: any, @Body() body: any) {
    return this.admin.createAddress(actorOf(user), body || {});
  }

  @Patch('addresses/:id')
  updateAddress(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.admin.updateAddress(actorOf(user), id, body || {});
  }

  @Delete('addresses/:id')
  deleteAddress(@CurrentUser() user: any, @Param('id') id: string) {
    return this.admin.deleteAddress(actorOf(user), id);
  }

  /** Super admin: a person's login email + @ventaiq.si mailbox. */
  @Get('users/:userId')
  userEmails(@CurrentUser() user: any, @Param('userId') userId: string) {
    return this.admin.getUserEmails(actorOf(user), userId);
  }

  @Patch('users/:userId')
  setUserEmails(
    @CurrentUser() user: any,
    @Param('userId') userId: string,
    @Body()
    body: {
      email?: string | null;
      ventaiqUsername?: string | null;
      organizationId?: string | null;
    },
  ) {
    return this.admin.setUserEmails(actorOf(user), userId, body || {});
  }

  // ---------- forwarding (bring your own mailbox) ----------

  /** Forwarding addresses of the org (owner: all; member: their own). */
  @Get('forwarding')
  listForwards(
    @CurrentUser() user: any,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.forwarding.listForwards(
      actorOf(user),
      organizationId || undefined,
    );
  }

  @Post('forwarding')
  createForward(@CurrentUser() user: any, @Body() body: any) {
    return this.forwarding.createForward(actorOf(user), body || {});
  }

  @Patch('forwarding/:id')
  updateForward(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.forwarding.updateForward(actorOf(user), id, body || {});
  }

  @Post('forwarding/:id/dismiss-confirmation')
  dismissConfirmation(@CurrentUser() user: any, @Param('id') id: string) {
    return this.forwarding.dismissConfirmation(actorOf(user), id);
  }

  @Delete('forwarding/:id')
  deleteForward(@CurrentUser() user: any, @Param('id') id: string) {
    return this.forwarding.deleteForward(actorOf(user), id);
  }

  /** Setup steps for Gmail, Google Workspace, Hostinger, Zoho, other — with the address filled in. */
  @Get('forwarding-guides')
  guides(@Query('address') address?: string) {
    return forwardingGuides(address || 'your-forwarding-address');
  }

  @Get('send-domains')
  listSendDomains(
    @CurrentUser() user: any,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.forwarding.listSendDomains(
      actorOf(user),
      organizationId || undefined,
    );
  }

  @Post('send-domains')
  addSendDomain(
    @CurrentUser() user: any,
    @Body() body: { domain: string; organizationId?: string },
  ) {
    return this.forwarding.addSendDomain(actorOf(user), body || ({} as any));
  }

  @Post('send-domains/:id/verify')
  verifySendDomain(@CurrentUser() user: any, @Param('id') id: string) {
    return this.forwarding.verifySendDomain(actorOf(user), id);
  }

  @Delete('send-domains/:id')
  deleteSendDomain(@CurrentUser() user: any, @Param('id') id: string) {
    return this.forwarding.deleteSendDomain(actorOf(user), id);
  }

  // ---------- do-not-send list (bounces, complaints, by hand) ----------

  @Get('suppressions')
  listSuppressions(
    @CurrentUser() user: any,
    @Query('organizationId') organizationId?: string,
    @Query('search') search?: string,
    @Query('reason') reason?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.deliverability.listSuppressions(actorOf(user), {
      organizationId: organizationId || undefined,
      search: search || undefined,
      reason: reason || undefined,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('suppressions')
  addSuppression(
    @CurrentUser() user: any,
    @Body() body: { address: string; detail?: string; organizationId?: string },
  ) {
    return this.deliverability.addSuppression(
      actorOf(user),
      body || ({} as any),
    );
  }

  @Delete('suppressions/:id')
  removeSuppression(@CurrentUser() user: any, @Param('id') id: string) {
    return this.deliverability.removeSuppression(actorOf(user), id);
  }

  /** Mail the SMTP service handed us (spam, dropped, delivered). Owner / super admin. */
  @Get('inbound-logs')
  logs(
    @CurrentUser() user: any,
    @Query('organizationId') organizationId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.admin.listInboundLogs(actorOf(user), {
      organizationId: organizationId || undefined,
      status: status || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('inbound-logs/:id/release')
  async release(@CurrentUser() user: any, @Param('id') id: string) {
    const actor = actorOf(user);
    if (
      !actor.isSuperAdmin &&
      (!actor.organizationId || !canManageOrgMail(actor, actor.organizationId))
    ) {
      throw new ForbiddenException();
    }
    try {
      return await this.inbound.releaseSpam(
        actor.isSuperAdmin ? null : actor.organizationId,
        id,
      );
    } catch (err: any) {
      throw new BadRequestException(err?.message || String(err));
    }
  }

  /** Start an email chat with a lead (new thread) from the CRM. */
  @Post('compose')
  composeToLead(
    @CurrentUser() user: any,
    @Body()
    body: {
      leadId?: string;
      to?: string;
      fromAddressId?: string;
      subject: string;
      text: string;
    },
  ) {
    return this.compose.composeToLead(actorOf(user), body);
  }
}
