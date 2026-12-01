/**
 * One list of every vendor's products (web /dashboard/vendors/products, the app, MCP list_vendor_products).
 * Same data as each vendor's Products tab; rejected products and removed / merged vendors are left out.
 */
import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leads } from '../../core/database/schema/leads.js';
import { products } from '../../core/database/schema/products.js';
import { vendorMedia, vendorOfferings, vendorProfiles } from '../../core/database/schema/vendors.js';
import type { VendorProductsQueryDto } from './dto/vendor.dto.js';
import { VendorMediaService } from './vendor-media.service.js';
import { catalogState, type CatalogState } from './vendor-margin.util.js';

export interface VendorProductRow {
  offeringId: string;
  vendorId: string;
  vendorName: string;
  city: string | null;
  vendorPhone: string | null;
  name: string;
  categoryLabel: string | null;
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  quotedAt: Date | null;
  status: string;
  photoCount: number;
  /** Preview of the product's first photo. */
  thumbUrl: string | null;
  catalogState: CatalogState;
  catalogProductId: string | null;
  updatedAt: Date;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class VendorProductsService {
  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => VendorMediaService))
    private readonly media: VendorMediaService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async list(
    organizationId: string,
    q: VendorProductsQueryDto,
  ): Promise<{ items: VendorProductRow[]; total: number; page: number; limit: number }> {
    const limit = Math.min(100, Math.max(1, Math.floor(Number(q.limit) || 25)));
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const conditions: SQL[] = [
      eq(vendorOfferings.organizationId, organizationId),
      ne(vendorOfferings.status, 'rejected'),
      ne(vendorProfiles.status, 'removed'),
      isNull(vendorProfiles.mergedIntoId),
    ];
    if (q.vendorId) conditions.push(eq(vendorOfferings.vendorId, q.vendorId));
    const term = q.search?.trim();
    if (term) {
      const like = `%${escapeLike(term)}%`;
      conditions.push(
        or(
          ilike(vendorOfferings.rawName, like),
          ilike(vendorProfiles.company, like),
          ilike(vendorProfiles.contactName, like),
          ilike(vendorProfiles.city, like),
          ilike(leads.name, like),
        )!,
      );
    }
    switch (q.show) {
      case 'missing_rate':
        conditions.push(isNull(vendorOfferings.rate));
        break;
      case 'in_catalog':
        conditions.push(isNotNull(vendorOfferings.catalogPublishedAt));
        break;
      case 'not_in_catalog':
        conditions.push(isNull(vendorOfferings.catalogPublishedAt));
        break;
      case 'needs_review':
        conditions.push(eq(vendorOfferings.status, 'ai_draft'));
        break;
      default:
        break;
    }
    const where = and(...conditions);
    const base = this.db
      .select({
        id: vendorOfferings.id,
        vendorId: vendorOfferings.vendorId,
        rawName: vendorOfferings.rawName,
        categoryLabel: vendorOfferings.categoryLabel,
        grade: vendorOfferings.grade,
        sizes: vendorOfferings.sizes,
        thickness: vendorOfferings.thickness,
        quantity: vendorOfferings.quantity,
        rate: vendorOfferings.rate,
        rateUnit: vendorOfferings.rateUnit,
        currency: vendorOfferings.currency,
        quotedAt: vendorOfferings.quotedAt,
        status: vendorOfferings.status,
        catalogProductId: vendorOfferings.catalogProductId,
        catalogCost: vendorOfferings.catalogCost,
        catalogPublishedAt: vendorOfferings.catalogPublishedAt,
        updatedAt: vendorOfferings.updatedAt,
        company: vendorProfiles.company,
        contactName: vendorProfiles.contactName,
        city: vendorProfiles.city,
        vendorPhone: vendorProfiles.phone,
        leadName: leads.name,
      })
      .from(vendorOfferings)
      .innerJoin(vendorProfiles, eq(vendorProfiles.id, vendorOfferings.vendorId))
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(where);
    const [rows, [{ total }]] = await Promise.all([
      base.orderBy(desc(vendorOfferings.updatedAt), desc(vendorOfferings.id)).limit(limit).offset((page - 1) * limit),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(vendorOfferings)
        .innerJoin(vendorProfiles, eq(vendorProfiles.id, vendorOfferings.vendorId))
        .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
        .where(where),
    ]);
    if (!rows.length) return { items: [], total: Number(total) || 0, page, limit };

    // First photo + photo count per product.
    const ids = rows.map((r) => r.id);
    const photos = await this.db
      .select({
        offeringId: vendorMedia.offeringId,
        storageKey: vendorMedia.storageKey,
        url: vendorMedia.url,
        createdAt: vendorMedia.createdAt,
      })
      .from(vendorMedia)
      .where(and(inArray(vendorMedia.offeringId, ids), isNull(vendorMedia.deletedAt)))
      .orderBy(vendorMedia.createdAt);
    const first = new Map<string, { storageKey: string | null; url: string | null }>();
    const count = new Map<string, number>();
    for (const p of photos) {
      if (!p.offeringId) continue;
      count.set(p.offeringId, (count.get(p.offeringId) ?? 0) + 1);
      if (!first.has(p.offeringId)) first.set(p.offeringId, { storageKey: p.storageKey, url: p.url });
    }
    // Which linked catalog products were made from their offering (publish-to-catalog).
    const linkedIds = [...new Set(rows.map((r) => r.catalogProductId).filter((x): x is string => !!x))];
    const ours = new Set<string>();
    if (linkedIds.length) {
      const linked = await this.db
        .select({ id: products.id, metadata: products.metadata })
        .from(products)
        .where(and(inArray(products.id, linkedIds), isNull(products.deletedAt)));
      const madeFrom = new Map(linked.map((p) => [p.id, (p.metadata as Record<string, unknown> | null)?.vendorOfferingId]));
      for (const r of rows) if (r.catalogProductId && madeFrom.get(r.catalogProductId) === r.id) ours.add(r.id);
    }
    const items: VendorProductRow[] = rows.map((r) => {
      const photo = first.get(r.id);
      return {
        offeringId: r.id,
        vendorId: r.vendorId,
        vendorName: r.company || r.contactName || r.leadName || 'Vendor',
        city: r.city,
        vendorPhone: r.vendorPhone,
        name: r.rawName,
        categoryLabel: r.categoryLabel,
        grade: r.grade,
        sizes: r.sizes,
        thickness: r.thickness,
        quantity: r.quantity,
        rate: r.rate,
        rateUnit: r.rateUnit,
        currency: r.currency,
        quotedAt: r.quotedAt,
        status: r.status,
        photoCount: count.get(r.id) ?? 0,
        thumbUrl: photo ? this.media.thumbUrlFor(photo.storageKey, photo.url) : null,
        catalogState: catalogState({
          status: r.status,
          rate: r.rate,
          catalogProductId: r.catalogProductId,
          linkedIsOurs: ours.has(r.id),
          catalogCost: r.catalogCost,
          catalogPublishedAt: r.catalogPublishedAt,
        }),
        catalogProductId: r.catalogProductId,
        updatedAt: r.updatedAt,
      };
    });
    return { items, total: Number(total) || 0, page, limit };
  }
}
