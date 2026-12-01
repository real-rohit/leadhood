import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import type { SalesViewer } from '../contracts.js';
import { SaleLinkingSettingsService } from './linking-settings.service.js';
import { LeadMergeService } from './lead-merge.service.js';
import { SaleLinkBackfillService } from './sale-link-backfill.service.js';
import {
  ApproveProposalsDto,
  BackfillDto,
  CreateLeadForSaleDto,
  LinkToLeadDto,
  LinkingSettingsDto,
  MergeLeadsDto,
  NotSaleDto,
  RematchDto,
} from './sale-linking.dto.js';
import { SaleLinkingService } from './sale-linking.service.js';

const n = (x?: string) => (x !== undefined && x !== '' ? Number(x) : undefined);

/**
 * Link every sale (package S2): unlinked sales with candidates, link / create customer / not a sale,
 * backfill proposals with bulk approve, lead merge with undo, settings. Org from the session only;
 * visibility = the lead list's rule (S1).
 */
@Controller('sales-linking')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class SaleLinkingController {
  constructor(
    private readonly linking: SaleLinkingService,
    private readonly backfill: SaleLinkBackfillService,
    private readonly merges: LeadMergeService,
    private readonly settings: SaleLinkingSettingsService,
  ) {}

  private v(req: any): SalesViewer {
    return dashboardViewerFromReq(req);
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.settings.get(this.v(req).organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: LinkingSettingsDto) {
    const v = this.v(req);
    return this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
  }

  @Get('count')
  count(@Req() req: any) {
    return this.linking.count(this.v(req));
  }

  @Get('unlinked')
  unlinked(@Req() req: any, @Query() q: Record<string, string>) {
    return this.linking.listUnlinked(this.v(req), {
      q: q.q || undefined,
      band: q.band || undefined,
      limit: n(q.limit),
      offset: n(q.offset),
    });
  }

  @Post('sales/:saleId/match')
  rematch(
    @Req() req: any,
    @Param('saleId') saleId: string,
    @Body() dto: RematchDto,
  ) {
    return this.linking.rematch(this.v(req), saleId, dto?.useAi === true);
  }

  @Post('sales/:saleId/link')
  link(
    @Req() req: any,
    @Param('saleId') saleId: string,
    @Body() dto: LinkToLeadDto,
  ) {
    return this.linking.linkByPerson(this.v(req), saleId, dto.leadId);
  }

  @Post('sales/:saleId/create-lead')
  createLead(
    @Req() req: any,
    @Param('saleId') saleId: string,
    @Body() dto: CreateLeadForSaleDto,
  ) {
    return this.linking.createLeadAndLink(
      this.v(req),
      saleId,
      stripUnsetDtoFields(dto),
    );
  }

  @Post('sales/:saleId/not-sale')
  notSale(
    @Req() req: any,
    @Param('saleId') saleId: string,
    @Body() dto: NotSaleDto,
  ) {
    return this.linking.markNotSale(this.v(req), saleId, dto?.reason);
  }

  @Get('proposals')
  proposals(@Req() req: any, @Query() q: Record<string, string>) {
    return this.linking.listProposals(this.v(req), {
      origin: q.origin || undefined,
      band: q.band || undefined,
      status: q.status || undefined,
      limit: n(q.limit),
      offset: n(q.offset),
    });
  }

  @Post('proposals/approve')
  approve(@Req() req: any, @Body() dto: ApproveProposalsDto) {
    return this.backfill.approve(this.v(req), stripUnsetDtoFields(dto));
  }

  @Post('proposals/:id/reject')
  reject(@Req() req: any, @Param('id') id: string) {
    return this.linking.rejectProposal(this.v(req), id);
  }

  /** Owner / admin: run the matcher over old records and write proposals (or only count them). */
  @Post('backfill')
  async runBackfill(@Req() req: any, @Body() dto: BackfillDto) {
    const v = this.v(req);
    await this.linking.assertOn(v.organizationId);
    if (!['owner', 'admin', 'super_admin'].includes(v.role))
      return this.backfill.approve(v, {}); // throws the owner / admin message
    return this.backfill.run(v.organizationId, {
      dryRun: dto?.dryRun !== false,
      formIds: dto?.formIds,
    });
  }

  @Post('merge/preview')
  mergePreview(@Req() req: any, @Body() dto: MergeLeadsDto) {
    return this.merges.preview(
      this.v(req),
      dto.survivorLeadId,
      dto.mergedLeadId,
    );
  }

  @Post('merge')
  merge(@Req() req: any, @Body() dto: MergeLeadsDto) {
    return this.merges.merge(
      this.v(req),
      dto.survivorLeadId,
      dto.mergedLeadId,
      dto.reason,
    );
  }

  @Get('merges')
  mergesList(@Req() req: any, @Query('leadId') leadId?: string) {
    return this.merges.list(this.v(req), leadId);
  }

  @Post('merges/:id/undo')
  undo(@Req() req: any, @Param('id') id: string) {
    return this.merges.undo(this.v(req), id);
  }
}
