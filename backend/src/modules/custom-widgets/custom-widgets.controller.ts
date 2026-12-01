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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { CustomWidgetsService, widgetViewerFromReq } from './custom-widgets.service.js';
import { CustomWidgetsBackfillService } from './custom-widgets-backfill.service.js';
import {
  CreateCustomWidgetDto,
  FromDashboardDto,
  GenerateWidgetDto,
  PlaceWidgetDto,
  UpdateCustomWidgetDto,
} from './dto/custom-widgets.dto.js';

const yes = (v?: string) => v === '1' || v === 'true';

/** Widget Studio. Role checks live in the service so the MCP tools share them. */
@Controller('custom-widgets')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class CustomWidgetsController {
  constructor(private readonly widgets: CustomWidgetsService) {}

  /** ?studio=1 — Widget Studio (drafts too, managers only). ?html=1 — with each widget's HTML. */
  @Get()
  list(@Req() req: any, @Query('studio') studio?: string, @Query('html') html?: string) {
    return this.widgets.list(widgetViewerFromReq(req), { studio: yes(studio), withHtml: yes(html) });
  }

  @Post()
  create(@Req() req: any, @Body() dto: CreateCustomWidgetDto) {
    return this.widgets.create(widgetViewerFromReq(req), dto);
  }

  /** Describe it in plain words; the AI writes it (a new draft, or a new version of widgetId). */
  @Post('generate')
  generate(@Req() req: any, @Body() dto: GenerateWidgetDto) {
    return this.widgets.generate(widgetViewerFromReq(req), dto);
  }

  /** Splits a custom dashboard's key numbers, lists and charts into widgets. */
  @Post('from-dashboard/:dashboardId')
  fromDashboard(
    @Req() req: any,
    @Param('dashboardId', ParseUUIDPipe) dashboardId: string,
    @Body() dto: FromDashboardDto,
  ) {
    return this.widgets.fromDashboard(widgetViewerFromReq(req), dashboardId, dto);
  }

  @Get(':id')
  get(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.widgets.get(widgetViewerFromReq(req), id);
  }

  @Patch(':id')
  update(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCustomWidgetDto) {
    return this.widgets.update(widgetViewerFromReq(req), id, dto);
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.widgets.remove(widgetViewerFromReq(req), id);
  }

  @Get(':id/versions')
  versions(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.widgets.listVersions(widgetViewerFromReq(req), id);
  }

  @Get(':id/versions/:version')
  version(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.widgets.getVersion(widgetViewerFromReq(req), id, version);
  }

  @Post(':id/versions/:version/restore')
  restore(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.widgets.restoreVersion(widgetViewerFromReq(req), id, version);
  }

  @Post(':id/place')
  place(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PlaceWidgetDto) {
    const viewer = widgetViewerFromReq(req);
    return dto.deskId
      ? this.widgets.placeOnDesk(viewer, id, dto.deskId, dto.size)
      : this.widgets.placeOnDashboard(viewer, id, String(dto.dashboardId), dto.size);
  }
}

/**
 * Platform backfill (super admin): widgets from every org's existing custom dashboards.
 * POST /admin/custom-widgets/backfill?dryRun=1[&orgId=…][&limitOrgs=N]
 */
@Controller('admin/custom-widgets')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class CustomWidgetsAdminController {
  constructor(private readonly backfill: CustomWidgetsBackfillService) {}

  @Post('backfill')
  run(
    @Query('dryRun') dryRun?: string,
    @Query('orgId') orgId?: string,
    @Query('limitOrgs') limitOrgs?: string,
  ) {
    return this.backfill.run({
      dryRun: dryRun === undefined ? true : yes(dryRun),
      orgId: orgId || undefined,
      limitOrgs: limitOrgs ? Number(limitOrgs) : undefined,
    });
  }
}
