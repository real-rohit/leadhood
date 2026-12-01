import {
  Body,
  Controller,
  ForbiddenException,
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
import {
  ConfirmSaleValueDto,
  EstimateSaleValueDto,
  SalesValueSettingsDto,
} from './dto/sales-value.dto.js';
import { SalesValueDigestService } from './sales-value-digest.service.js';
import { SalesValueService } from './sales-value.service.js';

const ADMIN = ['owner', 'admin', 'super_admin'];

/**
 * Sale values (package S3): settings, the confirm list, one-tap confirm, re-estimate, the "add rate
 * and amount questions" helper for sale forms, and the confirm reminder. Under /api/sales-value so it
 * never meets S1's /sales/:id routes. Org from the session only.
 */
@Controller('sales-value')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class SalesValueController {
  constructor(
    private readonly value: SalesValueService,
    private readonly digest: SalesValueDigestService,
  ) {}

  private v(req: any): SalesViewer {
    return dashboardViewerFromReq(req);
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.value.getSettings(this.v(req).organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: SalesValueSettingsDto) {
    const v = this.v(req);
    return this.value.updateSettings(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
  }

  @Get('to-confirm')
  toConfirm(@Req() req: any, @Query() q: Record<string, string | undefined>) {
    const n = (x?: string) =>
      x !== undefined && x !== '' ? Number(x) : undefined;
    return this.value.toConfirm(this.v(req), {
      valueStanding: q.standing || undefined,
      salespersonId: q.salespersonId || undefined,
      from: q.from,
      to: q.to,
      q: q.q || undefined,
      limit: n(q.limit),
      offset: n(q.offset),
    });
  }

  @Post(':saleId/confirm')
  confirm(
    @Req() req: any,
    @Param('saleId') saleId: string,
    @Body() dto: ConfirmSaleValueDto,
  ) {
    const body = stripUnsetDtoFields(dto);
    return this.value.confirm(
      this.v(req),
      saleId,
      { value: body.value, currency: body.currency },
      body.via ?? 'web',
    );
  }

  @Post(':saleId/estimate')
  estimate(
    @Req() req: any,
    @Param('saleId') saleId: string,
    @Body() dto: EstimateSaleValueDto,
  ) {
    return this.value.reestimate(this.v(req), saleId, dto?.dryRun === true);
  }

  @Get('forms/:formId/amount-questions')
  plan(@Req() req: any, @Param('formId') formId: string) {
    return this.value.amountQuestionsPlan(this.v(req), formId);
  }

  @Post('forms/:formId/amount-questions')
  addQuestions(@Req() req: any, @Param('formId') formId: string) {
    return this.value.addAmountQuestions(this.v(req), formId);
  }

  @Get('reminder')
  reminder(@Req() req: any) {
    const v = this.v(req);
    if (!ADMIN.includes(v.role))
      throw new ForbiddenException(
        'Only the owner or an admin can see the reminder for everyone',
      );
    return this.digest.preview(v.organizationId);
  }
}
