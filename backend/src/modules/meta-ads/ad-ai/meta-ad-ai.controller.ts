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
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { isValidTimeZone, localDayBounds } from '../meta-ads-timezone.util.js';
import type { AdAiSettingsPatch } from './ad-ai-settings.util.js';
import { MetaAdAiService, type SaveAdPlaybookInput } from './meta-ad-ai.service.js';

/** Meta 360 C7: ad AI settings, per-ad playbooks, ad lead scores, speed to lead. */
@Controller('organizations/:organizationId/meta-ads/ad-ai')
@UseGuards(JwtAuthGuard)
export class MetaAdAiController {
  constructor(private readonly adAi: MetaAdAiService) {}

  /** Same rule as the Meta Ads page: managers and owners read, agents don't. */
  private assertOrg(req: any, organizationId: string) {
    if (req.user.organizationId !== organizationId) throw new ForbiddenException('Unauthorized');
    if (req.user.role === 'agent') {
      throw new ForbiddenException('Meta Ads is available to managers and owners');
    }
  }

  /** What the AI says to ad leads and how leads are scored: owner / admin only. */
  private assertOwner(req: any, organizationId: string) {
    this.assertOrg(req, organizationId);
    if (!['owner', 'admin', 'super_admin'].includes(req.user.role)) {
      throw new ForbiddenException('Only an owner or admin can change this');
    }
  }

  private range(from?: string, to?: string, tz?: string) {
    if (!from || !to) throw new BadRequestException('from and to query params are required');
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    let start: Date;
    let end: Date;
    if (dateOnly.test(from) && dateOnly.test(to)) {
      const b = localDayBounds(from, to, tz && isValidTimeZone(tz) ? tz : 'UTC');
      start = b.start;
      end = b.end;
    } else {
      start = new Date(from);
      end = new Date(to);
    }
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      throw new BadRequestException('Invalid from/to dates');
    }
    return { start, end };
  }

  @Get('settings')
  async getSettings(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.adAi.getSettings(organizationId);
  }

  @Patch('settings')
  async updateSettings(
    @Param('organizationId') organizationId: string,
    @Body() body: AdAiSettingsPatch,
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.adAi.updateSettings(organizationId, {
      adContextInReplies: body?.adContextInReplies,
      usePlaybooks: body?.usePlaybooks,
      scoring: body?.scoring,
      hotThreshold: body?.hotThreshold,
      warmThreshold: body?.warmThreshold,
    });
  }

  @Get('speed')
  async speed(
    @Param('organizationId') organizationId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('tz') tz: string | undefined,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    const { start, end } = this.range(from, to, tz);
    return this.adAi.speedReport(organizationId, start, end);
  }

  @Get('scores')
  async scores(
    @Param('organizationId') organizationId: string,
    @Query('band') band: string | undefined,
    @Query('limit') limit: string | undefined,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('tz') tz: string | undefined,
    @Query('campaignId') campaignId: string | undefined,
    @Query('adId') adId: string | undefined,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    const r = from && to ? this.range(from, to, tz) : null;
    return this.adAi.listScores(organizationId, {
      band,
      limit: limit ? parseInt(limit, 10) : undefined,
      from: r?.start,
      to: r?.end,
      campaignId: campaignId || undefined,
      adId: adId || undefined,
    });
  }

  @Post('scores/refresh')
  async refreshScores(
    @Param('organizationId') organizationId: string,
    @Body() body: { days?: number; limit?: number },
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.adAi.rescoreRecent(organizationId, { days: body?.days, limit: body?.limit });
  }

  @Get('leads/:leadId')
  async leadContext(
    @Param('organizationId') organizationId: string,
    @Param('leadId') leadId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.adAi.leadContext(organizationId, leadId);
  }

  @Get('playbooks')
  async listPlaybooks(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.adAi.listPlaybooks(organizationId);
  }

  @Put('playbooks')
  async savePlaybook(
    @Param('organizationId') organizationId: string,
    @Body() body: SaveAdPlaybookInput,
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.adAi.savePlaybook(organizationId, req.user.userId || req.user.id || null, {
      level: body?.level,
      objectId: body?.objectId,
      objectName: body?.objectName,
      product: body?.product,
      offer: body?.offer,
      priceRange: body?.priceRange,
      playbook: body?.playbook,
      enabled: body?.enabled,
    });
  }

  @Delete('playbooks/:id')
  async deletePlaybook(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.adAi.deletePlaybook(organizationId, id);
  }
}
