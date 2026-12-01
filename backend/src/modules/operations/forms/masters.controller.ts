import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { OpsFormsService } from './forms.service.js';
import {
  AddOpsMasterAliasDto,
  MergeOpsMasterItemsDto,
  ApplyOpsMasterConversionDto,
  PreviewOpsMasterConversionDto,
  UndoOpsMasterConversionDto,
  DismissOpsMasterNewNameDto,
  MatchOpsMasterNamesDto,
  SetOpsFormMasterDto,
  SetOpsMasterItemActiveDto,
  SubmitOpsFormDto,
} from '../dto/forms.dto.js';

/**
 * Masters: forms whose entries are list items (quality, factory, machine…).
 * Reading needs Operations access; changing items or setup needs the owner's
 * "forms" permission (Settings → Permissions; default owner / admin).
 */
@Controller('operations/masters')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class OpsMastersController {
  constructor(private readonly forms: OpsFormsService) {}

  private actor(req: any) {
    return {
      org: req.user.organizationId as string,
      userId: (req.user.userId ?? req.user.id) as string,
      role: (req.user.isSuperAdmin ? 'owner' : req.user.role) as string,
    };
  }

  private async assertEditor(req: any) {
    const a = this.actor(req);
    await this.forms.assertCanEditForms(a.org, a.userId, a.role);
    return a;
  }

  @Get()
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  list(@Req() req: any) {
    return this.forms.listMasters(this.actor(req).org);
  }

  /** Preview turning a typed question into a lookup of a master (changes nothing). */
  @Post('convert/preview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  convertPreview(@Req() req: any, @Body() dto: PreviewOpsMasterConversionDto) {
    return this.forms.previewMasterConversion(this.actor(req).org, dto.formId, dto.fieldKey, dto.masterId);
  }

  @Post('convert/apply')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async convertApply(@Req() req: any, @Body() dto: ApplyOpsMasterConversionDto) {
    const a = await this.assertEditor(req);
    return this.forms.applyMasterConversion(a.org, a.userId, dto.formId, dto.fieldKey, dto.masterId, {
      mappings: dto.mappings,
      acceptSpelling: dto.acceptSpelling,
      fillMap: dto.fillMap,
      overwriteFill: dto.overwriteFill,
    });
  }

  @Post('convert/undo')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async convertUndo(@Req() req: any, @Body() dto: UndoOpsMasterConversionDto) {
    const a = await this.assertEditor(req);
    return this.forms.undoMasterConversion(a.org, a.userId, dto.undoId);
  }

  @Get(':formId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  get(
    @Req() req: any,
    @Param('formId') formId: string,
    @Query('q') q?: string,
    @Query('inactive') inactive?: string,
  ) {
    return this.forms.getMaster(this.actor(req).org, formId, {
      q,
      includeInactive: inactive === '1' || inactive === 'true',
    });
  }

  @Put(':formId/setup')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async setup(@Req() req: any, @Param('formId') formId: string, @Body() dto: SetOpsFormMasterDto) {
    const a = await this.assertEditor(req);
    const nameKey = dto.nameKey?.trim();
    return this.forms.updateForm(a.org, a.userId, formId, {
      settings: { master: nameKey ? { nameKey } : null },
    });
  }

  @Post(':formId/items')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async add(@Req() req: any, @Param('formId') formId: string, @Body() dto: SubmitOpsFormDto) {
    const a = await this.assertEditor(req);
    await this.forms.getMaster(a.org, formId, { limit: 1 });
    return this.forms.submitForm(a.org, a.userId, formId, dto);
  }

  @Patch(':formId/items/:itemId')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async edit(
    @Req() req: any,
    @Param('formId') formId: string,
    @Param('itemId') itemId: string,
    @Body() dto: SubmitOpsFormDto,
  ) {
    const a = await this.assertEditor(req);
    await this.forms.getMaster(a.org, formId, { limit: 1 });
    return this.forms.updateSubmission(a.org, a.userId, formId, itemId, dto);
  }

  @Post(':formId/items/:itemId/active')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async active(
    @Req() req: any,
    @Param('formId') formId: string,
    @Param('itemId') itemId: string,
    @Body() dto: SetOpsMasterItemActiveDto,
  ) {
    const a = await this.assertEditor(req);
    return this.forms.setMasterItemActive(a.org, a.userId, formId, itemId, dto.active);
  }

  /** Match names against the master (exact / also-called / close spelling). */
  @Post(':formId/match')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async match(@Req() req: any, @Param('formId') formId: string, @Body() dto: MatchOpsMasterNamesDto) {
    const a = this.actor(req);
    if (dto.record) await this.assertEditor(req);
    return this.forms.matchMasterNames(a.org, formId, dto.names, {
      record: dto.record === true,
      source: 'app',
    });
  }

  @Post(':formId/items/:itemId/aliases')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async alias(
    @Req() req: any,
    @Param('formId') formId: string,
    @Param('itemId') itemId: string,
    @Body() dto: AddOpsMasterAliasDto,
  ) {
    const a = await this.assertEditor(req);
    return this.forms.addMasterAlias(a.org, a.userId, formId, itemId, dto.alias);
  }

  @Post(':formId/new-names/dismiss')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async dismiss(@Req() req: any, @Param('formId') formId: string, @Body() dto: DismissOpsMasterNewNameDto) {
    const a = await this.assertEditor(req);
    return this.forms.dismissMasterNewName(a.org, formId, dto.name);
  }

  /** Merge one item into another; without confirm it only counts the slips that would move. */
  @Post(':formId/merge')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async merge(@Req() req: any, @Param('formId') formId: string, @Body() dto: MergeOpsMasterItemsDto) {
    const a = await this.assertEditor(req);
    return this.forms.mergeMasterItems(a.org, a.userId, formId, dto.fromItemId, dto.intoItemId, dto.confirm === true);
  }
}
