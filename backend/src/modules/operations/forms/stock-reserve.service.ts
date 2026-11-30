import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsFormSubmissions,
  opsStockItems,
  opsStockReservations,
} from '../../../core/database/schema/operations.js';

const RELEASE_REASONS = new Set(['dispatched', 'cancelled', 'manual']);

/**
 * Hold stock for one record (an order) so two orders cannot promise the same
 * stones. Free = on hand − held. Released by hand, or when the record's chain
 * ends (done → used, stopped → released; see TaskEngineService.finishInstance).
 */
@Injectable()
export class OpsStockReserveService {
  constructor(private readonly db: DatabaseService) {}

  /** On hand, held and free per item (all items, or the given ones). */
  async freeStock(orgId: string, itemIds?: string[]) {
    const rows = await this.db.db
      .select({
        id: opsStockItems.id,
        name: opsStockItems.name,
        unit: opsStockItems.unit,
        onHand: opsStockItems.onHand,
        // Spelled out: inside a select list drizzle prints a bare "id", which the
        // subquery would read as r.id.
        held: sql<string>`coalesce((select sum(r.qty) from ops_stock_reservations r
          where r.item_id = "ops_stock_items"."id" and r.status = 'reserved'), 0)`,
      })
      .from(opsStockItems)
      .where(
        and(
          eq(opsStockItems.organizationId, orgId),
          itemIds?.length ? inArray(opsStockItems.id, itemIds) : undefined,
        ),
      )
      .orderBy(opsStockItems.name);
    return rows.map((r) => {
      const onHand = Number(r.onHand);
      const held = Number(r.held);
      return {
        id: r.id,
        name: r.name,
        unit: r.unit,
        onHand,
        held,
        free: round(onHand - held),
      };
    });
  }

  async reserve(
    orgId: string,
    userId: string,
    input: {
      itemId?: string;
      recordSubmissionId?: string;
      qty?: unknown;
      note?: string | null;
    },
  ) {
    const itemId = String(input.itemId ?? '').trim();
    const recordId = String(input.recordSubmissionId ?? '').trim();
    const qty = Number(input.qty);
    if (!itemId || !recordId)
      throw new BadRequestException(
        'itemId and recordSubmissionId are required',
      );
    if (!Number.isFinite(qty) || qty <= 0)
      throw new BadRequestException('Quantity must be more than 0');
    const [record] = await this.db.db
      .select({ id: opsFormSubmissions.id })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.id, recordId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(1);
    if (!record) throw new NotFoundException('Record not found');
    return this.db.db.transaction(async (tx) => {
      // One hold at a time per item, so two orders cannot both take the last stones.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'stock-hold:' + itemId}))`,
      );
      const [item] = await tx
        .select({
          id: opsStockItems.id,
          name: opsStockItems.name,
          unit: opsStockItems.unit,
          onHand: opsStockItems.onHand,
        })
        .from(opsStockItems)
        .where(
          and(
            eq(opsStockItems.organizationId, orgId),
            eq(opsStockItems.id, itemId),
          ),
        )
        .limit(1);
      if (!item) throw new NotFoundException('Stock item not found');
      const [{ held } = { held: '0' }] = await tx
        .select({
          held: sql<string>`coalesce(sum(${opsStockReservations.qty}), 0)`,
        })
        .from(opsStockReservations)
        .where(
          and(
            eq(opsStockReservations.itemId, itemId),
            eq(opsStockReservations.status, 'reserved'),
          ),
        );
      const free = round(Number(item.onHand) - Number(held));
      if (qty > free) {
        throw new BadRequestException(
          `Only ${free} ${item.unit} of ${item.name} is free (${Number(item.onHand)} on hand, ${Number(held)} held)`,
        );
      }
      const [row] = await tx
        .insert(opsStockReservations)
        .values({
          organizationId: orgId,
          itemId,
          recordSubmissionId: recordId,
          qty: String(qty),
          note: input.note?.trim()?.slice(0, 500) || null,
          createdBy: userId,
        })
        .returning();
      return { ...row, qty: Number(row.qty), free: round(free - qty) };
    });
  }

  async release(orgId: string, reservationId: string, reason = 'manual') {
    const why = RELEASE_REASONS.has(reason) ? reason : 'manual';
    const [row] = await this.db.db
      .update(opsStockReservations)
      .set({
        status: why === 'dispatched' ? 'used' : 'released',
        releasedAt: new Date(),
        releaseReason: why,
      })
      .where(
        and(
          eq(opsStockReservations.organizationId, orgId),
          eq(opsStockReservations.id, reservationId),
          eq(opsStockReservations.status, 'reserved'),
        ),
      )
      .returning();
    if (!row)
      throw new NotFoundException(
        'No held stock with that id (already released?)',
      );
    return { ...row, qty: Number(row.qty) };
  }

  async listForRecord(orgId: string, recordSubmissionId: string) {
    const rows = await this.db.db
      .select({
        id: opsStockReservations.id,
        itemId: opsStockReservations.itemId,
        itemName: opsStockItems.name,
        unit: opsStockItems.unit,
        qty: opsStockReservations.qty,
        status: opsStockReservations.status,
        note: opsStockReservations.note,
        createdAt: opsStockReservations.createdAt,
        releasedAt: opsStockReservations.releasedAt,
        releaseReason: opsStockReservations.releaseReason,
      })
      .from(opsStockReservations)
      .innerJoin(
        opsStockItems,
        eq(opsStockItems.id, opsStockReservations.itemId),
      )
      .where(
        and(
          eq(opsStockReservations.organizationId, orgId),
          eq(opsStockReservations.recordSubmissionId, recordSubmissionId),
        ),
      )
      .orderBy(desc(opsStockReservations.createdAt));
    return rows.map((r) => ({ ...r, qty: Number(r.qty) }));
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;
