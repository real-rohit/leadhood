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
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SitesService } from './sites.service.js';
import { SiteGeneratorService } from './site-generator.service.js';
import { normalizeBlocks } from './site-blocks.util.js';
import { SiteArtService, type ArtProposal } from './site-art.service.js';
import {
  CreatePageDto,
  GenerateSiteDto,
  UpdatePageDto,
  UpdateSiteDto,
} from './dto/site.dto.js';

/** The org's website. Anyone with manage_marketing edits drafts; owner/admin publish. */
@Controller('sites/me')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SitesController {
  constructor(
    private readonly sites: SitesService,
    private readonly generator: SiteGeneratorService,
    private readonly art: SiteArtService,
  ) {}

  @Get()
  async get(@CurrentUser('organizationId') orgId: string) {
    return { site: await this.sites.getMine(orgId) };
  }

  @Post('generate')
  async generate(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: GenerateSiteDto,
  ) {
    const result = await this.generator.generate(orgId, dto);
    return { ...result, site: await this.sites.getMine(orgId) };
  }

  @Patch()
  update(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: UpdateSiteDto,
  ) {
    return this.sites.updateSite(orgId, dto);
  }

  @Get('subdomain-check')
  subdomainCheck(
    @CurrentUser('organizationId') orgId: string,
    @Query('value') value: string,
  ) {
    return this.sites.isSubdomainAvailable(
      (value || '').trim().toLowerCase(),
      orgId,
    );
  }

  @Post('pages')
  createPage(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreatePageDto,
  ) {
    return this.sites.createPage(orgId, dto);
  }

  @Patch('pages/:id')
  updatePage(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePageDto,
  ) {
    return this.sites.updatePage(orgId, id, dto);
  }

  @Delete('pages/:id')
  deletePage(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.sites.deletePage(orgId, id);
  }

  @Post('publish')
  publish(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.sites.publish(orgId, { userId, role });
  }

  @Post('unpublish')
  unpublish(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.sites.unpublish(orgId, { userId, role });
  }

  /** Suggested style and logo colours (G3.2); works before the site exists. */
  @Get('brand-suggestion')
  brandSuggestion(
    @CurrentUser('organizationId') orgId: string,
    @Query('logoUrl') logoUrl?: string,
  ) {
    return this.generator.brandSuggestion(orgId, logoUrl);
  }

  /** Ready sections for the business's industry (G3.3), to add to a page. Nothing is saved. */
  @Get('industry-pack')
  async industryPack(@CurrentUser('organizationId') orgId: string) {
    const pack = await this.generator.industryPack(orgId);
    return {
      pack: pack.pack,
      blocks: normalizeBlocks([...pack.home, ...pack.products]),
    };
  }

  /** The page as the visual editor shows it (G3.4): given sections resolved, nothing saved. */
  @Post('pages/:id/render')
  renderPage(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { blocks?: unknown },
  ) {
    return this.sites.editorPage(orgId, id, body?.blocks);
  }

  /** AI art direction (G3.5): a proposed style, section order, layouts and banner photos. Nothing is saved. */
  @Post('art-direction')
  proposeArt(@CurrentUser('organizationId') orgId: string) {
    return this.art.propose(orgId);
  }

  /** Apply a proposal (re-checked here): the style at once, sections as drafts. */
  @Post('art-direction/apply')
  applyArt(
    @CurrentUser('organizationId') orgId: string,
    @Body() body: Partial<ArtProposal>,
  ) {
    return this.art.apply(orgId, body ?? {});
  }

  @Get('preview-token')
  previewToken(@CurrentUser('organizationId') orgId: string) {
    return this.sites.previewToken(orgId);
  }

  @Get('stats')
  stats(
    @CurrentUser('organizationId') orgId: string,
    @Query('days') days?: string,
  ) {
    return this.sites.stats(orgId, Number(days) || 30);
  }

  @Get('products')
  products(
    @CurrentUser('organizationId') orgId: string,
    @Query('q') q?: string,
    @Query('ids') ids?: string,
  ) {
    return this.sites.searchProducts(orgId, q || '', ids);
  }

  @Get('categories')
  categories(@CurrentUser('organizationId') orgId: string) {
    return this.sites.categories(orgId);
  }
}
