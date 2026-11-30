import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { StudioAutoEditService, type StudioAutoEditStartInput } from './studio-auto-edit.service.js';

/** Credits a USD amount takes, rounded up to a tenth (a shown price is never below the charge). */
const toCredits = (usd: number, perUsd: number) => Math.ceil(Math.max(0, usd) * perUsd * 10) / 10;

/**
 * "Auto edit with a skill": upload a video, pick a skill, see the cost, approve, get the reel.
 * Same guard as the rest of the studio. The web shows credits; money stays USD on the server.
 */
@Controller('video-studio/auto-edit')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioAutoEditController {
  constructor(private readonly autoEdit: StudioAutoEditService) {}

  /** The skills (and the last used one), the active brand and the credits left. */
  @Get('options')
  options(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.autoEdit.options(orgId, { userId: userId ?? null, role: role ?? null });
  }

  /** Body: { skillId, note?, title?, aspect?, language?, fromProjectId? }. Then upload the video as a take. */
  @Post('start')
  start(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: StudioAutoEditStartInput,
  ) {
    return this.autoEdit.start(orgId, { userId: userId ?? null, role: role ?? null }, body ?? {});
  }

  @Get(':id')
  status(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.autoEdit.status(orgId, id);
  }

  /** The whole cost (nothing is spent). `ready: false` while the words are heard: ask again. */
  @Get(':id/estimate')
  async estimate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('cheaper') cheaper?: string,
  ) {
    const est = await this.autoEdit.estimate(orgId, { userId: userId ?? null, role: role ?? null }, id, {
      ...(cheaper === undefined ? {} : { cheaper: cheaper === '1' || cheaper === 'true' }),
    });
    if (!est.ready) return est;
    const per = est.creditsPerUsd;
    const totalCredits = toCredits(est.totalUsd, per);
    return {
      ...est,
      lines: est.lines.map((l) => ({ ...l, credits: toCredits(l.usd, per) })),
      totalCredits,
      capCredits: Math.round(est.capUsd * per),
      creditsAfter: est.creditsLeft === null ? null : Math.round((est.creditsLeft - totalCredits) * 10) / 10,
    };
  }

  /** Body: { confirmCostUsd, idempotencyKey? }: the estimate's totalUsd the person said yes to. */
  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { confirmCostUsd?: unknown; idempotencyKey?: unknown },
  ) {
    const c = body?.confirmCostUsd;
    if (c !== undefined && c !== null && (typeof c !== 'number' || !Number.isFinite(c) || c < 0)) {
      throw new BadRequestException('confirmCostUsd must be the estimated cost (a number, 0 or more).');
    }
    return this.autoEdit.confirm(
      orgId,
      { userId: userId ?? null, role: role ?? null },
      id,
      c,
      typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
    );
  }
}
