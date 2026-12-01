import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, asc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsCostBookings,
  opsCostHeads,
  opsCostLines,
  opsCostMappings,
  opsCostRates,
  opsCostSlipItems,
  type OpsCostGap,
} from '../../../core/database/schema/ops_costing.js';
import {
  opsFormEvents,
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
} from '../../../core/database/schema/operations.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { processTemplates } from '../../../core/database/schema/task_engine.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import {
  OPS_SUBMISSION_CREATED_EVENT,
  OPS_SUBMISSION_UPDATED_EVENT,
  type OpsSubmissionEvent,
} from '../forms/forms.service.js';
import { lookupSubmissionId } from '../forms/lookup-answer-pull.util.js';
import { opsCostingEnabled } from '../forms/ops-forms-flags.js';
import { baseUnit, toBaseQty, type UnitRow } from '../forms/stock.service.js';
import {
  answerNumber,
  answerText,
  conditionMatches,
  durationHours,
  equalShares,
  findField,
  hoursPerUnit,
  itemKeyOf,
  repeatSlotCount,
  round,
  slotKey,
} from './ops-costing-booking.util.js';
import { OpsStockService } from '../forms/stock.service.js';
import { OpsCostingService } from './ops-costing.service.js';
import { dateKeyIn, rateOn } from './ops-costing.util.js';

const MAX_HOPS = 5;
const REBOOK_LIMIT = 500;

type ItemRef = {
  mode: 'field' | 'lookup';
  fieldKey: string;
  via: 'setting' | 'chain';
};

/** One item a slip (or one repeat slot of it) is about. */
interface ItemSlot {
  slot: number;
  itemKey: string | null;
  itemLabel: string | null;
  itemSubmissionId: string | null;
  via: 'field' | 'lookup' | 'none';
}

interface SlipItems {
  /** The repeat group the item reference sits in (one quantity is split over its slots). */
  groupKey: string | null;
  slots: ItemSlot[];
}

interface NewLine {
  headId: string;
  mappingId: string;
  slot: number | null;
  shareCount: number | null;
  itemKey: string | null;
  itemLabel: string | null;
  quantity: number;
  unit: string;
  rate: number | null;
  amount: number | null;
  rateEffectiveFrom: string | null;
  note: string | null;
}

export interface BookResult {
  submissionId: string;
  skipped?: 'flag_off' | 'deleted' | 'not_configured';
  lines: number;
  items: number;
  gaps: OpsCostGap[];
}

/**
 * Operations costing B2 (docs/ops-costing-plan.md): books cost lines from slips.
 * Runs after the slip is committed (submission events) and never fails a submit;
 * a failure is kept in ops_cost_bookings for the re-book action. Stock is never
 * read for writing or changed. An edit supersedes the slip's lines and re-derives
 * them at the rate valid on the slip's own day; a deleted slip's lines are left
 * in place and left out of reports.
 */
@Injectable()
export class OpsCostingBookingService {
  private readonly logger = new Logger(OpsCostingBookingService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly costing: OpsCostingService,
    private readonly stock: OpsStockService,
  ) {}

  // ---------------------------------------------------------------------------
  // Listeners (post-commit, best effort)
  // ---------------------------------------------------------------------------

  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onSubmissionCreated(evt: OpsSubmissionEvent): Promise<void> {
    await this.onSlip(evt);
  }

  @OnEvent(OPS_SUBMISSION_UPDATED_EVENT, { async: true })
  async onSubmissionUpdated(evt: OpsSubmissionEvent): Promise<void> {
    await this.onSlip(evt);
  }

  private async onSlip(evt: OpsSubmissionEvent): Promise<void> {
    try {
      if (!(await this.flagOn(evt.organizationId))) return;
      const ids = [evt.submissionId, ...(evt.nestedSubmissionIds ?? [])];
      for (const id of [...new Set(ids)])
        await this.safeBook(evt.organizationId, id);
    } catch (err: any) {
      this.logger.error(
        `Cost booking skipped for ${evt.submissionId}: ${err?.message || err}`,
      );
    }
  }

  /** Book one slip; any error is recorded (status failed) instead of thrown. */
  async safeBook(
    orgId: string,
    submissionId: string,
  ): Promise<BookResult | null> {
    try {
      return await this.book(orgId, submissionId);
    } catch (err: any) {
      const message = String(err?.message ?? err).slice(0, 500);
      this.logger.warn(`Cost booking failed for ${submissionId}: ${message}`);
      await this.recordFailure(orgId, submissionId, message).catch((e) =>
        this.logger.error(
          `Could not record cost booking failure: ${e?.message || e}`,
        ),
      );
      return null;
    }
  }

  private async flagOn(orgId: string): Promise<boolean> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return opsCostingEnabled((org?.settings ?? {}) as Record<string, unknown>);
  }

  private async recordFailure(
    orgId: string,
    submissionId: string,
    message: string,
  ) {
    const [sub] = await this.db.db
      .select({ formId: opsFormSubmissions.formId })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!sub) return;
    await this.db.db
      .insert(opsCostBookings)
      .values({
        submissionId,
        organizationId: orgId,
        formId: sub.formId,
        status: 'failed',
        error: message,
      })
      .onConflictDoUpdate({
        target: opsCostBookings.submissionId,
        set: {
          status: 'failed',
          error: message,
          attempts: sql`${opsCostBookings.attempts} + 1`,
          bookedAt: new Date(),
        },
      });
    await this.db.db.insert(opsFormEvents).values({
      organizationId: orgId,
      formId: sub.formId,
      event: 'cost_booking_failed',
      changes: { submissionId, error: message },
      actorId: null,
    });
  }

  // ---------------------------------------------------------------------------
  // Booking
  // ---------------------------------------------------------------------------

  /** (Re)book every cost line of one slip. Idempotent: the slip's old lines are superseded. */
  async book(orgId: string, submissionId: string): Promise<BookResult> {
    const empty = {
      submissionId,
      lines: 0,
      items: 0,
      gaps: [] as OpsCostGap[],
    };
    if (!(await this.flagOn(orgId))) return { ...empty, skipped: 'flag_off' };
    const sub = await this.loadSlip(orgId, submissionId);
    if (sub.deletedAt) return { ...empty, skipped: 'deleted' };
    const [form] = await this.db.db
      .select()
      .from(opsForms)
      .where(eq(opsForms.id, sub.formId))
      .limit(1);
    if (!form) throw new NotFoundException('Form not found');
    const mappings = await this.db.db
      .select({ m: opsCostMappings, head: opsCostHeads })
      .from(opsCostMappings)
      .innerJoin(opsCostHeads, eq(opsCostHeads.id, opsCostMappings.headId))
      .where(
        and(
          eq(opsCostMappings.formId, form.id),
          eq(opsCostMappings.active, true),
          eq(opsCostHeads.active, true),
          isNull(opsCostHeads.deletedAt),
        ),
      );
    const ref = await this.itemRef(orgId, form);
    if (!mappings.length && !ref)
      return { ...empty, skipped: 'not_configured' };

    const fields = this.slipFields(sub, form);
    const payload = sub.payload ?? {};
    const timeZone = await loadOrgTimezone(this.db.db, orgId);
    const bookedOn = dateKeyIn(sub.createdAt, timeZone);
    const items = await this.slipItems(orgId, ref, fields, payload);
    const catalog = await this.costing.unitCatalog(orgId);
    const headIds = [...new Set(mappings.map((x) => x.head.id))];
    const rates = headIds.length
      ? await this.db.db
          .select()
          .from(opsCostRates)
          .where(inArray(opsCostRates.headId, headIds))
      : [];

    const gaps: OpsCostGap[] = [];
    const lines: NewLine[] = [];
    for (const { m, head } of mappings) {
      const headRates = rates
        .filter((r) => r.headId === head.id)
        .map((r) => ({ ...r, effectiveFrom: String(r.effectiveFrom) }));
      const rate = rateOn(headRates, bookedOn);
      const rateNum = rate ? Number(rate.rate) : null;
      const before = lines.length;
      const qtyHit = findField(fields, m.fieldKey);
      if (!qtyHit) {
        gaps.push({ mappingId: m.id, reason: 'question_missing' });
        continue;
      }
      // Quantity per repeat slot when its question repeats; else one quantity.
      const qtyGroup = qtyHit.group;
      const slots = qtyGroup
        ? range(repeatSlotCount(qtyGroup, payload))
        : [null];
      for (const slot of slots) {
        const at = (key: string, group: OpsFieldDefinition | null) =>
          payload[
            slot != null && group && group.key === qtyGroup?.key
              ? slotKey(key, slot)
              : key
          ];
        if (m.conditionFieldKey) {
          const condHit = findField(fields, m.conditionFieldKey);
          if (
            !conditionMatches(
              at(m.conditionFieldKey, condHit?.group ?? null),
              m.conditionEquals,
            )
          ) {
            continue;
          }
        }
        let quantity: number | null;
        let note: string | null = null;
        if (m.quantityMode === 'duration') {
          const endHit = findField(fields, m.endFieldKey ?? '');
          const d = durationHours(
            at(m.fieldKey, qtyGroup),
            at(m.endFieldKey ?? '', endHit?.group ?? null),
            timeZone,
            m.maxDurationHours == null ? null : Number(m.maxDurationHours),
          );
          if (!d.ok) {
            gaps.push({ mappingId: m.id, reason: d.reason });
            continue;
          }
          const perUnit = hoursPerUnit(head.unit, catalog);
          if (!perUnit) {
            gaps.push({ mappingId: m.id, reason: 'unit_not_time' });
            continue;
          }
          quantity = round(d.hours / perUnit, 4);
        } else {
          const raw = answerNumber(at(m.fieldKey, qtyGroup));
          if (raw == null || raw <= 0) continue;
          const key = slot != null ? slotKey(m.fieldKey, slot) : m.fieldKey;
          const unitAnswer = payload[`${key}__unit`];
          const picked =
            typeof unitAnswer === 'string' && unitAnswer.trim()
              ? unitAnswer
              : baseUnit(qtyHit.field.unit || head.unit);
          quantity = this.convert(raw, picked, head.unit, catalog);
          if (quantity == null) {
            quantity = raw;
            note = `unit ${picked} not converted to ${head.unit}`;
          }
        }
        if (!(quantity > 0)) continue;

        // Which item(s): the same slot when the item repeats in the same group,
        // the split over all item slots when only the item repeats, else the one item.
        const sameGroup = slot != null && items.groupKey === qtyGroup?.key;
        if (sameGroup) {
          const it = items.slots.find((s) => s.slot === slot) ?? noItem(slot);
          lines.push(
            this.line(
              m.id,
              head.id,
              it,
              quantity,
              head.unit,
              rateNum,
              rate,
              slot,
              null,
              note,
            ),
          );
        } else if (items.groupKey && items.slots.length) {
          this.split(
            lines,
            gaps,
            m.id,
            head.id,
            items,
            quantity,
            head.unit,
            rateNum,
            rate,
            note,
          );
        } else if (items.groupKey) {
          // The item repeats but no slot is filled: all of it is general.
          gaps.push({ mappingId: m.id, reason: 'item_unresolved' });
          lines.push(
            this.line(
              m.id,
              head.id,
              noItem(0),
              quantity,
              head.unit,
              rateNum,
              rate,
              slot,
              null,
              note,
            ),
          );
        } else {
          const it = items.slots[0] ?? noItem(0);
          lines.push(
            this.line(
              m.id,
              head.id,
              it,
              quantity,
              head.unit,
              rateNum,
              rate,
              slot,
              null,
              note,
            ),
          );
        }
      }
      // Booked without a rate (none valid on the slip's day yet): cost not fully known.
      if (!rate && lines.length > before)
        gaps.push({ mappingId: m.id, reason: 'no_rate' });
    }

    const dimensions = await this.stock.dimsFor(orgId, submissionId);
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'ops-cost:' + submissionId}))`,
      );
      await tx
        .update(opsCostLines)
        .set({ status: 'superseded', supersededAt: new Date() })
        .where(
          and(
            eq(opsCostLines.submissionId, submissionId),
            eq(opsCostLines.source, 'form'),
            eq(opsCostLines.status, 'active'),
          ),
        );
      if (lines.length) {
        await tx.insert(opsCostLines).values(
          lines.map((l) => ({
            organizationId: orgId,
            headId: l.headId,
            mappingId: l.mappingId,
            source: 'form',
            formId: form.id,
            submissionId,
            slot: l.slot,
            shareCount: l.shareCount,
            itemKey: l.itemKey,
            itemLabel: l.itemLabel,
            quantity: l.quantity.toFixed(4),
            unit: l.unit,
            rate: l.rate == null ? null : l.rate.toFixed(4),
            amount: l.amount == null ? null : l.amount.toFixed(2),
            rateEffectiveFrom: l.rateEffectiveFrom,
            bookedOn,
            note: l.note,
            dimensions,
          })),
        );
      }
      await this.writeItems(
        tx,
        orgId,
        form.id,
        submissionId,
        ref ? items.slots : [],
      );
      await tx
        .insert(opsCostBookings)
        .values({
          submissionId,
          organizationId: orgId,
          formId: form.id,
          status: 'ok',
          gaps,
        })
        .onConflictDoUpdate({
          target: opsCostBookings.submissionId,
          set: {
            status: 'ok',
            gaps,
            error: null,
            attempts: sql`${opsCostBookings.attempts} + 1`,
            bookedAt: new Date(),
          },
        });
    });
    return {
      submissionId,
      lines: lines.length,
      items: ref ? items.slots.length : 0,
      gaps,
    };
  }

  private line(
    mappingId: string,
    headId: string,
    it: ItemSlot,
    quantity: number,
    unit: string,
    rate: number | null,
    rateRow: { effectiveFrom: string } | null,
    slot: number | null,
    shareCount: number | null,
    note: string | null,
  ): NewLine {
    return {
      headId,
      mappingId,
      slot,
      shareCount,
      itemKey: it.itemKey,
      itemLabel: it.itemLabel,
      quantity,
      unit,
      rate,
      amount: rate == null ? null : round(quantity * rate, 2),
      rateEffectiveFrom: rateRow?.effectiveFrom ?? null,
      note,
    };
  }

  /**
   * Equal split of one quantity over N item slots (recommendation — needs Ankit sir's
   * confirmation). Unresolved slots' shares are added into one general line.
   */
  private split(
    lines: NewLine[],
    gaps: OpsCostGap[],
    mappingId: string,
    headId: string,
    items: SlipItems,
    quantity: number,
    unit: string,
    rate: number | null,
    rateRow: { effectiveFrom: string } | null,
    note: string | null,
  ) {
    const n = items.slots.length;
    const shares = equalShares(quantity, rate, n);
    let leftQty = 0;
    let leftAmount: number | null = rate == null ? null : 0;
    let left = 0;
    items.slots.forEach((it, i) => {
      const share = shares[i];
      if (it.itemKey) {
        lines.push({
          headId,
          mappingId,
          slot: it.slot,
          shareCount: n,
          itemKey: it.itemKey,
          itemLabel: it.itemLabel,
          quantity: share.quantity,
          unit,
          rate,
          amount: share.amount,
          rateEffectiveFrom: rateRow?.effectiveFrom ?? null,
          note: [`allocated 1/${n}`, note].filter(Boolean).join(' · '),
        });
      } else {
        left += 1;
        leftQty += share.quantity;
        if (leftAmount != null && share.amount != null)
          leftAmount += share.amount;
      }
    });
    if (left) {
      gaps.push({ mappingId, reason: 'item_unresolved' });
      lines.push({
        headId,
        mappingId,
        slot: null,
        shareCount: n,
        itemKey: null,
        itemLabel: null,
        quantity: round(leftQty, 4),
        unit,
        rate,
        amount: leftAmount == null ? null : round(leftAmount, 2),
        rateEffectiveFrom: rateRow?.effectiveFrom ?? null,
        note: [`unallocated ${left}/${n}`, note].filter(Boolean).join(' · '),
      });
    }
  }

  private convert(
    qty: number,
    from: string,
    to: string,
    catalog: UnitRow[],
  ): number | null {
    if (from.trim().toLowerCase() === to.trim().toLowerCase())
      return round(qty, 4);
    const a = hoursPerUnit(from, catalog);
    const b = hoursPerUnit(to, catalog);
    if (a != null && b != null) return round((qty * a) / b, 4);
    if (a != null || b != null) return null;
    try {
      return round(toBaseQty(qty, from, to, catalog), 4);
    } catch {
      return null;
    }
  }

  private async writeItems(
    tx: any,
    orgId: string,
    formId: string,
    submissionId: string,
    slots: ItemSlot[],
  ) {
    await tx
      .delete(opsCostSlipItems)
      .where(eq(opsCostSlipItems.submissionId, submissionId));
    if (!slots.length) return;
    await tx.insert(opsCostSlipItems).values(
      slots.map((s) => ({
        submissionId,
        slot: s.slot,
        organizationId: orgId,
        formId,
        itemKey: s.itemKey,
        itemLabel: s.itemLabel,
        itemSubmissionId: s.itemSubmissionId,
        resolvedVia: s.via,
        updatedAt: new Date(),
      })),
    );
  }

  // ---------------------------------------------------------------------------
  // Item resolution
  // ---------------------------------------------------------------------------

  /** The form's costItemRef, else the chain item number field when it starts a chain. */
  private async itemRef(
    orgId: string,
    form: { id: string; settings: unknown },
  ): Promise<ItemRef | null> {
    const raw = (form.settings as Record<string, any> | null)?.costItemRef;
    if (
      raw &&
      (raw.mode === 'field' || raw.mode === 'lookup') &&
      typeof raw.fieldKey === 'string'
    ) {
      return { mode: raw.mode, fieldKey: raw.fieldKey, via: 'setting' };
    }
    const [chain] = await this.db.db
      .select({ key: processTemplates.subjectKeyField })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.startFormId, form.id),
          sql`${processTemplates.subjectKeyField} IS NOT NULL`,
        ),
      )
      .limit(1);
    return chain?.key
      ? { mode: 'field', fieldKey: chain.key, via: 'chain' }
      : null;
  }

  private async slipItems(
    orgId: string,
    ref: ItemRef | null,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<SlipItems> {
    if (!ref) return { groupKey: null, slots: [noItem(0)] };
    const hit = findField(fields, ref.fieldKey);
    if (!hit) return { groupKey: null, slots: [noItem(0)] };
    const one = async (raw: unknown, slot: number): Promise<ItemSlot> => {
      if (ref.mode === 'field') {
        const label = answerText(raw);
        const key = itemKeyOf(label);
        return key
          ? {
              slot,
              itemKey: key,
              itemLabel: label!.slice(0, 160),
              itemSubmissionId: null,
              via: 'field',
            }
          : noItem(slot);
      }
      const id = lookupSubmissionId(raw);
      const found = id
        ? await this.registerItem(orgId, id, 1, new Set())
        : null;
      return found ? { slot, ...found, via: 'lookup' } : noItem(slot);
    };
    if (!hit.group)
      return { groupKey: null, slots: [await one(payload[ref.fieldKey], 0)] };
    const n = repeatSlotCount(hit.group, payload);
    const slots: ItemSlot[] = [];
    for (let i = 1; i <= n; i++)
      slots.push(await one(payload[slotKey(ref.fieldKey, i)], i));
    return { groupKey: hit.group.key, slots };
  }

  /** Follow a lookup to the register slip that names the item (at most MAX_HOPS). */
  private async registerItem(
    orgId: string,
    submissionId: string,
    hop: number,
    seen: Set<string>,
  ): Promise<{
    itemKey: string;
    itemLabel: string;
    itemSubmissionId: string;
  } | null> {
    if (hop > MAX_HOPS || seen.has(submissionId)) return null;
    seen.add(submissionId);
    const [sub] = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(1);
    if (!sub) return null;
    const [form] = await this.db.db
      .select()
      .from(opsForms)
      .where(eq(opsForms.id, sub.formId))
      .limit(1);
    if (!form) return null;
    const ref = await this.itemRef(orgId, form);
    if (!ref) return null;
    const fields = this.slipFields(sub, form);
    const hit = findField(fields, ref.fieldKey);
    // A register names one item: a repeated reference there is not followed.
    if (!hit || hit.group) return null;
    const raw = (sub.payload ?? {})[ref.fieldKey];
    if (ref.mode === 'lookup') {
      const next = lookupSubmissionId(raw);
      return next ? this.registerItem(orgId, next, hop + 1, seen) : null;
    }
    const label = answerText(raw);
    const key = itemKeyOf(label);
    return key
      ? {
          itemKey: key,
          itemLabel: label!.slice(0, 160),
          itemSubmissionId: sub.id,
        }
      : null;
  }

  private slipFields(
    sub: { formSnapshot?: unknown },
    form: { fields: unknown },
  ): OpsFieldDefinition[] {
    const snap = sub.formSnapshot;
    return (
      Array.isArray(snap) && snap.length ? snap : form.fields
    ) as OpsFieldDefinition[];
  }

  private async loadSlip(orgId: string, submissionId: string) {
    const [sub] = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!sub) throw new NotFoundException('Slip not found');
    return sub;
  }

  // ---------------------------------------------------------------------------
  // Read + re-book
  // ---------------------------------------------------------------------------

  /** One slip's cost lines (active first), its items and booking state. */
  async slipCosts(orgId: string, submissionId: string) {
    await this.costing.assertEnabled(orgId);
    const sub = await this.loadSlip(orgId, submissionId);
    const [lines, items, [booking]] = await Promise.all([
      this.db.db
        .select({
          id: opsCostLines.id,
          head: opsCostHeads.name,
          status: opsCostLines.status,
          itemKey: opsCostLines.itemKey,
          itemLabel: opsCostLines.itemLabel,
          slot: opsCostLines.slot,
          shareCount: opsCostLines.shareCount,
          quantity: opsCostLines.quantity,
          unit: opsCostLines.unit,
          rate: opsCostLines.rate,
          amount: opsCostLines.amount,
          rateEffectiveFrom: opsCostLines.rateEffectiveFrom,
          bookedOn: opsCostLines.bookedOn,
          note: opsCostLines.note,
          createdAt: opsCostLines.createdAt,
        })
        .from(opsCostLines)
        .leftJoin(opsCostHeads, eq(opsCostHeads.id, opsCostLines.headId))
        .where(eq(opsCostLines.submissionId, submissionId))
        .orderBy(asc(opsCostLines.status), asc(opsCostLines.createdAt)),
      this.db.db
        .select()
        .from(opsCostSlipItems)
        .where(eq(opsCostSlipItems.submissionId, submissionId))
        .orderBy(asc(opsCostSlipItems.slot)),
      this.db.db
        .select()
        .from(opsCostBookings)
        .where(eq(opsCostBookings.submissionId, submissionId)),
    ]);
    const active = lines.filter((l) => l.status === 'active');
    const num = (v: unknown) => (v == null ? null : Number(v));
    return {
      submissionId,
      slipDeleted: Boolean(sub.deletedAt),
      booking: booking ?? null,
      items: items.map((i) => ({
        slot: i.slot,
        itemKey: i.itemKey,
        itemLabel: i.itemLabel,
        resolvedVia: i.resolvedVia,
      })),
      total: round(
        active.reduce((s, l) => s + (num(l.amount) ?? 0), 0),
        2,
      ),
      costNotFullyKnown:
        active.some((l) => l.amount == null) ||
        ((booking?.gaps as OpsCostGap[] | undefined)?.length ?? 0) > 0,
      lines: lines.map((l) => ({
        ...l,
        quantity: num(l.quantity),
        rate: num(l.rate),
        amount: num(l.amount),
      })),
    };
  }

  /**
   * Re-book, idempotent, dry run by default. Never touches stock.
   * reprice: active lines with no rate get the rate now valid on their day.
   * retry: slips whose booking failed are booked again.
   * backfill: item rows for older slips of forms with costItemRef (no cost lines).
   */
  async rebook(
    orgId: string,
    opts: {
      dryRun?: boolean;
      scope?: ('reprice' | 'retry' | 'backfill')[];
      formId?: string;
      since?: string;
      limit?: number;
      cursor?: string;
    } = {},
  ) {
    await this.costing.assertEnabled(orgId);
    const dryRun = opts.dryRun !== false;
    const scope = new Set(
      opts.scope?.length ? opts.scope : ['reprice', 'retry', 'backfill'],
    );
    const limit = Math.min(
      Math.max(Math.trunc(opts.limit ?? 200), 1),
      REBOOK_LIMIT,
    );
    const perSlip = new Map<
      string,
      {
        submissionId: string;
        repriced: number;
        retried: boolean;
        backfilled: number;
        skipped?: string;
      }
    >();
    const row = (id: string) => {
      let r = perSlip.get(id);
      if (!r) {
        r = { submissionId: id, repriced: 0, retried: false, backfilled: 0 };
        perSlip.set(id, r);
      }
      return r;
    };
    const formCond = (col: any) =>
      opts.formId ? eq(col, opts.formId) : sql`true`;

    if (scope.has('reprice')) {
      const open = await this.db.db
        .select({ line: opsCostLines })
        .from(opsCostLines)
        .innerJoin(
          opsFormSubmissions,
          eq(opsFormSubmissions.id, opsCostLines.submissionId),
        )
        .where(
          and(
            eq(opsCostLines.organizationId, orgId),
            eq(opsCostLines.status, 'active'),
            sql`${opsCostLines.rate} IS NULL`,
            isNull(opsFormSubmissions.deletedAt),
            formCond(opsCostLines.formId),
            opts.since ? gte(opsCostLines.bookedOn, opts.since) : sql`true`,
          ),
        )
        .limit(limit);
      const heads = [
        ...new Set(
          open.map((o) => o.line.headId).filter((x): x is string => !!x),
        ),
      ];
      const rates = heads.length
        ? await this.db.db
            .select()
            .from(opsCostRates)
            .where(inArray(opsCostRates.headId, heads))
        : [];
      for (const { line } of open) {
        if (!line.submissionId || !line.headId) continue;
        const r = rateOn(
          rates
            .filter((x) => x.headId === line.headId)
            .map((x) => ({ ...x, effectiveFrom: String(x.effectiveFrom) })),
          String(line.bookedOn),
        );
        if (!r) {
          row(line.submissionId).skipped = 'no rate yet';
          continue;
        }
        row(line.submissionId).repriced += 1;
        if (dryRun) continue;
        await this.db.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${'ops-cost:' + line.submissionId}))`,
          );
          await tx
            .update(opsCostLines)
            .set({
              rate: Number(r.rate).toFixed(4),
              amount: round(Number(line.quantity) * Number(r.rate), 2).toFixed(
                2,
              ),
              rateEffectiveFrom: r.effectiveFrom,
              repricedAt: new Date(),
            })
            .where(
              and(
                eq(opsCostLines.id, line.id),
                sql`${opsCostLines.rate} IS NULL`,
              ),
            );
          await this.dropGap(tx, line.submissionId!, line.mappingId, 'no_rate');
        });
      }
    }

    if (scope.has('retry')) {
      const failed = await this.db.db
        .select({ submissionId: opsCostBookings.submissionId })
        .from(opsCostBookings)
        .where(
          and(
            eq(opsCostBookings.organizationId, orgId),
            eq(opsCostBookings.status, 'failed'),
            formCond(opsCostBookings.formId),
          ),
        )
        .limit(limit);
      for (const f of failed) {
        const r = row(f.submissionId);
        if (dryRun) {
          r.retried = true;
          continue;
        }
        const res = await this.safeBook(orgId, f.submissionId);
        r.retried = !!res;
        if (!res) r.skipped = 'failed again';
      }
    }

    let nextCursor: string | null = null;
    if (scope.has('backfill')) {
      const forms = (
        await this.db.db
          .select({ id: opsForms.id, settings: opsForms.settings })
          .from(opsForms)
          .where(
            and(
              eq(opsForms.organizationId, orgId),
              isNull(opsForms.deletedAt),
              formCond(opsForms.id),
            ),
          )
      ).filter((f) => (f.settings as Record<string, any> | null)?.costItemRef);
      if (forms.length) {
        const subs = await this.db.db
          .select()
          .from(opsFormSubmissions)
          .where(
            and(
              eq(opsFormSubmissions.organizationId, orgId),
              inArray(
                opsFormSubmissions.formId,
                forms.map((f) => f.id),
              ),
              isNull(opsFormSubmissions.deletedAt),
              opts.cursor ? gt(opsFormSubmissions.id, opts.cursor) : sql`true`,
              sql`NOT EXISTS (SELECT 1 FROM ops_cost_slip_items i WHERE i.submission_id = ${opsFormSubmissions.id})`,
            ),
          )
          .orderBy(asc(opsFormSubmissions.id))
          .limit(limit);
        const formById = new Map(
          (
            await this.db.db
              .select()
              .from(opsForms)
              .where(
                inArray(
                  opsForms.id,
                  [...new Set(subs.map((s) => s.formId))].concat([
                    '00000000-0000-0000-0000-000000000000',
                  ]),
                ),
              )
          ).map((f) => [f.id, f]),
        );
        for (const sub of subs) {
          const form = formById.get(sub.formId)!;
          const ref = await this.itemRef(orgId, form);
          const items = await this.slipItems(
            orgId,
            ref,
            this.slipFields(sub, form),
            sub.payload ?? {},
          );
          row(sub.id).backfilled = items.slots.length;
          if (!dryRun) {
            await this.db.db.transaction(async (tx) => {
              await tx.execute(
                sql`select pg_advisory_xact_lock(hashtext(${'ops-cost:' + sub.id}))`,
              );
              const [already] = await tx
                .select({ id: opsCostSlipItems.id })
                .from(opsCostSlipItems)
                .where(eq(opsCostSlipItems.submissionId, sub.id))
                .limit(1);
              if (!already)
                await this.writeItems(
                  tx,
                  orgId,
                  sub.formId,
                  sub.id,
                  items.slots,
                );
            });
          }
        }
        if (subs.length === limit) nextCursor = subs[subs.length - 1].id;
      }
    }

    const list = [...perSlip.values()];
    return {
      dryRun,
      scope: [...scope],
      totals: {
        slips: list.length,
        repriced: list.reduce((s, r) => s + r.repriced, 0),
        retried: list.filter((r) => r.retried).length,
        backfilled: list.filter((r) => r.backfilled > 0).length,
      },
      perSlip: list,
      nextCursor,
    };
  }

  private async dropGap(
    tx: any,
    submissionId: string,
    mappingId: string | null,
    reason: string,
  ) {
    const [b] = await tx
      .select()
      .from(opsCostBookings)
      .where(eq(opsCostBookings.submissionId, submissionId))
      .limit(1);
    if (!b) return;
    const still = await tx
      .select({ id: opsCostLines.id })
      .from(opsCostLines)
      .where(
        and(
          eq(opsCostLines.submissionId, submissionId),
          eq(opsCostLines.status, 'active'),
          mappingId ? eq(opsCostLines.mappingId, mappingId) : sql`true`,
          sql`${opsCostLines.rate} IS NULL`,
        ),
      )
      .limit(1);
    if (still.length) return;
    const gaps = ((b.gaps ?? []) as OpsCostGap[]).filter(
      (g) => !(g.reason === reason && g.mappingId === mappingId),
    );
    await tx
      .update(opsCostBookings)
      .set({ gaps })
      .where(eq(opsCostBookings.submissionId, submissionId));
  }
}

function noItem(slot: number): ItemSlot {
  return {
    slot,
    itemKey: null,
    itemLabel: null,
    itemSubmissionId: null,
    via: 'none',
  };
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1);
}
