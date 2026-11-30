import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../../../shared/auth/decorators/current-user.decorator.js';
import { LeadAiStateService } from './lead-ai-state.service.js';

/** Same access as reading a lead (GET /leads/:id) — the inbox side panel uses it for agents too. */
@Controller('ai/leads')
@UseGuards(JwtAuthGuard)
export class LeadAiStateController {
  constructor(private readonly state: LeadAiStateService) {}

  @Get(':leadId/state')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('leadId') leadId: string,
  ) {
    return this.state.get(orgId, leadId);
  }
}
