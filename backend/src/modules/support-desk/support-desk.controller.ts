import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { SupportDeskService, type DeskActor } from './support-desk.service.js';

function actorOf(req: any): DeskActor {
  return {
    userId: req.user?.userId ?? req.user?.id,
    organizationId: req.organizationId ?? null,
    role: req.membership?.role ?? req.user?.role ?? null,
    isSuperAdmin: req.user?.isSuperAdmin === true,
  };
}

/** Leadhood workspace → Support desk: support groups, escalations + approvals, FixBot. */
@Controller('support-desk')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class SupportDeskController {
  constructor(private readonly desk: SupportDeskService) {}

  @Get('access')
  async access(@Request() req: any) {
    const actor = actorOf(req);
    const allowed = await this.desk.canUseDesk(actor);
    return { allowed, canSendTestCard: allowed && (await this.desk.canSendTestCard(actor)) };
  }

  @Get('overview')
  overview(@Request() req: any) {
    return this.desk.overview(actorOf(req));
  }

  @Get('escalations')
  list(@Request() req: any, @Query() q: Record<string, string>) {
    return this.desk.list(actorOf(req), q);
  }

  /** The Requests list as CSV (same filters as escalations). Declared before escalations/:id. */
  @Get('escalations/export')
  exportCsv(@Request() req: any, @Query() q: Record<string, string>) {
    return this.desk.exportCsv(actorOf(req), q);
  }

  @Get('escalations/:id')
  detail(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.desk.detail(actorOf(req), id);
  }

  /** { decision: 'approve' | 'reject', note? } */
  @Post('escalations/:id/decision')
  @HttpCode(200)
  decide(@Request() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: { decision?: unknown; note?: unknown }) {
    return this.desk.decide(actorOf(req), id, body?.decision, body?.note, 'web');
  }

  /** { question } — FixBot answers on the desk and in the approval group. */
  @Post('escalations/:id/questions')
  @HttpCode(200)
  ask(@Request() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: { question?: unknown }) {
    return this.desk.ask(actorOf(req), id, body?.question, 'web');
  }

  @Get('groups')
  groups(@Request() req: any) {
    return this.desk.groups(actorOf(req));
  }

  @Get('settings')
  settings(@Request() req: any) {
    return this.desk.getSettings(actorOf(req));
  }

  /** { approvalGroupId?, fixGroupId?, approverUserIds?, approverPhones?, approvalDmPhones?, supportPaused?, botReviewGroupIds? } */
  @Patch('settings')
  updateSettings(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.desk.updateSettings(actorOf(req), body ?? {});
  }

  /** F3: one supported workspace's bot review options { tenantOrgId, actionFormat?, dailySummary?, dailySummaryHour?, screenshot?, screenshotMessages?, knowBox?, reasons?, perHour?, reset? } */
  @Patch('bot-review/workspace')
  updateBotReviewWorkspace(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.desk.updateBotReviewWorkspace(actorOf(req), body ?? {});
  }

  @Get('fixbot/jobs')
  jobs(@Request() req: any, @Query() q: Record<string, string>) {
    return this.desk.jobs(actorOf(req), q);
  }

  /** { paused?: boolean, stopJobId?: string } */
  @Patch('fixbot/control')
  control(@Request() req: any, @Body() body: { paused?: unknown; stopJobId?: unknown }) {
    return this.desk.setControl(actorOf(req), body ?? {});
  }
}
