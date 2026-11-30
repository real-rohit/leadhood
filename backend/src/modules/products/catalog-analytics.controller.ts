import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator';
import { Permission } from '../../core/auth/rbac/permissions';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { CatalogAnalyticsService } from './catalog-analytics.service';

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop), for rate limits only. */
function clientIp(req: FastifyRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || 'unknown';
}

type Q = {
  days?: string;
  from?: string;
  to?: string;
  catalogId?: string;
  senderId?: string;
  trackedOnly?: string;
  sort?: string;
};

/**
 * Catalogue analytics. No class prefix: it adds paths under /catalogs, /leads and /products.
 * Registered before CatalogsController so "analytics" is never read as a catalogue id.
 * Reading numbers needs manager+ (MANAGE_PRODUCTS); making a tracked link needs only access to the chat.
 */
@Controller()
export class CatalogAnalyticsController {
  constructor(private readonly service: CatalogAnalyticsService) {}

  /** Public beacon of one visit. */
  @Post('catalogs/share/:slug/track')
  @HttpCode(200)
  track(@Param('slug') slug: string, @Req() req: FastifyRequest, @Body() body: unknown) {
    const ua = req.headers['user-agent'];
    return this.service.track(slug, clientIp(req), body, typeof ua === 'string' ? ua : undefined);
  }

  @Post('catalogs/:id/share-links')
  @UseGuards(JwtAuthGuard)
  @HttpCode(201)
  createShareLink(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() body: { conversationId?: string; leadId?: string; source?: string },
  ) {
    return this.service.createShareLink(orgId, { userId, role }, id, body ?? {});
  }

  @Get('catalogs/analytics/overview')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  overview(@CurrentUser('organizationId') orgId: string, @Query() q: Q) {
    return this.service.overview(orgId, q);
  }

  @Get('catalogs/analytics/products')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  productInterest(@CurrentUser('organizationId') orgId: string, @Query() q: Q) {
    return this.service.productInterest(orgId, q);
  }

  @Get('catalogs/analytics/export.csv')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async exportCsv(
    @CurrentUser('organizationId') orgId: string,
    @Query() q: Q,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const csv = await this.service.exportCsv(orgId, q);
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="catalogue-products.csv"');
    return csv;
  }

  @Get('catalogs/:id/analytics')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  catalogAnalytics(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Query() q: Q,
  ) {
    return this.service.catalogAnalytics(orgId, id, q);
  }

  @Get('products/:id/catalog-interest')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  productCatalogInterest(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Query() q: Q,
  ) {
    return this.service.productCatalogInterest(orgId, id, q);
  }

  /** A lead's catalogue visits: any member who can see that lead. */
  @Get('leads/:id/catalog-views')
  @UseGuards(JwtAuthGuard)
  async leadViews(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    await this.service.assertLeadAccess(orgId, id, { userId, role });
    return this.service.leadCatalogViews(orgId, id);
  }
}
