import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
import { OpsFormsService } from './forms.service.js';
import { checkFormSetup } from '../ai/form-ai.util.js';
import { listTemplates } from '../ai/form-templates.js';
import { OpsStockService, STOCK_DEFAULT_UNIT } from './stock.service.js';
import { OpsPurchaseOrdersService } from './purchase-orders.service.js';
import { OpsStockReserveService } from './stock-reserve.service.js';
import {
  CreateOpsFormDto,
  SubmitOpsFormDto,
  UpdateOpsFormDto,
  UpsertOpsFormWidgetsDto,
} from '../dto/forms.dto.js';

/** Returns undefined for anything that doesn't parse to a finite number, instead of NaN. */
function parsePositiveInt(raw?: string): number | undefined {
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

@Controller('operations/forms')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class OpsFormsController {
  constructor(
    private readonly formsService: OpsFormsService,
    private readonly stock: OpsStockService,
    private readonly purchaseOrders: OpsPurchaseOrdersService,
    private readonly holds: OpsStockReserveService,
  ) {}

  /** On hand, held for records and free, per stock item. */
  @Get('stock/free')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  freeStock(@Req() req: any, @Query('itemIds') itemIds?: string) {
    return this.holds.freeStock(
      req.user.organizationId,
      itemIds ? itemIds.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    );
  }

  /** Stock held for one record (an order). */
  @Get('stock/holds')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  stockHolds(@Req() req: any, @Query('recordId') recordId: string) {
    return this.holds.listForRecord(req.user.organizationId, recordId);
  }

  @Post('stock/holds')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  holdStock(
    @Req() req: any,
    @Body() body: { itemId?: string; recordSubmissionId?: string; qty?: number; note?: string },
  ) {
    return this.holds.reserve(req.user.organizationId, req.user.userId ?? req.user.id, body);
  }

  @Post('stock/holds/:id/release')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  releaseStock(@Req() req: any, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.holds.release(req.user.organizationId, id, body?.reason);
  }

  @Post()
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async create(@Req() req: any, @Body() dto: CreateOpsFormDto) {
    // Owner's permission "forms" (Settings → Permissions); default owner / admin.
    await this.formsService.assertCanEditForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
    return this.formsService.createForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      dto,
    );
  }

  @Get()
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  list(@Req() req: any, @Query('groupId') groupId?: string) {
    return this.formsService.listForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      groupId || null,
    );
  }

  @Get('summary')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  summary(@Req() req: any) {
    return this.formsService.getSummary(req.user.organizationId);
  }

  @Get('block-progress')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  blockProgress(@Req() req: any, @Query('templateId') templateId?: string) {
    return this.formsService.blockWorkProgress(
      req.user.organizationId,
      templateId || null,
    );
  }

  @Post('stock/receipt-form')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockReceiptForm(@Req() req: any) {
    return this.stock.ensureReceiptForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
    );
  }

  @Get('stock/units')
  // Read-only: floor workers need the unit list for live formula previews.
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  stockUnits(@Req() req: any) {
    return this.stock.listUnits(req.user.organizationId);
  }

  @Post('stock/units')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  createStockUnit(
    @Req() req: any,
    @Body() body: { code: string; label?: string; family?: string },
  ) {
    return this.stock.createUnit(req.user.organizationId, body);
  }

  @Delete('stock/units/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  deleteStockUnit(@Req() req: any, @Param('id') id: string) {
    return this.stock.deleteUnit(req.user.organizationId, id);
  }

  @Get('stock/items')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockItems(@Req() req: any) {
    return this.stock.listItems(req.user.organizationId);
  }

  @Post('stock/items')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  createStockItem(@Req() req: any, @Body() body: { name: string; unit?: string }) {
    return this.stock.createItem(
      req.user.organizationId,
      body.name,
      body.unit ?? STOCK_DEFAULT_UNIT,
      req.user.userId ?? req.user.id,
    );
  }

  @Post('stock/purchase')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockPurchase(
    @Req() req: any,
    @Body() body: { itemId: string; qty: number; rate: number; note?: string },
  ) {
    return this.stock.purchase(
      req.user.organizationId,
      body.itemId,
      Number(body.qty),
      Number(body.rate),
      body.note,
    );
  }

  @Get('stock/overview')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockOverview(@Req() req: any) {
    return this.stock.overview(req.user.organizationId);
  }

  @Get('stock/cost-report')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockCostReport(
    @Req() req: any,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('groupBy') groupBy?: string,
    @Query('groupField') groupField?: string,
    @Query('itemId') itemId?: string,
    @Query('mode') mode?: string,
    @Query('path') path?: string,
  ) {
    let parsed: { by: string; key: string }[] = [];
    try {
      const v = path ? JSON.parse(path) : [];
      if (Array.isArray(v)) parsed = v.filter((p) => p && typeof p.by === 'string' && p.key != null);
    } catch {
      parsed = [];
    }
    return this.stock.costReport(req.user.organizationId, {
      from,
      to,
      groupBy,
      groupField,
      itemId,
      mode,
      path: parsed,
    });
  }

  @Get('stock/items/:id/rates')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockRateHistory(@Req() req: any, @Param('id') id: string) {
    return this.stock.rateHistory(req.user.organizationId, id);
  }

  @Get('stock/cost-keys')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockCostKeys(@Req() req: any) {
    return this.stock.listCostKeys(req.user.organizationId);
  }

  @Get('stock/cost-key-suggestions')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockCostKeySuggestions(@Req() req: any) {
    return this.stock.costKeySuggestions(req.user.organizationId);
  }

  @Post('stock/cost-keys')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  addStockCostKey(@Req() req: any, @Body() body: { formId: string; fieldKey: string; label: string }) {
    return this.stock.addCostKey(req.user.organizationId, body, req.user.userId ?? req.user.id);
  }

  @Delete('stock/cost-keys/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  removeStockCostKey(@Req() req: any, @Param('id') id: string) {
    return this.stock.removeCostKey(req.user.organizationId, id, req.user.userId ?? req.user.id);
  }

  @Get('stock/cost-fields')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockCostFields(@Req() req: any) {
    return this.stock.costFields(req.user.organizationId);
  }

  @Get('stock/link-suggestions')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockLinkSuggestions(@Req() req: any) {
    return this.stock.linkSuggestions(req.user.organizationId);
  }

  @Get('stock/items/:id/ledger')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockLedger(@Req() req: any, @Param('id') id: string, @Query('limit') limit?: string) {
    return this.stock.ledger(req.user.organizationId, id, limit ? Number(limit) || 300 : 300);
  }

  @Post('stock/items/:id/move')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockManualMove(
    @Req() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      kind: 'in' | 'out' | 'count' | 'waste';
      qty: number;
      rate?: number;
      reason: string;
      vendorName?: string;
      billNo?: string;
      locationId?: string | null;
      lotId?: string | null;
      lotCode?: string | null;
    },
  ) {
    return this.stock.manualMove(req.user.organizationId, id, body, req.user.userId ?? req.user.id);
  }

  @Get('stock/import-preview')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockImportPreview(@Req() req: any, @Query('formId') formId: string) {
    return this.stock.previewImport(req.user.organizationId, formId);
  }

  @Post('stock/import')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockImport(
    @Req() req: any,
    @Body()
    body: {
      formId: string;
      lines: {
        submissionId: string;
        slot: string;
        itemId: string;
        qty: number;
        unit?: string;
        rate: number;
        itemName?: string;
      }[];
    },
  ) {
    return this.stock.importLines(
      req.user.organizationId,
      body.formId,
      body.lines ?? [],
      req.user.userId ?? req.user.id,
    );
  }

  @Post('stock/import/undo')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockImportUndo(
    @Req() req: any,
    @Body() body: { submissionId: string; slot: string },
  ) {
    return this.stock.undoImport(
      req.user.organizationId,
      body.submissionId,
      body.slot,
      req.user.userId ?? req.user.id,
    );
  }

  @Get('stock/links')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockLinks(@Req() req: any) {
    return this.stock.listLinks(req.user.organizationId);
  }

  @Post('stock/links')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockLink(
    @Req() req: any,
    @Body() body: { formId: string; fieldKey: string; itemId: string; locationId?: string | null },
  ) {
    return this.stock.linkField(
      req.user.organizationId,
      body.formId,
      body.fieldKey,
      body.itemId,
      req.user.userId ?? req.user.id,
      body.locationId,
    );
  }

  // ---- locations, lots, transfers ----

  @Get('stock/locations')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockLocations(@Req() req: any) {
    return this.stock.listLocations(req.user.organizationId);
  }

  @Post('stock/locations')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  saveStockLocation(
    @Req() req: any,
    @Body() body: { id?: string; name?: string; isDefault?: boolean; archived?: boolean },
  ) {
    return this.stock.saveLocation(req.user.organizationId, body, req.user.userId ?? req.user.id);
  }

  @Get('stock/items/:id/places')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockItemPlaces(@Req() req: any, @Param('id') id: string) {
    return this.stock.itemPlaces(req.user.organizationId, id);
  }

  @Post('stock/items/:id/transfer')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockTransfer(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { fromLocationId: string; toLocationId: string; qty: number; reason?: string; lotId?: string | null },
  ) {
    return this.stock.transfer(req.user.organizationId, id, body, req.user.userId ?? req.user.id);
  }

  @Post('stock/items/:id/lots')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockTrackLots(@Req() req: any, @Param('id') id: string, @Body() body: { on?: boolean }) {
    return this.stock.setTrackLots(req.user.organizationId, id, body?.on === true, req.user.userId ?? req.user.id);
  }

  // ---- purchase orders ----

  @Get('stock/reorder-suggestions')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockReorderSuggestions(@Req() req: any) {
    return this.purchaseOrders.suggestions(req.user.organizationId);
  }

  @Get('stock/purchase-orders')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  listPurchaseOrders(@Req() req: any, @Query('status') status?: string) {
    return this.purchaseOrders.list(req.user.organizationId, status || undefined);
  }

  @Post('stock/purchase-orders')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  createPurchaseOrder(@Req() req: any, @Body() body: any) {
    return this.purchaseOrders.create(req.user.organizationId, req.user.userId ?? req.user.id ?? null, body ?? {});
  }

  @Patch('stock/purchase-orders/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  updatePurchaseOrder(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.purchaseOrders.update(req.user.organizationId, id, body ?? {});
  }

  @Post('stock/purchase-orders/:id/approve')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  approvePurchaseOrder(@Req() req: any, @Param('id') id: string) {
    return this.purchaseOrders.approve(
      req.user.organizationId,
      id,
      req.user.userId ?? req.user.id ?? null,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
  }

  @Post('stock/purchase-orders/:id/cancel')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  cancelPurchaseOrder(@Req() req: any, @Param('id') id: string) {
    return this.purchaseOrders.cancel(req.user.organizationId, id);
  }

  @Post('stock/purchase-orders/:id/receive')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  receivePurchaseOrder(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.purchaseOrders.receive(req.user.organizationId, id, body ?? {}, req.user.userId ?? req.user.id);
  }

  @Patch('stock/items/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  updateStockItem(
    @Req() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      unit?: string;
      onHand?: number;
      avgRate?: number;
      reorderLevel?: number | null;
      leadDays?: number | null;
    },
  ) {
    return this.stock.updateItem(
      req.user.organizationId,
      id,
      {
        name: body.name,
        unit: body.unit,
        onHand: body.onHand == null ? undefined : Number(body.onHand),
        avgRate: body.avgRate == null ? undefined : Number(body.avgRate),
        reorderLevel: body.reorderLevel,
        leadDays: body.leadDays,
      },
      req.user.userId ?? req.user.id,
    );
  }

  @Delete('stock/items/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  deleteStockItem(@Req() req: any, @Param('id') id: string) {
    return this.stock.deleteItem(req.user.organizationId, id, req.user.userId ?? req.user.id);
  }

  @Delete('stock/links/:id')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockUnlink(@Req() req: any, @Param('id') id: string) {
    return this.stock.unlink(req.user.organizationId, id, req.user.userId ?? req.user.id);
  }

  @Get('stock/block-cost')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  stockBlockCost(@Req() req: any, @Query('q') q?: string) {
    return this.stock.blockCost(req.user.organizationId, q ?? '');
  }

  @Get('worker-log')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  workerLog(@Req() req: any) {
    return this.formsService.listWorkerLog(req.user.organizationId);
  }

  @Get('activity')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  activity(@Req() req: any) {
    return this.formsService.listActivity(req.user.organizationId);
  }

  @Get('deleted')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  listDeleted(@Req() req: any) {
    return this.formsService.listDeletedForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
    );
  }

  @Get('flags')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  flags(@Req() req: any) {
    return this.formsService.getFeatureFlags(req.user.organizationId);
  }

  // Must stay above the ':id' routes.
  /** Operations AI setting: how big the MCP tool list is. */
  @Get('ai-settings')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  aiSettings(@Req() req: any) {
    return this.formsService.getOpsAiSettings(req.user.organizationId);
  }

  @Put('ai-settings')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  saveAiSettings(@Req() req: any, @Body() body: Record<string, unknown>) {
    // Owner / admin only — checked in the service.
    return this.formsService.saveOpsAiSettings(
      req.user.organizationId,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
      body ?? {},
    );
  }

  /** Rule-based setup check of one form (no AI). */
  @Get(':id/setup-check')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async setupCheck(@Req() req: any, @Param('id') id: string) {
    return checkFormSetup((await this.formsService.getForm(req.user.organizationId, id)) as any);
  }

  /** Ready forms by industry, already set up for AI. */
  @Get('templates/list')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  templates(@Query('industry') industry?: string) {
    return { templates: listTemplates(industry) };
  }

  @Get('formula-presets')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  formulaPresets(@Req() req: any) {
    return this.formsService.getFormulaPresets(req.user.organizationId);
  }

  @Put('formula-presets')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  saveFormulaPresets(@Req() req: any, @Body() body: { presets?: unknown }) {
    // Owner / admin only — checked in the service (also used by MCP).
    return this.formsService.saveFormulaPresets(
      req.user.organizationId,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
      body?.presets,
    );
  }

  @Get(':id/analytics')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  analytics(@Req() req: any, @Param('id') id: string, @Query('days') days?: string) {
    return this.formsService.getFormAnalytics(
      req.user.organizationId,
      id,
      days ? parseInt(days, 10) : 30,
    );
  }

  /** Lookup to built-in records: kind = vendor | lead | stock_item. */
  @Get('record-lookup/:kind')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  recordLookupOptions(
    @Req() req: any,
    @Param('kind') kind: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? Number(limit) : undefined;
    return this.formsService.listRecordLookupOptions(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      kind,
      q,
      Number.isFinite(n) ? n : undefined,
    );
  }

  @Get(':id/lookup-options')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  lookupOptions(
    @Req() req: any,
    @Param('id') id: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('labelKey') labelKey?: string,
    @Query('extraLabelKeys') extraLabelKeys?: string,
    @Query('usedOnFormId') usedOnFormId?: string,
    @Query('usedFieldKey') usedFieldKey?: string,
    @Query('exceptSubmissionId') exceptSubmissionId?: string,
    @Query('filterKey') filterKey?: string,
    @Query('filterValue') filterValue?: string,
    @Query('sizeMins') sizeMins?: string,
  ) {
    const parsed = limit != null && limit !== '' ? Number(limit) : undefined;
    return this.formsService.listLookupOptions(req.user.organizationId, id, q, {
      limit: Number.isFinite(parsed) ? parsed : undefined,
      labelKey,
      extraLabelKeys: extraLabelKeys
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      usedOnFormId,
      usedFieldKey,
      exceptSubmissionId,
      filterKey,
      filterValue,
      sizeMins: sizeMins
        ? sizeMins.split(',').flatMap((part) => {
            const [key, minRaw] = part.split(':');
            const min = Number(minRaw);
            return key && Number.isFinite(min) ? [{ key: key.trim(), min }] : [];
          })
        : undefined,
    });
  }

  @Get(':id/lookup-filter-values')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  lookupFilterValues(
    @Req() req: any,
    @Param('id') id: string,
    @Query('key') key?: string,
  ) {
    return this.formsService.listLookupFilterValues(req.user.organizationId, id, key ?? '');
  }

  @Post(':id/unique-taken')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  uniqueTaken(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { fieldKey?: string; value?: string; exceptSubmissionId?: string },
  ) {
    return this.formsService.uniqueValueTaken(
      req.user.organizationId,
      id,
      body?.fieldKey ?? '',
      body?.value ?? '',
      body?.exceptSubmissionId,
    );
  }

  @Get(':id/linked/:otherFormId')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  linked(
    @Req() req: any,
    @Param('id') id: string,
    @Param('otherFormId') otherFormId: string,
  ) {
    return this.formsService.listLinkedSubmissions(
      req.user.organizationId,
      id,
      otherFormId,
    );
  }

  @Get(':id/dashboard-widgets')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  getWidgets(@Req() req: any, @Param('id') id: string) {
    return this.formsService.getDashboardWidgets(req.user.organizationId, id);
  }

  @Patch(':id/dashboard-widgets')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  patchWidgets(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpsertOpsFormWidgetsDto,
  ) {
    return this.formsService.upsertDashboardWidgets(
      req.user.organizationId,
      id,
      dto.widgets ?? [],
      req.user.userId ?? req.user.id,
    );
  }

  @Post(':id/session/open')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  openSession(@Req() req: any, @Param('id') id: string) {
    return this.formsService.openFillSession(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
    );
  }

  @Get(':id/export')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  exportSubmissions(@Req() req: any, @Param('id') id: string) {
    return this.formsService.exportSubmissionsCsv(
      req.user.organizationId,
      id,
      req.user.userId ?? req.user.id,
    );
  }

  @Get(':id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  getOne(
    @Req() req: any,
    @Param('id') id: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.formsService.getFormForViewer(
      req.user.organizationId,
      id,
      req.user.userId ?? req.user.id,
      { includeDeleted: includeDeleted === 'true' },
    );
  }

  @Patch(':id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateOpsFormDto,
  ) {
    // Owner's permission "forms" (Settings → Permissions); default owner / admin.
    await this.formsService.assertCanEditForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
    return this.formsService.updateForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      dto,
    );
  }

  /** Form data health: old-version entries, number text, missing units, removed answers, odd numbers. */
  @Get(':id/data-health')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  dataHealth(@Req() req: any, @Param('id') id: string) {
    return this.formsService.dataHealth(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
    );
  }

  /** Put the entries right: today's questions, numbers, units; picked odd numbers divided. */
  @Post(':id/data-health/fix')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  fixDataHealth(
    @Req() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      dryRun?: boolean;
      dropRemoved?: boolean;
      outliers?: { submissionId: string; key: string; factor: number }[];
    },
  ) {
    return this.formsService.fixDataHealth(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      {
        dryRun: body?.dryRun === true,
        dropRemoved: body?.dropRemoved === true,
        outliers: Array.isArray(body?.outliers) ? body.outliers : [],
      },
    );
  }

  @Post(':id/publish')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async publish(@Req() req: any, @Param('id') id: string) {
    // Owner's permission "forms" (Settings → Permissions); default owner / admin.
    await this.formsService.assertCanEditForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
    return this.formsService.publishForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
    );
  }

  @Post(':id/archive')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async archive(@Req() req: any, @Param('id') id: string) {
    // Owner's permission "forms" (Settings → Permissions); default owner / admin.
    await this.formsService.assertCanEditForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
    return this.formsService.archiveForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
    );
  }

  @Post(':id/restore')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async restore(@Req() req: any, @Param('id') id: string) {
    // Owner's permission "forms" (Settings → Permissions); default owner / admin.
    await this.formsService.assertCanEditForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
    return this.formsService.restoreForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
    );
  }

  @Delete(':id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async remove(@Req() req: any, @Param('id') id: string) {
    // Owner's permission "forms" (Settings → Permissions); default owner / admin.
    await this.formsService.assertCanEditForms(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
    return this.formsService.deleteForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
    );
  }

  @Post(':id/submit')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  submit(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: SubmitOpsFormDto,
  ) {
    return this.formsService.submitForm(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      dto,
    );
  }

  @Get(':id/submissions/:subId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  getSubmission(
    @Req() req: any,
    @Param('id') id: string,
    @Param('subId') subId: string,
  ) {
    return this.formsService.getSubmission(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      subId,
    );
  }

  @Get(':id/submissions/:subId/versions')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  submissionVersions(
    @Req() req: any,
    @Param('id') id: string,
    @Param('subId') subId: string,
  ) {
    return this.formsService.listSubmissionVersions(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      subId,
    );
  }

  @Patch(':id/submissions/:subId')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  updateSubmission(
    @Req() req: any,
    @Param('id') id: string,
    @Param('subId') subId: string,
    @Body() dto: SubmitOpsFormDto,
  ) {
    return this.formsService.updateSubmission(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      subId,
      dto,
    );
  }

  @Post(':id/submissions/:subId/restore')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  restoreSubmission(
    @Req() req: any,
    @Param('id') id: string,
    @Param('subId') subId: string,
  ) {
    return this.formsService.restoreSubmission(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      subId,
    );
  }

  @Delete(':id/submissions/:subId')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  removeSubmission(
    @Req() req: any,
    @Param('id') id: string,
    @Param('subId') subId: string,
  ) {
    return this.formsService.deleteSubmission(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      id,
      subId,
    );
  }

  @Get(':id/prior-entries')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  priorEntries(@Req() req: any, @Param('id') id: string, @Query('q') q?: string) {
    return this.formsService.searchPriorEntries(req.user.organizationId, id, q ?? '');
  }

  @Get(':id/submissions')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  submissions(
    @Req() req: any,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
    @Query('filters') filters?: string,
  ) {
    return this.formsService.listSubmissions(req.user.organizationId, id, {
      page: parsePositiveInt(page),
      limit: parsePositiveInt(limit),
      userId: req.user.userId ?? req.user.id,
      q,
      from,
      to,
      sortBy,
      sortDir: sortDir === 'asc' || sortDir === 'desc' ? sortDir : undefined,
      filtersJson: filters,
    });
  }

  @Get(':id/events')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  events(@Req() req: any, @Param('id') id: string) {
    return this.formsService.listEvents(req.user.organizationId, id);
  }
}
