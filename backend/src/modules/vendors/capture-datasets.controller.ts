import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import {
  CaptureDatasetsService,
  type ImportInput,
} from './capture-datasets.service.js';

/**
 * Data sets read from list pages (Web capture page). MCP: list_capture_datasets, get_capture_dataset,
 * save_capture_rows, save_capture_detail, import_capture_dataset, delete_capture_dataset.
 * GET :key rows carry _leadId, _detailAt and _detailError; the answer has waitingForDetail (rows whose
 * detail page is not read yet).
 */
@Controller('capture/datasets')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class CaptureDatasetsController {
  constructor(private readonly datasets: CaptureDatasetsService) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.datasets.list(orgId);
  }

  @Get(':key')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('key') key: string,
    @Query('search') search?: string,
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
  ) {
    return this.datasets.get(orgId, key, {
      search,
      offset: Number(offset) || 0,
      limit: Number(limit) || 50,
    });
  }

  @Get(':key/csv')
  csv(@CurrentUser('organizationId') orgId: string, @Param('key') key: string) {
    return this.datasets.csv(orgId, key);
  }

  @Post(':key/import')
  importRows(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('key') key: string,
    @Body() body: Omit<ImportInput, 'key'>,
  ) {
    return this.datasets.importToLeads(orgId, userId, role, { ...body, key });
  }

  @Delete(':key')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('key') key: string,
  ) {
    return this.datasets.remove(orgId, role, key);
  }
}
