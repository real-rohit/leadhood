import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator';
import { Permission } from '../../core/auth/rbac/permissions';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator';
import { CatalogsService } from './catalogs.service';
import {
  CreateCatalogDto,
  UpdateCatalogDto,
  AddCatalogProductDto,
  AddFromCategoryDto,
} from './dto/catalog.dto';

// Catalog writes are manager+ (MANAGE_PRODUCTS). Agents can still list catalogs
// (GET) so they can share public links from Inbox and mobile.
@Controller('catalogs')
export class CatalogsController {
  constructor(private readonly catalogsService: CatalogsService) {}

  @Post()
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateCatalogDto,
  ) {
    return this.catalogsService.create(orgId, dto);
  }

  // Reads stay on JwtAuthGuard only: catalog browsing is used by the mobile
  // agent app (to share catalog links with customers) which is org-scoped via
  // the JWT and does not send the x-organization-id header. Catalog management
  // (writes below) remains manager+ only.
  @Get()
  @UseGuards(JwtAuthGuard)
  async findAll(@CurrentUser('organizationId') orgId: string) {
    return this.catalogsService.findAll(orgId);
  }

  /**
   * Public endpoint to view shared catalog by slug (unauthenticated)
   */
  @Get('share/:slug')
  async findPublicBySlug(@Param('slug') slug: string) {
    return this.catalogsService.findPublicBySlug(slug);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async findOne(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.catalogsService.findOne(orgId, id);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCatalogDto,
  ) {
    return this.catalogsService.update(orgId, id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.catalogsService.remove(orgId, id);
  }

  @Post(':id/products/from-category')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async addFromCategory(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') catalogId: string,
    @Body() dto: AddFromCategoryDto,
  ) {
    return this.catalogsService.addProductsFromCategory(
      orgId,
      catalogId,
      dto.categoryId,
    );
  }

  @Post(':id/products')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async addProducts(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') catalogId: string,
    @Body() productsList: AddCatalogProductDto[],
  ) {
    return this.catalogsService.addProducts(orgId, catalogId, productsList);
  }

  @Delete(':id/products/:productId')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async removeProduct(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') catalogId: string,
    @Param('productId') productId: string,
  ) {
    return this.catalogsService.removeProduct(orgId, catalogId, productId);
  }
}
