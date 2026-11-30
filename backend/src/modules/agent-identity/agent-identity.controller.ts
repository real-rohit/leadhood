import { Body, Controller, Get, Post, Put, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { AgentIdentityService } from './agent-identity.service.js';

/** The platform agent's name + character, for every signed-in member (read only). */
@Controller('agent-identity')
@UseGuards(JwtAuthGuard)
export class AgentIdentityController {
  constructor(private readonly identity: AgentIdentityService) {}

  @Get()
  get() {
    return this.identity.get();
  }
}

/** Super admin: rename the agent and change its character (same rules as MCP update_agent_identity). */
@Controller('admin/agent-identity')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AgentIdentityAdminController {
  constructor(private readonly identity: AgentIdentityService) {}

  @Get()
  get() {
    return this.identity.get();
  }

  @Put()
  set(@Req() req: { user: { id: string; isSuperAdmin?: boolean } }, @Body() body: Record<string, unknown>) {
    return this.identity.set(body ?? {}, req.user.id, req.user.isSuperAdmin === true);
  }

  @Post('reset')
  reset(@Req() req: { user: { id: string } }) {
    return this.identity.reset(req.user.id);
  }
}
