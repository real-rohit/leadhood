import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import {
  catalogs,
  catalogProducts,
  products,
  productCategories,
  organizations,
  businessProfiles,
} from '../../core/database/schema';
import { eq, and, isNull, inArray, sql } from 'drizzle-orm';
import {
  CreateCatalogDto,
  UpdateCatalogDto,
  AddCatalogProductDto,
} from './dto/catalog.dto';

@Injectable()
export class CatalogsService {
  constructor(private readonly databaseService: DatabaseService) {}

  private generateSlug(name: string): string {
    return (
      name
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'catalog'
    );
  }

  private async resolveBranding(organizationId: string) {
    const [org] = await this.databaseService.db
      .select({
        settings: organizations.settings,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const [profile] = await this.databaseService.db
      .select({ companyName: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);

    const settingsProfile = (org?.settings as any)?.businessProfile || {};
    const companyName = profile?.companyName || 'Company';
    const logoUrl: string | null =
      settingsProfile.logoUrl || settingsProfile.logo || null;

    return { companyName, logoUrl };
  }

  private async productIdsForCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<string[]> {
    const rows = await this.databaseService.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.categoryId, categoryId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    return rows.map((r) => r.id);
  }

  private async linkProductIds(
    organizationId: string,
    catalogId: string,
    productIds: string[],
  ): Promise<number> {
    const uniqueIds = [...new Set(productIds.filter(Boolean))];
    if (uniqueIds.length === 0) return 0;

    const validProducts = await this.databaseService.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, uniqueIds),
          isNull(products.deletedAt),
        ),
      );

    if (validProducts.length !== uniqueIds.length) {
      throw new BadRequestException(
        'Some specified products are invalid or belong to another organization',
      );
    }

    const existing = await this.databaseService.db
      .select({
        productId: catalogProducts.productId,
        position: catalogProducts.position,
      })
      .from(catalogProducts)
      .where(eq(catalogProducts.catalogId, catalogId));

    const existingIds = new Set(existing.map((e) => e.productId));
    const maxPos = existing.reduce((m, e) => Math.max(m, e.position || 0), 0);
    const newIds = uniqueIds.filter((id) => !existingIds.has(id));
    if (newIds.length === 0) return 0;

    await this.databaseService.db.insert(catalogProducts).values(
      newIds.map((productId, i) => ({
        catalogId,
        productId,
        position: maxPos + i + 1,
        isFeatured: false,
      })),
    );

    return newIds.length;
  }

  async create(organizationId: string, dto: CreateCatalogDto) {
    const baseSlug = this.generateSlug(dto.name);
    const slug = `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;

    const [catalog] = await this.databaseService.db
      .insert(catalogs)
      .values({
        organizationId,
        name: dto.name,
        slug,
        description: dto.description || '',
        isPublic: dto.isPublic !== undefined ? dto.isPublic : true,
        settings: dto.settings || {},
      })
      .returning();

    const seedIds = [...(dto.productIds || [])];
    if (dto.categoryId) {
      const fromCategory = await this.productIdsForCategory(
        organizationId,
        dto.categoryId,
      );
      seedIds.push(...fromCategory);
    }
    if (seedIds.length > 0) {
      await this.linkProductIds(organizationId, catalog.id, seedIds);
    }

    return this.findOne(organizationId, catalog.id);
  }

  async findAll(organizationId: string) {
    const items = await this.databaseService.db
      .select({
        id: catalogs.id,
        name: catalogs.name,
        slug: catalogs.slug,
        description: catalogs.description,
        isPublic: catalogs.isPublic,
        isActive: catalogs.isActive,
        settings: catalogs.settings,
        createdAt: catalogs.createdAt,
        productCount: sql<number>`count(${catalogProducts.productId})::int`,
      })
      .from(catalogs)
      .leftJoin(catalogProducts, eq(catalogs.id, catalogProducts.catalogId))
      .where(
        and(
          eq(catalogs.organizationId, organizationId),
          isNull(catalogs.deletedAt),
        ),
      )
      .groupBy(catalogs.id)
      .orderBy(catalogs.name);

    return items;
  }

  async findOne(organizationId: string, id: string) {
    const [catalog] = await this.databaseService.db
      .select()
      .from(catalogs)
      .where(
        and(
          eq(catalogs.organizationId, organizationId),
          eq(catalogs.id, id),
          isNull(catalogs.deletedAt),
        ),
      )
      .limit(1);

    if (!catalog) {
      throw new NotFoundException(`Catalog with ID ${id} not found`);
    }

    const linkedProducts = await this.listCatalogProducts(id, false);
    const branding = await this.resolveBranding(organizationId);

    return {
      ...catalog,
      companyName: branding.companyName,
      logoUrl: branding.logoUrl,
      organizationName: branding.companyName,
      products: linkedProducts,
    };
  }

  /**
   * Public endpoint to fetch catalog details by slug.
   * Scopes public sharing e.g. for WhatsApp links.
   */
  async findPublicBySlug(slug: string) {
    const [catalog] = await this.databaseService.db
      .select({
        id: catalogs.id,
        organizationId: catalogs.organizationId,
        name: catalogs.name,
        slug: catalogs.slug,
        description: catalogs.description,
        isPublic: catalogs.isPublic,
        isActive: catalogs.isActive,
        settings: catalogs.settings,
        createdAt: catalogs.createdAt,
      })
      .from(catalogs)
      .where(
        and(
          eq(catalogs.slug, slug),
          eq(catalogs.isActive, true),
          eq(catalogs.isPublic, true),
          isNull(catalogs.deletedAt),
        ),
      )
      .limit(1);

    if (!catalog) {
      throw new NotFoundException('Public catalog not found or unavailable');
    }

    const linkedProducts = await this.listCatalogProducts(catalog.id, true);
    const branding = await this.resolveBranding(catalog.organizationId);
    const { organizationId: _orgId, ...publicCatalog } = catalog;

    return {
      ...publicCatalog,
      companyName: branding.companyName,
      logoUrl: branding.logoUrl,
      organizationName: branding.companyName,
      products: linkedProducts,
    };
  }

  private async listCatalogProducts(catalogId: string, activeOnly: boolean) {
    const rows = await this.databaseService.db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        description: products.description,
        type: products.type,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        images: products.images,
        videos: products.videos,
        metadata: products.metadata,
        isActive: products.isActive,
        position: catalogProducts.position,
        isFeatured: catalogProducts.isFeatured,
        categoryId: products.categoryId,
        categoryName: productCategories.name,
      })
      .from(catalogProducts)
      .innerJoin(products, eq(catalogProducts.productId, products.id))
      .leftJoin(
        productCategories,
        eq(products.categoryId, productCategories.id),
      )
      .where(
        and(
          eq(catalogProducts.catalogId, catalogId),
          isNull(products.deletedAt),
          ...(activeOnly ? [eq(products.isActive, true)] : []),
        ),
      )
      .orderBy(catalogProducts.position, products.name);

    return rows;
  }

  async update(organizationId: string, id: string, dto: UpdateCatalogDto) {
    const existing = await this.findOne(organizationId, id);

    const updateValues: Partial<typeof catalogs.$inferInsert> = {};
    if (dto.name !== undefined) {
      updateValues.name = dto.name;
    }
    if (dto.description !== undefined)
      updateValues.description = dto.description;
    if (dto.isPublic !== undefined) updateValues.isPublic = dto.isPublic;
    if (dto.isActive !== undefined) updateValues.isActive = dto.isActive;
    if (dto.settings !== undefined) {
      const prev = (existing.settings || {}) as Record<string, any>;
      const next = dto.settings || {};
      updateValues.settings = {
        ...prev,
        ...next,
        theme: {
          ...(prev.theme || {}),
          ...(next.theme || {}),
        },
      };
    }
    updateValues.updatedAt = new Date();

    const [updatedCatalog] = await this.databaseService.db
      .update(catalogs)
      .set(updateValues)
      .where(
        and(eq(catalogs.organizationId, organizationId), eq(catalogs.id, id)),
      )
      .returning();

    return this.findOne(organizationId, updatedCatalog.id);
  }

  async remove(organizationId: string, id: string) {
    await this.findOne(organizationId, id);

    const [deletedCatalog] = await this.databaseService.db
      .update(catalogs)
      .set({
        deletedAt: new Date(),
        isActive: false,
      })
      .where(
        and(eq(catalogs.organizationId, organizationId), eq(catalogs.id, id)),
      )
      .returning();

    return { id: deletedCatalog.id, success: true };
  }

  async addProducts(
    organizationId: string,
    catalogId: string,
    productsList: AddCatalogProductDto[],
  ) {
    await this.findOne(organizationId, catalogId);

    const productIds = productsList.map((p) => p.productId);
    if (productIds.length === 0) {
      return { success: true };
    }
    const validProducts = await this.databaseService.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, productIds),
          isNull(products.deletedAt),
        ),
      );

    if (validProducts.length !== productIds.length) {
      throw new BadRequestException(
        'Some specified products are invalid or belong to another organization',
      );
    }

    await this.databaseService.db.transaction(async (tx) => {
      for (const item of productsList) {
        const [existing] = await tx
          .select()
          .from(catalogProducts)
          .where(
            and(
              eq(catalogProducts.catalogId, catalogId),
              eq(catalogProducts.productId, item.productId),
            ),
          )
          .limit(1);

        if (existing) {
          await tx
            .update(catalogProducts)
            .set({
              position:
                item.position !== undefined ? item.position : existing.position,
              isFeatured:
                item.isFeatured !== undefined
                  ? item.isFeatured
                  : existing.isFeatured,
            })
            .where(
              and(
                eq(catalogProducts.catalogId, catalogId),
                eq(catalogProducts.productId, item.productId),
              ),
            );
        } else {
          await tx.insert(catalogProducts).values({
            catalogId,
            productId: item.productId,
            position: item.position || 0,
            isFeatured: item.isFeatured || false,
          });
        }
      }
    });

    return { success: true };
  }

  async addProductsFromCategory(
    organizationId: string,
    catalogId: string,
    categoryId: string,
  ) {
    await this.findOne(organizationId, catalogId);
    const ids = await this.productIdsForCategory(organizationId, categoryId);
    const added = await this.linkProductIds(organizationId, catalogId, ids);
    return { success: true, added };
  }

  async removeProduct(
    organizationId: string,
    catalogId: string,
    productId: string,
  ) {
    await this.findOne(organizationId, catalogId);

    await this.databaseService.db
      .delete(catalogProducts)
      .where(
        and(
          eq(catalogProducts.catalogId, catalogId),
          eq(catalogProducts.productId, productId),
        ),
      );

    return { success: true };
  }
}
