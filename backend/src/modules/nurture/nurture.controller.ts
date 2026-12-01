import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { NurtureVocabService } from './services/nurture-vocab.service.js';
import { NurtureChannelSettingsService } from './services/nurture-channel-settings.service.js';
import { NurturePlaybookService } from './services/nurture-playbook.service.js';
import { SegmentCriteriaSuggestService } from './services/segment-criteria-suggest.service.js';
import { SegmentReplayService } from './services/segment-replay.service.js';
import { SegmentSourceBackfillService } from './services/segment-source-backfill.service.js';
import type { NurturePlaybookStep } from '../../core/database/schema/nurture.js';

@Controller('v1/nurture')
@UseGuards(JwtAuthGuard)
export class NurtureController {
  constructor(
    private readonly vocabService: NurtureVocabService,
    private readonly settingsService: NurtureChannelSettingsService,
    private readonly playbookService: NurturePlaybookService,
    private readonly criteriaSuggest: SegmentCriteriaSuggestService,
    private readonly segmentReplays: SegmentReplayService,
    private readonly sourceBackfill: SegmentSourceBackfillService,
  ) {}

  private requireOwnerOrAdmin(role: string | null | undefined, what: string) {
    if (!['owner', 'admin', 'super_admin'].includes(String(role ?? ''))) {
      throw new ForbiddenException(`Only an owner or admin can ${what}`);
    }
  }

  // ================= Segments CRUD =================
  @Get('vocab/segments')
  async getSegments(@CurrentUser('organizationId') orgId: string) {
    return this.vocabService.findAllSegments(orgId);
  }

  @Post('vocab/segments')
  @HttpCode(HttpStatus.CREATED)
  async createSegment(
    @CurrentUser('organizationId') orgId: string,
    @Body()
    body: {
      slug: string;
      label: string;
      description?: string;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.vocabService.createSegment(orgId, body);
  }

  @Patch('vocab/segments/:id')
  async updateSegment(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body()
    body: {
      label?: string;
      description?: string;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.vocabService.updateSegment(orgId, id, body);
  }

  @Delete('vocab/segments/:id')
  async deleteSegment(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.vocabService.deleteSegment(orgId, id);
  }

  // ================= Classification replay (customer type accuracy) =================
  /** Re-run the classifier on staff-confirmed leads (dryRun) and compare. MCP: run_segment_replay */
  @Post('segment-replays')
  async runSegmentReplay(
    @CurrentUser('organizationId') orgId: string,
    @Body() body: { maxCases?: number; wait?: boolean },
  ) {
    return this.segmentReplays.start(orgId, {
      maxCases: typeof body?.maxCases === 'number' ? body.maxCases : undefined,
      wait: body?.wait === true,
    });
  }

  /**
   * One-off: mark types set before segment_source existed as staff-set / phone-set where provable.
   * dryRun counts only. MCP: backfill_segment_sources
   */
  @Post('segment-sources/backfill')
  async backfillSegmentSources(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: { dryRun?: boolean; limit?: number; marker?: string },
  ) {
    this.requireOwnerOrAdmin(role, 'backfill customer type sources');
    return this.sourceBackfill.run(orgId, {
      dryRun: body?.dryRun === true,
      limit: typeof body?.limit === 'number' ? body.limit : undefined,
      marker: typeof body?.marker === 'string' ? body.marker : undefined,
    });
  }

  /** Undo a backfill by its marker. MCP: backfill_segment_sources undo=true */
  @Post('segment-sources/backfill/undo')
  async undoBackfillSegmentSources(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: { marker: string },
  ) {
    this.requireOwnerOrAdmin(role, 'undo a customer type source backfill');
    return this.sourceBackfill.undo(orgId, String(body?.marker ?? ''));
  }

  /** MCP: list_segment_replays */
  @Get('segment-replays')
  async listSegmentReplays(@CurrentUser('organizationId') orgId: string, @Query('limit') limit?: string) {
    return this.segmentReplays.list(orgId, limit ? Number(limit) : 20);
  }

  /** MCP: get_segment_replay */
  @Get('segment-replays/:id')
  async getSegmentReplay(@CurrentUser('organizationId') orgId: string, @Param('id') id: string) {
    return this.segmentReplays.getById(orgId, id);
  }

  /** Draft recognition criteria from leads staff confirmed as this type (nothing saved). MCP: suggest_customer_type_criteria */
  @Post('vocab/segments/:id/suggest-criteria')
  async suggestCriteria(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.criteriaSuggest.suggestCriteria(orgId, id);
  }

  // ================= Intents CRUD =================
  @Get('vocab/intents')
  async getIntents(@CurrentUser('organizationId') orgId: string) {
    return this.vocabService.findAllIntents(orgId);
  }

  @Post('vocab/intents')
  @HttpCode(HttpStatus.CREATED)
  async createIntent(
    @CurrentUser('organizationId') orgId: string,
    @Body()
    body: {
      slug: string;
      label: string;
      description?: string;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.vocabService.createIntent(orgId, body);
  }

  @Patch('vocab/intents/:id')
  async updateIntent(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body()
    body: {
      label?: string;
      description?: string;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.vocabService.updateIntent(orgId, id, body);
  }

  @Delete('vocab/intents/:id')
  async deleteIntent(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.vocabService.deleteIntent(orgId, id);
  }

  // ================= Engagement Statuses CRUD =================
  @Get('vocab/engagement-statuses')
  async getEngagementStatuses(@CurrentUser('organizationId') orgId: string) {
    return this.vocabService.findAllEngagementStatuses(orgId);
  }

  @Post('vocab/engagement-statuses')
  @HttpCode(HttpStatus.CREATED)
  async createEngagementStatus(
    @CurrentUser('organizationId') orgId: string,
    @Body()
    body: {
      slug: string;
      label: string;
      description?: string;
      isTerminal?: boolean;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.vocabService.createEngagementStatus(orgId, body);
  }

  @Patch('vocab/engagement-statuses/:id')
  async updateEngagementStatus(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body()
    body: {
      label?: string;
      description?: string;
      isTerminal?: boolean;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.vocabService.updateEngagementStatus(orgId, id, body);
  }

  @Delete('vocab/engagement-statuses/:id')
  async deleteEngagementStatus(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.vocabService.deleteEngagementStatus(orgId, id);
  }

  // ================= Starter Templates Import =================
  @Post('vocab/import-starter')
  @HttpCode(HttpStatus.OK)
  async importStarter(
    @CurrentUser('organizationId') orgId: string,
    @Body() body: { templateId: string },
  ) {
    return this.vocabService.importStarterTemplate(orgId, body.templateId);
  }

  // ================= Channel Settings =================
  @Get('channel-settings')
  async getSettings(@CurrentUser('organizationId') orgId: string) {
    return this.settingsService.findOne(orgId);
  }

  @Put('channel-settings')
  async updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @Body()
    body: {
      sessionKeeperEnabled?: boolean;
      sessionKeeperMaxTouches?: number;
      sessionKeeperGapMinutes?: number;
      windowClosedAction?: string;
      evolutionBridgeInstanceId?: string | null;
      bridgeIntroTemplate?: string;
      playbookEnabled?: boolean;
      templateFollowupMaxPerSilence?: number;
      templateFollowupGapHours?: number;
    },
  ) {
    return this.settingsService.update(orgId, body);
  }

  // ================= Playbooks (Phase 1B) =================
  @Get('playbooks')
  async listPlaybooks(@CurrentUser('organizationId') orgId: string) {
    return this.playbookService.findAll(orgId);
  }

  @Post('playbooks')
  @HttpCode(HttpStatus.CREATED)
  async createPlaybook(
    @CurrentUser('organizationId') orgId: string,
    @Body()
    body: {
      segmentId: string;
      name: string;
      isActive?: boolean;
      steps?: NurturePlaybookStep[];
    },
  ) {
    return this.playbookService.create(orgId, body);
  }

  /** Create default playbooks for every active segment that is missing one. */
  @Post('playbooks/ensure-all')
  @HttpCode(HttpStatus.OK)
  async ensureAllPlaybooks(@CurrentUser('organizationId') orgId: string) {
    return this.playbookService.ensurePlaybooksForAllSegments(orgId);
  }

  @Put('playbooks/:id')
  async updatePlaybook(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      isActive?: boolean;
      steps?: NurturePlaybookStep[];
      segmentId?: string;
    },
  ) {
    return this.playbookService.update(orgId, id, body);
  }

  @Delete('playbooks/:id')
  async deletePlaybook(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.playbookService.remove(orgId, id);
  }

  @Post('playbooks/preview')
  @HttpCode(HttpStatus.OK)
  async previewPlaybook(
    @CurrentUser('organizationId') orgId: string,
    @Body()
    body: {
      leadId: string;
      stepId?: string;
      playbookId?: string;
      steps?: any[];
    },
  ) {
    return this.playbookService.preview(orgId, body.leadId, {
      stepId: body.stepId,
      playbookId: body.playbookId,
      steps: body.steps,
    });
  }
}
