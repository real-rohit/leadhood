import { Body, Controller, Get, HttpCode, Param, Post, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { BillingInvoicesService } from './billing-invoices.service.js';

/** Settings → Plan & Billing: GST invoices and the buyer details printed on them. */
@Controller('billing')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_BILLING)
export class BillingInvoicesController {
  constructor(private readonly invoices: BillingInvoicesService) {}

  @Get('invoices')
  list(@Request() req: any) {
    return this.invoices.list(req.organizationId);
  }

  @Get('invoices/:id/pdf')
  pdf(@Request() req: any, @Param('id') id: string) {
    return this.invoices.pdfLink(req.organizationId, id);
  }

  @Post('invoices/:id/resend')
  @HttpCode(200)
  resend(@Request() req: any, @Param('id') id: string) {
    return this.invoices.resend(req.organizationId, id);
  }

  @Get('details')
  details(@Request() req: any) {
    return this.invoices.getDetails(req.organizationId);
  }

  /** { legalName?, gstin?, address?, stateCode?, email? } */
  @Put('details')
  saveDetails(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.invoices.saveDetails(req.organizationId, {
      legalName: body?.legalName as string,
      gstin: body?.gstin as string,
      address: body?.address as string,
      stateCode: body?.stateCode as string,
      email: body?.email as string,
    });
  }
}
