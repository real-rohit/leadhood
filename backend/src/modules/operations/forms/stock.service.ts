import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { organizations } from '../../../core/database/schema/organizations.js';
import { and, asc, desc, eq, ilike, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsFormEvents,
  opsForms,
  opsFormSubmissions,
  opsStockItems,
  opsStockLinks,
  opsStockMoves,
  opsUnits,
  opsCostKeys,
  opsStockLocations,
  opsStockBalances,
  opsStockLots,
  type OpsFieldDefinition,
  type OpsFormEventType,
} from '../../../core/database/schema/operations.js';
import { stockUseEditDiff } from './submission-edit.util.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { NotificationsService } from '../../notifications/notifications.service.js';

/**
 * Stock defaults, in one place so an org setting can replace them later.
 * - STOCK_DEFAULT_UNIT: unit for a stock item created without one (and the
 *   receipt form's qty unit when no item exists yet). Weight in kg was the
 *   original behaviour; kept so existing items/forms read the same.
 * - STOCK_QTY_FIELD_HINT: when guessing which number column of an imported bill
 *   is the quantity (after an explicit "billed" column), labels/keys matching this
 *   win; otherwise the first number column is used. English + common Hinglish
 *   words ("kitna"); nothing industry-specific.
 * The unit catalogue below (mg/gram/kg/quintal/ton, sqft/sqm…) is generic units.
 */
export const STOCK_DEFAULT_UNIT = 'kg';
/** Fired once per low-stock crossing; Task Engine sends it on WhatsApp. */
export const OPS_STOCK_LOW_EVENT = 'operations.stock.low';
export interface OpsStockLowEvent {
  orgId: string;
  itemId: string;
  itemName: string;
  onHand: number;
  level: number;
  unit: string;
  userIds: string[];
}
export const STOCK_QTY_FIELD_HINT = /qty|quantity|shipped|kitna|weight|net/i;

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** How many kilograms one of this unit is. Unknown names stay as 1 of themselves. */
const KG: Record<string, number> = {
  kg: 1,
  kgs: 1,
  kilo: 1,
  kilogram: 1,
  g: 0.001,
  gm: 0.001,
  gram: 0.001,
  grams: 0.001,
  mg: 0.000001,
  ton: 1000,
  tonne: 1000,
  mt: 1000,
  quintal: 100,
};

function unitKey(unit: string) {
  return unit.trim().toLowerCase();
}

export function baseUnit(unit: string) {
  return unit.split(/[,|;]/).map((part) => part.trim()).find(Boolean) || STOCK_DEFAULT_UNIT;
}

export type UnitRow = {
  code: string;
  label: string;
  family: string;
  factor: string;
  aliases: string[] | null;
};

type LatestMoveRow = {
  item_id: string;
  direction: 'in' | 'out';
  qty: string;
  rate: string;
  note: string | null;
  created_at: Date;
};

/** Convert a worker's qty into the stock item's unit, using the org unit list. */
export function toBaseQty(qty: number, fromUnit: string, stockUnit: string, catalog: UnitRow[] = []) {
  const base = baseUnit(stockUnit);
  const from = resolveUnit(fromUnit || base, catalog);
  const to = resolveUnit(base, catalog);
  if (from && to) {
    if (unitKey(from.code) === unitKey(to.code)) return qty;
    if (from.family !== to.family) {
      throw new BadRequestException(
        `Cannot convert "${from.label}" to "${to.label}" (different unit types)`,
      );
    }
    const fromFactor = num(from.factor);
    const toFactor = num(to.factor);
    if (!(fromFactor > 0) || !(toFactor > 0)) {
      throw new BadRequestException(
        `Unit "${from.code}" or "${to.code}" has an invalid conversion factor`,
      );
    }
    return (qty * fromFactor) / toFactor;
  }
  const fromKey = unitKey(fromUnit || base);
  const toKey = unitKey(base);
  if (fromKey === toKey) return qty;
  const fromKg = KG[fromKey];
  const toKg = KG[toKey];
  if (fromKg == null || !toKg) {
    throw new BadRequestException(
      `Cannot convert "${fromUnit}" to "${base}"`,
    );
  }
  return (qty * fromKg) / toKg;
}

function resolveUnit(raw: string, catalog: UnitRow[]) {
  const key = unitKey(raw);
  if (!key) return undefined;
  return catalog.find((unit) => {
    if (unitKey(unit.code) === key || unitKey(unit.label) === key) return true;
    return (unit.aliases ?? []).some((alias) => unitKey(alias) === key);
  });
}

function leafKeys(
  fields: OpsFieldDefinition[] | undefined,
  out: { key: string; label: string; unit?: string }[],
) {
  for (const field of fields ?? []) {
    if (field.type === 'group' || field.fields?.length) {
      leafKeys(field.fields, out);
    }
    if (
      field.type === 'number' ||
      field.type === 'integer' ||
      field.type === 'text' ||
      field.type === 'formula'
    ) {
      out.push({ key: field.key, label: field.label || field.key, unit: field.unit });
    }
  }
}

/** Every answerable question (any type), for picking cost levels. */
function allLeafKeys(
  fields: OpsFieldDefinition[] | undefined,
  out: { key: string; label: string; type?: string }[],
) {
  for (const field of fields ?? []) {
    if (field.type === 'group' || field.fields?.length) {
      allLeafKeys(field.fields, out);
      if (field.type === 'group') continue;
    }
    out.push({ key: field.key, label: field.label || field.key, type: field.type });
  }
}

@Injectable()
export class OpsStockService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * After stock changes: at or below the reorder level, owners and admins get one
   * bell + phone alert; it re-arms once stock is above the level again.
   * Never throws: a failed alert must not undo a stock change.
   */
  private async checkLow(orgId: string, itemId: string) {
    try {
      const [item] = await this.db.db
        .select()
        .from(opsStockItems)
        .where(and(eq(opsStockItems.id, itemId), eq(opsStockItems.organizationId, orgId)))
        .limit(1);
      if (!item) return;
      const level = item.reorderLevel == null ? null : num(item.reorderLevel);
      const onHand = num(item.onHand);
      if (level == null || onHand > level) {
        if (item.lowAlertAt) {
          await this.db.db.update(opsStockItems).set({ lowAlertAt: null }).where(eq(opsStockItems.id, itemId));
        }
        return;
      }
      if (item.lowAlertAt) return;
      await this.db.db.update(opsStockItems).set({ lowAlertAt: new Date() }).where(eq(opsStockItems.id, itemId));
      const people = await this.db.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            inArray(organizationMemberships.role, ['owner', 'admin']),
          ),
        );
      const unit = baseUnit(item.unit);
      for (const p of people) {
        await this.notifications
          .createNotification(
            orgId,
            p.userId,
            `Low stock: ${item.name}`,
            `${item.name} is at ${onHand} ${unit}. Reorder level is ${level} ${unit}.`,
            'workflow_alert',
            { event: 'ops.stock_low', itemId },
          )
          .catch(() => undefined);
      }
      const [org] = await this.db.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const waOn = (org?.settings as Record<string, unknown> | null)?.opsStockAlertWhatsapp !== false;
      if (waOn && people.length) {
        const payload: OpsStockLowEvent = {
          orgId,
          itemId,
          itemName: item.name,
          onHand,
          level,
          unit,
          userIds: people.map((p) => p.userId),
        };
        this.events?.emit(OPS_STOCK_LOW_EVENT, payload);
      }
    } catch {
      // alerts are best effort
    }
  }

  // ---- locations, balances, lots ----

  /** The org's default godown ("Main"), created on first use. */
  async defaultLocationId(orgId: string): Promise<string> {
    const [row] = await this.db.db
      .select({ id: opsStockLocations.id })
      .from(opsStockLocations)
      .where(and(eq(opsStockLocations.organizationId, orgId), eq(opsStockLocations.isDefault, true)))
      .limit(1);
    if (row) return row.id;
    const [made] = await this.db.db
      .insert(opsStockLocations)
      .values({ organizationId: orgId, name: 'Main', isDefault: true })
      .onConflictDoUpdate({
        target: [opsStockLocations.organizationId, opsStockLocations.name],
        set: { isDefault: true },
      })
      .returning({ id: opsStockLocations.id });
    return made.id;
  }

  private async bumpBalance(orgId: string, itemId: string, locationId: string, delta: number) {
    if (!delta) return;
    await this.db.db.execute(sql`
      insert into ops_stock_balances (organization_id, item_id, location_id, on_hand)
      values (${orgId}, ${itemId}, ${locationId}, ${delta.toFixed(3)})
      on conflict (item_id, location_id)
      do update set on_hand = ops_stock_balances.on_hand + ${delta.toFixed(3)}::numeric, updated_at = now()
    `);
  }

  /** A lot-tracked item's new purchase becomes a lot; returns its id (null when not tracked). */
  private async lotIn(
    orgId: string,
    item: { id: string; trackLots: boolean },
    qty: number,
    rate: number,
    locationId: string,
    meta: { code?: string | null; vendorName?: string | null; billNo?: string | null } = {},
  ): Promise<string | null> {
    if (!item.trackLots || !(qty > 0)) return null;
    const d = new Date();
    const auto = `L-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(
      d.getDate(),
    ).padStart(2, '0')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const [lot] = await this.db.db
      .insert(opsStockLots)
      .values({
        organizationId: orgId,
        itemId: item.id,
        locationId,
        code: (meta.code?.trim() || meta.billNo?.trim() || auto).slice(0, 80),
        qtyIn: qty.toFixed(3),
        onHand: qty.toFixed(3),
        rate: rate.toFixed(2),
        vendorName: meta.vendorName?.trim().slice(0, 160) || null,
        billNo: meta.billNo?.trim().slice(0, 80) || null,
      })
      .returning({ id: opsStockLots.id });
    return lot.id;
  }

  /**
   * Split a take-out into parts. Untracked item: one part at the average rate.
   * Lot-tracked: oldest open lots first (at this location if it has any, else any),
   * each at its own rate; a chosen lot goes first. Anything beyond the lots is one
   * part at the average rate. Lots are drawn down here.
   */
  private async allocateOut(
    orgId: string,
    item: { id: string; trackLots: boolean; avgRate: string },
    qty: number,
    locationId: string,
    preferLotId?: string | null,
  ): Promise<{ lotId: string | null; qty: number; rate: number }[]> {
    const avg = num(item.avgRate);
    if (!item.trackLots || !(qty > 0)) return [{ lotId: null, qty, rate: avg }];
    const open = await this.db.db
      .select()
      .from(opsStockLots)
      .where(and(eq(opsStockLots.itemId, item.id), isNull(opsStockLots.closedAt)))
      .orderBy(asc(opsStockLots.receivedAt));
    const here = open.filter((l) => l.locationId === locationId);
    let pool = here.length ? here : open;
    if (preferLotId) {
      const chosen = open.find((l) => l.id === preferLotId);
      if (chosen) pool = [chosen, ...pool.filter((l) => l.id !== chosen.id)];
    }
    const parts: { lotId: string | null; qty: number; rate: number }[] = [];
    let left = qty;
    for (const lot of pool) {
      if (left <= 0.0005) break;
      const have = num(lot.onHand);
      if (have <= 0) continue;
      const take = Math.min(have, left);
      left -= take;
      const rest = have - take;
      await this.db.db
        .update(opsStockLots)
        .set({ onHand: rest.toFixed(3), closedAt: rest <= 0.0005 ? new Date() : null })
        .where(eq(opsStockLots.id, lot.id));
      parts.push({ lotId: lot.id, qty: take, rate: num(lot.rate) });
    }
    if (left > 0.0005) parts.push({ lotId: null, qty: left, rate: avg });
    return parts;
  }

  private async balanceAt(itemId: string, locationId: string) {
    const [row] = await this.db.db
      .select({ onHand: opsStockBalances.onHand })
      .from(opsStockBalances)
      .where(and(eq(opsStockBalances.itemId, itemId), eq(opsStockBalances.locationId, locationId)))
      .limit(1);
    return num(row?.onHand);
  }

  async listLocations(orgId: string) {
    await this.defaultLocationId(orgId);
    const rows = (await this.db.db.execute(sql`
      select l.id, l.name, l.is_default as "isDefault", l.archived_at as "archivedAt",
        count(b.id) filter (where b.on_hand <> 0)::int as items,
        coalesce(sum(b.on_hand * i.avg_rate), 0)::float as value
      from ops_stock_locations l
      left join ops_stock_balances b on b.location_id = l.id
      left join ops_stock_items i on i.id = b.item_id
      where l.organization_id = ${orgId}
      group by l.id
      order by l.is_default desc, l.name
    `)) as unknown as { id: string; name: string; isDefault: boolean; archivedAt: string | null; items: number; value: number }[];
    return rows.map((r) => ({ ...r, value: Math.round(num(r.value) * 100) / 100 }));
  }

  async saveLocation(
    orgId: string,
    body: { id?: string; name?: string; isDefault?: boolean; archived?: boolean },
    actorId?: string | null,
  ) {
    const name = (body.name ?? '').trim().slice(0, 120);
    if (!body.id) {
      if (!name) throw new BadRequestException('Enter a name');
      const [row] = await this.db.db
        .insert(opsStockLocations)
        .values({ organizationId: orgId, name })
        .returning();
      await this.log(orgId, actorId, 'stock_item_created', `Location ${name}`, null, { locationId: row.id });
      return row;
    }
    const [loc] = await this.db.db
      .select()
      .from(opsStockLocations)
      .where(and(eq(opsStockLocations.id, body.id), eq(opsStockLocations.organizationId, orgId)))
      .limit(1);
    if (!loc) throw new NotFoundException('Location not found');
    if (body.archived && loc.isDefault) throw new BadRequestException('The default location cannot be archived');
    if (body.archived) {
      const [left] = (await this.db.db.execute(sql`
        select count(*)::int as n from ops_stock_balances where location_id = ${loc.id} and on_hand <> 0
      `)) as unknown as { n: number }[];
      if (left?.n) throw new BadRequestException('Move the stock out of this location first');
    }
    if (body.isDefault) {
      await this.db.db
        .update(opsStockLocations)
        .set({ isDefault: false })
        .where(eq(opsStockLocations.organizationId, orgId));
    }
    const [row] = await this.db.db
      .update(opsStockLocations)
      .set({
        name: name || loc.name,
        isDefault: body.isDefault ?? loc.isDefault,
        archivedAt: body.archived === undefined ? loc.archivedAt : body.archived ? new Date() : null,
      })
      .where(eq(opsStockLocations.id, loc.id))
      .returning();
    await this.log(orgId, actorId, 'stock_item_updated', `Location ${row.name}`, null, { locationId: row.id });
    return row;
  }

  /** Per-item stock at each location (and open lots), for the item drawer. */
  async itemPlaces(orgId: string, itemId: string) {
    const balances = await this.db.db
      .select({
        locationId: opsStockBalances.locationId,
        name: opsStockLocations.name,
        onHand: opsStockBalances.onHand,
      })
      .from(opsStockBalances)
      .innerJoin(opsStockLocations, eq(opsStockLocations.id, opsStockBalances.locationId))
      .where(and(eq(opsStockBalances.organizationId, orgId), eq(opsStockBalances.itemId, itemId)))
      .orderBy(opsStockLocations.name);
    const lots = await this.db.db
      .select()
      .from(opsStockLots)
      .where(and(eq(opsStockLots.organizationId, orgId), eq(opsStockLots.itemId, itemId), isNull(opsStockLots.closedAt)))
      .orderBy(asc(opsStockLots.receivedAt));
    return {
      balances: balances.map((b) => ({ ...b, onHand: num(b.onHand) })),
      lots: lots.map((l) => ({
        id: l.id,
        code: l.code,
        locationId: l.locationId,
        qtyIn: num(l.qtyIn),
        onHand: num(l.onHand),
        rate: num(l.rate),
        vendorName: l.vendorName,
        billNo: l.billNo,
        receivedAt: l.receivedAt,
      })),
    };
  }

  /**
   * Move stock between locations. Total on hand and cost do not change; lots keep
   * their code and rate (a part moved becomes its own lot at the new place).
   */
  async transfer(
    orgId: string,
    itemId: string,
    body: { fromLocationId: string; toLocationId: string; qty: number; reason?: string; lotId?: string | null },
    actorId?: string | null,
  ) {
    const qty = Number(body.qty);
    if (!(qty > 0)) throw new BadRequestException('Enter a valid quantity');
    if (!body.fromLocationId || !body.toLocationId || body.fromLocationId === body.toLocationId) {
      throw new BadRequestException('Pick two different locations');
    }
    const locs = await this.db.db
      .select()
      .from(opsStockLocations)
      .where(
        and(
          eq(opsStockLocations.organizationId, orgId),
          inArray(opsStockLocations.id, [body.fromLocationId, body.toLocationId]),
        ),
      );
    if (locs.length !== 2) throw new NotFoundException('Location not found');
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, itemId), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Item not found');
    const have = await this.balanceAt(itemId, body.fromLocationId);
    const unit = baseUnit(item.unit);
    if (qty > have + 0.0005) throw new BadRequestException(`Only ${have} ${unit} at this location`);
    const fromName = locs.find((l) => l.id === body.fromLocationId)!.name;
    const toName = locs.find((l) => l.id === body.toLocationId)!.name;
    const note = `Transfer ${fromName} → ${toName}${body.reason?.trim() ? `: ${body.reason.trim()}` : ''}`;
    const parts = await this.allocateOut(orgId, item, qty, body.fromLocationId, body.lotId);
    for (const p of parts) {
      let newLot: string | null = null;
      if (p.lotId) {
        const [src] = await this.db.db.select().from(opsStockLots).where(eq(opsStockLots.id, p.lotId)).limit(1);
        const [made] = await this.db.db
          .insert(opsStockLots)
          .values({
            organizationId: orgId,
            itemId,
            locationId: body.toLocationId,
            code: src?.code ?? 'Transfer',
            qtyIn: p.qty.toFixed(3),
            onHand: p.qty.toFixed(3),
            rate: p.rate.toFixed(2),
            vendorName: src?.vendorName ?? null,
            billNo: src?.billNo ?? null,
            receivedAt: src?.receivedAt ?? new Date(),
          })
          .returning({ id: opsStockLots.id });
        newLot = made.id;
      }
      const common = {
        organizationId: orgId,
        itemId,
        qty: p.qty.toFixed(3),
        rate: p.rate.toFixed(2),
        amount: (p.qty * p.rate).toFixed(2),
        note: note.slice(0, 240),
        kind: 'transfer',
        reason: body.reason?.trim().slice(0, 80) || null,
      };
      await this.db.db.insert(opsStockMoves).values([
        { ...common, direction: 'out', lotId: p.lotId, locationId: body.fromLocationId },
        { ...common, direction: 'in', lotId: newLot, locationId: body.toLocationId },
      ]);
    }
    await this.bumpBalance(orgId, itemId, body.fromLocationId, -qty);
    await this.bumpBalance(orgId, itemId, body.toLocationId, qty);
    await this.log(orgId, actorId, 'stock_item_updated', `${item.name}: ${qty} ${unit} ${note}`, null, { itemId });
    return { ok: true };
  }

  /** Lot-tracked on/off. Turning it on puts the current stock in one opening lot. */
  async setTrackLots(orgId: string, itemId: string, on: boolean, actorId?: string | null) {
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, itemId), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Item not found');
    if (item.trackLots === on) return item;
    if (on) {
      const balances = await this.db.db
        .select()
        .from(opsStockBalances)
        .where(eq(opsStockBalances.itemId, itemId));
      for (const b of balances) {
        if (num(b.onHand) <= 0) continue;
        await this.db.db.insert(opsStockLots).values({
          organizationId: orgId,
          itemId,
          locationId: b.locationId,
          code: 'Opening',
          qtyIn: b.onHand,
          onHand: b.onHand,
          rate: item.avgRate,
        });
      }
    } else {
      await this.db.db
        .update(opsStockLots)
        .set({ closedAt: new Date() })
        .where(and(eq(opsStockLots.itemId, itemId), isNull(opsStockLots.closedAt)));
    }
    const [row] = await this.db.db
      .update(opsStockItems)
      .set({ trackLots: on, updatedAt: new Date() })
      .where(eq(opsStockItems.id, itemId))
      .returning();
    await this.log(orgId, actorId, 'stock_item_updated', `${item.name}: lots ${on ? 'on' : 'off'}`, null, { itemId });
    return row;
  }

  /** Put a returned quantity back into the lot it came from (reopening it). */
  private async lotReturn(lotId: string | null, qty: number) {
    if (!lotId || !(qty > 0)) return;
    await this.db.db.execute(sql`
      update ops_stock_lots set on_hand = on_hand + ${qty.toFixed(3)}::numeric, closed_at = null
      where id = ${lotId}
    `);
  }

  /** Lot-tracked items: the average rate is the value of the open lots. */
  private async refreshLotAvg(itemId: string) {
    await this.db.db.execute(sql`
      update ops_stock_items i set avg_rate = round(x.v / x.q, 2)
      from (
        select sum(on_hand * rate) as v, sum(on_hand) as q from ops_stock_lots
        where item_id = ${itemId} and closed_at is null and on_hand > 0
      ) x
      where i.id = ${itemId} and i.track_lots and x.q > 0
    `);
  }

  /** Book a take-out: one move per lot part, balance and on-hand updated. */
  private async bookOut(
    orgId: string,
    item: { id: string; trackLots: boolean; avgRate: string; onHand: string },
    qty: number,
    locationId: string,
    values: {
      kind: string;
      formId?: string | null;
      submissionId?: string | null;
      note?: string | null;
      reason?: string | null;
      dimensions?: Record<string, string>;
      lotId?: string | null;
    },
  ) {
    const parts = await this.allocateOut(orgId, item, qty, locationId, values.lotId);
    for (const p of parts) {
      await this.db.db.insert(opsStockMoves).values({
        organizationId: orgId,
        itemId: item.id,
        direction: 'out',
        qty: p.qty.toFixed(3),
        rate: p.rate.toFixed(2),
        amount: (p.qty * p.rate).toFixed(2),
        formId: values.formId ?? null,
        submissionId: values.submissionId ?? null,
        note: values.note?.slice(0, 240) ?? null,
        reason: values.reason?.slice(0, 80) ?? null,
        kind: values.kind,
        dimensions: values.dimensions ?? {},
        lotId: p.lotId,
        locationId,
      });
    }
    await this.bumpBalance(orgId, item.id, locationId, -qty);
    await this.db.db
      .update(opsStockItems)
      .set({ onHand: (num(item.onHand) - qty).toFixed(3), updatedAt: new Date() })
      .where(eq(opsStockItems.id, item.id));
    if (item.trackLots) await this.refreshLotAvg(item.id);
    const amount = parts.reduce((s, p) => s + p.qty * p.rate, 0);
    return { parts, rate: qty > 0 ? Math.round((amount / qty) * 100) / 100 : num(item.avgRate) };
  }

  private async log(
    orgId: string,
    actorId: string | null | undefined,
    event: OpsFormEventType,
    summary: string,
    formId?: string | null,
    extra: Record<string, unknown> = {},
  ) {
    await this.db.db.insert(opsFormEvents).values({
      organizationId: orgId,
      formId: formId ?? null,
      event,
      changes: { summary, ...extra },
      actorId: actorId ?? null,
    });
  }

  private async catalog(orgId: string) {
    await this.ensureDefaultUnits(orgId);
    return this.db.db.select().from(opsUnits).where(eq(opsUnits.organizationId, orgId));
  }

  async listUnits(orgId: string) {
    return this.catalog(orgId);
  }

  async ensureDefaultUnits(orgId: string) {
    const have = await this.db.db
      .select({ code: opsUnits.code })
      .from(opsUnits)
      .where(eq(opsUnits.organizationId, orgId));
    const haveCodes = new Set(have.map((h) => h.code.toLowerCase()));
    const missing = PRESET_UNITS.filter((u) => !haveCodes.has(u.code.toLowerCase()));
    if (!missing.length) return;
    await this.db.db
      .insert(opsUnits)
      .values(
        missing.map((unit) => ({
          organizationId: orgId,
          code: unit.code,
          label: unit.label,
          family: unit.family,
          factor: String(unit.factor),
          aliases: unit.aliases,
        })),
      )
      .onConflictDoNothing({
        target: [opsUnits.organizationId, opsUnits.code],
      });
  }

  async createUnit(orgId: string, body: { code: string; label?: string; family?: string }) {
    const code = body.code.trim().toLowerCase();
    if (!code) throw new BadRequestException('Enter a unit name');
    const known = findPreset(code);
    const family =
      known?.family ||
      (['weight', 'length', 'area', 'count', 'volume'].includes(body.family || '')
        ? body.family!
        : 'other');
    const finalCode = known?.code || code;
    const [row] = await this.db.db
      .insert(opsUnits)
      .values({
        organizationId: orgId,
        code: finalCode,
        label: known?.label || (body.label || body.code).trim(),
        family,
        factor: String(known?.factor ?? 1),
        aliases: known?.aliases || [],
      })
      .onConflictDoNothing({ target: [opsUnits.organizationId, opsUnits.code] })
      .returning();
    if (!row) {
      throw new BadRequestException(`Unit "${finalCode}" already exists`);
    }
    return row;
  }

  async deleteUnit(orgId: string, id: string) {
    await this.db.db
      .delete(opsUnits)
      .where(and(eq(opsUnits.id, id), eq(opsUnits.organizationId, orgId)));
    return { ok: true };
  }

  async listItems(orgId: string) {
    const items = await this.db.db
      .select()
      .from(opsStockItems)
      .where(eq(opsStockItems.organizationId, orgId))
      .orderBy(opsStockItems.name);
    const moves = await this.db.db
      .select()
      .from(opsStockMoves)
      .where(eq(opsStockMoves.organizationId, orgId))
      .orderBy(desc(opsStockMoves.createdAt))
      .limit(400);
    for (const item of items) {
      const names = [
        ...new Set(
          moves
            .filter((move) => move.itemId === item.id && move.direction === 'in')
            .map((move) => importAlias(move.note))
            .filter((name) => name && normName(name) !== normName(item.name)),
        ),
      ];
      const current = item.aliases ?? [];
      if (names.join('\n') !== current.join('\n')) {
        await this.db.db
          .update(opsStockItems)
          .set({ aliases: names, updatedAt: new Date() })
          .where(eq(opsStockItems.id, item.id));
        item.aliases = names;
      }
    }
    const latestByItem = await this.latestMovesByItem(orgId);
    return items.map((item) => {
      const latest = latestByItem.get(item.id);
      return {
        ...item,
        unit: baseUnit(item.unit),
        lastInQty: latest?.in?.qty ?? null,
        lastInRate: latest?.in?.rate ?? null,
        lastOutQty: latest?.out?.qty ?? null,
        lastOutLabel: latest?.out?.note?.trim() || null,
        lastOutAt: latest?.out?.created_at ?? null,
      };
    });
  }

  /**
   * Latest 'in' and 'out' move per item, regardless of how many moves the org
   * has in total — a plain org-wide "last N moves" query would wrongly show no
   * history for an item whose last move fell outside that window.
   */
  private async latestMovesByItem(orgId: string) {
    const rows = (await this.db.db.execute(sql`
      select distinct on (item_id, direction)
        item_id, direction, qty, rate, note, created_at
      from ops_stock_moves
      where organization_id = ${orgId}
      order by item_id, direction, created_at desc
    `)) as unknown as LatestMoveRow[];
    const byItem = new Map<string, { in?: LatestMoveRow; out?: LatestMoveRow }>();
    for (const row of rows) {
      const entry = byItem.get(row.item_id) ?? {};
      entry[row.direction] = row;
      byItem.set(row.item_id, entry);
    }
    return byItem;
  }

  async createItem(orgId: string, name: string, unit: string, actorId?: string | null) {
    const clean = name.trim();
    if (!clean) throw new BadRequestException('Enter an item name');
    const [row] = await this.db.db
      .insert(opsStockItems)
      .values({ organizationId: orgId, name: clean, unit: (unit || STOCK_DEFAULT_UNIT).trim() || STOCK_DEFAULT_UNIT })
      .returning();
    await this.syncReceiptItemOptions(orgId);
    await this.log(orgId, actorId, 'stock_item_created', `${row.name} (${row.unit})`, null, {
      itemId: row.id,
    });
    return row;
  }

  async updateItem(
    orgId: string,
    id: string,
    body: {
      name?: string;
      unit?: string;
      onHand?: number;
      avgRate?: number;
      reorderLevel?: number | null;
      leadDays?: number | null;
    },
    actorId?: string | null,
  ) {
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, id), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Item not found');
    const name = (body.name ?? item.name).trim();
    if (!name) throw new BadRequestException('Enter an item name');
    const unit = (body.unit ?? item.unit).trim() || STOCK_DEFAULT_UNIT;
    const onHand = body.onHand == null || Number.isNaN(Number(body.onHand)) ? num(item.onHand) : Number(body.onHand);
    const avgRate =
      body.avgRate == null || Number.isNaN(Number(body.avgRate)) ? num(item.avgRate) : Number(body.avgRate);
    if (avgRate < 0) throw new BadRequestException('Enter a valid rate');
    if (onHand < 0) throw new BadRequestException('Enter a valid on-hand quantity');
    const oldLevel = item.reorderLevel == null ? null : num(item.reorderLevel);
    const reorderLevel =
      body.reorderLevel === undefined
        ? oldLevel
        : body.reorderLevel === null || String(body.reorderLevel) === ''
          ? null
          : Number(body.reorderLevel);
    if (reorderLevel != null && (!Number.isFinite(reorderLevel) || reorderLevel < 0)) {
      throw new BadRequestException('Enter a valid reorder level');
    }
    const [updated] = await this.db.db
      .update(opsStockItems)
      .set({
        name,
        unit,
        onHand: onHand.toFixed(3),
        avgRate: avgRate.toFixed(2),
        reorderLevel: reorderLevel == null ? null : reorderLevel.toFixed(3),
        leadDays:
          body.leadDays === undefined
            ? item.leadDays
            : body.leadDays === null || !(Number(body.leadDays) >= 0)
              ? null
              : Math.round(Number(body.leadDays)),
        updatedAt: new Date(),
      })
      .where(eq(opsStockItems.id, id))
      .returning();
    await this.checkLow(orgId, id);
    if (name !== item.name || unit !== item.unit) await this.syncReceiptItemOptions(orgId);
    const bits = [
      name !== item.name ? `name ${item.name} → ${name}` : '',
      unit !== item.unit ? `unit ${item.unit} → ${unit}` : '',
      onHand !== num(item.onHand) ? `on hand ${num(item.onHand)} → ${onHand}` : '',
      avgRate !== num(item.avgRate) ? `rate ${num(item.avgRate)} → ${avgRate}` : '',
      reorderLevel !== oldLevel ? `reorder level ${oldLevel ?? '—'} → ${reorderLevel ?? '—'}` : '',
    ].filter(Boolean);
    if (bits.length) {
      await this.log(orgId, actorId, 'stock_item_updated', `${item.name}: ${bits.join(', ')}`, null, {
        itemId: id,
      });
    }
    return updated;
  }

  /** One published form workers fill when material arrives. Owner does not type the invoice. */
  async ensureReceiptForm(orgId: string, userId: string) {
    const items = await this.listItems(orgId);
    const fields = this.receiptFields(items);
    const [existing] = await this.db.db
      .select()
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          sql`${opsForms.deletedAt} is null`,
          sql`${opsForms.settings}->>'stockReceipt' = 'true'`,
        ),
      )
      .limit(1);
    if (existing) {
      await this.db.db
        .update(opsForms)
        .set({
          fields,
          status: 'published',
          publishedAt: existing.publishedAt ?? new Date(),
          updatedAt: new Date(),
        })
        .where(eq(opsForms.id, existing.id));
      return { ...existing, fields, status: 'published' as const };
    }
    const [created] = await this.db.db
      .insert(opsForms)
      .values({
        organizationId: orgId,
        name: 'Goods received',
        description: 'When goods arrive, enter the item, quantity and rate here. Stock is updated automatically.',
        fields,
        audience: { mode: 'all' },
        settings: { autoTimestamp: true, stockReceipt: true },
        status: 'published',
        publishedAt: new Date(),
        createdBy: userId,
      })
      .returning();
    return created;
  }

  private receiptFields(items: { name: string; unit: string }[]): OpsFieldDefinition[] {
    const names = items.map((item) => item.name);
    const units = [...new Set(items.map((item) => baseUnit(item.unit || STOCK_DEFAULT_UNIT)))];
    return [
      { key: 'vendor', label: 'Vendor name', type: 'text', required: true },
      {
        key: 'item',
        label: 'Item received',
        type: 'select',
        required: true,
        options: names.length ? names : ['Create an item in the Stock tab first'],
        optionUnits: Object.fromEntries(
          items.map((item) => [item.name, (item.unit || STOCK_DEFAULT_UNIT).trim()]),
        ),
      },
      {
        key: 'qty',
        label: 'Quantity received',
        type: 'number',
        required: true,
        unit: units.length ? units.join(', ') : STOCK_DEFAULT_UNIT,
      },
      { key: 'rate', label: 'Rate', type: 'number', required: true },
      { key: 'invoice', label: 'Invoice number', type: 'text' },
    ];
  }

  private async syncReceiptItemOptions(orgId: string) {
    const items = await this.listItems(orgId);
    const [existing] = await this.db.db
      .select()
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          sql`${opsForms.deletedAt} is null`,
          sql`${opsForms.settings}->>'stockReceipt' = 'true'`,
        ),
      )
      .limit(1);
    if (!existing) return;
    await this.db.db
      .update(opsForms)
      .set({ fields: this.receiptFields(items), updatedAt: new Date() })
      .where(eq(opsForms.id, existing.id));
  }

  async receiveFromPayload(
    orgId: string,
    payload: Record<string, unknown>,
    actorId?: string | null,
    formId?: string | null,
  ) {
    const name = String(payload.item ?? '').trim();
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.organizationId, orgId), eq(opsStockItems.name, name)))
      .limit(1);
    if (!item) throw new BadRequestException('This item is not in stock');
    const picked = String(payload.qty__unit ?? baseUnit(item.unit));
    const rawQty = num(payload.qty);
    const qty = toBaseQty(rawQty, picked, item.unit, await this.catalog(orgId));
    const rawRate = num(payload.rate);
    const rate = rawQty > 0 ? (rawRate * rawQty) / qty : rawRate;
    const note = [
      String(payload.vendor ?? '').trim(),
      String(payload.invoice ?? '').trim(),
      `${payload.qty} ${picked} @ ₹${rawRate}`,
    ]
      .filter(Boolean)
      .join(' · ');
    const row = await this.purchase(orgId, item.id, qty, rate, note, {
      vendorName: String(payload.vendor ?? ''),
      billNo: String(payload.invoice ?? ''),
    });
    await this.log(
      orgId,
      actorId,
      'stock_received',
      `${item.name}: +${qty} ${item.unit} @ ${rate}`,
      formId,
      { itemId: item.id },
    );
    return row;
  }

  async purchase(
    orgId: string,
    itemId: string,
    qty: number,
    rate: number,
    note?: string,
    extra: {
      kind?: string;
      reason?: string;
      vendorName?: string;
      billNo?: string;
      locationId?: string | null;
      lotCode?: string | null;
    } = {},
  ) {
    if (!(qty > 0) || !(rate >= 0)) throw new BadRequestException('Enter a valid quantity and rate');
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, itemId), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Item not found');
    const onHand = num(item.onHand);
    const avg = num(item.avgRate);
    const nextQty = onHand + qty;
    const nextAvg = nextQty > 0 ? (onHand * avg + qty * rate) / nextQty : rate;
    const locationId = extra.locationId || (await this.defaultLocationId(orgId));
    const lotId = await this.lotIn(orgId, item, qty, rate, locationId, {
      code: extra.lotCode,
      vendorName: extra.vendorName,
      billNo: extra.billNo,
    });
    await this.bumpBalance(orgId, itemId, locationId, qty);
    await this.db.db.insert(opsStockMoves).values({
      lotId,
      locationId,
      organizationId: orgId,
      itemId,
      direction: 'in',
      qty: qty.toFixed(3),
      rate: rate.toFixed(2),
      amount: (qty * rate).toFixed(2),
      note: note?.trim() || null,
      kind: extra.kind ?? 'purchase',
      reason: extra.reason?.trim().slice(0, 80) || null,
      vendorName: extra.vendorName?.trim().slice(0, 160) || null,
      billNo: extra.billNo?.trim().slice(0, 80) || null,
    });
    const [updated] = await this.db.db
      .update(opsStockItems)
      .set({
        onHand: nextQty.toFixed(3),
        avgRate: nextAvg.toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(opsStockItems.id, itemId))
      .returning();
    await this.checkLow(orgId, itemId);
    return updated;
  }

  /**
   * Owner overview: stock value, money in/out this month, and per item the last
   * 30 days of use so the page can say how many days the stock will last.
   */
  async overview(orgId: string) {
    const items = await this.listItems(orgId);
    const rows = (await this.db.db.execute(sql`
      select item_id,
        coalesce(sum(qty) filter (where direction = 'in' and created_at >= now() - interval '30 days'), 0) as in30,
        coalesce(sum(qty) filter (where direction = 'out' and created_at >= now() - interval '30 days'), 0) as out30,
        coalesce(sum(amount) filter (where direction = 'out' and created_at >= now() - interval '30 days'), 0) as out_amount30,
        coalesce(sum(amount) filter (where direction = 'in' and created_at >= date_trunc('month', now())), 0) as in_amount_month,
        coalesce(sum(amount) filter (where direction = 'out' and created_at >= date_trunc('month', now())), 0) as out_amount_month,
        coalesce(sum(amount) filter (where kind = 'waste' and created_at >= date_trunc('month', now())), 0) as waste_amount_month,
        coalesce(sum(qty) filter (where kind = 'waste' and created_at >= now() - interval '30 days'), 0) as waste30
      from ops_stock_moves
      where organization_id = ${orgId} and coalesce(kind, '') <> 'transfer'
      group by item_id
    `)) as unknown as {
      item_id: string;
      in30: string;
      out30: string;
      out_amount30: string;
      in_amount_month: string;
      out_amount_month: string;
      waste_amount_month: string;
      waste30: string;
    }[];
    const byItem = new Map(rows.map((row) => [row.item_id, row]));
    let stockValue = 0;
    let inMonth = 0;
    let outMonth = 0;
    let wasteMonth = 0;
    const list = items.map((item) => {
      const row = byItem.get(item.id);
      const onHand = num(item.onHand);
      const value = onHand * num(item.avgRate);
      const out30 = num(row?.out30);
      const perDay = out30 / 30;
      stockValue += value;
      inMonth += num(row?.in_amount_month);
      outMonth += num(row?.out_amount_month);
      wasteMonth += num(row?.waste_amount_month);
      return {
        ...item,
        value: Math.round(value * 100) / 100,
        in30: num(row?.in30),
        out30,
        outAmount30: num(row?.out_amount30),
        waste30: num(row?.waste30),
        daysLeft: perDay > 0 ? Math.floor(onHand / perDay) : null,
      };
    });
    return {
      totals: {
        stockValue: Math.round(stockValue * 100) / 100,
        inMonth: Math.round(inMonth * 100) / 100,
        outMonth: Math.round(outMonth * 100) / 100,
        wasteMonth: Math.round(wasteMonth * 100) / 100,
        items: list.length,
      },
      items: list,
    };
  }

  /** Every move of one item, newest first, with the balance after each move. */
  async ledger(orgId: string, itemId: string, limit = 300) {
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, itemId), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Item not found');
    const moves = await this.db.db
      .select({
        id: opsStockMoves.id,
        direction: opsStockMoves.direction,
        qty: opsStockMoves.qty,
        rate: opsStockMoves.rate,
        amount: opsStockMoves.amount,
        note: opsStockMoves.note,
        formId: opsStockMoves.formId,
        formName: opsForms.name,
        submissionId: opsStockMoves.submissionId,
        createdAt: opsStockMoves.createdAt,
        kind: opsStockMoves.kind,
        reason: opsStockMoves.reason,
        vendorName: opsStockMoves.vendorName,
        billNo: opsStockMoves.billNo,
        dimensions: opsStockMoves.dimensions,
      })
      .from(opsStockMoves)
      .leftJoin(opsForms, eq(opsForms.id, opsStockMoves.formId))
      .where(and(eq(opsStockMoves.itemId, itemId), eq(opsStockMoves.organizationId, orgId)))
      .orderBy(desc(opsStockMoves.createdAt))
      .limit(Math.min(Math.max(limit, 1), 1000));
    let balance = num(item.onHand);
    const rows = moves.map((move) => {
      const after = balance;
      balance -= move.direction === 'in' ? num(move.qty) : -num(move.qty);
      return { ...move, balanceAfter: Math.round(after * 1000) / 1000 };
    });
    return { item: { ...item, unit: baseUnit(item.unit) }, moves: rows };
  }

  /**
   * Owner's own stock change, always with a reason and always as a move so the
   * ledger stays complete. 'in' adds at a rate, 'out' takes out at the average
   * rate, 'count' sets on hand to a physical count.
   */
  async manualMove(
    orgId: string,
    itemId: string,
    body: {
      kind: 'in' | 'out' | 'count' | 'waste';
      qty: number;
      rate?: number;
      reason: string;
      vendorName?: string;
      billNo?: string;
      locationId?: string | null;
      lotId?: string | null;
      lotCode?: string | null;
    },
    actorId?: string | null,
  ) {
    const reason = (body.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Enter a reason');
    const qty = Number(body.qty);
    if (!Number.isFinite(qty) || qty < 0 || (body.kind !== 'count' && qty === 0)) {
      throw new BadRequestException('Enter a valid quantity');
    }
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, itemId), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Item not found');
    const onHand = num(item.onHand);
    const avg = num(item.avgRate);
    const unit = baseUnit(item.unit);

    if (body.kind === 'in') {
      const rate = Number(body.rate ?? avg);
      const updated = await this.purchase(orgId, itemId, qty, rate, `Manual in: ${reason}`.slice(0, 240), {
        kind: 'manual_in',
        reason,
        vendorName: body.vendorName,
        billNo: body.billNo,
        locationId: body.locationId,
        lotCode: body.lotCode,
      });
      await this.log(orgId, actorId, 'stock_received', `${item.name}: +${qty} ${unit} @ ₹${rate} (${reason})`, null, {
        itemId,
      });
      return updated;
    }

    let direction: 'in' | 'out';
    let diff: number;
    let note: string;
    let kind: string;
    // At one godown, compare against that godown's stock; otherwise the total.
    const have = body.locationId ? await this.balanceAt(itemId, body.locationId) : onHand;
    if (body.kind === 'out' || body.kind === 'waste') {
      if (qty > have + 0.0005) throw new BadRequestException(`Only ${have} ${unit} left`);
      direction = 'out';
      diff = qty;
      kind = body.kind === 'waste' ? 'waste' : 'manual_out';
      note = `${body.kind === 'waste' ? 'Waste' : 'Manual out'}: ${reason}`;
    } else if (body.kind === 'count') {
      diff = Math.abs(qty - have);
      if (diff < 0.0005) throw new BadRequestException('Count is the same as on hand');
      direction = qty > have ? 'in' : 'out';
      kind = 'count';
      note = `Count ${have} → ${qty}: ${reason}`;
    } else {
      throw new BadRequestException('Unknown change');
    }
    const locationId = body.locationId || (await this.defaultLocationId(orgId));
    if (direction === 'out') {
      await this.bookOut(orgId, item, diff, locationId, {
        kind,
        note,
        reason,
        lotId: body.lotId,
      });
    } else {
      // A count above the books: the extra is booked in at the average rate.
      const lotId = await this.lotIn(orgId, item, diff, avg, locationId, { code: `Count ${new Date().toISOString().slice(0, 10)}` });
      await this.db.db.insert(opsStockMoves).values({
        organizationId: orgId,
        itemId,
        direction,
        qty: diff.toFixed(3),
        rate: avg.toFixed(2),
        amount: (diff * avg).toFixed(2),
        note: note.slice(0, 240),
        kind,
        reason: reason.slice(0, 80),
        lotId,
        locationId,
      });
      await this.bumpBalance(orgId, itemId, locationId, diff);
      await this.db.db
        .update(opsStockItems)
        .set({ onHand: (onHand + diff).toFixed(3), updatedAt: new Date() })
        .where(eq(opsStockItems.id, itemId));
    }
    const [updated] = await this.db.db.select().from(opsStockItems).where(eq(opsStockItems.id, itemId)).limit(1);
    await this.checkLow(orgId, itemId);
    await this.log(
      orgId,
      actorId,
      direction === 'in' ? 'stock_received' : 'stock_used',
      `${item.name}: ${note}`,
      null,
      { itemId },
    );
    return updated;
  }

  /**
   * Auto-detect, rule based (no AI): each unlinked number question of a published
   * form, matched to the stock item whose name or invoice alias is in the question;
   * a matching unit adds weight, a unit of another kind (kg vs sqft) removes it.
   */
  async linkSuggestions(orgId: string) {
    const items = await this.db.db
      .select()
      .from(opsStockItems)
      .where(eq(opsStockItems.organizationId, orgId));
    if (!items.length) return [];
    const forms = await this.db.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields, settings: opsForms.settings })
      .from(opsForms)
      .where(and(eq(opsForms.organizationId, orgId), eq(opsForms.status, 'published')));
    const links = await this.db.db
      .select({ formId: opsStockLinks.formId, fieldKey: opsStockLinks.fieldKey })
      .from(opsStockLinks)
      .where(eq(opsStockLinks.organizationId, orgId));
    const linked = new Set(links.map((l) => `${l.formId}:${l.fieldKey}`));
    const catalog = await this.catalog(orgId);
    const familyOf = (u: string) =>
      catalog.find((c) => unitKey(c.code) === unitKey(u) || unitKey(c.label) === unitKey(u))?.family ?? null;
    const clean = (s: string) => normName(s.replace(/[_\-()/.,]+/g, ' '));
    const out: {
      formId: string;
      formName: string;
      fieldKey: string;
      fieldLabel: string;
      itemId: string;
      itemName: string;
      reason: string;
      score: number;
    }[] = [];
    for (const form of forms) {
      if ((form.settings as Record<string, unknown> | null)?.stockReceipt === true) continue;
      const fields: { key: string; label: string; unit?: string }[] = [];
      leafKeys(form.fields as OpsFieldDefinition[] | undefined, fields);
      for (const field of fields) {
        if (linked.has(`${form.id}:${field.key}`)) continue;
        const hay = clean(`${field.label} ${field.key}`);
        const hayWords = new Set(hay.split(' '));
        let best: { item: (typeof items)[number]; score: number; reason: string } | null = null;
        for (const item of items) {
          let score = 0;
          let reason = '';
          for (const name of [item.name, ...(item.aliases ?? [])]) {
            const n = clean(name);
            if (n.length > 2 && ` ${hay} `.includes(` ${n} `)) {
              if (score < 3) {
                score = 3;
                reason = `"${name}" in the question`;
              }
              continue;
            }
            const ws = n.split(' ').filter((w) => w.length > 2);
            const hit = ws.filter((w) => hayWords.has(w)).length;
            if (ws.length && hit / ws.length >= 0.5 && score < 2) {
              score = 2;
              reason = `"${name}" matches the question`;
            }
          }
          if (!score) continue;
          if (field.unit) {
            const fu = familyOf(field.unit);
            const iu = familyOf(item.unit);
            if (unitKey(field.unit) === unitKey(item.unit) || (fu && fu === iu)) {
              score += 1;
              reason += `, unit ${field.unit}`;
            } else if (fu && iu && fu !== iu) {
              score -= 2;
            }
          }
          if (score > 0 && (!best || score > best.score)) best = { item, score, reason };
        }
        if (best) {
          out.push({
            formId: form.id,
            formName: form.name,
            fieldKey: field.key,
            fieldLabel: field.label,
            itemId: best.item.id,
            itemName: best.item.name,
            reason: best.reason,
            score: best.score,
          });
        }
      }
    }
    return out.sort((a, b) => b.score - a.score);
  }

  async listLinks(orgId: string) {
    return this.db.db
      .select({
        id: opsStockLinks.id,
        formId: opsStockLinks.formId,
        formName: opsForms.name,
        fieldKey: opsStockLinks.fieldKey,
        itemId: opsStockLinks.itemId,
        itemName: opsStockItems.name,
        locationId: opsStockLinks.locationId,
      })
      .from(opsStockLinks)
      .innerJoin(opsForms, eq(opsForms.id, opsStockLinks.formId))
      .innerJoin(opsStockItems, eq(opsStockItems.id, opsStockLinks.itemId))
      .where(eq(opsStockLinks.organizationId, orgId));
  }

  async linkField(
    orgId: string,
    formId: string,
    fieldKey: string,
    itemId: string,
    actorId?: string | null,
    locationId?: string | null,
  ) {
    const key = fieldKey.trim();
    if (!key) throw new BadRequestException('Select a field');
    await this.db.db
      .insert(opsStockLinks)
      .values({ organizationId: orgId, formId, fieldKey: key, itemId, locationId: locationId || null })
      .onConflictDoUpdate({
        target: [opsStockLinks.formId, opsStockLinks.fieldKey],
        set: { itemId, locationId: locationId || null },
      });
    const [item] = await this.db.db
      .select({ name: opsStockItems.name })
      .from(opsStockItems)
      .where(eq(opsStockItems.id, itemId))
      .limit(1);
    await this.log(
      orgId,
      actorId,
      'stock_linked',
      `${item?.name ?? 'Item'} ← ${key}`,
      formId,
      { itemId, fieldKey: key },
    );
    return { ok: true };
  }

  async deleteItem(orgId: string, id: string, actorId?: string | null) {
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, id), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    await this.db.db
      .delete(opsStockLinks)
      .where(and(eq(opsStockLinks.itemId, id), eq(opsStockLinks.organizationId, orgId)));
    await this.db.db
      .delete(opsStockMoves)
      .where(and(eq(opsStockMoves.itemId, id), eq(opsStockMoves.organizationId, orgId)));
    await this.db.db
      .delete(opsStockItems)
      .where(and(eq(opsStockItems.id, id), eq(opsStockItems.organizationId, orgId)));
    if (item) {
      await this.log(
        orgId,
        actorId,
        'stock_item_deleted',
        `${item.name} (${item.unit}), on hand ${item.onHand}, rate ${item.avgRate}`,
        null,
        { itemId: id },
      );
    }
    return { ok: true };
  }

  async unlink(orgId: string, id: string, actorId?: string | null) {
    const [link] = await this.db.db
      .select({
        formId: opsStockLinks.formId,
        fieldKey: opsStockLinks.fieldKey,
        itemName: opsStockItems.name,
      })
      .from(opsStockLinks)
      .innerJoin(opsStockItems, eq(opsStockItems.id, opsStockLinks.itemId))
      .where(and(eq(opsStockLinks.id, id), eq(opsStockLinks.organizationId, orgId)))
      .limit(1);
    await this.db.db
      .delete(opsStockLinks)
      .where(and(eq(opsStockLinks.id, id), eq(opsStockLinks.organizationId, orgId)));
    if (link) {
      await this.log(
        orgId,
        actorId,
        'stock_unlinked',
        `${link.itemName} ✕ ${link.fieldKey}`,
        link.formId,
        { fieldKey: link.fieldKey },
      );
    }
    return { ok: true };
  }

  formFields(form: { fields?: OpsFieldDefinition[] }) {
    const out: { key: string; label: string; unit?: string }[] = [];
    leafKeys(form.fields, out);
    return out;
  }

  /** Called after a process form is saved. Uses the average rate at that moment. */
  async applyUse(
    orgId: string,
    formId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    submissionId: string,
    actorId?: string | null,
  ) {
    const links = await this.db.db
      .select()
      .from(opsStockLinks)
      .where(and(eq(opsStockLinks.organizationId, orgId), eq(opsStockLinks.formId, formId)));
    if (!links.length) return;
    const catalog = await this.catalog(orgId);
    const known = new Map(this.formFields({ fields }).map((f) => [f.key, f]));
    const notes: string[] = [];
    for (const link of links) {
      const field = known.get(link.fieldKey);
      if (!field) continue;
      const rawQty = num(payload[link.fieldKey]);
      if (!(rawQty > 0)) continue;
      const picked = String(payload[`${link.fieldKey}__unit`] ?? baseUnit(field.unit || ''));
      const [item] = await this.db.db
        .select()
        .from(opsStockItems)
        .where(eq(opsStockItems.id, link.itemId))
        .limit(1);
      if (!item) continue;
      const qty = toBaseQty(rawQty, picked, item.unit, catalog);
      const locationId = link.locationId ?? (await this.defaultLocationId(orgId));
      const { rate } = await this.bookOut(orgId, item, qty, locationId, {
        kind: 'use',
        formId,
        submissionId,
        note: `${rawQty} ${picked}`,
        dimensions: await this.dimsFor(orgId, submissionId),
      });
      await this.checkLow(orgId, item.id);
      notes.push(`${item.name} −${qty} ${item.unit} @ ${rate}`);
    }
    if (notes.length) {
      await this.log(orgId, actorId, 'stock_used', notes.join('; '), formId, { submissionId });
    }
  }

  /**
   * An edited process slip: book only the difference against what this slip already
   * took (its own "out" moves, less earlier edit returns). Imports are left alone.
   */
  async reapplyUse(
    orgId: string,
    formId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    submissionId: string,
    actorId?: string | null,
  ) {
    const links = await this.db.db
      .select()
      .from(opsStockLinks)
      .where(and(eq(opsStockLinks.organizationId, orgId), eq(opsStockLinks.formId, formId)));
    if (!links.length) return;
    const moves = await this.db.db
      .select({
        itemId: opsStockMoves.itemId,
        direction: opsStockMoves.direction,
        qty: opsStockMoves.qty,
        note: opsStockMoves.note,
      })
      .from(opsStockMoves)
      .where(
        and(eq(opsStockMoves.organizationId, orgId), eq(opsStockMoves.submissionId, submissionId)),
      );
    const catalog = await this.catalog(orgId);
    const known = new Map(this.formFields({ fields }).map((f) => [f.key, f]));
    const wanted = new Map<string, { qty: number; note: string }>();
    // Only items still linked to a field of this slip are re-booked; an item unlinked
    // since keeps what the slip took.
    const linked = new Set<string>();
    for (const link of links) {
      const field = known.get(link.fieldKey);
      if (!field) continue;
      linked.add(link.itemId);
      const rawQty = num(payload[link.fieldKey]);
      if (!(rawQty > 0)) continue;
      const [item] = await this.db.db
        .select()
        .from(opsStockItems)
        .where(eq(opsStockItems.id, link.itemId))
        .limit(1);
      if (!item) continue;
      const picked = String(payload[`${link.fieldKey}__unit`] ?? baseUnit(field.unit || ''));
      const prev = wanted.get(item.id);
      wanted.set(item.id, {
        qty: (prev?.qty ?? 0) + toBaseQty(rawQty, picked, item.unit, catalog),
        note: [prev?.note, `${rawQty} ${picked}`].filter(Boolean).join(', '),
      });
    }
    const notes: string[] = [];
    const wantedQty = new Map([...wanted].map(([id, w]) => [id, w.qty]));
    for (const [itemId, diff] of stockUseEditDiff(moves, wantedQty, linked)) {
      const [item] = await this.db.db
        .select()
        .from(opsStockItems)
        .where(eq(opsStockItems.id, itemId))
        .limit(1);
      if (!item) continue;
      const locationId =
        links.find((l) => l.itemId === itemId)?.locationId ?? (await this.defaultLocationId(orgId));
      const note = `edit: ${wanted.get(itemId)?.note ?? '0'}`;
      const dimensions = await this.dimsFor(orgId, submissionId);
      if (diff > 0) {
        await this.bookOut(orgId, item, diff, locationId, { kind: 'edit', formId, submissionId, note, dimensions });
      } else {
        // Less used → a negative "out" back into the lot this slip last took from (or at
        // the average rate), so cost reports net it off.
        const back = -diff;
        const [last] = await this.db.db
          .select({ lotId: opsStockMoves.lotId, rate: opsStockMoves.rate, locationId: opsStockMoves.locationId })
          .from(opsStockMoves)
          .where(
            and(
              eq(opsStockMoves.submissionId, submissionId),
              eq(opsStockMoves.itemId, itemId),
              eq(opsStockMoves.direction, 'out'),
              sql`${opsStockMoves.qty} > 0`,
            ),
          )
          .orderBy(desc(opsStockMoves.createdAt))
          .limit(1);
        const rate = last?.lotId ? num(last.rate) : num(item.avgRate);
        const at = last?.locationId ?? locationId;
        await this.db.db.insert(opsStockMoves).values({
          organizationId: orgId,
          itemId,
          direction: 'out',
          qty: diff.toFixed(3),
          rate: rate.toFixed(2),
          amount: (diff * rate).toFixed(2),
          formId,
          submissionId,
          note: note.slice(0, 240),
          kind: 'edit',
          dimensions,
          lotId: last?.lotId ?? null,
          locationId: at,
        });
        await this.lotReturn(last?.lotId ?? null, back);
        await this.bumpBalance(orgId, itemId, at, back);
        await this.db.db
          .update(opsStockItems)
          .set({ onHand: (num(item.onHand) + back).toFixed(3), updatedAt: new Date() })
          .where(eq(opsStockItems.id, itemId));
        if (item.trackLots) await this.refreshLotAvg(itemId);
      }
      await this.checkLow(orgId, itemId);
      notes.push(`${item.name} ${diff > 0 ? '−' : '+'}${Math.abs(diff)} ${item.unit} (edit)`);
    }
    if (notes.length) {
      await this.log(orgId, actorId, 'stock_used', notes.join('; '), formId, { submissionId });
    }
  }

  async blockCost(orgId: string, q: string) {
    const needle = q.trim();
    if (needle.length < 2) return { matches: [], lines: [], total: 0 };
    const hits = await this.db.db
      .select({ id: opsFormSubmissions.id, formName: opsForms.name, payload: opsFormSubmissions.payload })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          sql`${opsFormSubmissions.deletedAt} is null`,
          ilike(sql`${opsFormSubmissions.payload}::text`, `%${needle}%`),
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(15);
    const ids = hits.map((h) => h.id);
    if (!ids.length) return { matches: [], lines: [], total: 0 };
    const lines = await this.db.db
      .select({
        itemName: opsStockItems.name,
        unit: opsStockItems.unit,
        qty: opsStockMoves.qty,
        rate: opsStockMoves.rate,
        amount: opsStockMoves.amount,
        formName: opsForms.name,
        submissionId: opsStockMoves.submissionId,
        createdAt: opsStockMoves.createdAt,
      })
      .from(opsStockMoves)
      .innerJoin(opsStockItems, eq(opsStockItems.id, opsStockMoves.itemId))
      .leftJoin(opsForms, eq(opsForms.id, opsStockMoves.formId))
      .innerJoin(opsFormSubmissions, eq(opsFormSubmissions.id, opsStockMoves.submissionId))
      .where(
        and(
          eq(opsStockMoves.organizationId, orgId),
          eq(opsStockMoves.direction, 'out'),
          sql`(
            ${opsFormSubmissions.id} in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
            or exists (
              select 1 from jsonb_array_elements_text(coalesce(${opsFormSubmissions.linkedSubmissionIds}, '[]'::jsonb)) linked
              where linked in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
            )
          )`,
        ),
      )
      .orderBy(desc(opsStockMoves.createdAt));
    const total = lines.reduce((sum, line) => sum + num(line.amount), 0);
    return {
      matches: hits.map((h) => ({ id: h.id, formName: h.formName })),
      lines,
      total: Math.round(total * 100) / 100,
    };
  }

  /**
   * Material cost across operations at any level the owner picks.
   * mode=used: "out" moves (net of slip-edit returns), mode=bought: "in" moves.
   * groupBy: item | form | worker | month | vendor | kind | key (a cost key label, e.g.
   * "Block") | field (a raw question key) | master ("Block|Quality question key|Category
   * question key": the master detail of what a cost level picked). `path` narrows to one value per level
   * already opened, so the owner can drill Order → Block → Step → Item.
   */
  async costReport(
    orgId: string,
    opts: {
      from?: string;
      to?: string;
      groupBy?: string;
      groupField?: string;
      itemId?: string;
      mode?: string;
      path?: { by: string; key: string }[];
    },
  ) {
    const LEVELS = ['item', 'head', 'form', 'worker', 'month', 'vendor', 'kind', 'key', 'field', 'master'] as const;
    type Level = (typeof LEVELS)[number];
    const groupBy: Level = (LEVELS as readonly string[]).includes(opts.groupBy ?? '')
      ? (opts.groupBy as Level)
      : 'item';
    const bought = opts.mode === 'bought';
    const from = opts.from && !Number.isNaN(Date.parse(opts.from)) ? new Date(opts.from) : null;
    const to = opts.to && !Number.isNaN(Date.parse(opts.to)) ? new Date(opts.to) : null;
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(opts.to!)) to.setDate(to.getDate() + 1);
    const safeField = (v: string | undefined) => {
      const f = (v ?? '').trim();
      if (!/^[\w .\-/]{1,120}$/.test(f)) throw new BadRequestException('Pick the question to group by');
      return f;
    };
    // Master attribute level: "<cost level label or @slip>|<lookup question key>|<master question key>".
    // Follows cost level value → its slip → the master item it picked → that item's detail
    // (e.g. Block → Quality → Category). Empty detail = the item's own name.
    const costKeys = await this.db.db
      .select({ label: opsCostKeys.label, formId: opsCostKeys.formId, fieldKey: opsCostKeys.fieldKey })
      .from(opsCostKeys)
      .where(eq(opsCostKeys.organizationId, orgId));
    const masterExpr = (specRaw: string | undefined) => {
      const [level = '', lookupKey = '', detail = ''] = (specRaw ?? '').split('|').map((x) => x.trim());
      const ok = (v: string) => /^[\w .\-/]{1,120}$/.test(v);
      if (!ok(level) || !ok(lookupKey) || (detail && !ok(detail))) {
        throw new BadRequestException('Pick the level, the master question and its detail');
      }
      const base =
        level === '@slip'
          ? sql`s.payload`
          : (() => {
              const ck = costKeys.find((k) => k.label === level);
              if (!ck) throw new BadRequestException(`"${level}" is not a cost level (list_ops_cost_keys)`);
              return sql`(select bs.payload from ops_form_submissions bs
                where bs.form_id = ${ck.formId}::uuid and bs.organization_id = ${orgId}
                  and bs.deleted_at is null
                  and trim(bs.payload ->> ${ck.fieldKey}) = trim(m.dimensions ->> ${level})
                limit 1)`;
            })();
      const picked = sql`(case when jsonb_typeof(${base} -> ${lookupKey}) = 'object'
          then ${base} -> ${lookupKey} ->> 'submissionId' else ${base} ->> ${lookupKey} end)`;
      const value = detail
        ? sql`it.payload ->> ${detail}`
        : sql`it.payload ->> (mf.settings -> 'master' ->> 'nameKey')`;
      return sql`coalesce(nullif(trim((
        select ${value}
        from ops_form_submissions it
        join ops_forms mf on mf.id = it.form_id
        where it.organization_id = ${orgId} and it.deleted_at is null
          and it.id = (case when ${picked} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then (${picked})::uuid end)
      )), ''), 'none')`;
    };
    const keyOf = (by: Level, field?: string) => {
      switch (by) {
        case 'master':
          return masterExpr(field);
        case 'item':
          return sql`m.item_key`;
        case 'head':
          return sql`m.head`;
        case 'form':
          return sql`coalesce(m.form_id::text, 'manual')`;
        case 'worker':
          return sql`coalesce(s.submitted_by::text, 'none')`;
        case 'month':
          return sql`to_char(m.created_at at time zone 'Asia/Kolkata', 'YYYY-MM')`;
        case 'vendor':
          return sql`coalesce(nullif(trim(m.vendor_name), ''), 'none')`;
        case 'kind':
          return sql`coalesce(m.kind, 'none')`;
        case 'key':
          return sql`coalesce(nullif(trim(m.dimensions ->> ${safeField(field)}), ''), 'none')`;
        case 'field':
          return sql`coalesce(nullif(trim(s.payload ->> ${safeField(field)}), ''), 'none')`;
      }
    };
    const labelOf = (by: Level, field?: string) => {
      switch (by) {
        case 'master':
          return sql`coalesce(nullif(max(${masterExpr(field)}), 'none'), 'Not set')`;
        case 'item':
          return sql`max(m.item_name)`;
        case 'head':
          return sql`max(m.head)`;
        case 'form':
          return sql`coalesce(max(f.name), 'Manual / no form')`;
        case 'worker':
          return sql`coalesce(max(u.name), 'No worker')`;
        case 'month':
          return sql`to_char(min(m.created_at at time zone 'Asia/Kolkata'), 'Mon YYYY')`;
        case 'vendor':
          return sql`coalesce(nullif(trim(max(m.vendor_name)), ''), 'No vendor')`;
        case 'kind':
          return sql`coalesce(max(m.kind), 'other')`;
        case 'key':
          return sql`coalesce(nullif(trim(max(m.dimensions ->> ${safeField(field)})), ''), 'Not filled')`;
        case 'field':
          return sql`coalesce(nullif(trim(max(s.payload ->> ${safeField(field)})), ''), 'Not filled')`;
      }
    };
    const pathFilters = (opts.path ?? [])
      .filter((p) => (LEVELS as readonly string[]).includes(p.by?.split(':')[0]))
      .slice(0, 6)
      .map((p) => {
        const [by, field] = p.by.split(':') as [Level, string | undefined];
        return sql`and ${keyOf(by, field)} = ${String(p.key)}`;
      });
    const key = keyOf(groupBy, opts.groupField);
    const label = labelOf(groupBy, opts.groupField);
    const itemId = opts.itemId && /^[0-9a-f-]{36}$/i.test(opts.itemId) ? opts.itemId : null;
    // Used mode also takes the Operations costing lines (labour, power, machine…),
    // which carry the same cost levels, so one report shows the whole cost.
    const withCostLines = !bought && !itemId;
    const rows = (await this.db.db.execute(sql`
      with m as (
        select mv.created_at, mv.amount, mv.kind, mv.qty, i.unit,
          mv.item_id::text as item_key, i.name as item_name, mv.form_id, mv.submission_id,
          mv.vendor_name, mv.dimensions, 'Material'::text as head
        from ops_stock_moves mv
        join ops_stock_items i on i.id = mv.item_id
        where mv.organization_id = ${orgId}
          and mv.direction = ${bought ? 'in' : 'out'}
          and coalesce(mv.kind, '') <> 'transfer'
          ${itemId ? sql`and mv.item_id = ${itemId}::uuid` : sql``}
        ${
          withCostLines
            ? sql`union all
        select (l.booked_on::timestamp at time zone 'Asia/Kolkata'), l.amount, 'cost', l.quantity, l.unit,
          'head:' || coalesce(l.head_id::text, 'none'), coalesce(h.name, 'Other cost'), l.form_id, l.submission_id,
          null, l.dimensions, coalesce(h.name, 'Other cost')
        from ops_cost_lines l
        left join ops_cost_heads h on h.id = l.head_id
        where l.organization_id = ${orgId} and l.status = 'active' and l.amount is not null`
            : sql``
        }
      )
      select ${key} as key, ${label} as label,
        sum(m.amount)::float as amount,
        coalesce(sum(m.amount) filter (where m.kind = 'waste'), 0)::float as waste,
        coalesce(sum(m.amount) filter (where m.head = 'Material'), 0)::float as material,
        sum(m.qty)::float as qty,
        count(distinct m.unit)::int as units,
        max(m.unit) as unit,
        count(*)::int as moves,
        count(distinct m.submission_id)::int as slips,
        count(distinct m.item_key)::int as items
      from m
      left join ops_forms f on f.id = m.form_id
      left join ops_form_submissions s on s.id = m.submission_id
      left join users u on u.id = s.submitted_by
      where true
        ${from ? sql`and m.created_at >= ${from.toISOString()}::timestamptz` : sql``}
        ${to ? sql`and m.created_at < ${to.toISOString()}::timestamptz` : sql``}
        ${sql.join(pathFilters, sql` `)}
      group by 1
      order by ${groupBy === 'month' ? sql`1 desc` : sql`3 desc`}
      limit 500
    `)) as unknown as {
      key: string;
      label: string;
      amount: number;
      waste: number;
      material: number;
      qty: number;
      units: number;
      unit: string;
      moves: number;
      slips: number;
      items: number;
    }[];
    const total = rows.reduce((sum, r) => sum + num(r.amount), 0);
    const waste = rows.reduce((sum, r) => sum + num(r.waste), 0);
    const material = rows.reduce((sum, r) => sum + num(r.material), 0);
    return {
      groupBy,
      mode: bought ? 'bought' : 'used',
      rows: rows.map((r) => ({
        ...r,
        amount: Math.round(num(r.amount) * 100) / 100,
        waste: Math.round(num(r.waste) * 100) / 100,
        material: Math.round(num(r.material) * 100) / 100,
        // Quantity only adds up when the group has one unit.
        qty: r.units === 1 ? Math.round(num(r.qty) * 1000) / 1000 : null,
        unit: r.units === 1 ? baseUnit(r.unit) : null,
      })),
      total: Math.round(total * 100) / 100,
      waste: Math.round(waste * 100) / 100,
      material: Math.round(material * 100) / 100,
      other: Math.round((total - material) * 100) / 100,
    };
  }

  /** Every purchase rate of one item, oldest first, plus the last rate per vendor. */
  async rateHistory(orgId: string, itemId: string) {
    const rows = await this.db.db
      .select({
        createdAt: opsStockMoves.createdAt,
        rate: opsStockMoves.rate,
        qty: opsStockMoves.qty,
        vendorName: opsStockMoves.vendorName,
        billNo: opsStockMoves.billNo,
        kind: opsStockMoves.kind,
      })
      .from(opsStockMoves)
      .where(
        and(
          eq(opsStockMoves.organizationId, orgId),
          eq(opsStockMoves.itemId, itemId),
          eq(opsStockMoves.direction, 'in'),
          sql`coalesce(${opsStockMoves.kind}, 'purchase') in ('purchase', 'import', 'manual_in')`,
          sql`${opsStockMoves.rate} > 0`,
        ),
      )
      .orderBy(opsStockMoves.createdAt)
      .limit(500);
    const byVendor = new Map<string, { vendor: string; rate: number; at: Date; count: number }>();
    for (const r of rows) {
      const v = r.vendorName?.trim() || 'No vendor';
      const prev = byVendor.get(v);
      byVendor.set(v, { vendor: v, rate: num(r.rate), at: r.createdAt, count: (prev?.count ?? 0) + 1 });
    }
    const last = rows[rows.length - 1];
    const before = rows[rows.length - 2];
    const change =
      last && before && num(before.rate) > 0
        ? Math.round(((num(last.rate) - num(before.rate)) / num(before.rate)) * 1000) / 10
        : null;
    return {
      points: rows.map((r) => ({ ...r, rate: num(r.rate), qty: num(r.qty) })),
      vendors: [...byVendor.values()].sort((a, b) => b.at.getTime() - a.at.getTime()),
      lastChangePct: change,
    };
  }

  // ---- cost keys (dynamic cost level) ----

  /**
   * The cost-key values of one slip: its own keys, then keys of slips it links to
   * (up to 3 hops), never overwriting a value already found. Keyed by the owner's
   * label so "Block no" on two forms is one level.
   */
  async dimsFor(orgId: string, submissionId: string | null | undefined): Promise<Record<string, string>> {
    if (!submissionId) return {};
    const keys = await this.db.db
      .select()
      .from(opsCostKeys)
      .where(eq(opsCostKeys.organizationId, orgId));
    if (!keys.length) return {};
    const byForm = new Map<string, { fieldKey: string; label: string }[]>();
    for (const k of keys) byForm.set(k.formId, [...(byForm.get(k.formId) ?? []), k]);
    const out: Record<string, string> = {};
    const seen = new Set<string>();
    let frontier = [submissionId];
    for (let hop = 0; hop < 4 && frontier.length; hop++) {
      const subs = await this.db.db
        .select({
          id: opsFormSubmissions.id,
          formId: opsFormSubmissions.formId,
          payload: opsFormSubmissions.payload,
          linked: opsFormSubmissions.linkedSubmissionIds,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            inArray(opsFormSubmissions.id, frontier),
          ),
        );
      const next: string[] = [];
      for (const sub of subs) {
        seen.add(sub.id);
        const payload = (sub.payload ?? {}) as Record<string, unknown>;
        for (const k of byForm.get(sub.formId) ?? []) {
          const v = payload[k.fieldKey];
          const text = v == null ? '' : String(v).trim();
          if (text && !(k.label in out)) out[k.label] = text.slice(0, 120);
        }
        for (const id of sub.linked ?? []) if (!seen.has(id)) next.push(id);
      }
      frontier = [...new Set(next)].slice(0, 50);
    }
    return out;
  }

  async listCostKeys(orgId: string) {
    return this.db.db
      .select({
        id: opsCostKeys.id,
        formId: opsCostKeys.formId,
        formName: opsForms.name,
        fieldKey: opsCostKeys.fieldKey,
        label: opsCostKeys.label,
      })
      .from(opsCostKeys)
      .innerJoin(opsForms, eq(opsForms.id, opsCostKeys.formId))
      .where(eq(opsCostKeys.organizationId, orgId))
      .orderBy(opsCostKeys.label);
  }

  async addCostKey(
    orgId: string,
    body: { formId: string; fieldKey: string; label: string },
    actorId?: string | null,
  ) {
    const label = (body.label ?? '').trim().slice(0, 60);
    if (!label) throw new BadRequestException('Enter a name for this level');
    const [form] = await this.db.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields })
      .from(opsForms)
      .where(and(eq(opsForms.id, body.formId), eq(opsForms.organizationId, orgId)))
      .limit(1);
    if (!form) throw new NotFoundException('Form not found');
    const fields: { key: string; label: string }[] = [];
    allLeafKeys(form.fields as OpsFieldDefinition[] | undefined, fields);
    if (!fields.some((f) => f.key === body.fieldKey)) throw new BadRequestException('Question not found on this form');
    await this.db.db
      .insert(opsCostKeys)
      .values({ organizationId: orgId, formId: form.id, fieldKey: body.fieldKey, label })
      .onConflictDoUpdate({ target: [opsCostKeys.formId, opsCostKeys.fieldKey], set: { label } });
    await this.log(orgId, actorId, 'stock_linked', `Cost level "${label}" = ${form.name} · ${body.fieldKey}`, form.id);
    const rebuilt = await this.rebuildDims(orgId);
    return { ok: true, rebuilt };
  }

  async removeCostKey(orgId: string, id: string, actorId?: string | null) {
    const [row] = await this.db.db
      .delete(opsCostKeys)
      .where(and(eq(opsCostKeys.id, id), eq(opsCostKeys.organizationId, orgId)))
      .returning();
    if (!row) throw new NotFoundException('Cost level not found');
    await this.log(orgId, actorId, 'stock_unlinked', `Cost level "${row.label}" removed`, row.formId);
    const rebuilt = await this.rebuildDims(orgId);
    return { ok: true, rebuilt };
  }

  /** Recompute dimensions on every slip-linked move after the cost keys change. */
  async rebuildDims(orgId: string) {
    const subs = (await this.db.db.execute(sql`
      select distinct submission_id from ops_stock_moves
      where organization_id = ${orgId} and submission_id is not null
    `)) as unknown as { submission_id: string }[];
    for (const row of subs) {
      const dims = await this.dimsFor(orgId, row.submission_id);
      await this.db.db
        .update(opsStockMoves)
        .set({ dimensions: dims })
        .where(and(eq(opsStockMoves.organizationId, orgId), eq(opsStockMoves.submissionId, row.submission_id)));
    }
    // Labour / power / machine lines (Operations costing) carry the same levels.
    const lineSubs = (await this.db.db.execute(sql`
      select distinct submission_id from ops_cost_lines
      where organization_id = ${orgId} and submission_id is not null and status = 'active'
    `)) as unknown as { submission_id: string }[];
    for (const row of lineSubs) {
      const dims = await this.dimsFor(orgId, row.submission_id);
      await this.db.db.execute(sql`
        update ops_cost_lines set dimensions = ${JSON.stringify(dims)}::jsonb
        where organization_id = ${orgId} and submission_id = ${row.submission_id}
      `);
    }
    return subs.length + lineSubs.length;
  }

  /**
   * Rule-based cost-level suggestions: questions on forms that book stock whose
   * label looks like an id (block, order, lot, batch, job, customer, party, no/number),
   * not yet a cost key.
   */
  async costKeySuggestions(orgId: string) {
    const forms = await this.db.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          sql`exists (select 1 from ops_stock_moves m where m.form_id = ${opsForms.id})`,
        ),
      );
    const taken = new Set(
      (await this.listCostKeys(orgId)).map((k) => `${k.formId}:${k.fieldKey}`),
    );
    const LOOKS_LIKE_ID = /\b(block|order|lot|batch|job|customer|party|client|site|project|no|number|id)\b/i;
    const out: { formId: string; formName: string; fieldKey: string; fieldLabel: string; label: string }[] = [];
    for (const form of forms) {
      const fields: { key: string; label: string; type?: string }[] = [];
      allLeafKeys(form.fields as OpsFieldDefinition[] | undefined, fields);
      for (const f of fields) {
        if (taken.has(`${form.id}:${f.key}`)) continue;
        const words = `${f.label} ${f.key}`.replace(/[_\-]+/g, ' ');
        const m = words.match(LOOKS_LIKE_ID);
        if (!m) continue;
        if (f.type === 'number' && /^(no|number)$/i.test(m[1])) continue;
        out.push({ formId: form.id, formName: form.name, fieldKey: f.key, fieldLabel: f.label, label: f.label.slice(0, 60) });
      }
    }
    return out.slice(0, 40);
  }

  /** Cost-key labels in use, for "group by level" pickers. */
  async costLevels(orgId: string) {
    const keys = await this.listCostKeys(orgId);
    return [...new Set(keys.map((k) => k.label))];
  }

  /** Question keys used on forms that book stock, for "group by question". */
  async costFields(orgId: string) {
    const forms = await this.db.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          sql`exists (select 1 from ops_stock_moves m where m.form_id = ${opsForms.id} and m.direction = 'out')`,
        ),
      );
    const seen = new Map<string, string>();
    for (const form of forms) {
      const out: { key: string; label: string }[] = [];
      leafKeys(form.fields as OpsFieldDefinition[] | undefined, out);
      for (const f of out) if (!seen.has(f.key)) seen.set(f.key, `${f.label} (${form.name})`);
    }
    return [...seen].map(([key, label]) => ({ key, label }));
  }

  /** Items at or below their reorder level, or with under a week of stock left. */
  async lowStock(orgId: string) {
    const { items } = await this.overview(orgId);
    return items.filter((item) => {
      const onHand = num(item.onHand);
      if (item.reorderLevel != null) return onHand <= num(item.reorderLevel);
      return onHand <= 0 || (item.daysLeft != null && item.daysLeft < 7);
    });
  }

  /** Goods lines sitting on a form. Owner picks which ones fill a container. */
  async previewImport(orgId: string, formId: string) {
    const [form] = await this.db.db
      .select()
      .from(opsForms)
      .where(and(eq(opsForms.id, formId), eq(opsForms.organizationId, orgId)))
      .limit(1);
    if (!form) throw new NotFoundException('Form not found');
    const items = await this.db.db
      .select()
      .from(opsStockItems)
      .where(eq(opsStockItems.organizationId, orgId));
    const byName = new Map<string, (typeof items)[number]>();
    for (const item of items) {
      byName.set(normName(item.name), item);
      for (const alias of item.aliases ?? []) byName.set(normName(alias), item);
    }
    const subs = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        formSnapshot: opsFormSubmissions.formSnapshot,
        createdAt: opsFormSubmissions.createdAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, formId),
          sql`${opsFormSubmissions.deletedAt} is null`,
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(80);
    const imported = new Set<string>();
    if (subs.length) {
      const marks = await this.db.db
        .select({ note: opsStockMoves.note, submissionId: opsStockMoves.submissionId })
        .from(opsStockMoves)
        .where(
          and(
            eq(opsStockMoves.organizationId, orgId),
            eq(opsStockMoves.direction, 'in'),
            sql`${opsStockMoves.submissionId} in (${sql.join(
              subs.map((s) => sql`${s.id}`),
              sql`, `,
            )})`,
          ),
        );
      for (const mark of marks) {
        const slot = importSlot(mark.note);
        if (slot && mark.submissionId) imported.add(`${mark.submissionId}:${slot}`);
      }
    }
    const formGroups = goodsGroups(asFields(form.fields));
    const lines = [];
    for (const sub of subs) {
      const payload = (sub.payload ?? {}) as Record<string, unknown>;
      const groups = goodsGroups(asFields(sub.formSnapshot)).length
        ? goodsGroups(asFields(sub.formSnapshot))
        : formGroups;
      const context = submissionContext(asFields(sub.formSnapshot).length ? asFields(sub.formSnapshot) : asFields(form.fields), payload);
      for (const group of groups) {
        for (const row of lineRows(payload, group)) {
          const itemName = String(row.read(group.nameKey) ?? '').trim();
          const rawQty = num(row.read(group.qtyKey));
          if (!itemName || !(rawQty > 0)) continue;
          const unit = String(
            (group.unitKey ? row.read(group.unitKey) : '') ||
              row.read(`${group.qtyKey}__unit`) ||
              group.qtyUnit ||
              '',
          ).trim();
          let rate = group.rateKey ? num(row.read(group.rateKey)) : 0;
          if (!(rate > 0) && group.amountKey) {
            const amount = num(row.read(group.amountKey));
            if (amount > 0) rate = amount / rawQty;
          }
          const match = byName.get(normName(itemName));
          lines.push({
            submissionId: sub.id,
            slot: row.slot,
            itemName,
            qty: rawQty,
            unit,
            rate: Math.round(rate * 100) / 100,
            context,
            createdAt: sub.createdAt,
            suggestedItemId: match?.id ?? null,
            alreadyImported: imported.has(`${sub.id}:${row.slot}`),
          });
        }
      }
    }
    return { lines };
  }

  async importLines(
    orgId: string,
    formId: string,
    lines: {
      submissionId: string;
      slot: string;
      itemId: string;
      qty: number;
      unit?: string;
      rate: number;
      itemName?: string;
    }[],
    actorId?: string | null,
  ) {
    if (!lines.length) throw new BadRequestException('No lines selected');
    const catalog = await this.catalog(orgId);
    let filled = 0;
    for (const line of lines) {
      const qtyIn = Number(line.qty);
      const rateIn = Number(line.rate);
      if (!(qtyIn > 0) || !(rateIn >= 0) || !line.itemId || !line.submissionId || !line.slot) continue;
      const [item] = await this.db.db
        .select()
        .from(opsStockItems)
        .where(and(eq(opsStockItems.id, line.itemId), eq(opsStockItems.organizationId, orgId)))
        .limit(1);
      if (!item) continue;
      const mark = `imp:${line.submissionId}:${line.slot}`;
      const [dup] = await this.db.db
        .select({ id: opsStockMoves.id })
        .from(opsStockMoves)
        .where(
          and(
            eq(opsStockMoves.organizationId, orgId),
            eq(opsStockMoves.submissionId, line.submissionId),
            sql`${opsStockMoves.note} like ${mark + '%'}`,
          ),
        )
        .limit(1);
      if (dup) continue;
      const qty = toBaseQty(qtyIn, line.unit || baseUnit(item.unit), item.unit, catalog);
      const rate = qtyIn > 0 && qty > 0 ? (rateIn * qtyIn) / qty : rateIn;
      const onHand = num(item.onHand);
      const avg = num(item.avgRate);
      const nextQty = onHand + qty;
      const nextAvg = nextQty > 0 ? (onHand * avg + qty * rate) / nextQty : rate;
      const note = `${mark}|${(line.itemName || item.name).slice(0, 80)}`;
      const locationId = await this.defaultLocationId(orgId);
      const lotId = await this.lotIn(orgId, item, qty, rate, locationId, { code: line.itemName || null });
      await this.bumpBalance(orgId, item.id, locationId, qty);
      await this.db.db.insert(opsStockMoves).values({
        lotId,
        locationId,
        organizationId: orgId,
        itemId: item.id,
        direction: 'in',
        qty: qty.toFixed(3),
        rate: rate.toFixed(2),
        amount: (qty * rate).toFixed(2),
        formId,
        submissionId: line.submissionId,
        note: note.slice(0, 240),
        kind: 'import',
        dimensions: await this.dimsFor(orgId, line.submissionId),
      });
      const alias = (line.itemName || '').trim();
      const aliases = [...(item.aliases ?? [])];
      if (alias && normName(alias) !== normName(item.name) && !aliases.some((a) => normName(a) === normName(alias))) {
        aliases.push(alias.slice(0, 160));
      }
      await this.db.db
        .update(opsStockItems)
        .set({
          onHand: nextQty.toFixed(3),
          avgRate: nextAvg.toFixed(2),
          aliases,
          updatedAt: new Date(),
        })
        .where(eq(opsStockItems.id, item.id));
      item.aliases = aliases;
      item.onHand = nextQty.toFixed(3);
      item.avgRate = nextAvg.toFixed(2);
      filled += 1;
    }
    if (filled) {
      await this.log(orgId, actorId, 'stock_received', `${filled} lines added to the container`, formId, {
        filled,
      });
    }
    return { filled };
  }

  /** Take one imported invoice line back out of its container. */
  async undoImport(orgId: string, submissionId: string, slot: string, actorId?: string | null) {
    const mark = `imp:${submissionId}:${slot}`;
    const [move] = await this.db.db
      .select()
      .from(opsStockMoves)
      .where(
        and(
          eq(opsStockMoves.organizationId, orgId),
          eq(opsStockMoves.submissionId, submissionId),
          eq(opsStockMoves.direction, 'in'),
          sql`${opsStockMoves.note} like ${mark + '%'}`,
        ),
      )
      .limit(1);
    if (!move) throw new NotFoundException('This line is not in the container');
    const [item] = await this.db.db
      .select()
      .from(opsStockItems)
      .where(and(eq(opsStockItems.id, move.itemId), eq(opsStockItems.organizationId, orgId)))
      .limit(1);
    if (!item) throw new NotFoundException('Container not found');
    const qty = num(move.qty);
    const rate = num(move.rate);
    const onHand = num(item.onHand);
    const avg = num(item.avgRate);
    const nextQty = onHand - qty;
    const nextAvg = nextQty > 0 ? (onHand * avg - qty * rate) / nextQty : 0;
    if (move.lotId) {
      const [lot] = await this.db.db.select().from(opsStockLots).where(eq(opsStockLots.id, move.lotId)).limit(1);
      if (lot && num(lot.onHand) + 0.0005 < num(lot.qtyIn)) {
        throw new BadRequestException('Part of this lot is already used, so it cannot be taken out');
      }
      await this.db.db.delete(opsStockMoves).where(eq(opsStockMoves.id, move.id));
      if (lot) await this.db.db.delete(opsStockLots).where(eq(opsStockLots.id, lot.id));
    } else {
      await this.db.db.delete(opsStockMoves).where(eq(opsStockMoves.id, move.id));
    }
    await this.bumpBalance(orgId, item.id, move.locationId ?? (await this.defaultLocationId(orgId)), -qty);
    await this.db.db
      .update(opsStockItems)
      .set({
        onHand: nextQty.toFixed(3),
        avgRate: (nextAvg > 0 ? nextAvg : 0).toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(opsStockItems.id, item.id));
    await this.log(orgId, actorId, 'stock_received', `${item.name}: −${qty} ${item.unit} wapas`, move.formId, {
      itemId: item.id,
      undone: mark,
    });
    return { ok: true };
  }
}

export const PRESET_UNITS: {
  code: string;
  label: string;
  family: string;
  factor: number;
  aliases: string[];
}[] = [
  { code: 'mg', label: 'mg', family: 'weight', factor: 0.000001, aliases: ['milligram'] },
  { code: 'gram', label: 'gram', family: 'weight', factor: 0.001, aliases: ['g', 'gm', 'grams'] },
  { code: 'kg', label: 'kg', family: 'weight', factor: 1, aliases: ['kgs', 'kilo', 'kilogram'] },
  { code: 'quintal', label: 'quintal', family: 'weight', factor: 100, aliases: ['qtl'] },
  { code: 'ton', label: 'ton', family: 'weight', factor: 1000, aliases: ['mt', 'tonne', 'tonnes'] },
  { code: 'mm', label: 'mm', family: 'length', factor: 0.001, aliases: ['millimetre'] },
  { code: 'cm', label: 'cm', family: 'length', factor: 0.01, aliases: ['centimetre'] },
  { code: 'inch', label: 'inch', family: 'length', factor: 0.0254, aliases: ['in', 'inches'] },
  { code: 'feet', label: 'feet', family: 'length', factor: 0.3048, aliases: ['ft', 'foot'] },
  { code: 'meter', label: 'meter', family: 'length', factor: 1, aliases: ['m', 'mtr', 'metre'] },
  { code: 'kme', label: 'KME', family: 'length', factor: 1, aliases: [] },
  { code: 'sqft', label: 'sq ft', family: 'area', factor: 1, aliases: ['sqft', 'sq.ft', 'sft', 'square feet', 'square foot', 'sq feet'] },
  { code: 'sqm', label: 'sq m', family: 'area', factor: 10.76391, aliases: ['sqm', 'sq.m', 'sqmtr', 'square meter', 'square metre', 'sq meter'] },
  { code: 'sqinch', label: 'sq in', family: 'area', factor: 0.00694444, aliases: ['sqin', 'sq.in', 'square inch'] },
  { code: 'sqyd', label: 'sq yd', family: 'area', factor: 9, aliases: ['sqyd', 'sq.yd', 'gaj', 'square yard'] },
  { code: 'ml', label: 'ml', family: 'volume', factor: 0.001, aliases: ['millilitre'] },
  { code: 'litre', label: 'litre', family: 'volume', factor: 1, aliases: ['l', 'ltr', 'liter'] },
  { code: 'nos', label: 'NOS', family: 'count', factor: 1, aliases: ['no', 'number'] },
  { code: 'pcs', label: 'pcs', family: 'count', factor: 1, aliases: ['pc', 'piece', 'pieces'] },
  { code: 'slab', label: 'slab', family: 'count', factor: 1, aliases: ['slabs'] },
  { code: 'box', label: 'box', family: 'count', factor: 1, aliases: ['boxes'] },
  { code: 'bundle', label: 'bundle', family: 'count', factor: 1, aliases: ['bundles'] },
];

function findPreset(raw: string) {
  const key = unitKey(raw);
  return PRESET_UNITS.find(
    (unit) => unit.code === key || unit.label.toLowerCase() === key || unit.aliases.some((alias) => alias === key),
  );
}

function normName(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function importAlias(note: string | null) {
  if (!note?.startsWith('imp:')) return '';
  return (note.split('|')[1] ?? '').trim();
}

function importSlot(note: string | null) {
  if (!note?.startsWith('imp:')) return '';
  const body = note.slice(4).split('|')[0] ?? '';
  const cut = body.indexOf(':');
  return cut >= 0 ? body.slice(cut + 1) : '';
}

type GoodsGroup = {
  key: string;
  repeat: boolean;
  nameKey: string;
  qtyKey: string;
  qtyUnit?: string;
  unitKey?: string;
  rateKey?: string;
  amountKey?: string;
};

function asFields(value: unknown): OpsFieldDefinition[] {
  return Array.isArray(value) ? (value as OpsFieldDefinition[]) : [];
}

function goodsGroups(fields: OpsFieldDefinition[] | undefined): GoodsGroup[] {
  const groups: GoodsGroup[] = [];
  const visit = (list: OpsFieldDefinition[] | undefined, repeatParent: boolean) => {
    for (const field of list ?? []) {
      const kids = field.fields ?? [];
      const repeating = Boolean(
        field.repeatFromField || field.repeatMode === 'manual' || field.repeatMode === 'count_field',
      );
      if (kids.length) {
        const picked = pickGoods(field.key, kids);
        if (picked) groups.push({ ...picked, repeat: repeating || repeatParent || true });
        else visit(kids, repeating);
      }
    }
  };
  visit(fields, false);
  if (!groups.length) {
    const picked = pickGoods('slip', fields ?? []);
    if (picked) groups.push({ ...picked, repeat: false });
  }
  return groups;
}

function pickGoods(key: string, fields: OpsFieldDefinition[]): Omit<GoodsGroup, 'repeat'> | null {
  const leaves = fields.filter((field) => field.type !== 'group' && field.type !== 'heading');
  const textish = leaves.filter((field) =>
    field.type === 'text' || field.type === 'textarea' || field.type === 'select',
  );
  const numbers = leaves.filter(
    (field) => field.type === 'number' || field.type === 'integer',
  );
  if (!textish.length || !numbers.length) return null;
  const unitField = textish.find((field) => /^(unit|rate per)\b/i.test(field.label || '') || field.key === 'unit');
  const name =
    textish.find(
      (field) =>
        field.key !== unitField?.key &&
        /item|goods|maal|particular|product|material|description/i.test(field.label || field.key),
    ) || textish.find((field) => field.key !== unitField?.key);
  if (!name) return null;
  const billed = numbers.find((field) => /billed/i.test(field.label || field.key));
  const qty =
    billed ||
    numbers.find((field) => STOCK_QTY_FIELD_HINT.test(field.label || field.key)) ||
    numbers[0];
  const rate = numbers.find((field) => /rate|price|dar\b/i.test(field.label || field.key));
  const amount = numbers.find(
    (field) =>
      field.key !== qty.key &&
      field.key !== rate?.key &&
      /amount|taxable|value|total/i.test(field.label || field.key),
  );
  return {
    key,
    nameKey: name.key,
    qtyKey: qty.key,
    qtyUnit: qty.unit,
    unitKey: unitField?.key,
    rateKey: rate?.key,
    amountKey: amount?.key,
  };
}

function lineRows(payload: Record<string, unknown>, group: GoodsGroup) {
  const rows: { slot: string; read: (key: string) => unknown }[] = [];
  const count = repeatCount(payload, group);
  for (let i = 1; i <= count; i++) {
    const slot = `${group.key}:${i}`;
    const read = (fieldKey: string) => payload[`${fieldKey}_${i}`] ?? payload[fieldKey];
    if (String(read(group.nameKey) ?? '').trim() || num(read(group.qtyKey)) > 0) {
      rows.push({ slot, read });
    }
  }
  if (rows.length) return rows;
  const raw = payload[group.key];
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { rows?: unknown[] }).rows)
      ? (raw as { rows: Record<string, unknown>[] }).rows
      : [];
  list.forEach((row, index) => {
    if (!row || typeof row !== 'object') return;
    const record = row as Record<string, unknown>;
    rows.push({
      slot: `${group.key}:${index + 1}`,
      read: (fieldKey: string) => record[fieldKey],
    });
  });
  return rows;
}

function repeatCount(payload: Record<string, unknown>, group: GoodsGroup) {
  if (!group.repeat) return 1;
  const marked = num(payload[`__repeat_${group.key}`]);
  if (marked > 0) return Math.min(marked, 40);
  let n = 0;
  for (let i = 1; i <= 40; i++) {
    const name = String(payload[`${group.nameKey}_${i}`] ?? '').trim();
    const qty = num(payload[`${group.qtyKey}_${i}`]);
    if (!name && !(qty > 0)) break;
    n = i;
  }
  return n;
}

function submissionContext(fields: OpsFieldDefinition[] | undefined, payload: Record<string, unknown>) {
  const bits: string[] = [];
  for (const field of fields ?? []) {
    if (field.type === 'group' || field.fields?.length) continue;
    if (field.type !== 'text' && field.type !== 'select') continue;
    const value = String(payload[field.key] ?? '').trim();
    if (!value || value.length > 40) continue;
    if (/invoice|bill|supplier|vendor|gst/i.test(field.label || field.key)) bits.push(value);
    if (bits.length >= 2) break;
  }
  return bits.join(' · ');
}
