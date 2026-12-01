import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import type {
  SalesGroupBy,
  SalesListFilters,
  SalesViewer,
} from './contracts.js';
import {
  CancelSaleDto,
  LinkSaleDto,
  SaleFormMappingDto,
  SaleInputDto,
  SalesSettingsDto,
} from './dto/sales.dto.js';
import { SalesEffectsService } from './sales-effects.service.js';
import { SalesSettingsService } from './sales-settings.service.js';
import { SalesWritersService } from './sales-writers.service.js';
import { SalesService } from './sales.service.js';

/**
 * Sales ledger (package S1): list, totals, detail, add / edit / cancel, link, "mark Won" proposals,
 * per-form sale mapping and settings. Org from the session only; visibility = the lead list's rule.
 */
@Controller('sales')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly effects: SalesEffectsService,
    private readonly settings: SalesSettingsService,
    private readonly writers: SalesWritersService,
  ) {}

  private v(req: any): SalesViewer {
    return dashboardViewerFromReq(req);
  }

  private filters(q: Record<string, string | undefined>): SalesListFilters {
    const n = (x?: string) =>
      x !== undefined && x !== '' ? Number(x) : undefined;
    return {
      from: q.from,
      to: q.to,
      status: q.status || undefined,
      source: q.source || undefined,
      link: q.link === 'linked' || q.link === 'unlinked' ? q.link : undefined,
      salespersonId: q.salespersonId || undefined,
      customerId: q.customerId || undefined,
      leadId: q.leadId || undefined,
      family: q.family || undefined,
      leadSource: q.leadSource || undefined,
      winState: q.winState || undefined,
      valueStanding: q.valueStanding || undefined,
      q: q.q || undefined,
      limit: n(q.limit),
      offset: n(q.offset),
    };
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.settings.get(this.v(req).organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: SalesSettingsDto) {
    const v = this.v(req);
    return this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
  }

  @Get()
  list(@Req() req: any, @Query() q: Record<string, string>) {
    return this.sales.list(this.v(req), this.filters(q));
  }

  @Get('totals')
  totals(@Req() req: any, @Query() q: Record<string, string>) {
    const period =
      q.period === 'day' || q.period === 'week' ? q.period : 'month';
    return this.sales.totals(
      this.v(req),
      (q.groupBy || 'period') as SalesGroupBy,
      {
        ...this.filters(q),
        period,
      },
    );
  }

  @Get('forms')
  async forms(@Req() req: any) {
    const v = this.v(req);
    await this.sales.assertOn(v.organizationId);
    return this.sales.listForms(v.organizationId);
  }

  @Put('forms/:formId')
  async saveForm(
    @Req() req: any,
    @Param('formId') formId: string,
    @Body() dto: SaleFormMappingDto,
  ) {
    const v = this.v(req);
    await this.sales.assertOn(v.organizationId);
    return this.sales.saveFormMapping(v, formId, stripUnsetDtoFields(dto));
  }

  @Get('leads/:leadId')
  leadHistory(@Req() req: any, @Param('leadId') leadId: string) {
    return this.sales.historyForLead(this.v(req), leadId);
  }

  @Get('customers/:customerId')
  customerHistory(@Req() req: any, @Param('customerId') customerId: string) {
    return this.sales.historyForCustomer(this.v(req), customerId);
  }

  @Get(':id')
  detail(@Req() req: any, @Param('id') id: string) {
    return this.sales.detail(this.v(req), id);
  }

  @Post()
  create(@Req() req: any, @Body() dto: SaleInputDto) {
    return this.sales.createManual(this.v(req), stripUnsetDtoFields(dto));
  }

  @Patch(':id')
  update(@Req() req: any, @Param('id') id: string, @Body() dto: SaleInputDto) {
    return this.sales.updateSale(this.v(req), id, stripUnsetDtoFields(dto));
  }

  @Post(':id/cancel')
  cancel(@Req() req: any, @Param('id') id: string, @Body() dto: CancelSaleDto) {
    return this.sales.cancelSale(this.v(req), id, dto?.reason);
  }

  @Post(':id/link')
  link(@Req() req: any, @Param('id') id: string, @Body() dto: LinkSaleDto) {
    const v = this.v(req);
    return this.sales.linkToLead(v.organizationId, id, dto.leadId, v.userId, v);
  }

  @Post(':id/confirm-won')
  confirmWon(@Req() req: any, @Param('id') id: string) {
    return this.effects.confirmWon(this.v(req), id);
  }

  @Post(':id/dismiss-won')
  dismissWon(@Req() req: any, @Param('id') id: string) {
    return this.effects.dismissWon(this.v(req), id);
  }

  /** Owner / admin: sync proformas and trade deals changed in the last 3 days now. */
  @Post('reconcile')
  async reconcile(@Req() req: any) {
    const v = this.v(req);
    await this.sales.assertOn(v.organizationId);
    if (!['owner', 'admin', 'super_admin'].includes(v.role))
      return { proformas: 0, tradeDeals: 0 };
    return this.writers.reconcileOrg(v.organizationId);
  }
}
