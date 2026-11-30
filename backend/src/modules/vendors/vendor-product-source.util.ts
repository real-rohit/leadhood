/**
 * Vendor trading: which vendor supplies a product we sent to a customer.
 *
 * A vendor product published to our catalog (vendor-catalog-publish.service.ts) is a normal product
 * with metadata.vendorOfferingId. When an agent, MCP or the AI sends it, the sent message keeps the
 * product ids (metadata.productIds, or metadata.commerce.products for WhatsApp catalog cards). The
 * inbox then shows the team, under that message, who the vendor is and how to reach them, so a deal
 * can be closed with the vendor when the customer likes it.
 *
 * Internal only: the inbox adds it for members with the Vendors page (canAccessVendors), never for
 * the AI, a public action card or the customer. No DI (a plain function), so the inbox needs no
 * vendors module import.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { productMedia, products } from '../../core/database/schema/products.js';
import { leads } from '../../core/database/schema/leads.js';
import { vendorOfferings, vendorProfiles } from '../../core/database/schema/vendors.js';

export interface VendorProductSource {
  productId: string;
  productName: string;
  vendorId: string;
  vendorName: string;
  /** The vendor's phone (its lead). */
  phone: string | null;
  city: string | null;
  /** The vendor's chat, to message the vendor from the inbox. */
  conversationId: string | null;
  leadId: string;
  /** What the vendor charges us (internal; never shown to the customer). */
  vendorRate: number | null;
  rateUnit: string | null;
  currency: string;
  /** Our catalog price. */
  sellingPrice: number | null;
  /** The vendor rate changed after the product was published. */
  rateChanged: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PRODUCT_IDS_PER_MESSAGE = 20;

/** Clean product ids from a send request (uuid, unique, at most 20). */
export function cleanProductIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const id = typeof x === 'string' ? x.trim() : '';
    if (UUID_RE.test(id) && !out.includes(id)) out.push(id);
    if (out.length >= MAX_PRODUCT_IDS_PER_MESSAGE) break;
  }
  return out;
}

/** Product ids a sent message carries: metadata.productIds and WhatsApp catalog cards. */
export function productIdsOfMessage(metadata: unknown): string[] {
  const m = (metadata && typeof metadata === 'object' ? metadata : {}) as Record<string, any>;
  const commerce = Array.isArray(m.commerce?.products) ? m.commerce.products.map((p: any) => p?.id) : [];
  return cleanProductIds([...(Array.isArray(m.productIds) ? m.productIds : []), ...commerce]);
}

/**
 * Our product photo keys in a sent message's content (products/<org>/…), for messages that carry no
 * product ids (the AI attaches product photos by link). At most 10.
 */
export function productPhotoKeysOfContent(organizationId: string, content: unknown): string[] {
  if (typeof content !== 'string' || !content.includes('products/')) return [];
  const org = organizationId.replace(/[^0-9a-f-]/gi, '');
  if (!org) return [];
  const re = new RegExp(`products/${org}/[^"'\\s?#<>]+`, 'g');
  const keys = [...new Set(content.match(re) || [])].map((k) => k.replace(/[).,]+$/, ''));
  return keys.slice(0, 10);
}

/** Product id behind each photo key (only products made from a vendor offering). */
async function productIdsForPhotoKeys(
  dbService: DatabaseService,
  organizationId: string,
  keys: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const rows = await dbService.db
    .select({ key: productMedia.key, productId: productMedia.productId })
    .from(productMedia)
    .innerJoin(products, eq(products.id, productMedia.productId))
    .where(
      and(
        eq(productMedia.organizationId, organizationId),
        inArray(productMedia.key, keys.slice(0, 300)),
        sql`${products.metadata}->>'source' = 'vendor_offering'`,
      ),
    );
  for (const r of rows) if (r.key) out.set(r.key, r.productId);
  return out;
}

/** Vendor behind each product (only products made from a vendor offering, vendor not removed). */
export async function loadVendorProductSources(
  dbService: DatabaseService,
  organizationId: string,
  productIds: string[],
): Promise<Map<string, VendorProductSource>> {
  const out = new Map<string, VendorProductSource>();
  const ids = [...new Set(productIds.filter((id) => typeof id === 'string' && UUID_RE.test(id)))].slice(0, 200);
  if (!ids.length) return out;
  const rows = await dbService.db
    .select({
      productId: products.id,
      productName: products.name,
      basePrice: products.basePrice,
      vendorId: vendorProfiles.id,
      company: vendorProfiles.company,
      contactName: vendorProfiles.contactName,
      city: vendorProfiles.city,
      leadId: vendorProfiles.leadId,
      leadName: leads.name,
      phone: leads.phone,
      conversationId: leads.conversationId,
      rate: vendorOfferings.rate,
      rateUnit: vendorOfferings.rateUnit,
      currency: vendorOfferings.currency,
      catalogCost: vendorOfferings.catalogCost,
    })
    .from(products)
    .innerJoin(
      vendorOfferings,
      and(
        eq(vendorOfferings.organizationId, organizationId),
        sql`${vendorOfferings.id}::text = ${products.metadata}->>'vendorOfferingId'`,
      ),
    )
    .innerJoin(vendorProfiles, eq(vendorProfiles.id, vendorOfferings.vendorId))
    .leftJoin(leads, eq(leads.id, vendorProfiles.leadId))
    .where(
      and(
        eq(products.organizationId, organizationId),
        inArray(products.id, ids),
        isNull(products.deletedAt),
        sql`${products.metadata}->>'source' = 'vendor_offering'`,
        sql`${vendorProfiles.status} <> 'removed'`,
      ),
    );
  for (const r of rows) {
    const rate = r.rate !== null && Number(r.rate) > 0 ? Number(r.rate) : null;
    const was = r.catalogCost !== null ? Number(r.catalogCost) : null;
    out.set(r.productId, {
      productId: r.productId,
      productName: r.productName,
      vendorId: r.vendorId,
      vendorName: r.company || r.contactName || r.leadName || 'Vendor',
      phone: r.phone ?? null,
      city: r.city ?? null,
      conversationId: r.conversationId ?? null,
      leadId: r.leadId,
      vendorRate: rate,
      rateUnit: r.rateUnit ?? null,
      currency: (r.currency || 'INR').toUpperCase(),
      sellingPrice: r.basePrice !== null && Number(r.basePrice) > 0 ? Number(r.basePrice) : null,
      rateChanged: rate !== null && was !== null && Number.isFinite(was) && Math.abs(rate - was) > 0.004,
    });
  }
  return out;
}

/**
 * Adds metadata.vendorSources to sent messages whose products come from a vendor. One query for the
 * whole page; messages without vendor products are returned unchanged.
 */
export async function attachVendorSources<T extends { senderType: string; content?: unknown; metadata: Record<string, any> }>(
  dbService: DatabaseService,
  organizationId: string,
  rows: T[],
): Promise<T[]> {
  const sent = (r: T) => r.senderType !== 'customer';
  const perRow = rows.map((r) => (sent(r) ? productIdsOfMessage(r.metadata) : []));
  // Photos sent without product ids (the AI attaches product photos by link): match the photo key.
  const keysPerRow = rows.map((r, i) =>
    sent(r) && !perRow[i].length ? productPhotoKeysOfContent(organizationId, r.content) : [],
  );
  const allKeys = [...new Set(keysPerRow.flat())];
  if (allKeys.length) {
    const byKey = await productIdsForPhotoKeys(dbService, organizationId, allKeys);
    keysPerRow.forEach((keys, i) => {
      if (keys.length) perRow[i] = cleanProductIds(keys.map((k) => byKey.get(k)).filter(Boolean));
    });
  }
  const all = [...new Set(perRow.flat())];
  if (!all.length) return rows;
  const sources = await loadVendorProductSources(dbService, organizationId, all);
  if (!sources.size) return rows;
  return rows.map((r, i) => {
    const list = perRow[i].map((id) => sources.get(id)).filter((x): x is VendorProductSource => !!x);
    return list.length ? { ...r, metadata: { ...r.metadata, vendorSources: list } } : r;
  });
}
