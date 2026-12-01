import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import {
  DraftPreviewDto,
  FollowupsV3SettingsDto,
  LostReasonDto,
  MarketChangeDto,
  WinbackDecideDto,
  WinbackScanDto,
} from './followups-v3.dto.js';
import { FollowupsV3SettingsService } from './followups-v3-settings.service.js';
import { FollowupsV3Service } from './followups-v3.service.js';
import { LostReasonService, type V3Viewer } from './lost-reason.service.js';
import { WinbackService } from './winback.service.js';
import { ForbiddenException } from '@nestjs/common';

/**
 * Chat brain v3 P14: follow-ups from the customer file, hand-over summaries, lost reasons, win-back.
 * Org from the session only. Settings: owner / admin. Lead reads: the lead's agent or above.
 */
@Controller('followups-v3')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class FollowupsV3Controller {
  constructor(
    private readonly settings: FollowupsV3SettingsService,
    private readonly svc: FollowupsV3Service,
    private readonly lost: LostReasonService,
    private readonly winback: WinbackService,
  ) {}

  private v(req: any): V3Viewer {
    return dashboardViewerFromReq(req);
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.settings.get(this.v(req).organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: FollowupsV3SettingsDto) {
    const v = this.v(req);
    return this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
  }

  @Get('stats')
  stats(@Req() req: any) {
    return this.svc.stats(this.v(req));
  }

  @Get('leads/:leadId/handover-summary')
  handover(@Req() req: any, @Param('leadId') leadId: string) {
    return this.svc.handoverSummary(this.v(req), leadId);
  }

  @Post('leads/:leadId/draft-preview')
  preview(
    @Req() req: any,
    @Param('leadId') leadId: string,
    @Body() dto: DraftPreviewDto,
  ) {
    return this.svc.previewDraft(this.v(req), leadId, dto?.trueReason);
  }

  @Get('lost-reasons')
  lostReasons(
    @Req() req: any,
    @Query('unconfirmed') unconfirmed?: string,
    @Query('reason') reason?: string,
    @Query('limit') limit?: string,
  ) {
    return this.lost.list(this.v(req), {
      unconfirmed: unconfirmed === 'true',
      reason: reason || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('leads/:leadId/lost-reason')
  getLostReason(@Req() req: any, @Param('leadId') leadId: string) {
    return this.lost.get(this.v(req), leadId);
  }

  @Put('leads/:leadId/lost-reason')
  setLostReason(
    @Req() req: any,
    @Param('leadId') leadId: string,
    @Body() dto: LostReasonDto,
  ) {
    return this.lost.set(this.v(req), leadId, dto.reason, dto.detail);
  }

  @Get('winback')
  listWinback(@Req() req: any, @Query('status') status?: string) {
    return this.winback.list(this.v(req), { status: status || undefined });
  }

  @Post('winback/scan')
  scan(@Req() req: any, @Body() dto: WinbackScanDto) {
    const v = this.v(req);
    if (!['owner', 'admin', 'super_admin'].includes(v.role))
      throw new ForbiddenException('Only an owner or admin can run a scan');
    return this.winback.scan(v.organizationId, {
      dryRun: dto?.dryRun !== false,
    });
  }

  @Post('winback/decide')
  decide(@Req() req: any, @Body() dto: WinbackDecideDto) {
    return this.winback.decide(this.v(req), dto.ids, dto.action, dto.messages);
  }

  @Get('winback/market-changes')
  marketChanges(@Req() req: any) {
    return this.winback.listMarketChanges(this.v(req));
  }

  @Post('winback/market-changes')
  addMarketChange(@Req() req: any, @Body() dto: MarketChangeDto) {
    return this.winback.addMarketChange(this.v(req), dto.city, dto.note);
  }
}
