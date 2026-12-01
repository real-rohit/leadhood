/**
 * Publish a vendor's product to OUR catalog with a margin, so the AI can pitch it to leads.
 *
 * - Selling price = vendor rate + margin (vendor-margin.util.ts). The preview shows every price first.
 * - Creates a normal product (name, specs, our price, photos, category). The product never carries the
 *   vendor's name, phone, notes, quantity or cost: leads only see our product and our price. The link
 *   back (vendor_offerings.catalog_product_id + catalog_cost) lives on the internal offering.
 * - Only confirmed offerings with a rate. A product already in the catalog (a real stock match) is
 *   skipped, never duplicated. Publishing again updates the price of the product made from the offering.
 * - A later vendor rate change shows "price changed" (catalogState); the price is never updated silently.
 */
import { BadRequestException, Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { products } from '../../core/database/schema/products.js';
import { leads } from '../../core/database/schema/leads.js';
import { vendorMedia, vendorOfferings, vendorProfiles } from '../../core/database/schema/vendors.js';
import { ProductsService } from '../products/products.service.js';
import { MediaService } from '../products/media.service.js';
import { VendorsService } from './vendors.service.js';
import { VendorMediaService } from './vendor-media.service.js';
import {
  MAX_MARGIN_PCT,
  catalogDescription,
  catalogState,
  marginNumber,
  resolveMargin,
  sellingPrice,
  type CatalogState,
  type MarginSource,
} from './vendor-margin.util.js';

export const CATALOG_PUBLISH_MAX_ITEMS = 50;
const MAX_PHOTOS_PER_PRODUCT = 5;

export interface CatalogPublishItemInput {
  offeringId: string;
  marginPct?: number | string | null;
  marginFixed?: number | string | null;
}
export interface CatalogPublishInput {
  items: CatalogPublishItemInput[];
  /** Applied to every item that has no margin of its own (else the org default). */
  marginPct?: number | string | null;
  marginFixed?: number | string | null;
  /** Catalog category for the new products (else the offering's own category). */
  categoryId?: string | null;
}

export interface CatalogPreviewRow {
  offeringId: string;
  vendorId: string;
  vendorName: string;
  name: string;
  state: CatalogState;
  cost: number | null;
  currency: string;
  unit: string | null;
  marginPct: number;
  marginFixed: number;
  marginSource: MarginSource;
  sellingPrice: number | null;
  /** Price now in the catalog (published offerings). */
  catalogPrice: number | null;
  productId: string | null;
  photoCount: number;
  warning: string | null;
}

export interface CatalogPublishResultRow {
  offeringId: string;
  name: string;
  outcome: 'created' | 'updated' | 'skipped';
  productId: string | null;
  sellingPrice: number | null;
  photos: number;
  reason: string | null;
}

const SKIP_REASON: Partial<Record<CatalogState, string>> = {
  no_rate: 'The vendor rate is missing. Add a rate first.',
  needs_confirm: 'Confirm this product first (it is still an AI draft).',
  in_catalog: 'A matching product is already in the catalog. Edit that product instead.',
};

@Injectable()
export class VendorCatalogPublishService {
  private readonly logger = new Logger(VendorCatalogPublishService.name);

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => ProductsService))
    private readonly productsService: ProductsService,
    @Inject(forwardRef(() => MediaService))
    private readonly productMedia: MediaService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => VendorMediaService))
    private readonly vendorMediaService: VendorMediaService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** What each product would sell for, and whether it can be published. Writes nothing. */
  async preview(organizationId: string, input: CatalogPublishInput): Promise<{ rows: CatalogPreviewRow[] }> {
    const items = this.cleanItems(input);
    const { rows } = await this.load(organizationId, items.map((i) => i.offeringId));
    const orgDefault = await this.orgDefault(organizationId);
    const out: CatalogPreviewRow[] = [];
    for (const item of items) {
      const r = rows.get(item.offeringId);
      if (!r) continue;
      out.push(this.previewRow(r, item, input, orgDefault));
    }
    return { rows: out };
  }

  async publish(
    organizationId: string,
    userId: string | null,
    input: CatalogPublishInput,
  ): Promise<{ results: CatalogPublishResultRow[]; created: number; updated: number; skipped: number }> {
    const items = this.cleanItems(input);
    const { rows } = await this.load(organizationId, items.map((i) => i.offeringId));
    const orgDefault = await this.orgDefault(organizationId);
    const results: CatalogPublishResultRow[] = [];
    for (const item of items) {
      const r = rows.get(item.offeringId);
      if (!r) {
        results.push({ offeringId: item.offeringId, name: '', outcome: 'skipped', productId: null, sellingPrice: null, photos: 0, reason: 'Product not found.' });
        continue;
      }
      const p = this.previewRow(r, item, input, orgDefault);
      const skip = SKIP_REASON[p.state];
      if (skip || p.sellingPrice === null) {
        results.push({ offeringId: r.id, name: r.rawName, outcome: 'skipped', productId: p.productId, sellingPrice: p.sellingPrice, photos: 0, reason: skip ?? 'No price could be made.' });
        continue;
      }
      try {
        results.push(await this.publishOne(organizationId, userId, r, p, input.categoryId ?? null));
      } catch (err: any) {
        this.logger.warn(`vendor catalog publish "${r.rawName}" failed: ${String(err?.message || err)}`);
        results.push({ offeringId: r.id, name: r.rawName, outcome: 'skipped', productId: null, sellingPrice: p.sellingPrice, photos: 0, reason: String(err?.message || 'Could not publish.').slice(0, 200) });
      }
    }
    return {
      results,
      created: results.filter((x) => x.outcome === 'created').length,
      updated: results.filter((x) => x.outcome === 'updated').length,
      skipped: results.filter((x) => x.outcome === 'skipped').length,
    };
  }

  // ── Internals ──────────────────────────────────────────────────────────────────────────────

  private cleanItems(input: CatalogPublishInput): CatalogPublishItemInput[] {
    const seen = new Set<string>();
    const items = (input.items || []).filter((i) => i?.offeringId && !seen.has(i.offeringId) && !!seen.add(i.offeringId));
    if (!items.length) throw new BadRequestException('Choose at least one product.');
    if (items.length > CATALOG_PUBLISH_MAX_ITEMS) {
      throw new BadRequestException(`At most ${CATALOG_PUBLISH_MAX_ITEMS} products at a time.`);
    }
    for (const v of [input.marginPct, ...items.map((i) => i.marginPct)]) {
      if (v !== undefined && v !== null && v !== '' && marginNumber(v, MAX_MARGIN_PCT) === null) {
        throw new BadRequestException(`Margin % must be a number from 0 to ${MAX_MARGIN_PCT}.`);
      }
    }
    for (const v of [input.marginFixed, ...items.map((i) => i.marginFixed)]) {
      if (v !== undefined && v !== null && v !== '' && marginNumber(v) === null) {
        throw new BadRequestException('Fixed margin must be a number, 0 or more.');
      }
    }
    return items;
  }

  private async orgDefault(organizationId: string) {
    const s = await this.vendors.getSuiteSettings(organizationId);
    return { pct: s.defaultMarginPct, fixed: s.defaultMarginFixed };
  }

  private async load(organizationId: string, offeringIds: string[]) {
    const list = await this.db
      .select({
        id: vendorOfferings.id,
        vendorId: vendorOfferings.vendorId,
        rawName: vendorOfferings.rawName,
        status: vendorOfferings.status,
        grade: vendorOfferings.grade,
        sizes: vendorOfferings.sizes,
        thickness: vendorOfferings.thickness,
        rate: vendorOfferings.rate,
        rateUnit: vendorOfferings.rateUnit,
        currency: vendorOfferings.currency,
        categoryId: vendorOfferings.categoryId,
        catalogProductId: vendorOfferings.catalogProductId,
        catalogCost: vendorOfferings.catalogCost,
        catalogPublishedAt: vendorOfferings.catalogPublishedAt,
        marginPct: vendorOfferings.marginPct,
        marginFixed: vendorOfferings.marginFixed,
        company: vendorProfiles.company,
        contactName: vendorProfiles.contactName,
        leadName: leads.name,
        vendorStatus: vendorProfiles.status,
      })
      .from(vendorOfferings)
      .innerJoin(vendorProfiles, eq(vendorProfiles.id, vendorOfferings.vendorId))
      .leftJoin(leads, eq(leads.id, vendorProfiles.leadId))
      .where(and(eq(vendorOfferings.organizationId, organizationId), inArray(vendorOfferings.id, offeringIds)));
    const productIds = [...new Set(list.map((o) => o.catalogProductId).filter((x): x is string => !!x))];
    const prodRows = productIds.length
      ? await this.db
          .select({ id: products.id, basePrice: products.basePrice, metadata: products.metadata })
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds), isNull(products.deletedAt)))
      : [];
    const prod = new Map(prodRows.map((p) => [p.id, p]));
    const photoRows = list.length
      ? await this.db
          .select({ offeringId: vendorMedia.offeringId })
          .from(vendorMedia)
          .where(and(inArray(vendorMedia.offeringId, list.map((o) => o.id)), isNull(vendorMedia.deletedAt)))
      : [];
    const photos = new Map<string, number>();
    for (const p of photoRows) if (p.offeringId) photos.set(p.offeringId, (photos.get(p.offeringId) ?? 0) + 1);
    const rows = new Map(
      list.map((o) => {
        const linked = o.catalogProductId ? prod.get(o.catalogProductId) : undefined;
        return [
          o.id,
          {
            ...o,
            catalogProductId: linked ? o.catalogProductId : null,
            linkedIsOurs: !!linked && (linked.metadata as Record<string, unknown> | null)?.vendorOfferingId === o.id,
            catalogPrice: linked ? Number(linked.basePrice) : null,
            photoCount: photos.get(o.id) ?? 0,
          },
        ] as const;
      }),
    );
    return { rows };
  }

  private previewRow(
    r: Awaited<ReturnType<VendorCatalogPublishService['load']>>['rows'] extends Map<string, infer V> ? V : never,
    item: CatalogPublishItemInput,
    input: CatalogPublishInput,
    orgDefault: { pct: number; fixed: number },
  ): CatalogPreviewRow {
    const state: CatalogState = r.vendorStatus === 'removed'
      ? 'needs_confirm'
      : catalogState({
          status: r.status,
          rate: r.rate,
          catalogProductId: r.catalogProductId,
          linkedIsOurs: r.linkedIsOurs,
          catalogCost: r.catalogCost,
          catalogPublishedAt: r.catalogPublishedAt,
        });
    const margin = resolveMargin({
      item: { pct: item.marginPct, fixed: item.marginFixed },
      request: { pct: input.marginPct, fixed: input.marginFixed },
      orgDefault,
    });
    const price = sellingPrice(r.rate, margin);
    return {
      offeringId: r.id,
      vendorId: r.vendorId,
      vendorName: r.company || r.contactName || r.leadName || 'Vendor',
      name: r.rawName,
      state,
      cost: r.rate !== null && Number(r.rate) > 0 ? Number(r.rate) : null,
      currency: (r.currency || 'INR').toUpperCase(),
      unit: r.rateUnit,
      marginPct: margin.pct,
      marginFixed: margin.fixed,
      marginSource: margin.source,
      sellingPrice: price,
      catalogPrice: r.catalogPrice,
      productId: r.catalogProductId,
      photoCount: r.photoCount,
      warning:
        margin.source === 'none' && price !== null
          ? 'No margin is set: the selling price equals the vendor rate.'
          : (SKIP_REASON[state] ?? null),
    };
  }

  private async publishOne(
    organizationId: string,
    userId: string | null,
    r: Awaited<ReturnType<VendorCatalogPublishService['load']>>['rows'] extends Map<string, infer V> ? V : never,
    p: CatalogPreviewRow,
    categoryId: string | null,
  ): Promise<CatalogPublishResultRow> {
    const price = p.sellingPrice as number;
    let productId = r.linkedIsOurs ? r.catalogProductId : null;
    let outcome: 'created' | 'updated' = 'updated';
    let photos = 0;
    if (productId) {
      await this.db
        .update(products)
        .set({ basePrice: price.toFixed(2), isActive: true, deactivatedAt: null, updatedAt: new Date() })
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)));
    } else {
      const created = await this.productsService.create(
        organizationId,
        {
          type: 'product',
          name: r.rawName,
          description: catalogDescription(r),
          categoryId: categoryId || r.categoryId || undefined,
          basePrice: price,
          pricingType: 'unit',
          unit: r.rateUnit || 'pcs',
          currency: p.currency,
          // Only a link id: no vendor name, cost or margin on anything a lead (or the AI) can read.
          metadata: { source: 'vendor_offering', vendorOfferingId: r.id },
        } as any,
        { userId, via: 'system' },
      );
      productId = created.id;
      outcome = 'created';
      photos = await this.copyPhotos(organizationId, r.id, created.id);
    }
    await this.db
      .update(vendorOfferings)
      .set({
        catalogProductId: productId,
        catalogMatchScore: 1,
        catalogCost: String(p.cost),
        catalogPublishedAt: new Date(),
        marginPct: p.marginPct.toFixed(2),
        marginFixed: p.marginFixed.toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(vendorOfferings.id, r.id));
    return { offeringId: r.id, name: r.rawName, outcome, productId, sellingPrice: price, photos, reason: null };
  }

  /** The offering's own library photos (up to 5) → product photos (embedded for photo search). */
  private async copyPhotos(organizationId: string, offeringId: string, productId: string): Promise<number> {
    const media = await this.db
      .select({ id: vendorMedia.id, storageKey: vendorMedia.storageKey, mimeType: vendorMedia.mimeType })
      .from(vendorMedia)
      .where(and(eq(vendorMedia.organizationId, organizationId), eq(vendorMedia.offeringId, offeringId), isNull(vendorMedia.deletedAt)))
      .orderBy(asc(vendorMedia.createdAt))
      .limit(MAX_PHOTOS_PER_PRODUCT);
    let copied = 0;
    for (const m of media) {
      if (!m.storageKey) continue;
      try {
        const bytes = await this.vendorMediaService.readStoredBytes(m.storageKey);
        if (!bytes?.length) continue;
        const mime = m.mimeType || 'image/jpeg';
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        await this.productMedia.uploadProductMediaBuffer(organizationId, productId, `product-${m.id.slice(0, 8)}.${ext}`, mime, bytes);
        copied++;
      } catch (err: any) {
        this.logger.warn(`vendor photo ${m.id} not copied to product ${productId}: ${String(err?.message || err)}`);
      }
    }
    return copied;
  }
}
