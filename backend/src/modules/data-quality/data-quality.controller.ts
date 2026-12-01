import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { DataHealthService } from './checks/data-health.service.js';
import { DQ_OWN_KINDS, type DqOwnKind, type DqViewer } from './contracts.js';
import { assertDqAdmin } from './dq-db.util.js';
import {
  DqSettingsService,
  type DqSettingsPatch,
} from './dq-settings.service.js';
import {
  DqConfirmDto,
  DqItemDto,
  DqItemStatusDto,
  DqLeadValueDto,
  DqMergeDto,
  DqProposeDto,
  DqRelinkDto,
  DqResolveDto,
  DqRunStructuringDto,
  DqSettingsDto,
} from './dto/data-quality.dto.js';
import { StructuringService } from './structuring/structuring.service.js';
import { ValueListsService } from './value-lists/value-lists.service.js';
import { BadRequestException } from '@nestjs/common';

function ownKind(kind: string): DqOwnKind {
  if (!(DQ_OWN_KINDS as readonly string[]).includes(kind))
    throw new BadRequestException('Unknown list');
  return kind as DqOwnKind;
}

/** Data health (S4). Owner / admin only (checked in every service call). Org from the session. */
@Controller('data-quality')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class DataQualityController {
  constructor(
    private readonly health: DataHealthService,
    private readonly lists: ValueListsService,
    private readonly structuring: StructuringService,
    private readonly settings: DqSettingsService,
  ) {}

  private v(req: any): DqViewer {
    return dashboardViewerFromReq(req);
  }

  @Get('summary')
  summary(@Req() req: any) {
    return this.health.summary(this.v(req));
  }

  @Get('checks/:check')
  rows(
    @Req() req: any,
    @Param('check') check: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.health.rows(this.v(req), check, {
      limit: Number(limit) || undefined,
      offset: Number(offset) || undefined,
    });
  }

  @Get('phone-report')
  phoneReport(@Req() req: any) {
    return this.health.phoneVariantReport(this.v(req));
  }

  @Post('fix/log-activity/:leadId')
  logActivity(@Req() req: any, @Param('leadId') leadId: string) {
    return this.health.logMissingActivity(this.v(req), leadId);
  }

  @Post('fix/relink-entry/:submissionId')
  relink(
    @Req() req: any,
    @Param('submissionId') id: string,
    @Body() dto: DqRelinkDto,
  ) {
    return this.health.relinkFormEntry(this.v(req), id, dto.leadId);
  }

  @Post('fix/merge')
  merge(@Req() req: any, @Body() dto: DqMergeDto) {
    return this.health.merge(this.v(req), dto.keepLeadId, dto.mergeLeadIds);
  }

  @Get('lists/:kind')
  list(@Req() req: any, @Param('kind') kind: string) {
    return this.lists.list(this.v(req), kind, { withCounts: true });
  }

  @Post('lists/:kind/items')
  saveItem(
    @Req() req: any,
    @Param('kind') kind: string,
    @Body() dto: DqItemDto,
  ) {
    return this.lists.saveItem(this.v(req), kind, dto);
  }

  @Patch('lists/:kind/items/:key')
  itemStatus(
    @Req() req: any,
    @Param('kind') kind: string,
    @Param('key') key: string,
    @Body() dto: DqItemStatusDto,
  ) {
    if (dto.status !== 'active' && dto.status !== 'retired')
      throw new BadRequestException('Unknown status');
    return this.lists.setItemStatus(this.v(req), kind, key, dto.status);
  }

  @Post('lists/:kind/propose')
  propose(
    @Req() req: any,
    @Param('kind') kind: string,
    @Body() dto: DqProposeDto,
  ) {
    return this.lists.proposeFromData(this.v(req), ownKind(kind), {
      apply: dto.apply === true,
      minCount: dto.minCount,
    });
  }

  @Post('lists/:kind/resolve')
  async resolve(
    @Req() req: any,
    @Param('kind') kind: string,
    @Body() dto: DqResolveDto,
  ) {
    const v = this.v(req);
    assertDqAdmin(v);
    const k = ownKind(kind);
    if (dto.leadIds?.length)
      return this.health.normaliseLeads(v, k, dto.leadIds, dto.apply === true);
    return this.lists.resolve(v.organizationId, k, {
      dryRun: dto.apply !== true,
      useModel: dto.useModel,
      actorId: v.userId,
    });
  }

  @Get('lists/:kind/breakdown')
  breakdown(@Req() req: any, @Param('kind') kind: string) {
    return this.lists.breakdown(this.v(req), kind);
  }

  @Get('leads/:leadId/values')
  async leadValues(@Req() req: any, @Param('leadId') leadId: string) {
    const v = this.v(req);
    assertDqAdmin(v);
    return this.lists.valuesForLead(v.organizationId, leadId);
  }

  @Post('leads/:leadId/values/:kind')
  setLeadValue(
    @Req() req: any,
    @Param('leadId') leadId: string,
    @Param('kind') kind: string,
    @Body() dto: DqLeadValueDto,
  ) {
    return this.lists.setLeadValue(this.v(req), leadId, kind, dto);
  }

  @Get('proposals')
  proposals(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.structuring.list(this.v(req), {
      status,
      kind,
      limit: Number(limit) || undefined,
      offset: Number(offset) || undefined,
    });
  }

  @Post('proposals/run')
  async runStructuring(@Req() req: any, @Body() dto: DqRunStructuringDto) {
    const v = this.v(req);
    assertDqAdmin(v);
    return this.structuring.run(v.organizationId, {
      dryRun: dto.apply !== true,
      callModel: dto.callModel === true,
      actorId: v.userId,
      force: dto.apply === true,
    });
  }

  @Post('proposals/:id/confirm')
  confirm(@Req() req: any, @Param('id') id: string, @Body() dto: DqConfirmDto) {
    return this.structuring.confirm(this.v(req), id, stripUnsetDtoFields(dto));
  }

  @Post('proposals/:id/reject')
  reject(@Req() req: any, @Param('id') id: string) {
    return this.structuring.reject(this.v(req), id);
  }

  @Get('runs')
  runs(@Req() req: any) {
    return this.structuring.runs(this.v(req));
  }

  @Get('settings')
  async getSettings(@Req() req: any) {
    const v = this.v(req);
    assertDqAdmin(v);
    return this.settings.get(v.organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: DqSettingsDto) {
    const v = this.v(req);
    return this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto),
    );
  }
}
