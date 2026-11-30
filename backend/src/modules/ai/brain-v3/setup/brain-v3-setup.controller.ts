import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../../../custom-dashboards/custom-dashboards.service.js';
import {
  BrainV3SetupService,
  type SetupActor,
} from './brain-v3-setup.service.js';
import {
  SetupEditDto,
  SetupGoLiveDto,
  SetupPlatformDto,
} from './dto/brain-v3-setup.dto.js';

/** F5 "New AI" card: Settings → AI → Models. Org from the session only; owner / admin act. */
@Controller('ai/brain-v3/setup')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class BrainV3SetupController {
  constructor(private readonly setup: BrainV3SetupService) {}

  private actor(req: any): SetupActor & { organizationId: string } {
    const v = dashboardViewerFromReq(req);
    return {
      organizationId: v.organizationId,
      userId: v.userId ?? null,
      role: v.role,
      kind: 'person',
      superAdmin: Boolean(req.user?.isSuperAdmin),
    };
  }

  @Get()
  async get(@Req() req: any) {
    const a = this.actor(req);
    const [status, platform] = await Promise.all([
      this.setup.status(a.organizationId),
      this.setup.platform(),
    ]);
    return { ...status, platform, canChangePlatform: Boolean(a.superAdmin) };
  }

  @Post('draft')
  draft(@Req() req: any) {
    const a = this.actor(req);
    return this.setup.draft(a.organizationId, a);
  }

  @Patch('draft')
  edit(@Req() req: any, @Body() dto: SetupEditDto) {
    const a = this.actor(req);
    return this.setup.editDraft(a.organizationId, a, {
      briefing: dto.briefing,
      handbook: dto.handbook,
    });
  }

  @Post('go-live')
  goLive(@Req() req: any, @Body() dto: SetupGoLiveDto) {
    const a = this.actor(req);
    return this.setup.goLive(a.organizationId, a, {
      mode: dto.mode,
      rolloutPercent: dto.rolloutPercent,
      replace: dto.replace === true,
    });
  }

  @Patch('platform')
  platform(@Req() req: any, @Body() dto: SetupPlatformDto) {
    return this.setup.updatePlatform(this.actor(req), {
      autoDraft: dto.autoDraft,
      autoGoLive: dto.autoGoLive,
      autoGoLiveMode: dto.autoGoLiveMode,
      autoGoLivePercent: dto.autoGoLivePercent,
    });
  }
}
