import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { AssistantCoachingService } from './assistant-coaching.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import type { WorkdayViewer } from './assistant-workday.ports.js';
import { CoachingQueryDto, CoachingShareDto } from './dto/assistant-workday.dto.js';

/**
 * Weekly coaching (private to the member): GET returns only the caller's own week; POST share is the
 * member's explicit opt-in to send it to their manager. Rule-made, no LLM.
 */
@Controller('assistant/coaching')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantCoachingController {
  constructor(
    private readonly coaching: AssistantCoachingService,
    private readonly context: AssistantContextService,
  ) {}

  private async viewer(req: any): Promise<WorkdayViewer> {
    const v = { ...dashboardViewerFromReq(req), permissions: req.membership?.permissions ?? [] };
    const member = await this.context.member(v.organizationId, v.userId);
    if (!member?.aiAgent || member.blocked) throw new ForbiddenException({ message: 'AI Agent is off for you' });
    return v;
  }

  @Get()
  async digest(@Req() req: any, @Query() q: CoachingQueryDto) {
    return this.coaching.digest(await this.viewer(req), q.week);
  }

  @Post('share')
  @HttpCode(200)
  async share(@Req() req: any, @Body() dto: CoachingShareDto) {
    return this.coaching.share(await this.viewer(req), dto.week);
  }
}
