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
import { CategoriesService } from './categories.service';
import { CreateCategoryDto, MergeCategoryDto, UpdateCategoryDto } from './dto/category.dto';

// Reads require read_products so agents can render category labels/filters on
// the (read-only) products page. Managing categories requires manage_products.
@Controller('categories')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.READ_PRODUCTS)
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Post()
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.categoriesService.create(orgId, dto);
  }

  @Get()
  async findAll(@CurrentUser('organizationId') orgId: string) {
    return this.categoriesService.findAll(orgId);
  }

  /** product-discovery #7: likely duplicate categories (e.g. "Indian" / "indian marble"). */
  @Get('merge-suggestions')
  async mergeSuggestions(@CurrentUser('organizationId') orgId: string) {
    return this.categoriesService.mergeSuggestions(orgId);
  }

  /** Merge this category into `targetId`: products move, this name becomes an alias of the target. */
  @Post(':id/merge')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async merge(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: MergeCategoryDto,
  ) {
    return this.categoriesService.merge(orgId, id, dto.targetId);
  }

  /** AI writes the category's definition (owner can edit it after). */
  @Post(':id/describe')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async describe(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.categoriesService.describeWithAi(orgId, id);
  }

  @Get(':id')
  async findOne(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.categoriesService.findOne(orgId, id);
  }

  @Put(':id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(orgId, id, dto);
  }

  @Delete(':id')
  @RequirePermissions(Permission.MANAGE_PRODUCTS)
  async remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.categoriesService.remove(orgId, id);
  }
}
