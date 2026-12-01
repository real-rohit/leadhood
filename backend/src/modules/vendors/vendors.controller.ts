import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { VENDORS_PAGE_GUARDS } from './vendor-access.util.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { VendorsService, assertVendorManager } from './vendors.service.js';
import { VendorCaptureService } from './vendor-capture.service.js';
import { VendorVerdictService } from './vendor-verdict.service.js';
import { VendorProfilerService } from './vendor-profiler.service.js';
import { VendorCatalogPublishService } from './vendor-catalog-publish.service.js';
import { VendorProductsService } from './vendor-products.service.js';
import {
  CaptureVendorsDto,
  CatalogPublishDto,
  CreateVendorOfferingDto,
  MergeVendorsDto,
  RemoveVendorDto,
  ReprofileVendorDto,
  UpdateVendorDto,
  UpdateVendorOfferingDto,
  UpdateVendorSuiteSettingsDto,
  VendorBulkActionDto,
  VendorExportQueryDto,
  VendorProductsQueryDto,
  VendorQueryDto,
  VendorReviewQueueDto,
  VendorVerdictDecisionDto,
} from './dto/vendor.dto.js';

/**
 * Vendors / suppliers — MANAGE_LEADS plus the Vendors page (VendorsPageGuard, server-side).
 * MCP: list_vendors & co. Static routes (stats, categories, export, bulk…) must stay above GET :id.
 * Contract: docs/vendors/contracts.md §3.1.
 */
@Controller('vendors')
@UseGuards(...VENDORS_PAGE_GUARDS)
@RequirePermissions(Permission.MANAGE_LEADS)
export class VendorsController {
  constructor(
    private readonly vendors: VendorsService,
    private readonly capture: VendorCaptureService,
    private readonly verdicts: VendorVerdictService,
    private readonly profiler: VendorProfilerService,
    private readonly catalogPublish: VendorCatalogPublishService,
    private readonly vendorProducts: VendorProductsService,
  ) {}

  /** Cursor list (or legacy ?page). Filters, tabs and sorts: VendorQueryDto. */
  @Get()
  list(@CurrentUser('organizationId') orgId: string, @Query() query: VendorQueryDto) {
    return this.vendors.list(orgId, query);
  }

  /** Whole-org numbers for the header (filters do not change them). MCP: get_vendor_stats */
  /** Every vendor's products in one list (search, show filter, paging). MCP: list_vendor_products */
  @Get('products')
  listProducts(@CurrentUser('organizationId') orgId: string, @Query() query: VendorProductsQueryDto) {
    return this.vendorProducts.list(orgId, query);
  }

  @Get('stats')
  stats(@CurrentUser('organizationId') orgId: string) {
    return this.vendors.stats(orgId);
  }

  /** Category chips with vendor counts. MCP: list_vendor_categories */
  @Get('categories')
  categories(@CurrentUser('organizationId') orgId: string) {
    return this.vendors.categories(orgId);
  }

  /** City and product options for the Vendors page filter dropdowns. */
  @Get('filters')
  filters(@CurrentUser('organizationId') orgId: string) {
    return this.vendors.filterOptions(orgId);
  }

  /** Profiles sharing a phone or a chat. MCP: list_vendor_duplicates */
  @Get('duplicates')
  duplicates(@CurrentUser('organizationId') orgId: string) {
    return this.vendors.duplicates(orgId);
  }

  /** CSV of the filtered list (or ?ids=a,b). MCP: export_vendors */
  @Get('export')
  async exportCsv(
    @CurrentUser('organizationId') orgId: string,
    @Query() query: VendorExportQueryDto,
    @Res() res: FastifyReply,
  ) {
    const csv = await this.vendors.exportCsv(orgId, query);
    const day = new Date().toISOString().slice(0, 10);
    res.header('Content-Type', 'text/csv; charset=utf-8');
    res.header('Content-Disposition', `attachment; filename="vendors-${day}.csv"`);
    res.header('Cache-Control', 'private, no-store');
    return res.send(csv);
  }

  /** Vendor suite switches + today's use. MCP: get_vendor_settings */
  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.vendors.getSuiteSettings(orgId);
  }

  /** Owner / admin. MCP: update_vendor_settings */
  @Patch('settings')
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateVendorSuiteSettingsDto,
  ) {
    return this.vendors.updateSuiteSettings(orgId, { userId, role }, dto);
  }

  /** What each product would sell for with the margin (writes nothing). Managers. MCP: preview_vendor_catalog */
  @Post('catalog/preview')
  previewCatalog(@CurrentUser('role') role: string, @CurrentUser('organizationId') orgId: string, @Body() dto: CatalogPublishDto) {
    assertVendorManager({ userId: null, role });
    return this.catalogPublish.preview(orgId, dto);
  }

  /** Add vendor products to our catalog with the margin, so the AI can pitch them. Managers. MCP: publish_vendor_products_to_catalog */
  @Post('catalog/publish')
  publishCatalog(
    @CurrentUser('role') role: string,
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CatalogPublishDto,
  ) {
    assertVendorManager({ userId, role });
    return this.catalogPublish.publish(orgId, userId, dto);
  }

  /** verify | unverify | not_vendor | keep | recheck | reprofile. MCP: bulk_vendor_action */
  @Post('bulk')
  bulk(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: VendorBulkActionDto,
  ) {
    return this.vendors.bulk(orgId, { userId, role }, dto);
  }

  /** Vendors who offer a product a customer asked for: ?name=<product as the customer said it> */
  @Get('suppliers')
  suppliers(
    @CurrentUser('organizationId') orgId: string,
    @Query('name') name: string,
    @Query('includeDrafts') includeDrafts?: string,
  ) {
    return this.vendors.findSuppliersForProduct(orgId, name || '', {
      includeDrafts: includeDrafts !== 'false',
    });
  }

  /** Supplier counts for several asked-for names at once: ?names=a,b,c */
  @Get('match')
  match(@CurrentUser('organizationId') orgId: string, @Query('names') names: string) {
    const list = String(names || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return this.vendors.matchDemand(orgId, list);
  }

  /** Re-link offerings to the catalog and re-embed them (after the backfill or a catalog change). */
  @Post('reindex')
  reindex(@CurrentUser('organizationId') orgId: string, @Query('force') force?: string) {
    return this.vendors.reindexOfferings(orgId, { force: force === 'true' });
  }

  /**
   * Suppliers read from a B2B directory (Leadhood Capture extension): new vendor leads + draft
   * offerings, deduped by phone. Never messages anyone. MCP: import_vendors
   */
  @Post('capture')
  captureVendors(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CaptureVendorsDto,
  ) {
    return this.capture.capture(orgId, { userId, role }, dto);
  }

  /** Vendors still needing review (empty / drafts / unverified) with chat evidence. MCP: get_vendor_review_queue */
  @Get('review-queue')
  reviewQueue(@CurrentUser('organizationId') orgId: string, @Query() query: VendorReviewQueueDto) {
    return this.vendors.reviewQueue(orgId, query);
  }

  @Get('by-lead/:leadId')
  byLead(@CurrentUser('organizationId') orgId: string, @Param('leadId') leadId: string) {
    return this.vendors.getForLead(orgId, leadId);
  }

  /** VendorDetail (evidence, calls, tasks, photos, catalogues, duplicates always included). */
  @Get(':id')
  get(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Query('includeChat') includeChat?: string) {
    return this.vendors.get(orgId, id, { includeChat: includeChat === 'true' });
  }

  /** Hard delete (kept for MCP delete_vendor). The Vendors page uses POST :id/verdict. */
  @Delete(':id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RemoveVendorDto,
  ) {
    return this.vendors.removeVendor(orgId, id, query, userId);
  }

  /** Profile fields, aiSummary, status (active / needs_check), catalogueStatus. */
  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVendorDto,
  ) {
    return this.vendors.updateProfile(orgId, id, dto, userId, role);
  }

  /**
   * Run the vendor check now (rules, then AI; spend cap applies). A person's verdict is kept and
   * returned as is (people decided). MCP: check_vendor
   */
  @Post(':id/check')
  check(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.verdicts.checkVendor(orgId, id, { force: false });
  }

  /** A person's decision: not_vendor | keep (owner / admin / manager). MCP: decide_vendor_verdict */
  @Post(':id/verdict')
  async verdict(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorVerdictDecisionDto,
  ) {
    assertVendorManager({ userId, role });
    await this.verdicts.decide(orgId, [id], dto.decision, userId, {
      leadCustomerTypeId: dto.leadCustomerTypeId,
      clearLeadCustomerType: dto.clearLeadCustomerType,
      note: dto.note,
    });
    return this.vendors.get(orgId, id);
  }

  /** Merge sourceIds INTO :id (owner / admin / manager). MCP: merge_vendors */
  @Post(':id/merge')
  merge(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MergeVendorsDto,
  ) {
    return this.vendors.merge(orgId, id, dto.sourceIds, { userId, role });
  }

  /** Queue the profiler now (and the vendor check with withVerdict). MCP: reprofile_vendor */
  @Post(':id/reprofile')
  reprofile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReprofileVendorDto,
  ) {
    return this.profiler.requestProfile(orgId, id, 'manual', { withVerdict: dto?.withVerdict === true, force: true });
  }

  @Post(':id/offerings')
  addOffering(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVendorOfferingDto,
  ) {
    return this.vendors.addOffering(orgId, id, dto, userId);
  }

  @Patch('offerings/:offeringId')
  updateOffering(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('offeringId', ParseUUIDPipe) offeringId: string,
    @Body() dto: UpdateVendorOfferingDto,
  ) {
    return this.vendors.updateOffering(orgId, offeringId, dto, userId);
  }

  @Delete('offerings/:offeringId')
  deleteOffering(@CurrentUser('organizationId') orgId: string, @Param('offeringId', ParseUUIDPipe) offeringId: string) {
    return this.vendors.deleteOffering(orgId, offeringId);
  }
}
