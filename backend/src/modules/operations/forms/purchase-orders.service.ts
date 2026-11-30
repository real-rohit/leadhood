import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsPurchaseOrderLines,
  opsPurchaseOrders,
  opsStockItems,
  opsStockLocations,
} from '../../../core/database/schema/operations.js';
import { OpsStockService, baseUnit } from './stock.service.js';

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** Days of use a reorder covers when the item has no lead time set. */
const DEFAULT_COVER_DAYS = 15;

/**
 * Reorder suggestions and purchase orders. Nothing is ever sent to a supplier by the
 * system: an approved order gives the owner the message text and a WhatsApp link to
 * send from their own phone. Goods are received against the order, which fills stock.
 */
@Injectable()
export class OpsPurchaseOrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly stock: OpsStockService,
  ) {}

  /**
   * Items that need buying: at/below the reorder level, or running out within their
   * lead time. Suggested qty covers lead time + DEFAULT_COVER_DAYS of use, at least
   * back up to twice the reorder level. Last supplier and rate come from history.
   */
  async suggestions(orgId: string) {
    const { items } = await this.stock.overview(orgId);
    const open = (await this.db.db.execute(sql`
      select l.item_id, sum(l.qty - l.received_qty)::float as pending
      from ops_purchase_order_lines l
      join ops_purchase_orders o on o.id = l.order_id
      where o.organization_id = ${orgId} and o.status in ('draft', 'approved', 'partly_received')
      group by l.item_id
    `)) as unknown as { item_id: string; pending: number }[];
    const pendingBy = new Map(open.map((r) => [r.item_id, num(r.pending)]));
    const out = [];
    for (const item of items) {
      const onHand = num(item.onHand);
      const level = item.reorderLevel == null ? null : num(item.reorderLevel);
      const perDay = item.out30 / 30;
      const lead = (item as { leadDays?: number | null }).leadDays ?? 7;
      const low = (level != null && onHand <= level) || (perDay > 0 && onHand / perDay <= lead);
      if (!low) continue;
      const pending = pendingBy.get(item.id) ?? 0;
      const cover = perDay * (lead + DEFAULT_COVER_DAYS);
      const target = Math.max(cover, level != null ? level * 2 : 0);
      const qty = Math.max(0, Math.ceil((target - onHand - pending) * 1000) / 1000);
      const rates = await this.stock.rateHistory(orgId, item.id);
      const last = rates.vendors[0];
      out.push({
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        onHand,
        reorderLevel: level,
        daysLeft: item.daysLeft,
        pending,
        suggestedQty: qty,
        vendorName: last && last.vendor !== 'No vendor' ? last.vendor : null,
        lastRate: last?.rate ?? num(item.avgRate),
      });
    }
    return out.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  }

  async list(orgId: string, status?: string) {
    const orders = await this.db.db
      .select()
      .from(opsPurchaseOrders)
      .where(
        and(
          eq(opsPurchaseOrders.organizationId, orgId),
          status ? eq(opsPurchaseOrders.status, status) : sql`true`,
        ),
      )
      .orderBy(desc(opsPurchaseOrders.createdAt))
      .limit(200);
    if (!orders.length) return [];
    const lines = await this.lines(orders.map((o) => o.id));
    return orders.map((o) => this.view(o, lines.filter((l) => l.orderId === o.id)));
  }

  async get(orgId: string, id: string) {
    const order = await this.find(orgId, id);
    return this.view(order, await this.lines([order.id]));
  }

  async create(
    orgId: string,
    userId: string | null,
    body: {
      vendorName: string;
      vendorPhone?: string;
      locationId?: string | null;
      note?: string;
      expectedOn?: string | null;
      lines: { itemId: string; qty: number; rate?: number }[];
    },
  ) {
    const vendorName = (body.vendorName ?? '').trim().slice(0, 160);
    if (!vendorName) throw new BadRequestException('Enter the supplier');
    const lines = await this.cleanLines(orgId, body.lines);
    const number = await this.nextNumber(orgId);
    const [order] = await this.db.db
      .insert(opsPurchaseOrders)
      .values({
        organizationId: orgId,
        number,
        vendorName,
        vendorPhone: body.vendorPhone?.replace(/[^\d+]/g, '').slice(0, 32) || null,
        locationId: await this.locationOrNull(orgId, body.locationId),
        note: body.note?.trim().slice(0, 500) || null,
        expectedOn: /^\d{4}-\d{2}-\d{2}$/.test(body.expectedOn ?? '') ? body.expectedOn! : null,
        createdBy: userId,
      })
      .returning();
    await this.db.db
      .insert(opsPurchaseOrderLines)
      .values(lines.map((l) => ({ orderId: order.id, itemId: l.itemId, qty: l.qty.toFixed(3), rate: l.rate.toFixed(2) })));
    return this.get(orgId, order.id);
  }

  /** Edit a draft (supplier, lines, note). Approved orders are fixed. */
  async update(
    orgId: string,
    id: string,
    body: {
      vendorName?: string;
      vendorPhone?: string;
      locationId?: string | null;
      note?: string;
      expectedOn?: string | null;
      lines?: { itemId: string; qty: number; rate?: number }[];
    },
  ) {
    const order = await this.find(orgId, id);
    if (order.status !== 'draft') throw new BadRequestException('Only a draft order can be changed');
    await this.db.db
      .update(opsPurchaseOrders)
      .set({
        vendorName: body.vendorName?.trim().slice(0, 160) || order.vendorName,
        vendorPhone:
          body.vendorPhone === undefined ? order.vendorPhone : body.vendorPhone.replace(/[^\d+]/g, '').slice(0, 32) || null,
        locationId: body.locationId === undefined ? order.locationId : await this.locationOrNull(orgId, body.locationId),
        note: body.note === undefined ? order.note : body.note.trim().slice(0, 500) || null,
        expectedOn:
          body.expectedOn === undefined
            ? order.expectedOn
            : /^\d{4}-\d{2}-\d{2}$/.test(body.expectedOn ?? '')
              ? body.expectedOn
              : null,
        updatedAt: new Date(),
      })
      .where(eq(opsPurchaseOrders.id, id));
    if (body.lines) {
      const lines = await this.cleanLines(orgId, body.lines);
      await this.db.db.delete(opsPurchaseOrderLines).where(eq(opsPurchaseOrderLines.orderId, id));
      await this.db.db
        .insert(opsPurchaseOrderLines)
        .values(lines.map((l) => ({ orderId: id, itemId: l.itemId, qty: l.qty.toFixed(3), rate: l.rate.toFixed(2) })));
    }
    return this.get(orgId, id);
  }

  /** Owner / admin approves a draft. Returns the message to send to the supplier. */
  async approve(orgId: string, id: string, userId: string | null, role: string) {
    if (!['owner', 'admin'].includes(role)) throw new ForbiddenException('Only the owner or an admin can approve an order');
    const order = await this.find(orgId, id);
    if (order.status !== 'draft') throw new BadRequestException('This order is already approved');
    await this.db.db
      .update(opsPurchaseOrders)
      .set({ status: 'approved', approvedBy: userId, approvedAt: new Date(), updatedAt: new Date() })
      .where(eq(opsPurchaseOrders.id, id));
    return this.get(orgId, id);
  }

  async cancel(orgId: string, id: string) {
    const order = await this.find(orgId, id);
    if (['received', 'cancelled'].includes(order.status)) throw new BadRequestException('This order is closed');
    await this.db.db
      .update(opsPurchaseOrders)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(eq(opsPurchaseOrders.id, id));
    return this.get(orgId, id);
  }

  /** Goods arrived: each line received fills stock at the order location as a purchase. */
  async receive(
    orgId: string,
    id: string,
    body: { billNo?: string; lines: { lineId: string; qty: number; rate?: number; lotCode?: string }[] },
    actorId?: string | null,
  ) {
    const order = await this.find(orgId, id);
    if (!['approved', 'partly_received'].includes(order.status)) {
      throw new BadRequestException('Approve the order before receiving goods');
    }
    const lines = await this.lines([id]);
    let any = false;
    for (const r of body.lines ?? []) {
      const line = lines.find((l) => l.id === r.lineId);
      const qty = Number(r.qty);
      if (!line || !(qty > 0)) continue;
      const rate = r.rate == null || r.rate === ('' as unknown) ? num(line.rate) : Number(r.rate);
      await this.stock.purchase(orgId, line.itemId, qty, rate, `${order.number}`, {
        kind: 'purchase',
        reason: order.number,
        vendorName: order.vendorName,
        billNo: body.billNo,
        locationId: order.locationId,
        lotCode: r.lotCode,
      });
      await this.db.db
        .update(opsPurchaseOrderLines)
        .set({ receivedQty: (num(line.receivedQty) + qty).toFixed(3) })
        .where(eq(opsPurchaseOrderLines.id, line.id));
      any = true;
    }
    if (!any) throw new BadRequestException('Enter the quantity received');
    const after = await this.lines([id]);
    const done = after.every((l) => num(l.receivedQty) + 0.0005 >= num(l.qty));
    await this.db.db
      .update(opsPurchaseOrders)
      .set({ status: done ? 'received' : 'partly_received', updatedAt: new Date() })
      .where(eq(opsPurchaseOrders.id, id));
    void actorId;
    return this.get(orgId, id);
  }

  // ---- helpers ----

  private async find(orgId: string, id: string) {
    const [order] = await this.db.db
      .select()
      .from(opsPurchaseOrders)
      .where(and(eq(opsPurchaseOrders.id, id), eq(opsPurchaseOrders.organizationId, orgId)))
      .limit(1);
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async lines(orderIds: string[]) {
    return this.db.db
      .select({
        id: opsPurchaseOrderLines.id,
        orderId: opsPurchaseOrderLines.orderId,
        itemId: opsPurchaseOrderLines.itemId,
        itemName: opsStockItems.name,
        unit: opsStockItems.unit,
        qty: opsPurchaseOrderLines.qty,
        rate: opsPurchaseOrderLines.rate,
        receivedQty: opsPurchaseOrderLines.receivedQty,
      })
      .from(opsPurchaseOrderLines)
      .innerJoin(opsStockItems, eq(opsStockItems.id, opsPurchaseOrderLines.itemId))
      .where(inArray(opsPurchaseOrderLines.orderId, orderIds));
  }

  private view(
    order: typeof opsPurchaseOrders.$inferSelect,
    lines: Awaited<ReturnType<OpsPurchaseOrdersService['lines']>>,
  ) {
    const rows = lines.map((l) => ({
      ...l,
      unit: baseUnit(l.unit),
      qty: num(l.qty),
      rate: num(l.rate),
      receivedQty: num(l.receivedQty),
    }));
    const total = rows.reduce((s, l) => s + l.qty * l.rate, 0);
    const message = [
      `Purchase order ${order.number}`,
      ...rows.map((l) => `- ${l.itemName}: ${l.qty} ${l.unit}${l.rate ? ` @ ₹${l.rate}` : ''}`),
      order.expectedOn ? `Needed by ${order.expectedOn}` : '',
      order.note ?? '',
    ]
      .filter(Boolean)
      .join('\n');
    const phone = (order.vendorPhone ?? '').replace(/\D/g, '');
    return {
      ...order,
      lines: rows,
      total: Math.round(total * 100) / 100,
      message,
      whatsappUrl:
        order.status !== 'draft' && phone ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : null,
    };
  }

  private async cleanLines(orgId: string, raw: { itemId: string; qty: number; rate?: number }[] | undefined) {
    const lines = (raw ?? [])
      .map((l) => ({ itemId: String(l.itemId ?? ''), qty: Number(l.qty), rate: Number(l.rate ?? 0) }))
      .filter((l) => l.itemId && l.qty > 0 && l.rate >= 0);
    if (!lines.length) throw new BadRequestException('Add at least one item');
    const ids = [...new Set(lines.map((l) => l.itemId))];
    const found = await this.db.db
      .select({ id: opsStockItems.id })
      .from(opsStockItems)
      .where(and(eq(opsStockItems.organizationId, orgId), inArray(opsStockItems.id, ids)));
    if (found.length !== ids.length) throw new BadRequestException('Item not found');
    return lines;
  }

  private async locationOrNull(orgId: string, id?: string | null) {
    if (!id) return null;
    const [row] = await this.db.db
      .select({ id: opsStockLocations.id })
      .from(opsStockLocations)
      .where(and(eq(opsStockLocations.id, id), eq(opsStockLocations.organizationId, orgId)))
      .limit(1);
    if (!row) throw new NotFoundException('Location not found');
    return row.id;
  }

  private async nextNumber(orgId: string) {
    const [row] = (await this.db.db.execute(sql`
      select count(*)::int as n from ops_purchase_orders where organization_id = ${orgId}
    `)) as unknown as { n: number }[];
    return `PO-${String((row?.n ?? 0) + 1).padStart(4, '0')}`;
  }
}
