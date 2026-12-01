import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { canDirect } from './assistant-directives.service.js';
import { AssistantOrgHealthService } from './assistant-org-health.service.js';

/** AI Agent org health card (spec §3.14) — Settings → AI → AI Agent. Owner / admin. */
@Controller('assistant')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantHealthController {
  constructor(private readonly health: AssistantOrgHealthService) {}

  @Get('health')
  report(@Req() req: any, @Query('fresh') fresh?: string) {
    const v = dashboardViewerFromReq(req);
    if (!canDirect(v.role)) throw new ForbiddenException('Only the owner or an admin can see AI Agent health');
    return this.health.report(v.organizationId, { fresh: fresh === '1' || fresh === 'true' });
  }
}
