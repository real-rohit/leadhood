import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { VENDORS_PAGE_GUARDS } from './vendor-access.util.js';
import { VendorOutreachService } from './vendor-outreach.service.js';
import {
  CreateVendorOutreachDto,
  PreviewVendorOutreachDto,
  UpdateVendorOutreachDto,
  VendorOutreachListQueryDto,
  VendorOutreachOutcomeDto,
  VendorOutreachSendDto,
} from './dto/vendor-outreach.dto.js';

/**
 * Vendor outreach campaigns (docs/vendors/contracts.md §3.3). Owner: be-flows.
 * Create / update / cancel: owner, admin, manager (checked in the service); outcome / send-request:
 * the task's assignee or owner / admin / manager.
 */
@Controller('vendor-outreach')
@UseGuards(...VENDORS_PAGE_GUARDS)
@RequirePermissions(Permission.MANAGE_LEADS)
export class VendorOutreachController {
  constructor(private readonly outreach: VendorOutreachService) {}

  @Get('campaigns')
  list(@CurrentUser('organizationId') orgId: string, @Query() query: VendorOutreachListQueryDto) {
    return this.outreach.list(orgId, query);
  }

  @Post('preview')
  preview(@CurrentUser('organizationId') orgId: string, @Body() dto: PreviewVendorOutreachDto) {
    return this.outreach.preview(orgId, dto);
  }

  @Post('campaigns')
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateVendorOutreachDto,
  ) {
    return this.outreach.create(orgId, { userId, role }, dto, 'ui');
  }

  @Get('campaigns/:id')
  get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.outreach.get(orgId, id);
  }

  @Get('campaigns/:id/progress')
  progress(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.outreach.progress(orgId, id);
  }

  @Patch('campaigns/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVendorOutreachDto,
  ) {
    return this.outreach.update(orgId, id, dto, userId);
  }

  @Post('tasks/:taskId/outcome')
  outcome(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: VendorOutreachOutcomeDto,
  ) {
    return this.outreach.setOutcome(orgId, taskId, dto.outcome, { userId, role }, dto.note);
  }

  @Post('tasks/:taskId/send-request')
  sendRequest(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() dto: VendorOutreachSendDto,
  ) {
    return this.outreach.sendRequest(orgId, taskId, { userId, role }, dto.text);
  }
}
