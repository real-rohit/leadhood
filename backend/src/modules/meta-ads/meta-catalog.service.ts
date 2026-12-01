import { Optional, BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { metaBusinessConnections } from '../../core/database/schema/meta_business_connections.js';
import { catalogs, productCategories, productMedia, products } from '../../core/database/schema/products.js';
import { setConnectionMetaKey } from './meta-ads-metadata.util.js';

import { metaGraphBaseUrl } from '../evolution/providers/meta-cloud-env.js';
const TICK_MS = 3 * 60 * 60 * 1000;
const SYNC_EVERY_MS = 24 * 60 * 60 * 1000;
const BATCH = 500;
/** Meta allows many sets; a catalog with hundreds of categories is cut here to keep the sync short. */
const MAX_PRODUCT_SETS = 100;

/** Name of the catalog Leadhood makes when the sign-in reaches none. */
const CATALOG_NAME = 'Leadhood products';

/** One Meta product set made from a CRM category. */
export interface CatalogProductSet {
  id: string;
  name: string;
  products: number;
}

export interface CatalogState {
  enabled: boolean;
  catalogId: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  synced: number;
  skipped: number;
  /** Products sent as "out of stock" (switched off in the CRM). */
  outOfStock: number;
  /** Currencies of the synced prices, e.g. ["INR"] or ["INR", "USD"]. */
  currencies: string[];
  /** CRM category id → its Meta product set. */
  sets: Record<string, CatalogProductSet>;
  setsError: string | null;
}

export function readCatalogState(raw: unknown): CatalogState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CatalogState>;
  const sets: Record<string, CatalogProductSet> = {};
  if (r.sets && typeof r.sets === 'object') {
    for (const [k, v] of Object.entries(r.sets)) {
      if (v && typeof v === 'object' && typeof v.id === 'string' && v.id) {
        sets[k] = { id: v.id, name: String(v.name || ''), products: Number(v.products) || 0 };
      }
    }
  }
  return {
    enabled: r.enabled !== false,
    catalogId: typeof r.catalogId === 'string' ? r.catalogId : null,
    lastSyncAt: r.lastSyncAt ?? null,
    lastError: r.lastError ?? null,
    synced: Number(r.synced) || 0,
    skipped: Number(r.skipped) || 0,
    outOfStock: Number(r.outOfStock) || 0,
    currencies: Array.isArray(r.currencies) ? r.currencies.map(String) : [],
    sets,
    setsError: typeof r.setsError === 'string' && r.setsError ? r.setsError : null,
  };
}

/** A 3-letter ISO currency code, upper-cased; null for anything else. */
export function catalogCurrency(raw: unknown): string | null {
  const c = String(raw ?? '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
}

/**
 * One CRM product as a Meta catalog item, or null when Meta would refuse it (no photo / price /
 * currency). The price carries the product's own currency, else the org's (`orgCurrency`: the
 * default proforma template's). A product switched off in the CRM goes as "out of stock".
 */
export function catalogItem(
  p: {
    id: string;
    name: string;
    description: string | null;
    basePrice: string | number | null;
    currency?: string | null;
    isActive?: boolean | null;
    category?: string | null;
  },
  image: string | null,
  link: string,
  brand: string,
  orgCurrency?: string | null,
) {
  const price = Number(p.basePrice);
  const currency = catalogCurrency(p.currency) || catalogCurrency(orgCurrency);
  if (!image || !Number.isFinite(price) || price <= 0 || !currency) return null;
  const category = p.category?.trim();
  return {
    id: p.id,
    title: p.name.slice(0, 150),
    description: (p.description?.trim() || p.name).slice(0, 5000),
    availability: p.isActive === false ? 'out of stock' : 'in stock',
    condition: 'new',
    price: `${price.toFixed(2)} ${currency}`,
    link,
    image_link: image,
    brand: brand.slice(0, 100),
    // Product sets are filtered on this (one set per CRM category).
    ...(category ? { product_type: category.slice(0, 750) } : {}),
  };
}

/** The Meta product set of one category: every item whose product_type is that category. */
export function productSetPayload(categoryName: string) {
  const name = categoryName.trim().slice(0, 100);
  return { name, filter: { product_type: { i_contains: categoryName.trim().slice(0, 750) } } };
}

/**
 * CRM products → a Meta product catalog in the org's business, refreshed daily: needed for catalog
 * ads (people see the products they looked at again), WhatsApp product messages and product tags on
 * Instagram. Needs the catalog_management permission. Products without a photo or a price are left
 * out (Meta requires both); each CRM category becomes a product set.
 */
@Injectable()
export class MetaCatalogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetaCatalogService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * The catalog token (Connect Meta first, else the Meta Ads token) with the saved sync state.
   * The state lives on the Meta Ads connection row, so that row is still needed.
   */
  private async connection(organizationId: string) {
    const [c] = await this.db
      .select({ adAccountId: metaAdsConnections.adAccountId, accessToken: metaAdsConnections.accessToken, metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    if (!c) return null;
    const token = this.tokens
      ? ((await this.tokens.get(organizationId, 'catalog').catch(() => null))?.token ?? c.accessToken)
      : c.accessToken;
    if (!token) return null;
    const metadata = (c.metadata ?? {}) as Record<string, unknown>;
    return {
      act: c.adAccountId ? (c.adAccountId.startsWith('act_') ? c.adAccountId : `act_${c.adAccountId}`) : null,
      token,
      metadata,
      state: readCatalogState(metadata.catalog),
    };
  }

  private async saveState(organizationId: string, _metadata: Record<string, unknown>, state: CatalogState) {
    await setConnectionMetaKey(this.db, organizationId, 'catalog', state);
  }

  private async graph(method: 'GET' | 'POST', path: string, token: string, params: Record<string, unknown> = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    body.set('access_token', token);
    const res = await fetch(method === 'GET' ? `${metaGraphBaseUrl()}/${path}?${body}` : `${metaGraphBaseUrl()}/${path}`, method === 'GET' ? {} : { method, body });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) {
      const msg = json?.error?.error_user_msg || json?.error?.message || 'Meta refused the request';
      throw new BadRequestException(
        /\(#(10|200|100)\)|permission/i.test(msg) && /catalog/i.test(path + msg)
          ? `${msg} — reconnect Meta in Settings → Connections and allow catalog access, or tick a catalog there`
          : msg,
      );
    }
    return json;
  }

  /** Currency for a product that carries none: the org's default proforma template currency. */
  private async orgCurrency(organizationId: string): Promise<string | null> {
    const rows = (await this.db.execute(sql`
      select config->>'currency' as currency
      from document_templates
      where organization_id = ${organizationId} and kind = 'proforma' and is_active
      order by is_default desc, created_at asc
      limit 1
    `)) as unknown as { currency: string | null }[];
    return catalogCurrency(Array.from(rows)[0]?.currency);
  }

  /** Catalogs the token can already use: shared with it, then owned by its business. */
  private async reachableCatalogs(
    organizationId: string,
    conn: { act: string | null; token: string },
  ): Promise<Array<{ id: string; name: string }>> {
    const read = async (path: string) => {
      const res = await this.graph('GET', path, conn.token, { fields: 'id,name', limit: 50 }).catch(() => null);
      return (Array.isArray(res?.data) ? res.data : [])
        .filter((c: any) => c?.id)
        .map((c: any) => ({ id: String(c.id), name: String(c.name || c.id) }));
    };
    const assigned = await read('me/assigned_product_catalogs');
    if (assigned.length) return assigned;
    const businessId = await this.businessId(organizationId, conn);
    return businessId ? read(`${businessId}/owned_product_catalogs`) : [];
  }

  /** Where a new catalog is made: the ad account's business, else the business of Connect Meta. */
  private async businessId(organizationId: string, conn: { act: string | null; token: string }): Promise<string | null> {
    if (conn.act) {
      const acct = await this.graph('GET', conn.act, conn.token, { fields: 'business{id,name}' }).catch(() => null);
      if (acct?.business?.id) return String(acct.business.id);
    }
    const [row] = await this.db
      .select({ id: metaBusinessConnections.metaBusinessId })
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    return row?.id || null;
  }

  async status(organizationId: string) {
    const conn = await this.connection(organizationId);
    if (!conn) return { connected: false as const, state: readCatalogState({}) };
    const [{ n }] = (await this.db.execute(sql`
      select count(*)::int as n from products where organization_id = ${organizationId} and deleted_at is null and is_active
    `)) as unknown as { n: number }[];
    return { connected: true as const, state: conn.state, products: n };
  }

  async setEnabled(organizationId: string, enabled: boolean) {
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Connect Meta Ads first');
    await this.saveState(organizationId, conn.metadata, { ...conn.state, enabled });
    return enabled ? this.syncNow(organizationId) : this.status(organizationId);
  }

  async syncNow(organizationId: string) {
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Connect Meta Ads first');
    const state = { ...conn.state };
    try {
      if (!state.catalogId) {
        // A catalog the owner ticked in Connect Meta is used as it is; else Leadhood makes one.
        const ticked = (await this.tokens?.unified(organizationId).catch(() => null))?.assets.catalogs[0];
        if (ticked) {
          state.catalogId = ticked;
        } else {
          // A catalog the sign-in already reaches comes before making a new one: a business
          // (system-user) token may use shared catalogs but cannot create one.
          const reachable = await this.reachableCatalogs(organizationId, conn);
          const pick = reachable.find((c) => c.name === CATALOG_NAME) ?? reachable[0];
          if (pick) {
            state.catalogId = pick.id;
          } else {
            const businessId = await this.businessId(organizationId, conn);
            if (!businessId) throw new BadRequestException('No Meta Business found to hold the catalog. Connect Meta or an ad account that belongs to a business.');
            const created = await this.graph('POST', `${businessId}/owned_product_catalogs`, conn.token, { name: CATALOG_NAME });
            state.catalogId = String(created.id);
          }
        }
      }
      const [profile] = (await this.db.execute(sql`
        select company_name from business_profiles where organization_id = ${organizationId} limit 1
      `)) as unknown as { company_name: string | null }[];
      const brand = profile?.company_name || 'Our business';
      const orgCurrency = await this.orgCurrency(organizationId);
      const [publicCatalog] = await this.db
        .select({ slug: catalogs.slug })
        .from(catalogs)
        .where(and(eq(catalogs.organizationId, organizationId), eq(catalogs.isPublic, true), eq(catalogs.isActive, true)))
        .limit(1);
      const base = (process.env.FRONTEND_URL || process.env.APP_URL || 'https://ventaiq.ai').replace(/\/$/, '');
      // Switched-off products stay in the list so Meta marks them "out of stock" instead of selling them.
      const rows = await this.db
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
          basePrice: products.basePrice,
          currency: products.currency,
          isActive: products.isActive,
          slug: products.slug,
          categoryId: products.categoryId,
          category: productCategories.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(and(eq(products.organizationId, organizationId), isNull(products.deletedAt)));
      const media = await this.db
        .select({ productId: productMedia.productId, url: productMedia.url, mimeType: productMedia.mimeType })
        .from(productMedia)
        .where(eq(productMedia.organizationId, organizationId))
        .orderBy(asc(productMedia.position));
      const firstImage = new Map<string, string>();
      for (const m of media) {
        if (!m.productId || firstImage.has(m.productId)) continue;
        if (m.mimeType && !m.mimeType.startsWith('image/')) continue;
        firstImage.set(m.productId, m.url);
      }
      const items = [];
      const currencies = new Set<string>();
      const perCategory = new Map<string, { name: string; products: number }>();
      let skipped = 0;
      let outOfStock = 0;
      for (const p of rows) {
        const link = publicCatalog ? `${base}/catalog/${publicCatalog.slug}#${p.slug}` : `${base}/catalog`;
        const item = catalogItem(p, firstImage.get(p.id) ?? null, link, brand, orgCurrency);
        if (!item) {
          // A switched-off product that never qualified is simply not in the catalog.
          if (p.isActive) skipped++;
          continue;
        }
        items.push(item);
        currencies.add(item.price.slice(-3));
        if (!p.isActive) outOfStock++;
        else if (p.categoryId && p.category?.trim()) {
          const c = perCategory.get(p.categoryId) ?? { name: p.category.trim(), products: 0 };
          c.products++;
          perCategory.set(p.categoryId, c);
        }
      }
      for (let i = 0; i < items.length; i += BATCH) {
        await this.graph('POST', `${state.catalogId}/items_batch`, conn.token, {
          item_type: 'PRODUCT_ITEM',
          allow_upsert: true,
          requests: items.slice(i, i + BATCH).map((data) => ({ method: 'UPDATE', data })),
        });
      }
      state.synced = items.length - outOfStock;
      state.outOfStock = outOfStock;
      state.skipped = skipped;
      state.currencies = [...currencies].sort();
      state.lastError = null;
      await this.syncProductSets(state, conn.token, perCategory);
    } catch (err) {
      state.lastError = (err as Error).message.slice(0, 400);
    }
    state.lastSyncAt = new Date().toISOString();
    await this.saveState(organizationId, conn.metadata, state);
    return this.status(organizationId);
  }

  /**
   * One Meta product set per CRM category that has synced products (new → created, renamed →
   * updated). A set whose category went empty is kept on Meta (ads may use it). A failure here is
   * reported on its own and never fails the item sync.
   */
  private async syncProductSets(state: CatalogState, token: string, perCategory: Map<string, { name: string; products: number }>) {
    const sets: Record<string, CatalogProductSet> = { ...state.sets };
    state.setsError = null;
    const wanted = [...perCategory.entries()].sort((a, b) => b[1].products - a[1].products).slice(0, MAX_PRODUCT_SETS);
    for (const [categoryId, c] of wanted) {
      const payload = productSetPayload(c.name);
      try {
        const saved = sets[categoryId];
        if (!saved) {
          const created = await this.graph('POST', `${state.catalogId}/product_sets`, token, payload);
          sets[categoryId] = { id: String(created.id), name: payload.name, products: c.products };
        } else {
          if (saved.name !== payload.name) await this.graph('POST', saved.id, token, payload);
          sets[categoryId] = { id: saved.id, name: payload.name, products: c.products };
        }
      } catch (err) {
        state.setsError = (err as Error).message.slice(0, 300);
        break;
      }
    }
    for (const [categoryId, s] of Object.entries(sets)) {
      if (!perCategory.has(categoryId)) sets[categoryId] = { ...s, products: 0 };
    }
    state.sets = sets;
  }

  async tick(): Promise<void> {
    const claimed = await this.redis.setIfNotExists('meta:catalog:tick', String(process.pid), TICK_MS / 1000 - 60).catch(() => false);
    if (!claimed) return;
    const rows = (await this.db.execute(sql`
      select organization_id::text as id, metadata->'catalog'->>'lastSyncAt' as last
      from meta_ads_connections where coalesce(metadata->'catalog'->>'enabled', 'false') = 'true'
    `)) as unknown as { id: string; last: string | null }[];
    for (const r of Array.from(rows)) {
      if (r.last && Date.now() - new Date(r.last).getTime() < SYNC_EVERY_MS) continue;
      await this.syncNow(r.id).catch((err) => this.logger.warn(`Catalog sync failed for ${r.id}: ${(err as Error).message}`));
    }
  }
}
