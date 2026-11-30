import {
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Body,
  Request,
  UseGuards,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import {
  MetaAdsConnectionsService,
  type UpdateMetaAdsConnectionDto,
} from './meta-ads-connections.service.js';
import { MetaAdsDashboardService } from './meta-ads-dashboard.service.js';
import {
  MetaCapiService,
  type UpdateMetaCapiSettingsDto,
} from './meta-capi.service.js';
import { MetaAudiencesService, type AudienceSettings } from './meta-audiences.service.js';
import { MetaCplAlertsService, type CplAlertSettings } from './meta-cpl-alerts.service.js';
import { MetaLeadFormsService } from './meta-lead-forms.service.js';
import { MetaCatalogService } from './meta-catalog.service.js';
import { MetaSignalHealthService } from './meta-signal-health.service.js';
import type { MetaFormMapping } from '../leads/utils/lead-qualification.util.js';
import {
  isValidTimeZone,
  localDayBounds,
} from './meta-ads-timezone.util.js';

@Controller('organizations/:organizationId/meta-ads')
@UseGuards(JwtAuthGuard)
export class MetaAdsController {
  constructor(
    private readonly connectionsService: MetaAdsConnectionsService,
    private readonly dashboardService: MetaAdsDashboardService,
    private readonly capiService: MetaCapiService,
    private readonly audiences: MetaAudiencesService,
    private readonly cplAlerts: MetaCplAlertsService,
    private readonly leadForms: MetaLeadFormsService,
    private readonly catalog: MetaCatalogService,
    private readonly signalHealth: MetaSignalHealthService,
  ) {}

  @Get('catalog')
  async getCatalog(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.catalog.status(organizationId);
  }

  @Patch('catalog')
  async setCatalog(@Param('organizationId') organizationId: string, @Body() body: { enabled?: boolean }, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.catalog.setEnabled(organizationId, body?.enabled === true);
  }

  @Post('catalog/sync')
  async syncCatalog(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.catalog.syncNow(organizationId);
  }

  /** Changes that touch the ad account or what ads target: owner / admin only. */
  private assertOwner(req: any, organizationId: string) {
    this.assertOrg(req, organizationId);
    if (!['owner', 'admin', 'super_admin'].includes(req.user.role)) {
      throw new ForbiddenException('Only an owner or admin can change this');
    }
  }

  @Get('audiences')
  async getAudiences(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.audiences.status(organizationId);
  }

  /** Settings: owner / admin. Only the given keys change (meta-audiences.rules.ts `settingsPatch`). */
  @Patch('audiences')
  async updateAudiences(@Param('organizationId') organizationId: string, @Body() body: Partial<AudienceSettings>, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.audiences.updateSettings(organizationId, body, req.user?.id ?? req.user?.userId ?? null);
  }

  /** How many people each audience would get and what would change on Meta. No Graph call. */
  @Post('audiences/dry-run')
  async dryRunAudiences(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.audiences.dryRun(organizationId);
  }

  @Post('audiences/sync')
  async syncAudiences(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.audiences.syncNow(organizationId, 'owner');
  }

  @Post('audiences/exclude-in-ad-sets')
  async excludeInAdSets(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.audiences.excludeInActiveAdSets(organizationId);
  }

  @Get('cost-alerts')
  async getCostAlerts(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.cplAlerts.warnings(organizationId);
  }

  @Patch('cost-alerts')
  async updateCostAlerts(@Param('organizationId') organizationId: string, @Body() body: Partial<CplAlertSettings>, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.cplAlerts.updateSettings(organizationId, {
      enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
      maxCostPerLead: body?.maxCostPerLead !== undefined ? (body.maxCostPerLead === null ? null : Number(body.maxCostPerLead)) : undefined,
      maxCostPerQualified:
        body?.maxCostPerQualified !== undefined ? (body.maxCostPerQualified === null ? null : Number(body.maxCostPerQualified)) : undefined,
      windowDays: body?.windowDays !== undefined ? Number(body.windowDays) : undefined,
      minSpend: body?.minSpend !== undefined ? Number(body.minSpend) : undefined,
    });
  }

  @Post('ads/:adId/pause')
  async pauseAd(@Param('organizationId') organizationId: string, @Param('adId') adId: string, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.cplAlerts.pauseAd(organizationId, req.user.role, adId);
  }

  @Get('lead-forms')
  async getLeadForms(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.leadForms.list(organizationId);
  }

  @Patch('lead-forms/:formId')
  async saveLeadForm(
    @Param('organizationId') organizationId: string,
    @Param('formId') formId: string,
    @Body() body: { mapping?: MetaFormMapping },
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.leadForms.saveMapping(organizationId, formId, body?.mapping ?? {});
  }

  /** Ad spend and cost-per-lead are owner/manager data — agents don't see the Meta Ads page. */
  private assertOrg(req: any, organizationId: string) {
    if (req.user.organizationId !== organizationId) {
      throw new ForbiddenException('Unauthorized');
    }
    if (req.user.role === 'agent') {
      throw new ForbiddenException('Meta Ads is available to managers and owners');
    }
  }

  private parseDateRange(from: string, to: string, tz?: string) {
    if (!from || !to) {
      throw new BadRequestException('from and to query params are required');
    }

    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    const timeZone = tz && isValidTimeZone(tz) ? tz : 'UTC';

    let fromDate: Date;
    let toDate: Date;
    let calendarFrom: string;
    let calendarTo: string;

    if (dateOnly.test(from) && dateOnly.test(to)) {
      const bounds = localDayBounds(from, to, timeZone);
      fromDate = bounds.start;
      toDate = bounds.end;
      calendarFrom = from;
      calendarTo = to;
    } else {
      fromDate = new Date(from);
      toDate = new Date(to);
      if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        throw new BadRequestException('Invalid from/to dates');
      }
      calendarFrom = fromDate.toISOString().slice(0, 10);
      calendarTo = toDate.toISOString().slice(0, 10);
    }

    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      throw new BadRequestException('Invalid from/to dates');
    }
    if (fromDate > toDate) {
      throw new BadRequestException('from must be on or before to');
    }

    return { fromDate, toDate, calendarFrom, calendarTo };
  }

  @Get()
  async getConnection(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.getOrCreate(organizationId);
  }

  @Patch()
  async updateConnection(
    @Param('organizationId') organizationId: string,
    @Body() body: UpdateMetaAdsConnectionDto,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.update(organizationId, body);
  }

  @Post('test')
  async testConnection(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.testConnection(organizationId);
  }

  @Post('sync')
  async syncNow(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.syncNow(organizationId);
  }

  /** Conversions API: send ad leads' funnel stages back to Meta. */
  @Get('capi')
  async getCapi(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.capiService.getStatus(organizationId);
  }

  @Patch('capi')
  async updateCapi(
    @Param('organizationId') organizationId: string,
    @Body() body: UpdateMetaCapiSettingsDto,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.capiService.updateSettings(organizationId, body);
  }

  /** M0 signal health: per channel and stage, eligible vs sent vs blocked vs not sendable, with reasons. */
  @Get('capi/health')
  async capiHealth(
    @Param('organizationId') organizationId: string,
    @Query('days') days: string | undefined,
    @Request() req: any,
  ) {
    this.assertManager(req, organizationId);
    return this.signalHealth.health(organizationId, days ? Number(days) : 90);
  }

  /** M0: what Meta knows about one lead (the click used, events sent, what waits and why). */
  @Get('capi/leads/:leadId')
  async capiLead(
    @Param('organizationId') organizationId: string,
    @Param('leadId') leadId: string,
    @Request() req: any,
  ) {
    this.assertManager(req, organizationId);
    return this.signalHealth.forLead(organizationId, leadId);
  }

  /** M0: owner-started catch-up of everything still inside Meta's 7-day window (dryRun = counts only). */
  @Post('capi/catch-up')
  async capiCatchUp(
    @Param('organizationId') organizationId: string,
    @Query('dryRun') dryRun: string | undefined,
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.signalHealth.catchUp(organizationId, { dryRun: dryRun === 'true' });
  }

  /** Reading ad signal details: owner, admin or manager. */
  private assertManager(req: any, organizationId: string) {
    this.assertOrg(req, organizationId);
    if (!['owner', 'admin', 'manager', 'super_admin'].includes(req.user.role)) {
      throw new ForbiddenException('Only an owner, admin or manager can see this');
    }
  }

  @Post('capi/test')
  async testCapi(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.capiService.sendTest(organizationId);
  }

  @Post('capi/send')
  async sendCapi(
    @Param('organizationId') organizationId: string,
    @Query('dryRun') dryRun: string | undefined,
    @Query('resendFailed') resendFailed: string | undefined,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.capiService.sendPending(organizationId, {
      dryRun: dryRun === 'true',
      manual: true,
      resendFailed: resendFailed === 'true',
    });
  }

  /** Finds (or creates) the WhatsApp Business Account's dataset and saves it for click-to-WhatsApp events. */
  @Post('capi/whatsapp-dataset')
  async findCapiWhatsappDataset(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.capiService.findWhatsappDataset(organizationId);
  }

  @Get('dashboard')
  async getDashboard(
    @Param('organizationId') organizationId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('tz') tz: string | undefined,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    const { fromDate, toDate, calendarFrom, calendarTo } = this.parseDateRange(
      from,
      to,
      tz,
    );

    return this.dashboardService.getDashboard(
      organizationId,
      fromDate,
      toDate,
      calendarFrom,
      calendarTo,
    );
  }

  /** Lead detail (web + phone): the ad / form this lead came from and the events sent to Meta. */
  @Get('leads/:leadId/ad-source')
  async getLeadAdSource(
    @Param('organizationId') organizationId: string,
    @Param('leadId') leadId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leadId)) {
      throw new BadRequestException('leadId must be a lead id');
    }
    return this.dashboardService.getLeadAdSource(organizationId, leadId);
  }

  @Get('attributions')
  async getAttributions(
    @Param('organizationId') organizationId: string,
    @Query('level') level: string,
    @Query('objectId') objectId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('tz') tz: string | undefined,
    @Query('page') pageRaw: string | undefined,
    @Query('limit') limitRaw: string | undefined,
    @Query('stageId') stageId: string | undefined,
    @Query('scoreBand') scoreBand: string | undefined,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    if (level !== 'ad' && level !== 'adset' && level !== 'campaign') {
      throw new BadRequestException('level must be ad, adset or campaign');
    }
    if (!objectId) {
      throw new BadRequestException('objectId is required');
    }

    const { fromDate, toDate } = this.parseDateRange(from, to, tz);
    const page = Math.max(1, parseInt(pageRaw || '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, parseInt(limitRaw || '25', 10) || 25),
    );

    return this.dashboardService.getAttributions(organizationId, {
      level,
      objectId,
      from: fromDate,
      to: toDate,
      page,
      limit,
      stageId: stageId || undefined,
      scoreBand: scoreBand || undefined,
    });
  }
}
