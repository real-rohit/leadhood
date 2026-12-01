import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
  Query,
} from '@nestjs/common';
import { AiRulesService } from './services/ai-rules.service.js';
import { RuleReplayService } from './services/rule-replay.service.js';
import { RuleAutoHealService } from './services/rule-auto-heal.service.js';
import {
  CreateAiRuleDto,
  UpdateAiRuleDto,
  UpdateReviewDto,
  RefineRuleDto,
} from './dto/ai-rules.dto.js';
import { CheckRuleConflictsDto } from './dto/rule-improvement.dto.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';

@Controller('ai/rules')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class AiRulesController {
  constructor(
    private readonly aiRulesService: AiRulesService,
    private readonly ruleReplays: RuleReplayService,
    private readonly ruleAutoHeal: RuleAutoHealService,
  ) {}

  @Get()
  async listRules(@Request() req: any) {
    const orgId = req.organizationId;
    return this.aiRulesService.listRules(orgId);
  }

  @Get('reviews/pending')
  async getPendingReviews(@Request() req: any) {
    const orgId = req.organizationId;
    return this.aiRulesService.getPendingReviews(orgId);
  }

  @Post('reviews/:id/approve')
  async approveReview(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    return this.aiRulesService.approveReview(orgId, id);
  }

  /** Reviews applied without the owner (auto-approve), last `days` days (default 7). */
  @Get('reviews/auto-approved')
  async listAutoApprovedReviews(@Request() req: any, @Query('days') days?: string) {
    return this.aiRulesService.listAutoApprovedReviews(req.organizationId, Number(days) || 7);
  }

  /** Undo an approved review: created rule off, or previous version back; switched-off rules on again. */
  @Post('reviews/:id/rollback')
  async rollbackReview(@Request() req: any, @Param('id') id: string) {
    return this.aiRulesService.rollbackReview(req.organizationId, id, 'owner');
  }

  @Post('reviews/:id/reject')
  async rejectReview(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    return this.aiRulesService.rejectReview(orgId, id);
  }

  /** Replay test: re-draft past replies with the proposed rules (queued; `wait` for ≤5 cases). */
  /** Rules tagged only "general" never match a message: re-tag them. dryRun = count only. MCP: retag_general_rules */
  @Post('retag-general')
  async retagGeneral(@Request() req: any, @Body() body: { dryRun?: boolean; limit?: number }) {
    return this.ruleAutoHeal.retagGeneralOnlyRules(req.organizationId, {
      dryRun: body?.dryRun === true,
      limit: typeof body?.limit === 'number' ? body.limit : undefined,
    });
  }

  @Post('reviews/:id/replay')
  async runReplay(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { maxCases?: number; wait?: boolean; sinceDays?: number },
  ) {
    const orgId = req.organizationId;
    return this.ruleReplays.start(orgId, id, {
      maxCases: typeof body?.maxCases === 'number' ? body.maxCases : undefined,
      wait: body?.wait === true,
      sinceDays: typeof body?.sinceDays === 'number' ? body.sinceDays : undefined,
    });
  }

  @Get('reviews/:id/replay')
  async getReplay(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    return this.ruleReplays.getLatest(orgId, id);
  }

  @Put('reviews/:id')
  async updateReview(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateReviewDto,
  ) {
    const orgId = req.organizationId;
    return this.aiRulesService.updateReview(orgId, id, dto);
  }

  @Delete('reviews/:id')
  async deleteReview(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    return this.aiRulesService.deleteReview(orgId, id);
  }

  /** The checks a proposal would get (always-on limit, similar rules, conflicts) without creating one. */
  @Post('check-conflicts')
  async checkRuleConflicts(@Request() req: any, @Body() dto: CheckRuleConflictsDto) {
    return this.aiRulesService.checkRuleConflicts(req.organizationId, dto);
  }

  @Post('refine')
  async refineRule(@Request() req: any, @Body() dto: RefineRuleDto) {
    const orgId = req.organizationId;
    return this.aiRulesService.refineRule(orgId, dto);
  }

  @Get(':id')
  async getRule(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    return this.aiRulesService.getRule(orgId, id);
  }

  @Post()
  async createRule(@Request() req: any, @Body() dto: CreateAiRuleDto) {
    const orgId = req.organizationId;
    return this.aiRulesService.createRule(orgId, dto);
  }

  @Put(':id')
  async updateRule(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateAiRuleDto,
  ) {
    const orgId = req.organizationId;
    return this.aiRulesService.updateRule(orgId, id, dto);
  }

  @Delete(':id')
  async deleteRule(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    return this.aiRulesService.deleteRule(orgId, id);
  }
}
