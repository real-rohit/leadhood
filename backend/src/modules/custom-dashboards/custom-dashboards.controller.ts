import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import {
  CustomDashboardsService,
  dashboardViewerFromReq,
} from './custom-dashboards.service.js';
import {
  CreateCustomDashboardDto,
  RenameDashboardGroupDto,
  SetDashboardDataDto,
  UpdateCustomDashboardDto,
} from './dto/custom-dashboards.dto.js';

/** Role checks (who may view / edit) live in the service so the MCP tools share them. */
@Controller('custom-dashboards')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class CustomDashboardsController {
  constructor(private readonly dashboards: CustomDashboardsService) {}

  /** ?app=1 — the mobile app's list (dashboards shown in the app only). */
  @Get()
  list(@Req() req: any, @Query('app') app?: string) {
    return this.dashboards.list(dashboardViewerFromReq(req), {
      app: app === '1' || app === 'true',
    });
  }

  @Post()
  create(@Req() req: any, @Body() dto: CreateCustomDashboardDto) {
    return this.dashboards.create(dashboardViewerFromReq(req), dto);
  }

  /** Rename a group (owner's folders); empty `to` removes it. Declared before ':id' routes. */
  @Post('groups/rename')
  renameGroup(@Req() req: any, @Body() dto: RenameDashboardGroupDto) {
    return this.dashboards.renameGroup(dashboardViewerFromReq(req), dto);
  }

  @Get(':id')
  get(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('app') app?: string,
  ) {
    return this.dashboards.get(dashboardViewerFromReq(req), id, {
      app: app === '1' || app === 'true',
    });
  }

  @Patch(':id')
  update(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomDashboardDto,
  ) {
    return this.dashboards.update(dashboardViewerFromReq(req), id, dto);
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.dashboards.remove(dashboardViewerFromReq(req), id);
  }

  @Get(':id/versions')
  versions(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.dashboards.listVersions(dashboardViewerFromReq(req), id);
  }

  @Post(':id/versions/:version/restore')
  restore(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.dashboards.restoreVersion(
      dashboardViewerFromReq(req),
      id,
      version,
    );
  }

  @Get(':id/data/:collection')
  listDocs(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('collection') collection: string,
  ) {
    return this.dashboards.listDocs(
      dashboardViewerFromReq(req),
      id,
      collection,
    );
  }

  @Get(':id/data/:collection/:docId')
  getDoc(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('collection') collection: string,
    @Param('docId') docId: string,
  ) {
    return this.dashboards.getDoc(
      dashboardViewerFromReq(req),
      id,
      collection,
      docId,
    );
  }

  @Put(':id/data/:collection/:docId')
  setDoc(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('collection') collection: string,
    @Param('docId') docId: string,
    @Body() dto: SetDashboardDataDto,
  ) {
    return this.dashboards.setDoc(
      dashboardViewerFromReq(req),
      id,
      collection,
      docId,
      dto,
    );
  }

  @Delete(':id/data/:collection/:docId')
  deleteDoc(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('collection') collection: string,
    @Param('docId') docId: string,
  ) {
    return this.dashboards.deleteDoc(
      dashboardViewerFromReq(req),
      id,
      collection,
      docId,
    );
  }
}
