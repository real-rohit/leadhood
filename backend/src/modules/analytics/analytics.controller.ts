import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { AnalyticsService } from './analytics.service';
import {
  COMMAND_CENTER_PERIODS,
  CommandCenterService,
  type CommandCenterPeriod,
} from './command-center.service';
import { LeadQueryDto } from '../leads/dto/lead-query.dto';

@Controller('analytics')
@UseGuards(JwtAuthGuard)
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly commandCenterService: CommandCenterService,
  ) {}

  private parseMine(mine?: string): boolean {
    return mine === '1' || mine === 'true';
  }

  @Get('summary')
  async getSummary(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('mine') mine?: string,
  ) {
    return this.analyticsService.getSummary(
      orgId,
      userId,
      role,
      this.parseMine(mine),
    );
  }

  /** Live Command Center snapshot: today's pulse, pipeline, inbox, team and lines in one read. */
  @Get('command-center')
  async getCommandCenter(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('period') period?: string,
  ) {
    const p = COMMAND_CENTER_PERIODS.includes(period as CommandCenterPeriod)
      ? (period as CommandCenterPeriod)
      : 'day';
    return this.commandCenterService.getSnapshot(orgId, userId, role, p);
  }

  @Get('leads-overview')
  async getLeadsOverview(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('mine') mine?: string,
  ) {
    return this.analyticsService.getLeadsOverview(
      orgId,
      userId,
      role,
      this.parseMine(mine),
    );
  }

  @Get('sales')
  async getSalesOverview(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.analyticsService.getSalesOverview(orgId, userId, role);
  }

  @Get('products')
  async getProductPerformance(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.analyticsService.getProductPerformance(orgId, userId, role);
  }

  @Get('team')
  async getTeamPerformance(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('mine') mine?: string,
  ) {
    // If agent, they are only allowed to see their own metrics in the personal context.
    // The service handles this: agents see only their own row, whereas managers see all members.
    // Mobile passes mine=true so each user only sees their own row.
    return this.analyticsService.getTeamPerformance(
      orgId,
      userId,
      role,
      this.parseMine(mine),
    );
  }

  @Get('recent-conversations')
  async getRecentConversations(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('mine') mine?: string,
  ) {
    return this.analyticsService.getRecentConversations(
      orgId,
      userId,
      role,
      this.parseMine(mine),
    );
  }

  @Get('leads-extraction-insights')
  async getLeadsExtractionInsights(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: LeadQueryDto,
    @Query('full') full?: string,
  ) {
    return this.analyticsService.getLeadsExtractionInsights(
      orgId,
      userId,
      role,
      full === 'true' || full === '1',
      query,
    );
  }

  @Get('photo-gallery-insights')
  async getPhotoGalleryInsights(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('full') full?: string,
  ) {
    return this.analyticsService.getPhotoGalleryInsights(
      orgId,
      userId,
      role,
      full === 'true' || full === '1',
    );
  }

  @Get('ops-dashboards')
  async getOpsDashboards(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('mine') mine?: string,
  ) {
    return this.analyticsService.getOpsDashboards(
      orgId,
      userId,
      role,
      this.parseMine(mine),
    );
  }
}
