import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { MERGE_FIELDS } from '../utils/merge-fields.util.js';
import { EMAIL_BLOCK_TYPES } from '../utils/email-blocks.util.js';
import { EmailCampaignsService } from '../services/email-campaigns.service.js';
import { EmailTemplatesService } from '../services/email-templates.service.js';
import { EmailAudiencesService } from '../services/email-audiences.service.js';
import { ColdEmailService } from '../services/cold-email.service.js';
import {
  EmailMarketingSettingsService,
  assertCanSend,
  canSendEmailMarketing,
  type EmailMarketingActor,
} from '../services/email-marketing-settings.service.js';

function actorOf(user: any): EmailMarketingActor {
  if (!user?.organizationId) throw new BadRequestException('Organization is required');
  return { organizationId: user.organizationId, userId: user.id || null, role: user.role || 'agent' };
}

/** Email Marketing section of the dashboard (campaigns, audiences, templates, settings). */
@Controller('v1/email-marketing')
@UseGuards(JwtAuthGuard)
export class EmailMarketingController {
  constructor(
    private readonly campaigns: EmailCampaignsService,
    private readonly templates: EmailTemplatesService,
    private readonly audiences: EmailAudiencesService,
    private readonly settings: EmailMarketingSettingsService,
    private readonly cold: ColdEmailService,
  ) {}

  // ── overview / settings ──
  @Get('overview')
  async overview(@CurrentUser() user: any) {
    const a = actorOf(user);
    const [settings, fromAddresses] = await Promise.all([
      this.settings.get(a.organizationId),
      this.settings.listFromAddresses(a.organizationId),
    ]);
    return { settings, fromAddresses, canSend: canSendEmailMarketing(a.role), mergeFields: MERGE_FIELDS, blockTypes: EMAIL_BLOCK_TYPES };
  }

  @Patch('settings')
  updateSettings(@CurrentUser() user: any, @Body() body: Record<string, unknown>) {
    return this.settings.update(actorOf(user), body || {});
  }

  // ── cold email (Prospecting lists) ──
  @Get('cold')
  coldStatus(@CurrentUser() user: any) {
    return this.cold.status(actorOf(user).organizationId);
  }

  /** { enabled: true, confirm: true } records the owner's lawful-basis confirmation. */
  @Patch('cold')
  updateCold(@CurrentUser() user: any, @Body() body: { enabled?: unknown; confirm?: unknown }) {
    return this.cold.update(actorOf(user), body || {});
  }

  @Post('cold/domains/:id')
  setColdDomain(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: { cold?: unknown }) {
    return this.cold.setDomainCold(actorOf(user), id, body?.cold === true);
  }

  @Get('unsubscribes')
  unsubscribes(@CurrentUser() user: any, @Query('limit') limit?: string) {
    const a = actorOf(user);
    assertCanSend(a, 'see the unsubscribe list');
    return this.audiences.listUnsubscribes(a.organizationId, Number(limit) || 200);
  }

  @Post('preferences')
  setPreference(@CurrentUser() user: any, @Body() body: { email: string; status: 'subscribed' | 'unsubscribed'; reason?: string }) {
    const a = actorOf(user);
    assertCanSend(a, 'change email consent');
    if (body?.status !== 'subscribed' && body?.status !== 'unsubscribed') throw new BadRequestException('status must be subscribed or unsubscribed');
    return this.audiences.setPreference(a, body.email, body.status, 'manual', { reason: body.reason });
  }

  // ── templates ──
  @Get('templates')
  listTemplates(@CurrentUser() user: any, @Query('archived') archived?: string) {
    return this.templates.list(actorOf(user).organizationId, { includeArchived: archived === 'true' });
  }

  @Get('templates/site-pages')
  sitePages(@CurrentUser() user: any) {
    return this.templates.sitePagesForImport(actorOf(user).organizationId);
  }

  @Get('templates/site-pages/:pageId/blocks')
  sitePageBlocks(@CurrentUser() user: any, @Param('pageId') pageId: string) {
    return this.templates.blocksFromSitePage(actorOf(user).organizationId, pageId);
  }

  @Get('templates/:id')
  getTemplate(@CurrentUser() user: any, @Param('id') id: string) {
    return this.templates.get(actorOf(user).organizationId, id);
  }

  @Post('templates')
  createTemplate(@CurrentUser() user: any, @Body() body: any) {
    return this.templates.create(actorOf(user), body || {});
  }

  @Patch('templates/:id')
  updateTemplate(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.templates.update(actorOf(user), id, body || {});
  }

  @Post('templates/:id/duplicate')
  duplicateTemplate(@CurrentUser() user: any, @Param('id') id: string) {
    return this.templates.duplicate(actorOf(user), id);
  }

  @Post('templates/:id/archive')
  archiveTemplate(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { archived?: boolean }) {
    return this.templates.archive(actorOf(user), id, body?.archived !== false);
  }

  // ── audiences ──
  @Get('audiences')
  listAudiences(@CurrentUser() user: any) {
    return this.audiences.list(actorOf(user).organizationId);
  }

  @Post('audiences/count')
  countAudience(@CurrentUser() user: any, @Body() body: any) {
    return this.audiences.count(actorOf(user).organizationId, body || {});
  }

  @Get('audiences/:id')
  getAudience(@CurrentUser() user: any, @Param('id') id: string) {
    return this.audiences.get(actorOf(user).organizationId, id);
  }

  @Post('audiences')
  createAudience(@CurrentUser() user: any, @Body() body: any) {
    return this.audiences.create(actorOf(user), body || {});
  }

  @Patch('audiences/:id')
  updateAudience(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.audiences.update(actorOf(user), id, body || {});
  }

  @Post('audiences/:id/import')
  importCsv(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { csv: string; consentConfirmed?: boolean }) {
    if (typeof body?.csv !== 'string') throw new BadRequestException('csv text is required');
    return this.audiences.importCsv(actorOf(user), id, body.csv, !!body.consentConfirmed);
  }

  @Delete('audiences/:id')
  archiveAudience(@CurrentUser() user: any, @Param('id') id: string) {
    return this.audiences.archive(actorOf(user), id);
  }

  // ── campaigns ──
  @Get('campaigns')
  listCampaigns(@CurrentUser() user: any, @Query('status') status?: string) {
    return this.campaigns.list(actorOf(user).organizationId, { status });
  }

  @Post('campaigns')
  createCampaign(@CurrentUser() user: any, @Body() body: any) {
    return this.campaigns.create(actorOf(user), body || {});
  }

  @Post('campaigns/ai-draft')
  aiDraft(@CurrentUser() user: any, @Body() body: any) {
    return this.campaigns.aiDraftCampaign(actorOf(user), body || {});
  }

  @Post('ai-write')
  aiWrite(@CurrentUser() user: any, @Body() body: any) {
    const a = actorOf(user);
    return this.campaigns.aiWrite(a.organizationId, { ...(body || {}), userId: a.userId });
  }

  @Post('preview')
  preview(@CurrentUser() user: any, @Body() body: any) {
    return this.campaigns.preview(actorOf(user).organizationId, body || {});
  }

  @Get('campaigns/:id')
  getCampaign(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.get(actorOf(user).organizationId, id);
  }

  @Patch('campaigns/:id')
  updateCampaign(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.campaigns.update(actorOf(user), id, body || {});
  }

  @Delete('campaigns/:id')
  deleteCampaign(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.remove(actorOf(user), id);
  }

  @Post('campaigns/:id/duplicate')
  duplicateCampaign(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.duplicate(actorOf(user), id);
  }

  @Post('campaigns/:id/save-as-template')
  saveAsTemplate(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { name?: string }) {
    return this.campaigns.saveAsTemplate(actorOf(user), id, body?.name);
  }

  @Post('campaigns/:id/test')
  testSend(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { to?: string[] | string; leadId?: string }) {
    return this.campaigns.testSend(actorOf(user), id, body || {});
  }

  @Post('campaigns/:id/send')
  sendNow(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.sendNow(actorOf(user), id);
  }

  @Post('campaigns/:id/schedule')
  schedule(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { scheduledAt: string }) {
    return this.campaigns.schedule(actorOf(user), id, body?.scheduledAt);
  }

  @Post('campaigns/:id/unschedule')
  unschedule(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.unschedule(actorOf(user), id);
  }

  @Post('campaigns/:id/pause')
  pause(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.pause(actorOf(user), id);
  }

  @Post('campaigns/:id/resume')
  resume(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.resume(actorOf(user), id);
  }

  @Post('campaigns/:id/cancel')
  cancel(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.cancel(actorOf(user), id);
  }

  @Get('campaigns/:id/report')
  report(@CurrentUser() user: any, @Param('id') id: string) {
    return this.campaigns.report(actorOf(user).organizationId, id);
  }

  @Get('campaigns/:id/recipients')
  recipients(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('activity') activity?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.campaigns.recipients(actorOf(user).organizationId, id, { status, activity, limit: Number(limit) || 100, offset: Number(offset) || 0 });
  }
}
