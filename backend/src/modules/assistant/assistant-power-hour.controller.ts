import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantPowerHourService } from './assistant-power-hour.service.js';
import type { WorkdayViewer } from './assistant-workday.ports.js';
import { PowerHourCallDto, PowerHourSkipDto, PowerHourStartDto } from './dto/assistant-workday.dto.js';

/**
 * Power Hour server session (spec §3.10): start / current / log a call / skip / end. No LLM, no
 * turn counted. Same AI Agent gate as the rest of /assistant (the member's switch must be on).
 */
@Controller('assistant/power-hour')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantPowerHourController {
  constructor(
    private readonly powerHour: AssistantPowerHourService,
    private readonly context: AssistantContextService,
  ) {}

  private async viewer(req: any): Promise<WorkdayViewer> {
    const v = { ...dashboardViewerFromReq(req), permissions: req.membership?.permissions ?? [] };
    const member = await this.context.member(v.organizationId, v.userId);
    if (!member?.aiAgent || member.blocked) throw new ForbiddenException({ message: 'AI Agent is off for you' });
    return v;
  }

  @Post('start')
  @HttpCode(200)
  async start(@Req() req: any, @Body() dto: PowerHourStartDto) {
    return this.powerHour.start(await this.viewer(req), dto.minutes);
  }

  @Get('current')
  async current(@Req() req: any) {
    return this.powerHour.current(await this.viewer(req));
  }

  @Post(':id/call')
  @HttpCode(200)
  async call(@Req() req: any, @Param('id') id: string, @Body() dto: PowerHourCallDto) {
    return this.powerHour.logCall(await this.viewer(req), id, dto.leadId, dto.outcome);
  }

  @Post(':id/skip')
  @HttpCode(200)
  async skip(@Req() req: any, @Param('id') id: string, @Body() dto: PowerHourSkipDto) {
    return this.powerHour.skip(await this.viewer(req), id, dto.leadId);
  }

  @Post(':id/end')
  @HttpCode(200)
  async end(@Req() req: any, @Param('id') id: string) {
    return this.powerHour.end(await this.viewer(req), id);
  }
}
