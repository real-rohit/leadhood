import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Headers,
  Param,
  Query,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator';
import { Permission } from '../../core/auth/rbac/permissions';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { ProductsService, productActor } from './products.service';
import { CataloguePdfService } from './catalogue-pdf.service';
import { CreateProductDto, UpdateProductDto } from './dto/product.dto';
import { ProductQueryDto } from './dto/query.dto';
import { CataloguePdfDto } from './dto/catalogue-pdf.dto';
import { IgnoreMissingDemandDto, UpdateVarietyProfileDto } from './dto/variety-profile.dto';
import { CatalogSyncService } from './catalog-sync.service.js';
import { ProductEmbeddingService } from './product-embedding.service.js';
import { CategoriesService } from './categories.service';
import { EasyStoneLotService, type EasyStoneLotAction } from './easystone-lot.service.js';
import { ProductDiscoveryLabelsService } from './discovery/product-discovery-labels.service.js';

// Base access requires read_products (agents included). Mutating endpoints are
// individually raised to manage_products so agents get a read-only view.
@Controller('products')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.READ_PRODUCTS)
export class ProductsController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly cataloguePdfService: CataloguePdfService,
    private readonly catalogSyncService: CatalogSyncService,
    private readonly embeddingService: ProductEmbeddingService,
    private readonly categoriesService: CategoriesService,
    private readonly easyStoneLots: EasyStoneLotService,
    private readonly discoveryLabels: ProductDiscoveryLabelsService,
  ) {}

  @Post()
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Body() dto: CreateProductDto,
  ) {
    return this.productsService.create(orgId, dto, productActor(userId, client));
  }

  /** Counts for the "what is missing" filters (product management). */
  @Get('needs-counts')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async needsCounts(@CurrentUser('organizationId') orgId: string) {
    return this.productsService.getNeedsCounts(orgId);
  }

  @Post('catalog-sync')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async triggerCatalogSync(
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.catalogSyncService.enqueueOrgSync(orgId, true);
  }

  @Post('catalog-embed-backfill')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async backfillEmbeddings(
    @CurrentUser('organizationId') orgId: string,
    @Body() body?: { force?: boolean },
  ) {
    const enqueued = await this.embeddingService.backfillPendingForOrg(orgId, {
      force: body?.force,
    });
    return {
      enqueued,
      multimodalEmbeddingEnabled:
        await this.embeddingService.isMultimodalEmbeddingEnabled(orgId),
    };
  }

  /** product-discovery #5/#6: write missing stone descriptions + rebuild text vectors (no photo re-embed). */
  @Post('catalog-profile-backfill')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async backfillProfiles(@CurrentUser('organizationId') orgId: string) {
    // Category definitions first (a few AI calls), so the products' text vectors include them.
    const categoriesDescribed = await this.categoriesService.describeMissing(orgId);
    return {
      ...(await this.embeddingService.backfillProfilesForOrg(orgId)),
      categoriesDescribed,
    };
  }

  /** product-discovery #8: names customers asked for that the catalog does not have. */
  @Get('missing-demand')
  async missingDemand(
    @CurrentUser('organizationId') orgId: string,
    @Query('days') days?: string,
  ) {
    return this.productsService.getMissingDemandReport(orgId, Number(days) || 30);
  }

  @Post('missing-demand/ignore')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async ignoreMissingDemand(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: IgnoreMissingDemandDto,
  ) {
    return this.productsService.setMissingDemandIgnored(orgId, dto.nameKey, dto.ignored !== false);
  }

  @Get('catalog-sync/status')
  async catalogSyncStatus(
    @CurrentUser('organizationId') orgId: string,
  ) {
    return this.productsService.getCatalogSyncStatus(orgId);
  }

  @Get()
  async findAll(
    @CurrentUser('organizationId') orgId: string,
    @Query() query: ProductQueryDto,
  ) {
    return this.productsService.findAll(orgId, query);
  }

  @Post('ai-extract')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async aiExtract(
    @CurrentUser('organizationId') orgId: string,
    @Body('text') text: string,
  ) {
    return this.productsService.aiExtract(orgId, text);
  }

  /** AI Orchestration → Product Discovery: run a search as the AI would and show why. */
  @Post('discovery/test')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async testDiscovery(
    @CurrentUser('organizationId') orgId: string,
    @Body() body: { query?: string; category?: string; color?: string; maxPrice?: number; minPrice?: number; cheapest?: boolean; imageUrl?: string },
  ) {
    return this.productsService.testDiscoverySearch(orgId, body || {});
  }

  @Post('discovery/index-photos')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async indexPhotos(@CurrentUser('organizationId') orgId: string) {
    return this.productsService.indexAllProductPhotos(orgId);
  }

  @Get('discovery/options')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async discoveryOptions(@CurrentUser('organizationId') orgId: string) {
    return this.productsService.discoveryOptions(orgId);
  }

  @Get('discovery/recent')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async recentDiscovery(@CurrentUser('organizationId') orgId: string) {
    return this.productsService.recentDiscoverySearches(orgId);
  }

  // Product Discovery → Check AI matches (owner / admin / manager: READ_ANALYTICS), tuning and
  // versions (owner / admin: MANAGE_SETTINGS). Same service methods as the MCP tools.

  @Get('discovery/checks')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async discoveryChecks(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('kind') kind?: 'photo' | 'text' | 'all',
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
  ) {
    return this.discoveryLabels.queue(orgId, { userId, role }, { kind, offset: Number(offset) || 0, limit: Number(limit) || 10 });
  }

  @Post('discovery/checks/:logId/label')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async labelDiscovery(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('logId') logId: string,
    @Body() body: { verdict: string; correctProductId?: string | null },
  ) {
    return this.discoveryLabels.label(orgId, { userId, role }, { logId, ...(body || { verdict: '' }) });
  }

  @Post('discovery/labels/:id/undo')
  @RequirePermissions(Permission.READ_INBOX)
  async undoDiscoveryLabel(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.discoveryLabels.undo(orgId, { userId, role }, id);
  }

  /** Checks, newest first: reviewers see everyone's (unreviewed=true, by=<userId>), an agent their own. */
  @Get('discovery/labels')
  @RequirePermissions(Permission.READ_INBOX)
  async discoveryLabelsList(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('unreviewed') unreviewed?: string,
    @Query('by') by?: string,
    @Query('limit') limit?: string,
  ) {
    return this.discoveryLabels.listLabels(orgId, { userId, role }, Number(limit) || 30, {
      unreviewed: unreviewed === 'true',
      by: by || undefined,
    });
  }

  @Get('discovery/labels/review-count')
  @RequirePermissions(Permission.READ_INBOX)
  async discoveryReviewCount(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return { count: await this.discoveryLabels.unreviewedCount(orgId, { userId, role }) };
  }

  /** A reviewer changes a check (the old one and its learned photo are taken back). */
  @Post('discovery/labels/:id/change')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async changeDiscoveryLabel(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() body: { verdict: string; correctProductId?: string | null },
  ) {
    return this.discoveryLabels.changeLabel(orgId, { userId, role }, id, body || { verdict: '' });
  }

  @Post('discovery/labels/approve')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async approveDiscoveryLabels(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { ids?: string[] },
  ) {
    return this.discoveryLabels.approveLabels(orgId, { userId, role }, Array.isArray(body?.ids) ? body.ids : []);
  }

  /** Photo Gallery: the AI's answer and the check of each photo (ids = message ids, comma separated). */
  @Get('discovery/photo-checks')
  @RequirePermissions(Permission.READ_INBOX)
  async discoveryPhotoChecks(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('ids') ids?: string,
  ) {
    return this.discoveryLabels.photoChecks(orgId, { userId, role }, (ids || '').split(',').map((x) => x.trim()));
  }

  /** Photo Gallery: check one customer photo (agents: photos from their own chats). */
  @Post('discovery/photo-checks/:messageId/label')
  @RequirePermissions(Permission.READ_INBOX)
  async labelDiscoveryPhoto(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('messageId') messageId: string,
    @Body() body: { verdict: string; correctProductId?: string | null },
  ) {
    return this.discoveryLabels.labelPhoto(orgId, { userId, role }, { messageId, ...(body || { verdict: '' }) });
  }

  @Get('discovery/accuracy')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async discoveryAccuracy(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('days') days?: string,
  ) {
    return this.discoveryLabels.accuracy(orgId, { userId, role }, Math.min(365, Math.max(1, Number(days) || 30)));
  }

  @Post('discovery/retest')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async discoveryRetest(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { patch?: Record<string, unknown>; aiCheck?: boolean },
  ) {
    return this.discoveryLabels.replay(orgId, { userId, role }, { patch: body?.patch, aiCheck: body?.aiCheck === true });
  }

  @Post('discovery/suggest-settings')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async discoverySuggest(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.discoveryLabels.suggestSettings(orgId, { userId, role });
  }

  @Post('discovery/settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async saveDiscoverySettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { patch?: Record<string, unknown>; confirmWorse?: boolean; source?: 'web' | 'suggest' },
  ) {
    return this.discoveryLabels.saveSettings(orgId, { userId, role }, body?.patch || {}, {
      source: body?.source === 'suggest' ? 'suggest' : 'web',
      confirmWorse: body?.confirmWorse === true,
    });
  }

  @Get('discovery/versions')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async discoveryVersions(@CurrentUser('organizationId') orgId: string) {
    return this.discoveryLabels.listVersions(orgId);
  }

  @Post('discovery/versions/:id/undo')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async undoDiscoveryVersion(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.discoveryLabels.undoVersion(orgId, { userId, role }, id);
  }

  @Get('discovery/health')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async discoveryCatalogHealth(@CurrentUser('organizationId') orgId: string) {
    return this.discoveryLabels.catalogHealth(orgId);
  }

  @Post('discovery/health/fix')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async fixDiscoveryHealth(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { action: string; keep?: string; from?: string[]; productId?: string; category?: string; confirm?: boolean },
  ) {
    return this.discoveryLabels.fixCatalogHealth(orgId, { userId, role }, body || { action: '' });
  }

  @Post('discovery/synonym-suggestions')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async discoverySynonymSuggestions(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.discoveryLabels.suggestSynonyms(orgId, { userId, role });
  }

  @Get('discovery/trend')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async discoveryTrend(@CurrentUser('organizationId') orgId: string) {
    return this.discoveryLabels.weeklyTrend(orgId);
  }

  @Post('discovery/measure-photos')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async discoveryMeasurePhotos(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { sample?: number },
  ) {
    return this.discoveryLabels.measurePhotoSearch(orgId, { userId, role }, { sample: body?.sample });
  }

  @Get('ai-lookup')
  async aiLookup(
    @CurrentUser('organizationId') orgId: string,
    @Query('query') query: string,
  ) {
    return this.productsService.aiLookup(orgId, '', query || '');
  }

  @Post('ai-suggest')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async aiSuggest(
    @CurrentUser('organizationId') orgId: string,
    @Body('transcript') transcript: string,
  ) {
    return this.productsService.aiSuggest(orgId, transcript || '');
  }

  @Post('catalogue-pdf')
  async cataloguePdf(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CataloguePdfDto,
    @Res() res: FastifyReply,
  ) {
    const pdfBuffer = await this.cataloguePdfService.generateCataloguePdf(
      orgId,
      dto.productIds,
      dto.includeBranding !== false,
    );
    res.header('Content-Type', 'application/pdf');
    res.header(
      'Content-Disposition',
      `attachment; filename="catalogue-${Date.now()}.pdf"`,
    );
    res.header('Content-Length', pdfBuffer.length.toString());
    return res.send(pdfBuffer);
  }

  /** What this product is missing (no video, no photo of a type, details…). */
  @Get(':id/needs')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async needs(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.productsService.getProductNeeds(orgId, id);
  }

  /** Who changed what on this product. */
  @Get(':id/history')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async history(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.productsService.getHistory(orgId, id);
  }

  /** Bring a deleted product back. */
  @Post(':id/restore')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.OK)
  async restore(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Param('id') id: string,
  ) {
    return this.productsService.restore(orgId, id, productActor(userId, client));
  }

  @Get(':id')
  async findOne(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.productsService.findOne(orgId, id);
  }

  /** product-discovery #6: the stone variety's AI description + tags (shared by all its lots). */
  @Get(':id/variety-profile')
  async getVarietyProfile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.embeddingService.getProfileForProduct(orgId, id);
  }

  @Put(':id/variety-profile')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async updateVarietyProfile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateVarietyProfileDto,
  ) {
    return this.embeddingService.updateProfileForProduct(orgId, id, dto);
  }

  @Post(':id/variety-profile/regenerate')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async regenerateVarietyProfile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.embeddingService.regenerateProfileForProduct(orgId, id);
  }

  @Put(':id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.update(orgId, id, dto, productActor(userId, client));
  }

  /** Change a synced EasyStone lot: update fields, sold / hold / hide / available, or delete. */
  @Post(':id/easystone')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async changeEasyStoneLot(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() body: { action: EasyStoneLotAction; changes?: Record<string, unknown> },
  ) {
    return this.easyStoneLots.change(orgId, id, body?.action, body?.changes);
  }

  @Delete(':id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Headers('x-client') client: string | undefined,
    @Param('id') id: string,
  ) {
    return this.productsService.remove(orgId, id, productActor(userId, client));
  }
}

