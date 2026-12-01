import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { OpsCostingService } from './ops-costing.service.js';
import { OpsCostingBookingService } from './ops-costing-booking.service.js';

/** Operations costing (docs/ops-costing-plan.md). Every route refuses while opsCosting is off. */
@Controller('operations/costing')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class OpsCostingController {
  constructor(
    private readonly costing: OpsCostingService,
    private readonly booking: OpsCostingBookingService,
  ) {}

  @Get('status')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  status(@Req() req: any) {
    return this.costing.status(req.user.organizationId);
  }

  /** Costing is turned on or off by Super Admin only (Organization → Modules). */
  @Post('enable')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  enable() {
    throw new ForbiddenException('Modules are turned on or off by Leadhood Super Admin only');
  }

  @Get('heads')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listHeads(@Req() req: any, @Query('includeDeleted') includeDeleted?: string) {
    return this.costing.listHeads(req.user.organizationId, {
      includeDeleted: includeDeleted === 'true',
    });
  }

  @Post('heads')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  createHead(@Req() req: any, @Body() body: Record<string, unknown>) {
    return this.costing.createHead(
      req.user.organizationId,
      req.user.id,
      body ?? {},
    );
  }

  @Patch('heads/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  updateHead(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.costing.updateHead(req.user.organizationId, id, body ?? {});
  }

  @Post('heads/:id/rates')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  setRate(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.costing.setRate(
      req.user.organizationId,
      req.user.id,
      id,
      body ?? {},
    );
  }

  @Delete('heads/:id/rates/:rateId')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  deleteRate(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rateId', ParseUUIDPipe) rateId: string,
  ) {
    return this.costing.deleteRate(req.user.organizationId, id, rateId);
  }

  @Delete('heads/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  deleteHead(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.costing.deleteHead(req.user.organizationId, id);
  }

  // --- B2 ---

  @Put('forms/:formId/item-reference')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  setItemReference(
    @Req() req: any,
    @Param('formId', ParseUUIDPipe) formId: string,
    @Body() body: { mode?: string; fieldKey?: string } | null,
  ) {
    const clear = !body || (body.mode == null && body.fieldKey == null);
    return this.costing.setItemReference(
      req.user.organizationId,
      formId,
      clear ? null : body,
    );
  }

  @Get('mappings')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listMappings(@Req() req: any, @Query('formId') formId?: string) {
    return this.costing.listMappings(
      req.user.organizationId,
      formId || undefined,
    );
  }

  @Post('mappings')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  createMapping(@Req() req: any, @Body() body: Record<string, unknown>) {
    return this.costing.saveMapping(req.user.organizationId, req.user.id, {
      ...(body ?? {}),
      id: undefined,
    });
  }

  @Patch('mappings/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  updateMapping(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.costing.saveMapping(req.user.organizationId, req.user.id, {
      ...(body ?? {}),
      id,
    });
  }

  @Delete('mappings/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  deleteMapping(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.costing.deleteMapping(req.user.organizationId, id);
  }

  @Get('slips/:submissionId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  slipCosts(
    @Req() req: any,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
  ) {
    return this.booking.slipCosts(req.user.organizationId, submissionId);
  }

  /** Re-book (dry run unless dryRun is false): reprice / retry / backfill. Never touches stock. */
  @Post('rebook')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  rebook(@Req() req: any, @Body() body: Record<string, any>) {
    return this.booking.rebook(req.user.organizationId, {
      dryRun: body?.dryRun !== false,
      scope: Array.isArray(body?.scope) ? body.scope : undefined,
      formId: typeof body?.formId === 'string' ? body.formId : undefined,
      since: typeof body?.since === 'string' ? body.since : undefined,
      limit: typeof body?.limit === 'number' ? body.limit : undefined,
      cursor: typeof body?.cursor === 'string' ? body.cursor : undefined,
    });
  }
}
