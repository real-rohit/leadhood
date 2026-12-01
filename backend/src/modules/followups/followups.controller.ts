import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Patch,
  UseGuards,
  Req,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { FollowupsService } from './followups.service.js';
import { FollowupsMonitorService } from './followups-monitor.service.js';
import { OpenLeadBackfillService } from './open-lead-backfill.service.js';
import { FollowupCampaignsService } from './followup-campaigns.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { isAgent } from '../../core/auth/rbac/scope.util.js';
import {
  CreateFollowupCampaignDto,
  UpdateFollowupCampaignDto,
  FollowupCampaignSettingsDto,
} from './dto/followup-campaign.dto.js';

import { FollowupBucketService } from './followup-bucket.service.js';
import { MissedTaskFallbackService } from './missed-task-fallback.service.js';
import { NotOnWhatsappTaggerService } from './not-on-whatsapp-tagger.service.js';
@Controller('v1/followups')
@UseGuards(JwtAuthGuard)
export class FollowupsController {
  constructor(
    private readonly followupsService: FollowupsService,
    private readonly followupsMonitorService: FollowupsMonitorService,
    private readonly openLeadBackfill: OpenLeadBackfillService,
    private readonly campaignsService: FollowupCampaignsService,
    private readonly bucketService: FollowupBucketService,
    private readonly missedTaskFallback: MissedTaskFallbackService,
    private readonly notOnWhatsappTagger: NotOnWhatsappTaggerService,
  ) {}

  /** Follow-up rules are org-level automation; agents may not manage them. */
  private assertNotAgent(req: any) {
    if (isAgent(req.user?.role)) {
      throw new ForbiddenException('Agents cannot manage follow-up rules');
    }
  }

  /** §10bh: silent open leads + scheduled auto follow-ups per bucket (hot / warm / cold). */
  @Get('buckets')
  async bucketOverview(@Req() req: any) {
    this.assertNotAgent(req);
    return this.bucketService.overview(req.user.organizationId);
  }

  /** Missed task → DoubleTick fallback log (same as MCP list_followup_fallbacks): agent → own, manager → team. */
  @Get('missed-task-fallbacks')
  async missedTaskFallbacks(
    @Req() req: any,
    @Query() query: Record<string, string>,
  ) {
    return this.missedTaskFallback.list(
      req.user.organizationId,
      {
        from: query.from,
        to: query.to,
        agentId: query.agentId,
        status: query.status,
        limit: query.limit ? Number(query.limit) : undefined,
      },
      { userId: req.user.id, role: req.user.role },
    );
  }

  /**
   * Not in WhatsApp tag: check the numbers behind failed WhatsApp sends with WhatsApp itself and
   * tag only the ones WhatsApp says have no account. sinceDays (≤180) backfills old failures;
   * dryRun=true checks but writes nothing. Owner / admin / manager only.
   */
  @Post('not-on-whatsapp/scan')
  async scanNotOnWhatsapp(
    @Req() req: any,
    @Body() body: { sinceDays?: number; sinceMinutes?: number; dryRun?: boolean },
  ) {
    this.assertNotAgent(req);
    return this.notOnWhatsappTagger.scanOrg(req.user.organizationId, {
      sinceDays: body?.sinceDays,
      sinceMinutes: body?.sinceMinutes,
      dryRun: body?.dryRun === true,
    });
  }

  @Get('rules')
  async getRules(@Req() req: any) {
    this.assertNotAgent(req);
    return this.followupsService.getRules(req.user.organizationId);
  }

  @Post('rules')
  async createRule(@Req() req: any, @Body() data: any) {
    this.assertNotAgent(req);
    return this.followupsService.createRule(req.user.organizationId, data);
  }

  @Post('rules/test')
  async testRule(
    @Req() req: any,
    @Body() data: { condition: string; value: any; delayHours?: number },
  ) {
    this.assertNotAgent(req);
    return this.followupsService.testRule(
      req.user.organizationId,
      data.condition,
      data.value,
      data.delayHours,
    );
  }

  @Put('rules/:id')
  async updateRule(
    @Req() req: any,
    @Param('id') id: string,
    @Body() data: any,
  ) {
    this.assertNotAgent(req);
    return this.followupsService.updateRule(req.user.organizationId, id, data);
  }

  @Delete('rules/:id')
  async deleteRule(@Req() req: any, @Param('id') id: string) {
    this.assertNotAgent(req);
    return this.followupsService.deleteRule(req.user.organizationId, id);
  }

  @Get('campaigns/settings')
  async getCampaignSettings(@Req() req: any) {
    this.assertNotAgent(req);
    const settings = await this.campaignsService.getAudience(
      req.user.organizationId,
    );
    let cancelled = 0;
    if (settings.followupAudience === 'campaign_only') {
      cancelled = await this.campaignsService.cancelNonCampaignAutoFollowups(
        req.user.organizationId,
      );
    }
    return { ...settings, cancelled };
  }

  @Patch('campaigns/settings')
  async updateCampaignSettings(
    @Req() req: any,
    @Body() body: FollowupCampaignSettingsDto,
  ) {
    this.assertNotAgent(req);
    return this.campaignsService.updateAudience(
      req.user.organizationId,
      body.followupAudience,
    );
  }

  @Post('campaigns/preview-query')
  async previewCampaignQuery(
    @Req() req: any,
    @Body()
    body: {
      leadQuery?: Record<string, any>;
      filterSpec?: Record<string, any> | null;
    },
  ) {
    this.assertNotAgent(req);
    return this.campaignsService.previewQuery(
      req.user.organizationId,
      body.leadQuery,
      body.filterSpec as any,
    );
  }

  @Get('campaigns/instance-queues')
  async campaignInstanceQueues(@Req() req: any) {
    this.assertNotAgent(req);
    return this.campaignsService.instanceQueuedCounts(req.user.organizationId);
  }

  @Get('campaigns')
  async listCampaigns(@Req() req: any) {
    this.assertNotAgent(req);
    return this.campaignsService.list(req.user.organizationId);
  }

  @Post('campaigns')
  async createCampaign(
    @Req() req: any,
    @Body() body: CreateFollowupCampaignDto,
  ) {
    this.assertNotAgent(req);
    const campaign = await this.campaignsService.create(
      req.user.organizationId,
      body,
      req.user.id,
    );
    let kickoffStarted = false;
    if (campaign.isActive) {
      this.campaignsService.startKickoff(req.user.organizationId, campaign.id);
      kickoffStarted = true;
    }
    return { ...campaign, kickoffStarted };
  }

  @Get('campaigns/:id/preview')
  async previewCampaign(@Req() req: any, @Param('id') id: string) {
    this.assertNotAgent(req);
    return this.campaignsService.preview(req.user.organizationId, id);
  }

  @Post('campaigns/:id/kickoff')
  async kickoffCampaign(@Req() req: any, @Param('id') id: string) {
    this.assertNotAgent(req);
    const campaign = await this.campaignsService.get(
      req.user.organizationId,
      id,
    );
    if (!campaign.isActive) {
      throw new BadRequestException('Campaign is not active');
    }
    return this.campaignsService.startKickoff(req.user.organizationId, id);
  }

  @Put('campaigns/:id')
  async updateCampaign(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: UpdateFollowupCampaignDto,
  ) {
    this.assertNotAgent(req);
    const campaign = await this.campaignsService.update(
      req.user.organizationId,
      id,
      body,
    );
    return campaign;
  }

  @Delete('campaigns/:id')
  async deleteCampaign(@Req() req: any, @Param('id') id: string) {
    this.assertNotAgent(req);
    return this.campaignsService.remove(req.user.organizationId, id);
  }

  @Get('ai-insights')
  async getAIInsights(@Req() req: any) {
    return this.followupsService.getAIInsights(req.user.organizationId);
  }

  @Get()
  async getFollowups(
    @Req() req: any,
    @Query('view') view: 'today' | 'upcoming' | 'past' | 'all' = 'today',
    @Query('search') search?: string,
  ) {
    return this.followupsService.getFollowups(
      req.user.organizationId,
      view,
      {
        userId: req.user.id,
        role: req.user.role,
      },
      search,
    );
  }

  @Get('monitor/summary')
  async getMonitorSummary(@Req() req: any) {
    return this.followupsMonitorService.getSummary(req.user.organizationId, {
      userId: req.user.id,
      role: req.user.role,
    });
  }

  @Get('monitor/cold-leads')
  async getColdLeads(
    @Req() req: any,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('sort') sort?: string,
    @Query('stage') stage?: string,
    @Query('channel') channel?: string,
    @Query('hasCustomerType') hasCustomerType?: string,
    @Query('silentMinHours') silentMinHours?: number,
    @Query('followupCountMin') followupCountMin?: number,
    @Query('followupCountMax') followupCountMax?: number,
    @Query('bucket') bucket?: string,
    @Query('chainReason') chainReason?: string,
    @Query('waitingOnAi') waitingOnAi?: string,
    @Query('search') search?: string,
  ) {
    const waitingOnAiBool = waitingOnAi === 'true' ? true : undefined;
    return this.followupsMonitorService.getColdLeads(
      req.user.organizationId,
      {
        page,
        limit,
        sort,
        stage,
        channel,
        hasCustomerType:
          hasCustomerType === 'true'
            ? true
            : hasCustomerType === 'false'
              ? false
              : undefined,
        silentMinHours,
        followupCountMin,
        followupCountMax,
        bucket,
        chainReason,
        waitingOnAi: waitingOnAiBool,
        search,
      },
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Get('monitor/cold-leads/:leadId/timeline')
  async getColdLeadTimeline(@Req() req: any, @Param('leadId') leadId: string) {
    return this.followupsMonitorService.getColdLeadTimeline(
      req.user.organizationId,
      leadId,
      { userId: req.user.id, role: req.user.role },
    );
  }

  /** Phase 3B — bulk nudge (force FU) up to 25 leads. Agents forbidden. */
  @Post('monitor/bulk-nudge')
  async bulkNudge(
    @Req() req: any,
    @Body() body: { leadIds: string[] } = { leadIds: [] },
  ) {
    this.assertNotAgent(req);
    return this.followupsMonitorService.bulkNudge(
      req.user.organizationId,
      body.leadIds || [],
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Post('monitor/:leadId/force')
  async forceFollowup(
    @Req() req: any,
    @Param('leadId') leadId: string,
    @Body() body: { subject?: string; plannedMessage?: string },
  ) {
    return this.followupsMonitorService.forceFollowup(
      req.user.organizationId,
      leadId,
      body,
      { userId: req.user.id, role: req.user.role },
    );
  }

  /**
   * Phase 3N — manual / local test trigger for periodic open-lead repair
   * (tags + NFD sync + schedule FU). Agents forbidden.
   * Body: { dryRun?: boolean, batchSize?: number, forceRun?: boolean }
   */
  @Post('monitor/open-lead-backfill/run')
  async runOpenLeadBackfill(
    @Req() req: any,
    @Body()
    body: { dryRun?: boolean; batchSize?: number; forceRun?: boolean } = {},
  ) {
    this.assertNotAgent(req);
    return this.openLeadBackfill.runBackfill({
      dryRun: body.dryRun === true,
      forceRun: body.forceRun !== false, // manual API defaults to force so local test works without env
      organizationId: req.user.organizationId,
      batchSize: body.batchSize,
    });
  }

  @Get(':id')
  async getFollowup(@Req() req: any, @Param('id') id: string) {
    return this.followupsService.getFollowup(req.user.organizationId, id, {
      userId: req.user.id,
      role: req.user.role,
    });
  }

  @Post()
  async createFollowup(@Req() req: any, @Body() data: any) {
    return this.followupsService.createFollowup(req.user.organizationId, data, {
      userId: req.user.id,
      role: req.user.role,
    });
  }

  @Put(':id')
  async updateFollowup(
    @Req() req: any,
    @Param('id') id: string,
    @Body() data: any,
  ) {
    return this.followupsService.updateFollowup(
      req.user.organizationId,
      id,
      data,
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Post(':id/complete')
  async completeFollowup(
    @Req() req: any,
    @Param('id') id: string,
    @Body('outcome') outcome: string,
  ) {
    return this.followupsService.completeFollowup(
      req.user.organizationId,
      id,
      outcome,
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Post(':id/snooze')
  async snoozeFollowup(
    @Req() req: any,
    @Param('id') id: string,
    @Body('hours') hours: number = 24,
  ) {
    return this.followupsService.snoozeFollowup(
      req.user.organizationId,
      id,
      hours,
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Delete(':id')
  async deleteFollowup(@Req() req: any, @Param('id') id: string) {
    return this.followupsService.deleteFollowup(req.user.organizationId, id, {
      userId: req.user.id,
      role: req.user.role,
    });
  }
}
