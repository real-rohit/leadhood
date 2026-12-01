import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import type { EpisodeViewer } from './contracts.js';
import {
  EpisodeBuildDto,
  EpisodeSettingsDto,
  MorningMarkDto,
} from './dto/episodes.dto.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { EpisodesService } from './episodes.service.js';
import { MorningListService } from './morning-list.service.js';
import { QuietPrepService } from './quiet-prep.service.js';

/**
 * Episodes and background thinking (chat brain v3 P7). Org from the session only; lead reads use the
 * lead page's visibility rule; settings and builds are owner / admin.
 */
@Controller('episodes')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class EpisodesController {
  constructor(
    private readonly episodes: EpisodesService,
    private readonly settings: EpisodeSettingsService,
    private readonly quiet: QuietPrepService,
    private readonly morning: MorningListService,
  ) {}

  private v(req: any): EpisodeViewer {
    return dashboardViewerFromReq(req);
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.settings.get(this.v(req).organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: EpisodeSettingsDto) {
    const v = this.v(req);
    return this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
  }

  @Get('overview')
  overview(@Req() req: any) {
    return this.episodes.overview(this.v(req));
  }

  @Post('build/estimate')
  estimate(@Req() req: any, @Body() dto: EpisodeBuildDto) {
    return this.episodes.estimate(this.v(req), dto);
  }

  @Post('build')
  build(@Req() req: any, @Body() dto: EpisodeBuildDto) {
    return this.episodes.buildNow(this.v(req), dto);
  }

  @Get('leads/:leadId')
  forLead(
    @Req() req: any,
    @Param('leadId') leadId: string,
    @Query('limit') limit?: string,
  ) {
    return this.episodes.forLead(this.v(req), leadId, Number(limit) || 20);
  }

  @Get('leads/:leadId/quiet-prep')
  quietPrep(@Req() req: any, @Param('leadId') leadId: string) {
    return this.quiet.view(this.v(req), leadId);
  }

  @Post('leads/:leadId/quiet-prep/refresh')
  refreshQuietPrep(@Req() req: any, @Param('leadId') leadId: string) {
    return this.quiet.refresh(this.v(req), leadId);
  }

  @Get('leads/:leadId/customers-like-you')
  likeYou(@Req() req: any, @Param('leadId') leadId: string) {
    return this.episodes.customersLikeYou(this.v(req), leadId);
  }

  @Get('morning')
  morningList(
    @Req() req: any,
    @Query('date') date?: string,
    @Query('status') status?: string,
    @Query('assignedTo') assignedTo?: string,
  ) {
    return this.morning.list(this.v(req), {
      date,
      status: status === 'all' ? 'all' : 'open',
      assignedTo: assignedTo || undefined,
    });
  }

  @Post('morning/rebuild')
  rebuildMorning(@Req() req: any) {
    return this.morning.rebuild(this.v(req));
  }

  @Patch('morning/:id')
  mark(@Req() req: any, @Param('id') id: string, @Body() dto: MorningMarkDto) {
    return this.morning.mark(this.v(req), id, dto.status);
  }
}
