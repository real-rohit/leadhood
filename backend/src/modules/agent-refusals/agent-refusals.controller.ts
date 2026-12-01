import { Body, Controller, Get, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { AgentRefusalsService, type RefusalFilters } from './agent-refusals.service.js';

const pick = (q: Record<string, unknown>): RefusalFilters => ({
  organizationId: typeof q.organizationId === 'string' ? q.organizationId : null,
  category: typeof q.category === 'string' ? q.category : null,
  status: typeof q.status === 'string' ? q.status : null,
  from: typeof q.from === 'string' ? q.from : null,
  to: typeof q.to === 'string' ? q.to : null,
  fingerprint: typeof q.fingerprint === 'string' ? q.fingerprint : null,
  limit: typeof q.limit === 'string' ? Number(q.limit) : null,
});

/** Super admin: the AI Agent's refusals across every workspace (same rules as MCP list_agent_refusals). */
@Controller('admin/agent-refusals')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AgentRefusalsAdminController {
  constructor(private readonly refusals: AgentRefusalsService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.refusals.list(pick(q));
  }

  @Get('groups')
  groups(@Query() q: Record<string, unknown>) {
    return this.refusals.groups(pick(q));
  }

  @Put('status')
  setStatus(@Req() req: { user: { id: string } }, @Body() body: { fingerprints?: string[]; fingerprint?: string; status?: string; note?: string }) {
    const keys = Array.isArray(body?.fingerprints) ? body.fingerprints : body?.fingerprint ? [body.fingerprint] : [];
    return this.refusals.setStatus(keys, String(body?.status || ''), body?.note, req.user.id);
  }
}
