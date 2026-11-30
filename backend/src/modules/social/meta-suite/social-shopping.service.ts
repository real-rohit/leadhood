import { BadRequestException, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { products } from '../../../core/database/schema/products.js';
import { MetaGraphClient, MetaGraphError, facebookGraphBase } from './meta-graph.client.js';
import { MetaPageTokenService, type MetaPageToken } from './meta-page-token.service.js';

export interface ShopCatalog {
  id: string;
  name: string | null;
  shopName: string | null;
  productCount: number | null;
}

export interface ShoppingAccountStatus {
  instanceId: string;
  name: string;
  /** True when product tags can be added to this account's posts. */
  eligible: boolean;
  /** Why not, and what to do, in plain words (null when eligible). */
  reason: string | null;
  catalogs: ShopCatalog[];
}

export interface ShopProduct {
  /** Meta catalog product id: this goes into a post's productTags. */
  productId: string;
  name: string;
  imageUrl: string | null;
  retailerId: string | null;
  /** The Leadhood product this catalog item was synced from, when it was. */
  crmProductId: string | null;
  /** False = Meta has not approved the product for tagging yet. */
  taggable: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SHOP_REASON = {
  igLoginOnly:
    'This Instagram account is connected with Instagram login only. Product tags need the Facebook Page connection: connect it again with "Continue with Facebook" and pick the Page this Instagram account belongs to.',
  noShop:
    'This Instagram account has no approved shop yet. Set up a shop in Meta Commerce Manager with your product catalog (Catalog tab in Leadhood → Meta catalog), connect it to this Instagram account and wait for Instagram to approve it. Product tags switch on here by themselves after that.',
  noCatalog:
    'The Instagram shop is approved but has no product catalog linked. Link the catalog to the shop in Meta Commerce Manager.',
  permission:
    'This connection may not tag products yet (permissions instagram_shopping_tag_products and catalog_management). Reconnect with "Continue with Facebook" and allow them.',
  expired: 'The Facebook connection has expired. Reconnect it in Social Media → Settings.',
};

/**
 * Instagram product tags (instagram_shopping_tag_products): is the account's shop ready, which
 * catalogs it has, and a product search to pick the tags from. Tags only work with an approved
 * Instagram shop, so everything here explains itself when the shop is not there.
 */
@Injectable()
export class SocialShoppingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly tokens: MetaPageTokenService,
    private readonly graph: MetaGraphClient,
  ) {}

  private reasonFor(err: unknown): string {
    if (err instanceof MetaGraphError) {
      if (err.code === 190) return SHOP_REASON.expired;
      if (err.isPermission) return SHOP_REASON.permission;
    }
    return ((err as Error)?.message || 'Meta did not answer').slice(0, 300);
  }

  private async accountStatus(account: MetaPageToken): Promise<ShoppingAccountStatus> {
    const base = { instanceId: account.instanceId, name: account.name, catalogs: [] as ShopCatalog[] };
    if (!account.pageToken || !account.igUserId) {
      return { ...base, eligible: false, reason: SHOP_REASON.igLoginOnly };
    }
    try {
      const info = await this.graph.get<{ shopping_product_tag_eligibility?: boolean; username?: string }>(
        `${facebookGraphBase()}/${account.igUserId}`,
        account.pageToken,
        { fields: 'username,shopping_product_tag_eligibility' },
      );
      const name = info.username ? `@${info.username}` : account.name;
      if (!info.shopping_product_tag_eligibility) {
        return { ...base, name, eligible: false, reason: SHOP_REASON.noShop };
      }
      const res = await this.graph.get<{ data?: any[] }>(
        `${facebookGraphBase()}/${account.igUserId}/available_catalogs`,
        account.pageToken,
        { fields: 'catalog_id,catalog_name,shop_name,product_count' },
      );
      const catalogs: ShopCatalog[] = (res.data ?? [])
        .filter((c) => c?.catalog_id)
        .map((c) => ({
          id: String(c.catalog_id),
          name: c.catalog_name ?? null,
          shopName: c.shop_name ?? null,
          productCount: typeof c.product_count === 'number' ? c.product_count : null,
        }));
      return catalogs.length
        ? { ...base, name, eligible: true, reason: null, catalogs }
        : { ...base, name, eligible: false, reason: SHOP_REASON.noCatalog };
    } catch (err) {
      return { ...base, eligible: false, reason: this.reasonFor(err) };
    }
  }

  /** Shop readiness of every connected Instagram account (or one). */
  async status(organizationId: string, instanceId?: string | null) {
    const accounts = (await this.tokens.accounts(organizationId)).filter(
      (a) => a.channel === 'instagram' && (!instanceId || a.instanceId === instanceId),
    );
    const list = await Promise.all(accounts.map((a) => this.accountStatus(a)));
    return {
      connected: accounts.length > 0,
      anyEligible: list.some((a) => a.eligible),
      accounts: list,
    };
  }

  /** Products of the Instagram shop's catalog by name, to tag on a post. */
  async searchProducts(
    organizationId: string,
    input: { instanceId?: string | null; query?: string | null; catalogId?: string | null },
  ): Promise<{ instanceId: string; catalogId: string; products: ShopProduct[] }> {
    const accounts = (await this.tokens.accounts(organizationId)).filter(
      (a) => a.channel === 'instagram' && (!input.instanceId || a.instanceId === input.instanceId),
    );
    if (!accounts.length) throw new BadRequestException('No Instagram account is connected.');
    let chosen: { account: MetaPageToken; status: ShoppingAccountStatus } | null = null;
    let firstReason: string | null = null;
    for (const account of accounts) {
      const status = await this.accountStatus(account);
      if (status.eligible) {
        chosen = { account, status };
        break;
      }
      firstReason ??= status.reason;
    }
    if (!chosen) throw new BadRequestException(firstReason || SHOP_REASON.noShop);
    const { account, status } = chosen;
    const catalogId =
      (input.catalogId && status.catalogs.find((c) => c.id === input.catalogId)?.id) || status.catalogs[0].id;
    let rows: any[];
    try {
      const res = await this.graph.get<{ data?: any[] }>(
        `${facebookGraphBase()}/${account.igUserId}/catalog_product_search`,
        account.pageToken as string,
        { catalog_id: catalogId, q: (input.query || '').trim().slice(0, 100) || undefined, limit: 25 },
      );
      rows = res.data ?? [];
    } catch (err) {
      throw new BadRequestException(this.reasonFor(err));
    }
    const retailerIds = rows
      .map((r) => (typeof r?.retailer_id === 'string' ? r.retailer_id : null))
      .filter((id): id is string => Boolean(id) && UUID.test(id as string));
    const known = retailerIds.length
      ? await this.database.db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, retailerIds)))
      : [];
    const crmIds = new Set(known.map((p) => p.id));
    return {
      instanceId: account.instanceId,
      catalogId,
      products: rows
        .filter((r) => r?.product_id)
        .map((r) => ({
          productId: String(r.product_id),
          name: String(r.product_name || 'Product'),
          imageUrl: r.image_url ?? null,
          retailerId: r.retailer_id ?? null,
          crmProductId: r.retailer_id && crmIds.has(r.retailer_id) ? r.retailer_id : null,
          // Meta: an empty review_status means "approved".
          taggable: !r.review_status || String(r.review_status).toLowerCase() === 'approved',
        })),
    };
  }
}
