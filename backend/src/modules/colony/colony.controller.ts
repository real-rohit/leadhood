import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { ColonyService } from './colony.service.js';

/**
 * Colony setup (web Colony page). Same service as the MCP colony tools. Only for orgs with the
 * Colony module on (OrgModuleRouteInterceptor answers "module off" otherwise).
 */
@Controller('colony')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_SETTINGS)
export class ColonyController {
  constructor(private readonly colony: ColonyService) {}

  @Get('status')
  status(@Request() req: any) {
    return this.colony.status(req.organizationId);
  }

  @Get('settings')
  settings(@Request() req: any) {
    return this.colony.getSettings(req.organizationId);
  }

  @Patch('settings')
  updateSettings(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.colony.updateSettings(req.organizationId, body ?? {});
  }

  @Get('units')
  units(@Request() req: any, @Query('q') q?: string) {
    return this.colony.listUnits(req.organizationId, { q });
  }

  @Post('units')
  upsertUnits(@Request() req: any, @Body() body: { units: any[] }) {
    return this.colony.upsertUnits(req.organizationId, body?.units);
  }

  @Get('contacts')
  contacts(
    @Request() req: any,
    @Query('unit') unit?: string,
    @Query('role') role?: string,
    @Query('q') q?: string,
  ) {
    return this.colony.listContacts(req.organizationId, { unit, role, q });
  }

  @Post('contacts')
  upsertContacts(@Request() req: any, @Body() body: { contacts: any[] }) {
    return this.colony.upsertContacts(req.organizationId, body?.contacts);
  }

  @Delete('contacts/:id')
  removeContact(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.colony.deactivateContact(req.organizationId, id);
  }

  @Get('lookup')
  lookup(@Request() req: any, @Query('phone') phone: string) {
    return this.colony.resolvePhone(req.organizationId, phone);
  }

  @Get('bill-heads')
  billHeads(@Request() req: any) {
    return this.colony.getBillHeads(req.organizationId);
  }

  @Put('bill-heads')
  setBillHeads(@Request() req: any, @Body() body: { billHeads: any[] }) {
    return this.colony.setBillHeads(req.organizationId, body?.billHeads);
  }

  @Get('handlers')
  handlers(@Request() req: any) {
    return this.colony.getHandlers(req.organizationId);
  }

  @Put('handlers')
  setHandlers(@Request() req: any, @Body() body: { handlers: any[] }) {
    return this.colony.setHandlers(req.organizationId, body?.handlers);
  }

  @Post('import')
  import(
    @Request() req: any,
    @Body()
    body: {
      fileData?: string;
      fileName?: string;
      rows?: string[][];
      dryRun?: boolean;
    },
  ) {
    return this.colony.import(req.organizationId, body ?? {});
  }
}
