import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { BuyLeadService } from './buylead.service.js';
import {
  ApplyCoachDto,
  BuyLeadRoiQueryDto,
  UndoTuneDto,
  ApproveBuyLeadsDto,
  PauseBuyLeadDto,
  ProposeBuyLeadAutopilotDto,
  BuyLeadDecisionQueryDto,
  BuyLeadResultDto,
  EvaluateBuyLeadsDto,
  ReserveBuyLeadDto,
  UpdateBuyLeadSettingsDto,
} from './dto/buylead.dto.js';

/**
 * IndiaMART BuyLead buying (Web Capture page + Leadhood Capture extension). Same permission as
 * leads; changing the settings is owner / admin only (checked in the service).
 * MCP: get_buylead_settings, update_buylead_settings, evaluate_buyleads, reserve_buylead_purchase,
 * record_buylead_purchase, list_buylead_decisions, list_buylead_queue, approve_buylead_picks,
 * propose_buylead_autopilot, pause_buylead_autopilot, resume_buylead_autopilot, get_buylead_roi,
 * get_buylead_rule_suggestions, apply_buylead_rule_suggestions, undo_buylead_tuning.
 */
@Controller('indiamart/buyleads')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class BuyLeadController {
  constructor(private readonly buyleads: BuyLeadService) {}

  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.buyleads.getSettings(orgId);
  }

  @Patch('settings')
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateBuyLeadSettingsDto,
  ) {
    return this.buyleads.updateSettings(orgId, { userId, role }, dto);
  }

  @Post('evaluate')
  evaluate(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: EvaluateBuyLeadsDto,
  ) {
    return this.buyleads.evaluate(orgId, dto);
  }

  @Post('reserve')
  reserve(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ReserveBuyLeadDto,
  ) {
    return this.buyleads.reserve(orgId, { userId, role }, dto);
  }

  @Post('result')
  result(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: BuyLeadResultDto,
  ) {
    return this.buyleads.recordResult(orgId, dto);
  }

  @Get('decisions')
  decisions(
    @CurrentUser('organizationId') orgId: string,
    @Query() q: BuyLeadDecisionQueryDto,
  ) {
    return this.buyleads.listDecisions(orgId, q);
  }

  /** Picks waiting for approval, and approved ones not bought yet. */
  @Get('queue')
  queue(@CurrentUser('organizationId') orgId: string) {
    return this.buyleads.queue(orgId);
  }

  @Post('approve')
  approve(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ApproveBuyLeadsDto,
  ) {
    return this.buyleads.approve(orgId, { userId, role }, dto);
  }

  @Post('autopilot/pause')
  pause(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: PauseBuyLeadDto,
  ) {
    return this.buyleads.pause(orgId, dto);
  }

  @Post('autopilot/resume')
  resume(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.buyleads.resume(orgId, { userId, role });
  }

  /** Suggests the setup (nothing is saved). */
  @Post('autopilot/propose')
  propose(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ProposeBuyLeadAutopilotDto,
  ) {
    return this.buyleads.propose(orgId, { userId, role }, dto);
  }

  /** What bought BuyLeads turned into: replies, wins, money, by state / product / order value / hour. */
  @Get('roi')
  roi(
    @CurrentUser('organizationId') orgId: string,
    @Query() q: BuyLeadRoiQueryDto,
  ) {
    return this.buyleads.roi(orgId, q);
  }

  /** Rule changes the data supports (not applied) and the log of past changes. */
  @Get('coach')
  coach(@CurrentUser('organizationId') orgId: string) {
    return this.buyleads.coach(orgId);
  }

  @Post('coach/apply')
  applyCoach(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ApplyCoachDto,
  ) {
    return this.buyleads.applySuggestions(orgId, { userId, role }, dto);
  }

  @Post('coach/undo')
  undoCoach(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UndoTuneDto,
  ) {
    return this.buyleads.undoTune(orgId, { userId, role }, dto);
  }
}
