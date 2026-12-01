import {
  Controller,
  Post,
  Patch,
  Get,
  Delete,
  Param,
  Body,
  UseGuards,
  Request,
  Query,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { WhatsappInstancesService } from '../services/whatsapp-instances.service.js';
import { MetaCloudHealthService } from '../services/meta-cloud-health.service.js';
import { WhatsappBalanceService } from '../services/whatsapp-balance.service.js';
import { WhatsappSendSafetyService } from '../services/whatsapp-send-safety.service.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { isAgent } from '../../../core/auth/rbac/scope.util.js';

/** Same org, and not a sales agent — connecting numbers / templates is admin work. */
function assertCanManageWhatsapp(req: any, organizationId: string) {
  if (req.user?.organizationId !== organizationId) {
    throw new ForbiddenException('Unauthorized');
  }
  if (isAgent(req.user?.role)) {
    throw new ForbiddenException('Only admins can manage WhatsApp numbers');
  }
}

@Controller('organizations/:organizationId/whatsapp-instances')
@UseGuards(JwtAuthGuard)
export class WhatsappInstancesController {
  constructor(
    private readonly instancesService: WhatsappInstancesService,
    private readonly metaHealth: MetaCloudHealthService,
    private readonly balances: WhatsappBalanceService,
    private readonly sendSafety: WhatsappSendSafetyService,
  ) {}

  /** Deaf-number watchdog + send burst guard for WhatsApp Web numbers (org setting). */
  @Get('send-safety')
  async getSendSafety(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    if (req.user?.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    return this.sendSafety.get(organizationId);
  }

  @Patch('send-safety')
  async updateSendSafety(
    @Param('organizationId') organizationId: string,
    @Body() body: Record<string, unknown>,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.sendSafety.update(organizationId, body);
  }

  /**
   * A number WhatsApp stopped answering (deaf-number watchdog says "needs re-link"): log it out on
   * Evolution so a new QR can be scanned. Owner/admin only.
   */
  @Post(':id/relink')
  async relink(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.startRelink(organizationId, id);
  }

  /**
   * Provider balance / credits of every number (DoubleTick wallet, Meta credit line or this month's
   * spend) plus the provider's recharge link. Cached 5 minutes; refresh=1 reads the provider now.
   * Owners and admins only.
   */
  @Get('balance')
  async listBalances(
    @Param('organizationId') organizationId: string,
    @Query('refresh') refresh: string | undefined,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.balances.list(
      organizationId,
      refresh === '1' || refresh === 'true',
    );
  }

  @Get(':id/balance')
  async getBalance(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Query('refresh') refresh: string | undefined,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.balances.get(
      organizationId,
      id,
      refresh === '1' || refresh === 'true',
    );
  }

  /** WhatsApp Cloud API numbers: quality rating, messaging limit, display name, account state. */
  @Get('meta-cloud/health')
  async listMetaHealth(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    return this.metaHealth.list(organizationId);
  }

  @Get(':id/health')
  async getMetaHealth(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    return this.metaHealth.get(organizationId, id);
  }

  /** Read the number from Meta now. */
  @Post(':id/health/refresh')
  async refreshMetaHealth(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.metaHealth.refresh(organizationId, id);
  }

  @Post()
  async createInstance(
    @Param('organizationId') organizationId: string,
    @Body('name') name: string,
    @Body('provider') provider: string,
    @Body('apiKey') apiKey: string,
    @Body('phoneNumber') phoneNumber: string,
    @Request() req: any,
    @Body('purpose') purpose?: 'full' | 'status_only',
  ) {
    // Basic RBAC check can be added here
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.createInstance(
      organizationId,
      name,
      provider,
      apiKey,
      phoneNumber,
      purpose === 'status_only' ? 'status_only' : 'full',
    );
  }

  /** "Status only" (no reading, storing or replying) or a full CRM number. Owner/admin only. */
  @Patch(':id/purpose')
  async setPurpose(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('purpose') purpose: 'full' | 'status_only',
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.setPurpose(organizationId, id, purpose);
  }

  @Get()
  async getInstances(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.getInstances(organizationId, {
      userId: req.user?.id,
      role: req.user?.role,
    });
  }

  @Get(':id/dependencies')
  async getDependencies(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.getInstanceDependencies(organizationId, id);
  }

  @Delete(':id')
  async deleteInstance(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Query('migrateToId') migrateToId: string,
    @Request() req: any,
  ) {
    // Deleting a number is admin work, like connecting one (agents were let through before).
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.deleteInstance(
      organizationId,
      id,
      migrateToId,
    );
  }

  @Get(':id/qr')
  async getQrCode(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Query('number') number: string | undefined,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.getQrCode(organizationId, id, number);
  }

  @Get(':id/status')
  async getConnectionStatus(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.getConnectionStatus(organizationId, id);
  }

  @Patch(':id/ai-mode')
  async updateAiMode(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('aiMode') aiMode: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.updateAiMode(organizationId, id, aiMode);
  }

  /** Extract Only numbers: team-late backup reply on / off for this number; null = org default. */
  @Patch(':id/team-late-backup')
  async setTeamLateBackup(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('enabled') enabled: boolean | null,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    if (enabled !== null && typeof enabled !== 'boolean') {
      throw new BadRequestException('enabled must be true, false or null');
    }
    return this.instancesService.setTeamLateBackup(organizationId, id, enabled);
  }

  @Patch(':id/followups')
  async updateFollowupSettings(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body()
    body: {
      followupsEnabled?: boolean;
      followupMaxPerHour?: number | null;
      followupMinGapSeconds?: number | null;
      followupMaxPerDay?: number | null;
      followupStartTime?: string | null;
      followupEndTime?: string | null;
      followupTimezone?: string | null;
    },
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.updateFollowupSettings(
      organizationId,
      id,
      body,
    );
  }

  /** Number roles: sales / operations notifications / OTP sender. Owner/admin only. */
  @Get('roles')
  async getNumberRoles(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    return this.instancesService.getNumberRoles(organizationId);
  }

  @Patch(':id/roles')
  async setNumberRoles(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body()
    body: { sales?: unknown; operations?: unknown; otpSender?: unknown },
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    const flag = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
    return this.instancesService.setNumberRoles(organizationId, id, {
      sales: flag(body?.sales),
      operations: flag(body?.operations),
      otpSender: flag(body?.otpSender),
    });
  }

  @Patch(':id/default-notifier')
  async updateDefaultNotifier(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('isDefaultAgentNotifier') isDefaultAgentNotifier: boolean,
    @Request() req: any,
  ) {
    // Was open to agents and answered 500 for another org: same rule as the other number settings.
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.updateDefaultNotifier(
      organizationId,
      id,
      isDefaultAgentNotifier,
    );
  }

  @Patch(':id')
  async updateInstance(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
    @Body('name') name?: string,
    @Body('apiKey') apiKey?: string,
    @Body('phoneNumber') phoneNumber?: string,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.updateInstance(organizationId, id, {
      name,
      apiKey,
      phoneNumber,
    });
  }

  /** Point this number's webhook at another allowed API domain (dryRun = just show it). */
  @Post(':id/webhook/reregister')
  async reregisterWebhook(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
    @Body('baseUrl') baseUrl?: string,
    @Body('dryRun') dryRun?: boolean,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.reregisterWebhook(organizationId, id, {
      baseUrl,
      dryRun: dryRun === true,
    });
  }

  @Patch(':id/owner')
  async updateOwner(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('ownedByUserId') ownedByUserId: string | null,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.updateOwner(organizationId, id, ownedByUserId);
  }

  @Get(':id/doubletick-templates')
  async getDoubleTickTemplates(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.getTemplatesForInstance(organizationId, id);
  }

  // ── WhatsApp Cloud API (Leadhood Meta app) ─────────────────────────────

  @Post('meta-cloud/embedded-signup')
  async connectMetaCloudEmbedded(
    @Param('organizationId') organizationId: string,
    @Body('code') code: string,
    @Body('wabaId') wabaId: string,
    @Body('phoneNumberId') phoneNumberId: string,
    @Body('businessId') businessId: string | undefined,
    @Body('name') name: string | undefined,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.connectMetaCloudEmbedded(organizationId, {
      code,
      wabaId,
      phoneNumberId,
      businessId,
      name,
    });
  }

  @Post('meta-cloud/manual')
  async connectMetaCloudManual(
    @Param('organizationId') organizationId: string,
    @Body('wabaId') wabaId: string,
    @Body('phoneNumberId') phoneNumberId: string,
    @Body('accessToken') accessToken: string,
    @Body('name') name: string | undefined,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.connectMetaCloudManual(organizationId, {
      wabaId,
      phoneNumberId,
      accessToken,
      name,
    });
  }

  @Get(':id/meta-templates')
  async listMetaTemplates(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    return this.instancesService.listMetaTemplates(organizationId, id);
  }

  @Post(':id/meta-templates')
  async createMetaTemplate(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('name') name: string,
    @Body('language') language: string,
    @Body('category') category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION',
    @Body('bodyText') bodyText: string,
    @Body('bodyExamples') bodyExamples: string[] | undefined,
    @Body('headerText') headerText: string | undefined,
    @Body('footerText') footerText: string | undefined,
    @Body('quickReplies') quickReplies: string[] | undefined,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.createMetaTemplate(organizationId, id, {
      name,
      language,
      category,
      bodyText,
      bodyExamples,
      headerText,
      footerText,
      quickReplies,
    });
  }

  @Delete(':id/meta-templates/:name')
  async deleteMetaTemplate(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Param('name') name: string,
    @Request() req: any,
  ) {
    assertCanManageWhatsapp(req, organizationId);
    return this.instancesService.deleteMetaTemplate(organizationId, id, name);
  }
}
