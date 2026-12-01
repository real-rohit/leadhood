import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { productCategories, productMedia, products } from '../../core/database/schema/products.js';
import {
  canAccessAssignedUser,
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  MetaCloudApiClient,
  metaGraphErrorMessage,
  type MetaCloudCredentials,
} from '../evolution/providers/meta-cloud-api.client.js';
import {
  META_CLOUD_PROVIDER,
  isMetaCloudApiDisabled,
  metaGraphBaseUrl,
} from '../evolution/providers/meta-cloud-env.js';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import {
  MAX_PRODUCTS_PER_MESSAGE,
  buildCatalogMessage,
  buildProductMessage,
  readCommerceState,
  whatsappCatalogLink,
  type WhatsAppCommerceState,
} from './whatsapp-commerce.util.js';

export interface CommerceNumberView {
  instanceId: string;
  providerInstanceId: string;
  name: string;
  phoneNumber: string | null;
  connected: boolean;
  commerce: WhatsAppCommerceState;
  /** Opens this number's WhatsApp catalog; for posts, bios and ads. */
  shopLink: string | null;
}

export interface SendCommerceInput {
  conversationId: string;
  /** 1 product = single-product message, 2–30 = multi-product message. Empty with `catalog` = catalog message. */
  productIds?: string[];
  /** Send the "View catalog" message instead of picked products. */
  catalog?: boolean;
  body?: string | null;
  header?: string | null;
  footer?: string | null;
  /** WhatsApp number to send from (default: the number this chat is on). */
  providerInstanceId?: string | null;
}

type InstanceRow = {
  id: string;
  name: string;
  phoneNumber: string | null;
  providerInstanceId: string;
  status: string;
  metadata: Record<string, any> | null;
};

/**
 * WhatsApp commerce on Cloud API numbers (Meta 360 WS6): link the org's Meta catalog to the number's
 * WhatsApp Business Account, switch the cart on, and send product / multi-product / catalog messages
 * into a chat. The customer's "Place order" comes back as an `order` message (see LeadCartsService).
 */
@Injectable()
export class WhatsappCommerceService {
  private readonly logger = new Logger(WhatsappCommerceService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly cloud: MetaCloudApiClient,
    private readonly realtime: RealtimeGateway,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------- catalog + numbers ----------

  /** The org's Meta catalog: the one the product sync fills, else the first one ticked in Connect Meta. */
  async catalogId(organizationId: string): Promise<string | null> {
    const [c] = await this.db
      .select({ metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const synced = (c?.metadata as Record<string, any> | null)?.catalog?.catalogId;
    if (typeof synced === 'string' && synced) return synced;
    const unified = await this.tokens?.unified(organizationId).catch(() => null);
    return unified?.assets.catalogs[0] ?? null;
  }

  private async cloudNumbers(organizationId: string): Promise<InstanceRow[]> {
    return (await this.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, organizationId), eq(whatsappInstances.provider, META_CLOUD_PROVIDER)))
      .orderBy(asc(whatsappInstances.createdAt))) as InstanceRow[];
  }

  private view(row: InstanceRow): CommerceNumberView {
    return {
      instanceId: row.id,
      providerInstanceId: row.providerInstanceId,
      name: row.name,
      phoneNumber: row.phoneNumber,
      connected: row.status === 'CONNECTED',
      commerce: readCommerceState(row.metadata?.commerce),
      shopLink: whatsappCatalogLink(row.phoneNumber),
    };
  }

  /** Catalog id + every Cloud API number with its commerce state. Safe for any member who can read chats. */
  async status(organizationId: string) {
    const [catalogId, rows] = await Promise.all([this.catalogId(organizationId), this.cloudNumbers(organizationId)]);
    return { catalogId, numbers: rows.map((r) => this.view(r)) };
  }

  private async instance(organizationId: string, instanceId: string): Promise<InstanceRow> {
    const row = (await this.cloudNumbers(organizationId)).find((r) => r.id === instanceId || r.providerInstanceId === instanceId);
    if (!row) throw new NotFoundException('WhatsApp Cloud API number not found');
    return row;
  }

  private async credentials(organizationId: string, row: InstanceRow): Promise<MetaCloudCredentials & { wabaId: string | null }> {
    const saved = typeof row.metadata?.accessToken === 'string' ? row.metadata.accessToken : null;
    const wabaId = row.metadata?.wabaId ? String(row.metadata.wabaId) : null;
    const accessToken =
      (wabaId ? await this.tokens?.tokenOr(organizationId, { waba: wabaId }, saved).catch(() => null) : null) || saved;
    if (!accessToken) throw new BadRequestException('This WhatsApp number is not connected (no token). Reconnect it in Settings.');
    return { phoneNumberId: row.providerInstanceId, accessToken, wabaId };
  }

  private async graph(method: 'GET' | 'POST' | 'DELETE', path: string, token: string, params: Record<string, unknown> = {}) {
    if (isMetaCloudApiDisabled()) throw new BadRequestException('WhatsApp Cloud API is switched off on this server');
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) qs.set(k, String(v));
    const url = `${metaGraphBaseUrl()}/${path}${method === 'POST' ? '' : `?${qs}`}`;
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      ...(method === 'POST' ? { body: qs } : {}),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) {
      throw new BadRequestException(json?.error?.error_user_msg || json?.error?.message || 'Meta refused the request');
    }
    return json;
  }

  private async saveState(row: InstanceRow, state: WhatsAppCommerceState) {
    await this.db
      .update(whatsappInstances)
      .set({
        metadata: sql`coalesce(${whatsappInstances.metadata}, '{}'::jsonb) || jsonb_build_object('commerce', ${JSON.stringify(state)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(whatsappInstances.id, row.id));
  }

  /**
   * Owner/admin: link the org's Meta catalog to this number's WhatsApp Business Account and set the
   * cart / catalog switches. Safe to run again (changes only the switches when already linked).
   */
  async connect(
    organizationId: string,
    instanceId: string,
    opts: { cartEnabled?: boolean; catalogVisible?: boolean; catalogId?: string } = {},
  ): Promise<CommerceNumberView> {
    const row = await this.instance(organizationId, instanceId);
    const prev = readCommerceState(row.metadata?.commerce);
    const catalogId = opts.catalogId?.trim() || prev.catalogId || (await this.catalogId(organizationId));
    if (!catalogId) {
      throw new BadRequestException('No Meta catalog yet. Turn on the product catalog sync in Meta Ads settings first.');
    }
    const creds = await this.credentials(organizationId, row);
    if (!creds.wabaId) throw new BadRequestException('This number has no WhatsApp Business Account id. Reconnect it in Settings.');
    const state: WhatsAppCommerceState = {
      ...prev,
      catalogId,
      cartEnabled: opts.cartEnabled ?? prev.cartEnabled,
      catalogVisible: opts.catalogVisible ?? prev.catalogVisible,
    };
    try {
      const linked = await this.graph('GET', `${creds.wabaId}/product_catalogs`, creds.accessToken, { fields: 'id' });
      const linkedIds: string[] = (linked?.data || []).map((c: any) => String(c.id));
      if (!linkedIds.includes(catalogId)) {
        // A WhatsApp Business Account holds one catalog: the old one is taken off first.
        for (const old of linkedIds) {
          await this.graph('DELETE', `${creds.wabaId}/product_catalogs`, creds.accessToken, { catalog_id: old });
        }
        await this.graph('POST', `${creds.wabaId}/product_catalogs`, creds.accessToken, { catalog_id: catalogId });
      }
      await this.graph('POST', `${creds.phoneNumberId}/whatsapp_commerce_settings`, creds.accessToken, {
        is_cart_enabled: state.cartEnabled,
        is_catalog_visible: state.catalogVisible,
      });
      state.connected = true;
      state.connectedAt = prev.connectedAt || new Date().toISOString();
      state.lastError = null;
    } catch (err) {
      state.lastError = (err as Error).message.slice(0, 400);
      await this.saveState(row, state);
      throw err;
    }
    await this.saveState(row, state);
    return this.view({ ...row, metadata: { ...(row.metadata || {}), commerce: state } });
  }

  /** Owner/admin: take the catalog off this number's WhatsApp Business Account. */
  async disconnect(organizationId: string, instanceId: string): Promise<CommerceNumberView> {
    const row = await this.instance(organizationId, instanceId);
    const prev = readCommerceState(row.metadata?.commerce);
    const state: WhatsAppCommerceState = { ...prev, connected: false, connectedAt: null, lastError: null };
    if (prev.catalogId) {
      const creds = await this.credentials(organizationId, row);
      if (creds.wabaId) {
        await this.graph('DELETE', `${creds.wabaId}/product_catalogs`, creds.accessToken, { catalog_id: prev.catalogId });
      }
    }
    await this.saveState(row, state);
    return this.view({ ...row, metadata: { ...(row.metadata || {}), commerce: state } });
  }

  // ---------- sending ----------

  /** The Cloud API number a chat is on (last message that names a number), when its catalog is linked. */
  private async numberForConversation(organizationId: string, conversationId: string, wanted?: string | null) {
    const rows = await this.cloudNumbers(organizationId);
    if (!rows.length) throw new BadRequestException('Product messages need a WhatsApp Cloud API number. Connect one in Settings.');
    let providerInstanceId = wanted?.trim() || null;
    if (!providerInstanceId) {
      const [last] = await this.db
        .select({ metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            sql`coalesce(${messages.metadata}->>'providerInstanceId', '') <> ''`,
            sql`lower(coalesce(${messages.metadata}->>'deliveryStatus', '')) <> 'failed'`,
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      providerInstanceId = ((last?.metadata as Record<string, any> | null)?.providerInstanceId as string) || null;
    }
    const row = rows.find((r) => r.providerInstanceId === providerInstanceId || r.id === providerInstanceId);
    if (!row) {
      throw new BadRequestException('This chat is not on a WhatsApp Cloud API number. Product messages work only on Cloud API numbers.');
    }
    const commerce = readCommerceState(row.metadata?.commerce);
    if (!commerce.connected || !commerce.catalogId) {
      throw new BadRequestException(`The catalog is not connected to ${row.name} yet. Connect it in Meta Ads settings → WhatsApp catalog.`);
    }
    return { row, commerce };
  }

  /** Can a chat take product messages right now? (drives the inbox button; never throws). */
  async availability(organizationId: string, conversationId: string): Promise<{ available: boolean; reason: string | null }> {
    try {
      await this.numberForConversation(organizationId, conversationId);
      return { available: true, reason: null };
    } catch (err) {
      return { available: false, reason: (err as Error).message };
    }
  }

  /**
   * Send a single-product, multi-product or catalog message into a chat and show it in the inbox.
   * `sender` is the member's user id, or 'ai' for the chat AI.
   */
  async send(organizationId: string, sender: string, input: SendCommerceInput, scope?: RequestScope) {
    const [conv] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, input.conversationId),
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (!conv) throw new NotFoundException('Conversation not found');
    if (scope) {
      const team = await resolveTeamDataScope(this.db, organizationId, scope);
      if (!canAccessAssignedUser(team, conv.assignedUserId)) throw new NotFoundException('Conversation not found');
    }
    if (conv.blockedAt) throw new BadRequestException('This contact is blocked');
    const { row, commerce } = await this.numberForConversation(organizationId, conv.id, input.providerInstanceId);
    const creds = await this.credentials(organizationId, row);

    const ids = [...new Set((input.productIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (!input.catalog && !ids.length) throw new BadRequestException('Pick at least one product');
    if (ids.length > MAX_PRODUCTS_PER_MESSAGE) {
      throw new BadRequestException(`WhatsApp shows at most ${MAX_PRODUCTS_PER_MESSAGE} products in one message`);
    }
    const rows = ids.length
      ? await this.db
          .select({
            id: products.id,
            name: products.name,
            basePrice: products.basePrice,
            currency: products.currency,
            category: productCategories.name,
          })
          .from(products)
          .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
          .where(
            and(
              eq(products.organizationId, organizationId),
              inArray(products.id, ids),
              eq(products.isActive, true),
              isNull(products.deletedAt),
            ),
          )
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const picked = ids.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : []));
    if (ids.length && !picked.length) throw new BadRequestException('Those products were not found (or are switched off)');

    let interactive: Record<string, unknown>;
    let kind: 'product' | 'product_list' | 'catalog';
    try {
      if (picked.length) {
        interactive = buildProductMessage({
          catalogId: commerce.catalogId!,
          products: picked.map((p) => ({ retailerId: p.id, section: p.category })),
          body: input.body,
          header: input.header,
          footer: input.footer,
        });
        kind = picked.length === 1 ? 'product' : 'product_list';
      } else {
        const [thumb] = await this.db
          .select({ id: products.id })
          .from(products)
          .innerJoin(productMedia, eq(productMedia.productId, products.id))
          .where(and(eq(products.organizationId, organizationId), eq(products.isActive, true), isNull(products.deletedAt)))
          .limit(1);
        interactive = buildCatalogMessage({ body: input.body, footer: input.footer, thumbnailRetailerId: thumb?.id });
        kind = 'catalog';
      }
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }

    let providerMessageId: string | null = null;
    try {
      const res: any = await this.cloud.sendInteractive(creds, conv.customerPhone, interactive);
      if (res?.skipped) throw new BadRequestException('WhatsApp Cloud API is switched off on this server');
      providerMessageId = res?.messages?.[0]?.id ? String(res.messages[0].id) : null;
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      const msg = metaGraphErrorMessage(err);
      this.logger.warn(`Product message to ${conv.id} failed: ${msg}`);
      throw new BadRequestException(
        /131047|re-?engagement|24 hours/i.test(msg)
          ? 'The customer has not written in the last 24 hours, so WhatsApp only allows a template now.'
          : /131009|product.*not found|catalog/i.test(msg)
            ? `${msg} — check that the products are in the Meta catalog (run the catalog sync) and the catalog is connected to this number.`
            : msg,
      );
    }

    const bodyText = String(input.body || '').trim();
    const content =
      kind === 'catalog'
        ? [bodyText || 'See our full catalog here.', '[Catalog]'].join('\n')
        : [bodyText, ...picked.map((p) => `- ${p.name}`)].filter(Boolean).join('\n');
    const now = new Date();
    const [message] = await this.db
      .insert(messages)
      .values({
        organizationId,
        conversationId: conv.id,
        senderType: sender === 'ai' ? 'ai' : 'user',
        content,
        isInternal: false,
        metadata: {
          channel: 'whatsapp',
          providerInstanceId: row.providerInstanceId,
          ...(providerMessageId
            ? { providerMessageId, messageId: providerMessageId, providerMessageIds: [providerMessageId] }
            : {}),
          deliveryStatus: 'sent',
          deliveryStatusAt: now.toISOString(),
          ...(sender === 'ai' ? {} : { sentBy: sender }),
          commerce: {
            kind,
            catalogId: commerce.catalogId,
            products: picked.map((p) => ({ id: p.id, name: p.name, price: p.basePrice, currency: p.currency })),
          },
        },
      })
      .returning();
    await this.db
      .update(conversations)
      .set({ lastMessageAt: now, updatedAt: now })
      .where(eq(conversations.id, conv.id));
    this.realtime.emitConversationEvent(organizationId, conv.id, 'message_created', {
      conversationId: conv.id,
      message,
    });
    return { ok: true, id: message.id, kind, products: picked.length, providerMessageId };
  }
}
