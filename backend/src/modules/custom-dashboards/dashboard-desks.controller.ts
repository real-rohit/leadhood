import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from './custom-dashboards.service.js';
import { DashboardDesksService } from './dashboard-desks.service.js';

/** Desktop mode desks. Role checks live in the service so the MCP tools share them. */
@Controller('dashboard-desks')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class DashboardDesksController {
  constructor(private readonly desks: DashboardDesksService) {}

  /** The desks this member sees (with only the dashboards they may open). */
  @Get()
  mine(@Req() req: any) {
    return this.desks.listMine(dashboardViewerFromReq(req));
  }

  /** Every desk and who it is given to (owner / admin). */
  @Get('all')
  all(@Req() req: any) {
    return this.desks.listAll(dashboardViewerFromReq(req));
  }

  @Post()
  create(@Req() req: any, @Body() body: Record<string, unknown>) {
    return this.desks.save(dashboardViewerFromReq(req), { ...body, id: undefined });
  }

  @Put(':id')
  update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.desks.save(dashboardViewerFromReq(req), { ...body, id });
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.desks.remove(dashboardViewerFromReq(req), id);
  }

  /** body: { userId, give?: boolean (default true) } */
  @Post(':id/assign')
  assign(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { userId?: string; give?: boolean },
  ) {
    return this.desks.assign(
      dashboardViewerFromReq(req),
      id,
      String(body?.userId ?? ''),
      body?.give !== false,
    );
  }
}
