import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import type { LedgerViewer } from './contracts.js';
import { LedgerSettingsDto } from './dto/ledger.dto.js';
import { LedgerArchiveService } from './ledger-archive.service.js';
import { LedgerSettingsService } from './ledger-settings.service.js';
import { LedgerService } from './ledger.service.js';

const list = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Experience ledger (chat brain v3 P1): a lead's event timeline and Settings → AI memory →
 * Experience log. Org from the session only; lead visibility = the lead page's rule.
 */
@Controller('ledger')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class LedgerController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly settings: LedgerSettingsService,
    private readonly archive: LedgerArchiveService,
  ) {}

  private v(req: any): LedgerViewer {
    return dashboardViewerFromReq(req);
  }

  @Get('settings')
  async getSettings(@Req() req: any) {
    const v = this.v(req);
    const [settings, counts] = await Promise.all([
      this.settings.get(v.organizationId),
      this.ledger.counts(v.organizationId),
    ]);
    return { ...settings, last30Days: counts };
  }

  @Patch('settings')
  async updateSettings(@Req() req: any, @Body() dto: LedgerSettingsDto) {
    const v = this.v(req);
    const next = await this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
    return { ...next, last30Days: await this.ledger.counts(v.organizationId) };
  }

  /** Dry run of the archive job for this org (nothing is moved yet). */
  @Get('archive/preview')
  archivePreview(@Req() req: any) {
    return this.archive.report(this.v(req).organizationId);
  }

  @Get('leads/:leadId/events')
  timeline(
    @Req() req: any,
    @Param('leadId') leadId: string,
    @Query('types') types?: string,
    @Query('actorKinds') actorKinds?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.ledger.timeline(this.v(req), leadId, {
      types: list(types),
      actorKinds: list(actorKinds),
      since,
      until,
      before,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
