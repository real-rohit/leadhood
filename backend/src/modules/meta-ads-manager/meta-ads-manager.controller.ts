import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { MetaCampaignBuilderService } from './meta-campaign-builder.service.js';
import { MetaAdsOptimizerService } from './meta-ads-optimizer.service.js';
import { MetaAdChangesService, type AdsActor } from './meta-ad-changes.service.js';
import { MetaGoalsService } from './meta-goals.service.js';
import type { OptimizerSettings } from './meta-optimizer.util.js';
import { leadFormExtras } from './meta-campaign.util.js';

/**
 * Ads page → Ads manager: campaign wizard, live campaigns, recommendations and the change log.
 * Managers can look; anything that touches the ad account is owner / admin only (checked in the
 * services, the same checks the MCP tools go through).
 */
@Controller('organizations/:organizationId/meta-ads/manager')
@UseGuards(JwtAuthGuard)
export class MetaAdsManagerController {
  constructor(
    private readonly builder: MetaCampaignBuilderService,
    private readonly optimizer: MetaAdsOptimizerService,
    private readonly changes: MetaAdChangesService,
    private readonly goals: MetaGoalsService,
  ) {}

  /** Ad spend is owner / manager data: agents don't see the Ads page. */
  private actor(req: any, organizationId: string): AdsActor {
    if (req.user.organizationId !== organizationId) throw new ForbiddenException('Unauthorized');
    if (req.user.role === 'agent') throw new ForbiddenException('Meta Ads is available to managers and owners');
    return { userId: req.user.id ?? null, role: req.user.role, source: 'web' };
  }

  @Get('options')
  options(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.options(org);
  }

  @Get('forms')
  forms(@Param('organizationId') org: string, @Query('pageId') pageId: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.forms(org, pageId);
  }

  @Post('forms')
  createForm(@Param('organizationId') org: string, @Body() body: Record<string, any>, @Request() req: any) {
    return this.builder.createLeadForm(org, this.actor(req, org), {
      pageId: String(body?.pageId || ''),
      name: String(body?.name || ''),
      privacyPolicyUrl: String(body?.privacyPolicyUrl || ''),
      ...leadFormExtras(body),
    });
  }

  @Get('locations')
  locations(@Param('organizationId') org: string, @Query('q') q: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.searchLocations(org, q);
  }

  @Get('creative-sources')
  creativeSources(
    @Param('organizationId') org: string,
    @Query('type') type: string,
    @Query('search') search: string,
    @Request() req: any,
  ) {
    this.actor(req, org);
    return this.builder.creativeSources(org, { type, search });
  }

  @Post('copy')
  copy(@Param('organizationId') org: string, @Body() body: Record<string, any>, @Request() req: any) {
    this.actor(req, org);
    return this.builder.writeCopy(org, {
      objective: body?.objective,
      sourceType: body?.sourceType ?? null,
      sourceId: body?.sourceId ?? null,
      notes: typeof body?.notes === 'string' ? body.notes : null,
      language: body?.language === 'hindi' ? 'hindi' : 'english',
    });
  }

  @Get('drafts')
  drafts(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.listDrafts(org);
  }

  @Post('drafts')
  createDraft(@Param('organizationId') org: string, @Body() body: Record<string, any>, @Request() req: any) {
    return this.builder.createDraft(org, this.actor(req, org), { name: body?.name, spec: body?.spec });
  }

  @Get('drafts/:id')
  draft(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.getDraft(org, id);
  }

  @Patch('drafts/:id')
  updateDraft(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: Record<string, any>, @Request() req: any) {
    return this.builder.updateDraft(org, this.actor(req, org), id, { name: body?.name, spec: body?.spec });
  }

  @Delete('drafts/:id')
  deleteDraft(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.builder.deleteDraft(org, this.actor(req, org), id);
  }

  @Get('drafts/:id/preview')
  preview(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.preview(org, id);
  }

  @Post('drafts/:id/publish')
  publish(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: Record<string, any>, @Request() req: any) {
    return this.builder.publish(org, this.actor(req, org), id, { activate: body?.activate === true });
  }

  @Get('campaigns')
  campaigns(@Param('organizationId') org: string, @Query('days') days: string, @Request() req: any) {
    this.actor(req, org);
    return this.builder.listCampaigns(org, { days: days ? Number(days) : undefined });
  }

  @Post('status')
  setStatus(@Param('organizationId') org: string, @Body() body: Record<string, any>, @Request() req: any) {
    return this.changes.setStatus(org, this.actor(req, org), {
      level: body?.level,
      objectId: String(body?.objectId || ''),
      status: body?.status,
    });
  }

  @Post('budget')
  setBudget(@Param('organizationId') org: string, @Body() body: Record<string, any>, @Request() req: any) {
    return this.changes.setDailyBudget(org, this.actor(req, org), {
      level: body?.level,
      objectId: String(body?.objectId || ''),
      dailyBudget: Number(body?.dailyBudget),
    });
  }

  @Get('recommendations')
  recommendations(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.optimizer.list(org);
  }

  @Post('recommendations/refresh')
  refresh(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.optimizer.refresh(org);
  }

  @Post('recommendations/:id/apply')
  apply(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.optimizer.apply(org, this.actor(req, org), id);
  }

  @Post('recommendations/:id/dismiss')
  dismiss(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.optimizer.dismiss(org, this.actor(req, org), id);
  }

  @Patch('optimizer')
  updateOptimizer(@Param('organizationId') org: string, @Body() body: Record<string, any>, @Request() req: any) {
    if (!body || typeof body !== 'object') throw new BadRequestException('Nothing to change');
    return this.optimizer.updateSettings(org, this.actor(req, org), optimizerPatch(body));
  }

  // --- M1 goals: readiness, stage picker, migration guide -----------------------------------------

  @Get('goals/readiness')
  goalReadiness(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.goals.readiness(org);
  }

  @Get('goals/migration')
  goalMigration(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.goals.migration(org);
  }

  @Post('goals/migration/refresh')
  refreshGoalMigration(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.goals.migration(org, { refresh: true });
  }

  @Post('goals/proposals/:id/apply')
  applyGoalProposal(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.goals.applyProposal(org, this.actor(req, org), id);
  }

  @Post('goals/proposals/:id/dismiss')
  dismissGoalProposal(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.goals.dismissProposal(org, this.actor(req, org), id);
  }

  @Get('changes')
  listChanges(@Param('organizationId') org: string, @Request() req: any) {
    this.actor(req, org);
    return this.changes.list(org);
  }

  @Post('changes/:id/undo')
  undo(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.changes.undo(org, this.actor(req, org), id);
  }
}

/** Only the optimiser settings that were given (web body and MCP args share this). */
export function optimizerPatch(body: Record<string, unknown>): Partial<Record<keyof OptimizerSettings, unknown>> {
  const bool = (k: string) => (typeof body[k] === 'boolean' ? body[k] : undefined);
  const num = (k: string) => (body[k] === undefined ? undefined : body[k] === null ? null : Number(body[k]));
  return {
    enabled: bool('enabled'),
    autoApply: bool('autoApply'),
    windowDays: num('windowDays'),
    minSpend: num('minSpend'),
    maxCostPerLead: num('maxCostPerLead'),
    maxCostPerQualified: num('maxCostPerQualified'),
    maxCostPerOrder: num('maxCostPerOrder'),
    minRoas: num('minRoas'),
    budgetRaisePct: num('budgetRaisePct'),
    maxDailyBudget: num('maxDailyBudget'),
    fatigueFrequency: num('fatigueFrequency'),
    accountDailyBudgetCeiling: num('accountDailyBudgetCeiling'),
    maxChangePct: num('maxChangePct'),
    maxBudgetChangesPerDay: num('maxBudgetChangesPerDay'),
  };
}
