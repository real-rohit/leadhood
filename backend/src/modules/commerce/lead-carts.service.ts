import { BadRequestException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leadCarts, type LeadCartItem } from '../../core/database/schema/commerce.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { proformaInvoices } from '../../core/database/schema/documents.js';
import { leads } from '../../core/database/schema/leads.js';
import { products } from '../../core/database/schema/products.js';
import {
  assignedUserCondition,
  canAccessAssignedUser,
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  WHATSAPP_ORDER_RECEIVED_EVENT,
  type WhatsAppOrderReceivedEvent,
} from '../../shared/events/commerce.event.js';
import { ProformaService } from '../documents/proforma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  cartOrderStatus,
  cartToProformaPicks,
  orderCurrency,
  orderSummaryText,
  orderTotal,
} from './whatsapp-commerce.util.js';

type CartRow = typeof leadCarts.$inferSelect;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface CartItemInput {
  productId?: string;
  retailerId?: string;
  name?: string;
  quantity?: number;
  unitPrice?: number | null;
  unit?: string | null;
}

/**
 * Carts on leads (Meta 360 WS6): one per WhatsApp order message (or made by hand), turned into a
 * draft proforma invoice by the team. From there the usual PI flow runs: approve → send → payment →
 * Conversions API Purchase.
 */
@Injectable()
export class LeadCartsService {
  private readonly logger = new Logger(LeadCartsService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => ProformaService))
    private readonly proformas: ProformaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------- access ----------

  private async leadFor(organizationId: string, leadId: string, scope?: RequestScope) {
    const [lead] = await this.db
      .select({ id: leads.id, name: leads.name, assignedUserId: leads.assignedUserId, conversationId: leads.conversationId })
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId), isNull(leads.deletedAt)));
    if (!lead) throw new NotFoundException('Lead not found');
    if (scope) {
      const team = await resolveTeamDataScope(this.db, organizationId, scope);
      if (!canAccessAssignedUser(team, lead.assignedUserId)) throw new NotFoundException('Lead not found');
    }
    return lead;
  }

  private async load(organizationId: string, id: string, scope?: RequestScope): Promise<CartRow> {
    const [row] = await this.db
      .select()
      .from(leadCarts)
      .where(and(eq(leadCarts.organizationId, organizationId), eq(leadCarts.id, id)));
    if (!row) throw new NotFoundException('Cart not found');
    await this.leadFor(organizationId, row.leadId, scope);
    return row;
  }

  // ---------- read ----------

  private async decorate(organizationId: string, rows: CartRow[]) {
    const piIds = [...new Set(rows.map((r) => r.proformaId).filter((x): x is string => !!x))];
    const pis = piIds.length
      ? await this.db
          .select({
            id: proformaInvoices.id,
            number: proformaInvoices.number,
            status: proformaInvoices.status,
            currency: proformaInvoices.currency,
            grandTotal: proformaInvoices.grandTotal,
            receivedTotal: proformaInvoices.receivedTotal,
            deletedAt: proformaInvoices.deletedAt,
          })
          .from(proformaInvoices)
          .where(and(eq(proformaInvoices.organizationId, organizationId), inArray(proformaInvoices.id, piIds)))
      : [];
    const byId = new Map(pis.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
    return rows.map((r) => {
      const pi = r.proformaId ? byId.get(r.proformaId) ?? null : null;
      return {
        id: r.id,
        leadId: r.leadId,
        conversationId: r.conversationId,
        source: r.source,
        status: r.status,
        orderStatus: cartOrderStatus(r, pi),
        items: r.items,
        note: r.note,
        currency: r.currency,
        total: Number(r.total) || 0,
        proforma: pi
          ? {
              id: pi.id,
              number: pi.number,
              status: pi.status,
              currency: pi.currency,
              grandTotal: Number(pi.grandTotal) || 0,
              received: Number(pi.receivedTotal) || 0,
            }
          : null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });
  }

  /** Carts of one lead, or (no leadId) the newest carts the caller may see. */
  async list(
    organizationId: string,
    scope: RequestScope | undefined,
    f: { leadId?: string; status?: string; limit?: number } = {},
  ) {
    const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
    const where = [eq(leadCarts.organizationId, organizationId)];
    if (f.leadId) {
      await this.leadFor(organizationId, f.leadId, scope);
      where.push(eq(leadCarts.leadId, f.leadId));
    }
    if (f.status && ['open', 'converted', 'cancelled'].includes(f.status)) {
      where.push(eq(leadCarts.status, f.status as CartRow['status']));
    }
    let rows: CartRow[];
    if (f.leadId || !scope) {
      rows = await this.db.select().from(leadCarts).where(and(...where)).orderBy(desc(leadCarts.createdAt)).limit(limit);
    } else {
      const team = await resolveTeamDataScope(this.db, organizationId, scope);
      const mine = assignedUserCondition(leads.assignedUserId, team);
      const joined = await this.db
        .select({ cart: leadCarts })
        .from(leadCarts)
        .innerJoin(leads, eq(leads.id, leadCarts.leadId))
        .where(and(...where, isNull(leads.deletedAt), ...(mine ? [mine] : [])))
        .orderBy(desc(leadCarts.createdAt))
        .limit(limit);
      rows = joined.map((j) => j.cart);
    }
    return this.decorate(organizationId, rows);
  }

  async get(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    return (await this.decorate(organizationId, [row]))[0];
  }

  // ---------- write ----------

  /** Sent lines → saved lines: names, prices and units come from the CRM product when there is one. */
  private async resolveItems(organizationId: string, input: CartItemInput[]): Promise<LeadCartItem[]> {
    const wanted = (Array.isArray(input) ? input : [])
      .map((i) => ({ ...i, key: String(i?.productId || i?.retailerId || '').trim() }))
      .filter((i) => i.key || String(i.name || '').trim());
    const ids = [...new Set(wanted.map((i) => i.key).filter((k) => UUID_RE.test(k)))];
    const rows = ids.length
      ? await this.db
          .select({ id: products.id, name: products.name, basePrice: products.basePrice, currency: products.currency, unit: products.unit })
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids), isNull(products.deletedAt)))
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: LeadCartItem[] = [];
    for (const i of wanted) {
      const quantity = Number(i.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      const p = byId.get(i.key);
      const sentPrice = i.unitPrice != null && Number.isFinite(Number(i.unitPrice)) ? Number(i.unitPrice) : null;
      const crmPrice = p && Number(p.basePrice) > 0 ? Number(p.basePrice) : null;
      out.push({
        retailerId: i.key || String(i.name || '').trim().slice(0, 100),
        productId: p?.id ?? null,
        name: (p?.name || String(i.name || '').trim() || 'Product').slice(0, 300),
        quantity,
        unitPrice: sentPrice ?? crmPrice,
        currency: p?.currency || null,
        unit: i.unit?.trim() || p?.unit || null,
      });
    }
    return out;
  }

  /** A customer pressed "Place order" in WhatsApp: keep the order as a cart on the lead. */
  @OnEvent(WHATSAPP_ORDER_RECEIVED_EVENT, { async: true })
  async onWhatsAppOrder(e: WhatsAppOrderReceivedEvent) {
    try {
      await this.createFromOrder(e);
    } catch (err) {
      this.logger.warn(`Order → cart failed for message ${e.messageId}: ${(err as Error).message}`);
    }
  }

  async createFromOrder(e: WhatsAppOrderReceivedEvent) {
    let leadId = e.leadId || null;
    if (!leadId) {
      const [conv] = await this.db
        .select({ activeLeadId: conversations.activeLeadId })
        .from(conversations)
        .where(and(eq(conversations.id, e.conversationId), eq(conversations.organizationId, e.organizationId)))
        .limit(1);
      leadId = conv?.activeLeadId ?? null;
    }
    if (!leadId) {
      const [lead] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.organizationId, e.organizationId), eq(leads.conversationId, e.conversationId), isNull(leads.deletedAt)))
        .orderBy(desc(leads.createdAt))
        .limit(1);
      leadId = lead?.id ?? null;
    }
    if (!leadId) {
      this.logger.warn(`Order message ${e.messageId} has no lead yet; cart not made`);
      return null;
    }
    const lead = await this.leadFor(e.organizationId, leadId);
    const resolved = await this.resolveItems(
      e.organizationId,
      e.order.items.map((i) => ({ retailerId: i.retailerId, quantity: i.quantity, unitPrice: i.unitPrice })),
    );
    // The order's own currency wins over the product's (it is what the customer saw).
    const items = resolved.map((r) => {
      const line = e.order.items.find((i) => i.retailerId === r.retailerId);
      return { ...r, currency: line?.currency || r.currency };
    });
    if (!items.length) return null;
    const [cart] = await this.db
      .insert(leadCarts)
      .values({
        organizationId: e.organizationId,
        leadId,
        conversationId: e.conversationId,
        source: 'whatsapp_order',
        status: 'open',
        providerMessageId: e.providerMessageId,
        catalogId: e.order.catalogId,
        items,
        note: e.order.text || null,
        currency: orderCurrency(items),
        total: String(orderTotal(items)),
      })
      .onConflictDoNothing()
      .returning();
    if (!cart) return null; // the same order message again

    // The chat bubble (and the AI's history) names the products instead of bare catalog ids.
    const names = new Map(items.map((i) => [i.retailerId, i.name]));
    await this.db
      .update(messages)
      .set({
        content: orderSummaryText(e.order, names),
        metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || jsonb_build_object('cartId', ${cart.id}::text)`,
        updatedAt: new Date(),
      })
      .where(and(eq(messages.id, e.messageId), eq(messages.organizationId, e.organizationId)))
      .catch((err: Error) => this.logger.warn(`Order message text update failed: ${err.message}`));

    this.realtime.emitConversationEvent(e.organizationId, e.conversationId, 'cart_updated', {
      conversationId: e.conversationId,
      leadId,
      cartId: cart.id,
    });
    if (lead.assignedUserId) {
      const count = items.reduce((s, i) => s + i.quantity, 0);
      await this.notifications
        .createNotification(
          e.organizationId,
          lead.assignedUserId,
          'New order from chat',
          `${lead.name || 'A customer'} placed an order for ${count} ${count === 1 ? 'item' : 'items'} on WhatsApp. Open the chat to make the proforma invoice.`,
          'workflow_alert',
          { leadId, conversationId: e.conversationId, cartId: cart.id, kind: 'chat_order' },
        )
        .catch((err: Error) => this.logger.warn(`Order notify failed: ${err.message}`));
    }
    return cart;
  }

  /** A cart made by the team (or their AI) from picked products. */
  async createManual(
    organizationId: string,
    scope: RequestScope,
    dto: { leadId: string; items: CartItemInput[]; note?: string },
  ) {
    const lead = await this.leadFor(organizationId, dto.leadId, scope);
    const items = await this.resolveItems(organizationId, dto.items);
    if (!items.length) throw new BadRequestException('Add at least one product with a quantity');
    const [cart] = await this.db
      .insert(leadCarts)
      .values({
        organizationId,
        leadId: lead.id,
        conversationId: lead.conversationId,
        source: 'manual',
        status: 'open',
        items,
        note: dto.note?.trim().slice(0, 1000) || null,
        currency: orderCurrency(items),
        total: String(orderTotal(items)),
        createdBy: UUID_RE.test(scope.userId) ? scope.userId : null,
      })
      .returning();
    return this.get(organizationId, cart.id, scope);
  }

  /** Change an open cart's lines / note, cancel it, or reopen a cancelled one. */
  async update(
    organizationId: string,
    id: string,
    scope: RequestScope,
    dto: { items?: CartItemInput[]; note?: string; status?: string },
  ) {
    const row = await this.load(organizationId, id, scope);
    if (row.status === 'converted') {
      throw new BadRequestException('This cart already became a proforma invoice. Change the invoice instead.');
    }
    const set: Partial<CartRow> = { updatedAt: new Date() };
    if (dto.status !== undefined) {
      if (dto.status !== 'cancelled' && dto.status !== 'open') throw new BadRequestException('status must be open or cancelled');
      set.status = dto.status;
    }
    if (dto.items !== undefined) {
      const items = await this.resolveItems(organizationId, dto.items);
      if (!items.length) throw new BadRequestException('A cart needs at least one product. Cancel it instead.');
      set.items = items;
      set.currency = orderCurrency(items);
      set.total = String(orderTotal(items));
    }
    if (dto.note !== undefined) set.note = dto.note.trim().slice(0, 1000) || null;
    await this.db.update(leadCarts).set(set).where(eq(leadCarts.id, row.id));
    return this.get(organizationId, id, scope);
  }

  /**
   * Cart → DRAFT proforma invoice on the lead (buyer and terms from the lead and template, lines
   * from the cart at CRM catalog rates). Nothing is sent: the team checks, approves and sends it.
   */
  async convertToProforma(organizationId: string, id: string, scope: RequestScope, dto: { templateId?: string } = {}) {
    const row = await this.load(organizationId, id, scope);
    if (row.status === 'cancelled') throw new BadRequestException('This cart was cancelled. Reopen it first.');
    if (row.status === 'converted' && row.proformaId) {
      const [pi] = await this.db
        .select({ id: proformaInvoices.id })
        .from(proformaInvoices)
        .where(and(eq(proformaInvoices.id, row.proformaId), isNull(proformaInvoices.deletedAt)));
      if (pi) throw new BadRequestException('This cart already has a proforma invoice.');
    }
    const picks = cartToProformaPicks(row.items);
    if (!picks.length) throw new BadRequestException('This cart has no products');
    const pi = await this.proformas.createFromPicks(organizationId, row.leadId, picks, {
      createdBy: UUID_RE.test(scope.userId) ? scope.userId : null,
      templateId: dto.templateId,
      notes: row.note ? `Customer note with the order: ${row.note}` : undefined,
    });
    await this.db
      .update(leadCarts)
      .set({ status: 'converted', proformaId: pi.id, updatedAt: new Date() })
      .where(eq(leadCarts.id, row.id));
    if (row.conversationId) {
      this.realtime.emitConversationEvent(organizationId, row.conversationId, 'cart_updated', {
        conversationId: row.conversationId,
        leadId: row.leadId,
        cartId: row.id,
      });
    }
    return { cart: await this.get(organizationId, id, scope), proformaId: pi.id };
  }
}
