import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  forwardRef,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { SuperAdminGuard } from '../../../shared/auth/guards/super-admin.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { VideoStudioService } from '../video-studio.service.js';
import { isStudioV2 } from '../video-studio-flags.js';
import { StudioCreditsService } from './studio-credits.service.js';
import { StudioEventsService } from './studio-events.service.js';
import { STUDIO_CLIENT_EVENTS, type StudioEventName } from './studio-credits.util.js';
import { StudioRateLimit, StudioRateLimitGuard } from './studio-rate-limit.guard.js';

/** Credits a USD amount takes, rounded up to a tenth (a shown price is never below the charge). */
const toCredits = (usd: number, perUsd: number) => Math.ceil(Math.max(0, usd) * perUsd * 10) / 10;

/**
 * Video Studio credits (PRD v2.1 FR-08 / FR-27 / FR-31): the header meter, cancel while queued,
 * and the events the screens send.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard, StudioRateLimitGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioCreditsController {
  constructor(
    private readonly studio: VideoStudioService,
    private readonly runs: StudioCreditsService,
    private readonly events: StudioEventsService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  /**
   * The meter: "This video: ~X cr · Balance Y", the line-wise breakdown, packs that expire soon,
   * and every run of this video with its estimate, actual cost and refund.
   */
  @Get('projects/:id/credits')
  async credits(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    const orgSettings = await this.studio.assertEnabled(orgId);
    const [status, estimate, runs, expiring] = await Promise.all([
      this.ai.creditStatus(orgId).catch(() => null),
      this.studio.estimate(orgId, id).catch(() => null),
      this.runs.runsOf(orgId, id),
      this.runs.expiring(orgId).catch(() => []),
    ]);
    const perUsd = status?.creditsPerUsd ?? 0;
    const lines = estimate
      ? [
          { item: 'ai_video', count: estimate.aiVideoClips, credits: toCredits(estimate.aiVideoUsd, perUsd) },
          { item: 'ai_image', count: estimate.aiImages, credits: toCredits(estimate.imageUsd, perUsd) },
          { item: 'voice', count: estimate.ttsChars, credits: toCredits(estimate.ttsUsd, perUsd) },
        ].filter((l) => l.credits > 0 || l.count > 0)
      : [];
    return {
      studioV2: isStudioV2(orgSettings),
      creditsOn: status?.enabled ?? false,
      balance: status ? Math.round(status.balance.left * 10) / 10 : null,
      exhausted: status?.exhausted ?? false,
      estimate: estimate ? { totalCredits: toCredits(estimate.totalUsd, perUsd), withinCap: estimate.withinCap, lines } : null,
      expiring,
      runs,
    };
  }

  /** FR-27: cancel a run still waiting in line (full refund). */
  @Post('projects/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.cancelQueued(orgId, { userId: userId ?? null, role: role ?? null }, id);
  }

  /** FR-31: step_opened / step_done / whatsapp_share from the screens. */
  @Post('events')
  @HttpCode(HttpStatus.NO_CONTENT)
  @StudioRateLimit('events')
  async track(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: { event?: unknown; projectId?: unknown; step?: unknown; props?: unknown },
  ) {
    const event = String(body?.event ?? '');
    if (!(STUDIO_CLIENT_EVENTS as readonly string[]).includes(event)) {
      throw new BadRequestException('Unknown studio event.');
    }
    const projectId =
      typeof body.projectId === 'string' && /^[0-9a-f-]{36}$/i.test(body.projectId) ? body.projectId : null;
    const props =
      body.props && typeof body.props === 'object' && JSON.stringify(body.props).length <= 2000
        ? (body.props as Record<string, unknown>)
        : {};
    await this.events.track({
      organizationId: orgId,
      userId,
      projectId,
      event: event as StudioEventName,
      step: typeof body.step === 'string' ? body.step.slice(0, 40) : null,
      props,
    });
  }
}

/** Super Admin → Video Studio: funnel, time to first video, failures by code, estimate vs actual. */
@Controller('admin/studio-analytics')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
export class StudioAnalyticsAdminController {
  constructor(private readonly events: StudioEventsService) {}

  @Get()
  analytics(@Query('days', new DefaultValuePipe(30), ParseIntPipe) days: number) {
    return this.events.analytics(days);
  }
}
