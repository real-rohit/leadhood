import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { OrgAuthenticatedRequest } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { AgentHealthService } from './agent-health.service.js';

@Controller('agent-health')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@RequireRole('owner', 'admin', 'manager')
export class AgentHealthController {
  constructor(private readonly agentHealthService: AgentHealthService) {}

  @Get()
  getHealth(@Req() req: OrgAuthenticatedRequest) {
    const orgId = req.organizationId;
    const userId = req.user!.id;
    const role = req.membership?.role || req.user?.role || 'manager';
    return this.agentHealthService.getOrgAgentHealth(orgId, {
      userId,
      role,
    });
  }
}
