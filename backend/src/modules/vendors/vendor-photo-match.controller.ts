import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { VENDORS_PAGE_GUARDS } from './vendor-access.util.js';
import { VendorPhotoMatchService } from './vendor-photo-match.service.js';

/**
 * Vendor matches under a customer photo (docs/vendors/contracts.md §3.4). Owner: be-flows.
 * Registered BEFORE VendorsController (static "photo-match" segment).
 */
@Controller('vendors')
@UseGuards(...VENDORS_PAGE_GUARDS)
@RequirePermissions(Permission.MANAGE_LEADS)
export class VendorPhotoMatchController {
  constructor(private readonly photoMatch: VendorPhotoMatchService) {}

  /** Full messages.metadata.photoMatch (with vendorMatches) of one customer photo message. */
  @Get('photo-match/:messageId')
  get(@CurrentUser('organizationId') orgId: string, @Param('messageId', ParseUUIDPipe) messageId: string) {
    return this.photoMatch.getForMessage(orgId, messageId);
  }

  /** "Ask vendor": vendor chat + English draft + the photo to attach (the agent sends it). */
  @Post('photo-match/:messageId/ask/:vendorId')
  ask(
    @CurrentUser('organizationId') orgId: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
  ) {
    return this.photoMatch.askVendorDraft(orgId, messageId, vendorId);
  }
}
