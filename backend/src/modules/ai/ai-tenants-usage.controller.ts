import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import {
  AiTenantsUsageService,
  type TenantsUsageActor,
} from './services/ai-tenants-usage.service.js';

const actorOf = (req: any): TenantsUsageActor => ({
  organizationId: req.organizationId ?? null,
  role: req.membership?.role ?? req.user?.role ?? null,
  isSuperAdmin: req.user?.isSuperAdmin === true,
});

/**
 * Leadhood workspace → Tenants → AI usage: credits, spend and margin per customer workspace.
 * Owner / admin (or a super admin) inside Leadhood's own workspace only; everyone else gets a 403.
 */
@Controller('ai/tenants-usage')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AiTenantsUsageController {
  constructor(private readonly usage: AiTenantsUsageService) {}

  /** { allowed } — whether to show the tab (never an error). */
  @Get('access')
  async access(@Request() req: any) {
    return { allowed: await this.usage.canSee(actorOf(req)) };
  }

  /** ?plan=starter&filter=all|near_quota|loss_making&search=&sort=cost|margin|credits|used_pct|name */
  @Get()
  report(@Request() req: any, @Query() q: Record<string, string>) {
    return this.usage.report(actorOf(req), q);
  }

  /** Same filters → { filename, csv }. */
  @Get('csv')
  csv(@Request() req: any, @Query() q: Record<string, string>) {
    return this.usage.csv(actorOf(req), q);
  }

  /** One workspace: trend, top features, services, users and the biggest calls. */
  @Get(':organizationId')
  detail(
    @Request() req: any,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.usage.detail(actorOf(req), organizationId);
  }
}
