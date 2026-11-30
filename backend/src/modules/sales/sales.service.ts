import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leads } from '../../core/database/schema/leads.js';
import {
  SALE_SOURCES,
  SALE_STATUSES,
  SALE_VALUE_STANDINGS,
  type SaleItem,
  type SaleRow,
} from '../../core/database/schema/sales.js';
import {
  assignedUserSqlAnd,
  canAccessAssignedUser,
  resolveTeamDataScope,
  type TeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import {
  SALE_RECORDED_EVENT,
  SALES_GROUP_BYS,
  dateIst,
  itemsValue,
  num,
  round2,
  scalar,
  valueStandingOf,
  type SaleDraft,
  type SaleRecordedEvent,
  type SaleStatus,
  type SalesGroupBy,
  type SalesListFilters,
  type SalesViewer,
} from './contracts.js';
import { isUuid, rowsOf, withOrg } from './sales-db.util.js';
import {
  convertTotals,
  sumByCurrency,
  type CurrencyAmount,
} from './value/value-estimate.util.js';
import { SalesSettingsService } from './sales-settings.service.js';

/** Fields a person changed by hand; a later re-sync from the source leaves them alone. */
const LOCKABLE = [
  'value',
  'saleDate',
  'items',
  'status',
  'salespersonId',
  'notes',
  'currency',
] as const;

export interface UpsertResult {
  sale: SaleRow;
  created: boolean;
  changed: boolean;
}

export interface ManualSaleInput {
  leadId?: string | null;
  saleDate?: string;
  value?: number | null;
  valueEstimated?: boolean;
  currency?: string;
  items?: SaleItem[];
  salespersonId?: string | null;
  status?: SaleStatus;
  customerName?: string | null;
  customerPhone?: string | null;
  city?: string | null;
  notes?: string | null;
}

const ADMIN = ['owner', 'admin', 'super_admin'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Columns of a sale row as raw SQL returns them → the drizzle shape. */
function mapRow(r: Record<string, any>): SaleRow {
  return {
    id: r.id,
    organizationId: r.organization_id,
    leadId: r.lead_id ?? null,
    customerId: r.customer_id ?? null,
    linkState: r.link_state,
    saleDate:
      r.sale_date instanceof Date
        ? r.sale_date.toISOString().slice(0, 10)
        : String(r.sale_date).slice(0, 10),
    value: r.value === null || r.value === undefined ? null : String(r.value),
    currency: r.currency,
    valueStanding: r.value_standing,
    paidAmount: String(r.paid_amount ?? '0'),
    items: (r.items ?? []) as SaleItem[],
    productFamily: r.product_family ?? null,
    salespersonId: r.salesperson_id ?? null,
    salespersonName: r.salesperson_name ?? null,
    status: r.status,
    source: r.source,
    sourceId: r.source_id,
    customerName: r.customer_name ?? null,
    customerPhone: r.customer_phone ?? null,
    city: r.city ?? null,
    notes: r.notes ?? null,
    winState: r.win_state,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    createdBy: r.created_by ?? null,
    updatedBy: r.updated_by ?? null,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
    cancelledAt: r.cancelled_at ? new Date(r.cancelled_at) : null,
  };
}

export function saleJson(s: SaleRow) {
  return {
    id: s.id,
    leadId: s.leadId,
    customerId: s.customerId,
    linkState: s.linkState,
    unlinked: s.linkState === 'unlinked',
    saleDate: s.saleDate,
    value: s.value === null ? null : Number(s.value),
    currency: s.currency,
    valueStanding: s.valueStanding,
    paidAmount: Number(s.paidAmount || 0),
    items: s.items,
    productFamily: s.productFamily,
    salespersonId: s.salespersonId,
    salespersonName: s.salespersonName,
    status: s.status,
    source: s.source,
    sourceId: s.sourceId,
    customerName: s.customerName,
    customerPhone: s.customerPhone,
    city: s.city,
    notes: s.notes,
    winState: s.winState,
    repeatOfLeadId: (s.metadata?.repeatOfLeadId as string) ?? null,
    // S3: how the value was reached (estimate basis, why missing, who gave it, the group question).
    valueBasis:
      s.valueStanding === 'estimated'
        ? ((s.metadata?.valueBasis as { text?: string; lines?: unknown[] }) ??
          null)
        : null,
    valueMissingReason:
      s.valueStanding === 'missing'
        ? ((s.metadata?.valueMissingReason as string) ?? null)
        : null,
    valueGivenBy: (s.metadata?.valueGivenBy as Record<string, unknown>) ?? null,
    valueSkipped: s.metadata?.valueSkipped === true,
    valueAsked: !!(s.metadata?.valueAsk as { state?: string } | undefined)
      ?.state,
    valueLocked: ((s.metadata?.lockedFields as string[]) ?? []).includes(
      'value',
    ),
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    cancelledAt: s.cancelledAt ? s.cancelledAt.toISOString() : null,
  };
}

/**
 * The sales ledger store (package S1). Writers (sales-writers.service.ts) call `upsertFromSource`;
 * people use create / update / cancel; the read side lists, totals and shows one sale. Every query
 * runs inside `withOrg` (row-level security) and filters by org. Effects of a linked sale (Won,
 * new deal, customer, legacy tables, ledger, Meta) live in SalesEffectsService and run after a write
 * through the `sales.sale_recorded` event.
 */
@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: SalesSettingsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  async assertOn(organizationId: string) {
    if (!(await this.settings.moduleOn(organizationId)))
      throw new ForbiddenException(
        'The sales ledger is turned off for this workspace. Turn it on in Settings → Sales.',
      );
  }

  emitRecorded(e: SaleRecordedEvent) {
    try {
      this.events?.emit(SALE_RECORDED_EVENT, e);
    } catch (err) {
      this.logger.warn(
        `sale event not raised: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  // ───────────────────────────── Write side ─────────────────────────────

  /**
   * Idempotent write from a source record: one row per (org, source, sourceId). A second call updates
   * the row only where the source changed and a person has not edited the field by hand. Does nothing
   * (returns null) while the module is off.
   */
  async upsertFromSource(d: SaleDraft): Promise<UpsertResult | null> {
    if (!(await this.settings.moduleOn(d.organizationId))) return null;
    if (!d.sourceId)
      throw new BadRequestException('A sale needs its source record');
    if (!SALE_SOURCES.includes(d.source))
      throw new BadRequestException('Unknown sale source');
    const s = await this.settings.get(d.organizationId);
    const items = (d.items ?? []).map(cleanItem);
    const value =
      d.value !== undefined && d.value !== null && d.value > 0
        ? round2(d.value)
        : itemsValue(items);
    const standing = valueStandingOf(value, d.valueEstimated);
    const leadId = isUuid(d.leadId) ? d.leadId : null;
    const saleDate = DATE_RE.test(d.saleDate) ? d.saleDate : dateIst();
    const fresh = {
      saleDate,
      value: money(value),
      valueStanding: standing,
      currency: d.currency || s.defaultCurrency,
      paidAmount: money(Math.max(0, d.paidAmount ?? 0)) ?? '0.00',
      items,
      productFamily: items.find((i) => i.family)?.family ?? null,
      salespersonId: isUuid(d.salespersonId) ? d.salespersonId : null,
      salespersonName: d.salespersonName ?? null,
      status: d.status ?? 'booked',
      customerName: d.customerName ?? null,
      customerPhone: d.customerPhone ?? null,
      city: d.city ?? null,
      notes: d.notes ?? null,
    };

    const result = await withOrg(this.db, d.organizationId, async (tx) => {
      const [existingRaw] = rowsOf(
        await tx.execute(sql`
          select * from sales
          where organization_id = ${d.organizationId} and source = ${d.source} and source_id = ${d.sourceId}
          for update`),
      );
      if (!existingRaw) {
        const inserted = rowsOf(
          await tx.execute(sql`
            insert into sales (organization_id, lead_id, link_state, sale_date, value, currency, value_standing,
              paid_amount, items, product_family, salesperson_id, salesperson_name, status, source, source_id,
              customer_name, customer_phone, city, notes, metadata, created_by, updated_by, cancelled_at)
            values (${d.organizationId}, ${leadId}, ${leadId ? 'linked' : 'unlinked'}, ${fresh.saleDate},
              ${fresh.value}, ${fresh.currency}, ${fresh.valueStanding}, ${fresh.paidAmount},
              ${JSON.stringify(fresh.items)}::jsonb, ${fresh.productFamily}, ${fresh.salespersonId},
              ${fresh.salespersonName}, ${fresh.status}, ${d.source}, ${d.sourceId}, ${fresh.customerName},
              ${fresh.customerPhone}, ${fresh.city}, ${fresh.notes}, ${JSON.stringify(d.metadata ?? {})}::jsonb,
              ${d.actorId ?? null}, ${d.actorId ?? null}, ${fresh.status === 'cancelled' ? sql`now()` : null})
            on conflict (organization_id, source, source_id) do nothing
            returning *`),
        );
        if (inserted[0])
          return { sale: mapRow(inserted[0]), created: true, changed: true };
        // Lost a race with another writer: read what it wrote.
        const [again] = rowsOf(
          await tx.execute(sql`select * from sales where organization_id = ${d.organizationId}
            and source = ${d.source} and source_id = ${d.sourceId}`),
        );
        return { sale: mapRow(again), created: false, changed: false };
      }
      const existing = mapRow(existingRaw);
      const locked = new Set(
        ((existing.metadata?.lockedFields as string[]) ?? []).filter(Boolean),
      );
      const patch: Record<string, unknown> = {};
      const set = (k: keyof typeof fresh, v: unknown, cur: unknown) => {
        if (locked.has(k)) return;
        if (JSON.stringify(v ?? null) !== JSON.stringify(cur ?? null))
          patch[k] = v;
      };
      set('saleDate', fresh.saleDate, existing.saleDate);
      if (!locked.has('value')) {
        set('value', fresh.value, money(existing.value));
        set('valueStanding', fresh.valueStanding, existing.valueStanding);
      }
      set('currency', fresh.currency, existing.currency);
      set('paidAmount', fresh.paidAmount, money(existing.paidAmount) ?? '0');
      set('items', fresh.items, existing.items);
      set('productFamily', fresh.productFamily, existing.productFamily);
      if (fresh.salespersonId || !locked.has('salespersonId'))
        set(
          'salespersonId',
          fresh.salespersonId ?? existing.salespersonId,
          existing.salespersonId,
        );
      set('salespersonName', fresh.salespersonName, existing.salespersonName);
      set('status', fresh.status, existing.status);
      set('customerName', fresh.customerName, existing.customerName);
      set('customerPhone', fresh.customerPhone, existing.customerPhone);
      set('city', fresh.city, existing.city);
      set('notes', fresh.notes, existing.notes);
      // A link already made (by a person or S2) is never undone by a re-sync.
      const linkNow = !existing.leadId && leadId;
      if (!Object.keys(patch).length && !linkNow)
        return { sale: existing, created: false, changed: false };
      const updated = rowsOf(
        await tx.execute(sql`
          update sales set
            sale_date = ${(patch.saleDate as string) ?? existing.saleDate},
            value = ${'value' in patch ? (patch.value as string | null) : existing.value},
            value_standing = ${(patch.valueStanding as string) ?? existing.valueStanding},
            currency = ${(patch.currency as string) ?? existing.currency},
            paid_amount = ${(patch.paidAmount as string) ?? existing.paidAmount},
            items = ${JSON.stringify(patch.items ?? existing.items)}::jsonb,
            product_family = ${'productFamily' in patch ? (patch.productFamily as string | null) : existing.productFamily},
            salesperson_id = ${'salespersonId' in patch ? (patch.salespersonId as string | null) : existing.salespersonId},
            salesperson_name = ${'salespersonName' in patch ? (patch.salespersonName as string | null) : existing.salespersonName},
            status = ${(patch.status as string) ?? existing.status},
            customer_name = ${'customerName' in patch ? (patch.customerName as string | null) : existing.customerName},
            customer_phone = ${'customerPhone' in patch ? (patch.customerPhone as string | null) : existing.customerPhone},
            city = ${'city' in patch ? (patch.city as string | null) : existing.city},
            notes = ${'notes' in patch ? (patch.notes as string | null) : existing.notes},
            lead_id = ${linkNow ? leadId : existing.leadId},
            link_state = ${linkNow || existing.leadId ? 'linked' : 'unlinked'},
            cancelled_at = ${(patch.status ?? existing.status) === 'cancelled' ? sql`coalesce(cancelled_at, now())` : null},
            updated_by = ${d.actorId ?? existing.updatedBy},
            updated_at = now()
          where id = ${existing.id} and organization_id = ${d.organizationId}
          returning *`),
      );
      return { sale: mapRow(updated[0]), created: false, changed: true };
    });

    if (result.changed) {
      this.emitRecorded({
        organizationId: d.organizationId,
        saleId: result.sale.id,
        leadId: result.sale.leadId,
        change: result.created
          ? 'created'
          : result.sale.status === 'cancelled'
            ? 'cancelled'
            : 'updated',
      });
    }
    return result;
  }

  /** A person adds a sale by hand (source manual). */
  async createManual(v: SalesViewer, input: ManualSaleInput) {
    await this.assertOn(v.organizationId);
    if (input.leadId) await this.visibleLead(v, input.leadId);
    this.checkInput(input);
    const id = crypto.randomUUID();
    const res = await this.upsertFromSource({
      organizationId: v.organizationId,
      source: 'manual',
      sourceId: id,
      leadId: input.leadId ?? null,
      saleDate: input.saleDate ?? dateIst(),
      value: input.value ?? null,
      valueEstimated: input.valueEstimated,
      currency: input.currency,
      items: input.items,
      salespersonId:
        input.salespersonId ?? (v.role === 'agent' ? v.userId : null),
      status: input.status,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      city: input.city,
      notes: input.notes,
      metadata: { enteredBy: v.userId },
      actorId: v.userId,
    });
    return saleJson(res!.sale);
  }

  private checkInput(input: ManualSaleInput) {
    if (input.saleDate !== undefined && !DATE_RE.test(input.saleDate))
      throw new BadRequestException('Sale date must be YYYY-MM-DD');
    if (
      input.value !== undefined &&
      input.value !== null &&
      !(input.value >= 0)
    )
      throw new BadRequestException('Sale value cannot be negative');
    if (input.status !== undefined && !SALE_STATUSES.includes(input.status))
      throw new BadRequestException('Unknown sale status');
    if (input.items && input.items.length > 50)
      throw new BadRequestException('A sale can have at most 50 items');
  }

  /**
   * A person edits a sale. Edited fields are locked against later re-syncs from the source. Owner /
   * admin edit any sale; others only sales they can see that they entered or sell.
   */
  async updateSale(v: SalesViewer, id: string, input: ManualSaleInput) {
    await this.assertOn(v.organizationId);
    this.checkInput(input);
    const current = await this.getVisible(v, id);
    if (
      !ADMIN.includes(v.role) &&
      v.role !== 'manager' &&
      current.salespersonId !== v.userId &&
      current.createdBy !== v.userId
    )
      throw new ForbiddenException('You can edit only your own sales');
    if (input.leadId !== undefined && input.leadId !== current.leadId) {
      if (input.leadId) await this.visibleLead(v, input.leadId);
    }
    const items = input.items ? input.items.map(cleanItem) : undefined;
    let value: number | null | undefined = input.value;
    if (value === undefined && items) value = itemsValue(items);
    const locked = new Set(
      ((current.metadata?.lockedFields as string[]) ?? []).filter(Boolean),
    );
    if (input.value !== undefined || items) locked.add('value');
    if (input.saleDate !== undefined) locked.add('saleDate');
    if (items) locked.add('items');
    if (input.status !== undefined) locked.add('status');
    if (input.salespersonId !== undefined) locked.add('salespersonId');
    if (input.notes !== undefined) locked.add('notes');
    if (input.currency !== undefined) locked.add('currency');
    void LOCKABLE;
    const nextLead =
      input.leadId === undefined ? current.leadId : input.leadId || null;
    const status = input.status ?? current.status;
    const row = await withOrg(this.db, v.organizationId, async (tx) => {
      const out = rowsOf(
        await tx.execute(sql`
          update sales set
            lead_id = ${nextLead},
            link_state = ${nextLead ? 'linked' : 'unlinked'},
            sale_date = ${input.saleDate ?? current.saleDate},
            value = ${value === undefined ? current.value : value === null ? null : String(round2(value))},
            value_standing = ${value === undefined ? current.valueStanding : valueStandingOf(value, input.valueEstimated)},
            currency = ${input.currency ?? current.currency},
            items = ${JSON.stringify(items ?? current.items)}::jsonb,
            product_family = ${items ? (items.find((i) => i.family)?.family ?? null) : current.productFamily},
            salesperson_id = ${input.salespersonId === undefined ? current.salespersonId : input.salespersonId},
            status = ${status},
            customer_name = ${input.customerName === undefined ? current.customerName : input.customerName},
            customer_phone = ${input.customerPhone === undefined ? current.customerPhone : input.customerPhone},
            city = ${input.city === undefined ? current.city : input.city},
            notes = ${input.notes === undefined ? current.notes : input.notes},
            cancelled_at = ${status === 'cancelled' ? sql`coalesce(cancelled_at, now())` : null},
            metadata = metadata || ${JSON.stringify({ lockedFields: [...locked] })}::jsonb,
            updated_by = ${v.userId},
            updated_at = now()
          where id = ${id} and organization_id = ${v.organizationId}
          returning *`),
      );
      return mapRow(out[0]);
    });
    this.emitRecorded({
      organizationId: v.organizationId,
      saleId: row.id,
      leadId: row.leadId,
      change:
        status === 'cancelled'
          ? 'cancelled'
          : nextLead !== current.leadId
            ? 'linked'
            : 'updated',
    });
    // A sale moved off a lead: that lead's totals change too.
    if (current.leadId && current.leadId !== nextLead) {
      this.emitRecorded({
        organizationId: v.organizationId,
        saleId: row.id,
        leadId: current.leadId,
        change: 'updated',
      });
    }
    return saleJson(row);
  }

  cancelSale(v: SalesViewer, id: string, reason?: string) {
    return this.updateSale(v, id, {
      status: 'cancelled',
      ...(reason ? { notes: reason.slice(0, 2000) } : {}),
    });
  }

  /**
   * Link a sale to a lead (for S2 and for a person on the Unlinked list). Internal callers pass no
   * viewer; the lead must belong to the org.
   */
  async linkToLead(
    organizationId: string,
    saleId: string,
    leadId: string,
    actorId: string | null,
    viewer?: SalesViewer,
  ) {
    await this.assertOn(organizationId);
    if (viewer) {
      await this.getVisible(viewer, saleId);
      await this.visibleLead(viewer, leadId);
    } else {
      const [l] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.id, leadId),
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      if (!l) throw new NotFoundException('Lead not found');
    }
    const row = await withOrg(this.db, organizationId, async (tx) => {
      const out = rowsOf(
        await tx.execute(sql`
          update sales set lead_id = ${leadId}, link_state = 'linked', updated_by = ${actorId}, updated_at = now()
          where id = ${saleId} and organization_id = ${organizationId}
          returning *`),
      );
      if (!out[0]) throw new NotFoundException('Sale not found');
      return mapRow(out[0]);
    });
    this.emitRecorded({ organizationId, saleId, leadId, change: 'linked' });
    return saleJson(row);
  }

  /** Internal: set fields the effects runner owns (lead after a new deal, customer, win state). */
  async patchInternal(
    organizationId: string,
    id: string,
    p: {
      leadId?: string;
      customerId?: string | null;
      winState?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    return withOrg(this.db, organizationId, async (tx) => {
      const out = rowsOf(
        await tx.execute(sql`
          update sales set
            lead_id = coalesce(${p.leadId ?? null}::uuid, lead_id),
            link_state = case when coalesce(${p.leadId ?? null}::uuid, lead_id) is null then 'unlinked' else 'linked' end,
            customer_id = ${p.customerId === undefined ? sql`customer_id` : sql`${p.customerId}::uuid`},
            win_state = coalesce(${p.winState ?? null}, win_state),
            metadata = metadata || ${JSON.stringify(p.metadata ?? {})}::jsonb,
            updated_at = now()
          where id = ${id} and organization_id = ${organizationId}
          returning *`),
      );
      return out[0] ? mapRow(out[0]) : null;
    });
  }

  // ───────────────────────────── Read side ─────────────────────────────

  async getRaw(organizationId: string, id: string): Promise<SaleRow | null> {
    if (!isUuid(id)) return null;
    return withOrg(this.db, organizationId, async (tx) => {
      const [r] = rowsOf(
        await tx.execute(
          sql`select * from sales where id = ${id} and organization_id = ${organizationId}`,
        ),
      );
      return r ? mapRow(r) : null;
    });
  }

  /** Live sales on a lead (not cancelled), oldest first. */
  async liveForLead(
    organizationId: string,
    leadId: string,
  ): Promise<SaleRow[]> {
    return withOrg(this.db, organizationId, async (tx) =>
      rowsOf(
        await tx.execute(sql`select * from sales where organization_id = ${organizationId}
          and lead_id = ${leadId} and status <> 'cancelled' order by sale_date, created_at`),
      ).map(mapRow),
    );
  }

  private async team(v: SalesViewer): Promise<TeamDataScope> {
    return resolveTeamDataScope(this.db, v.organizationId, {
      userId: v.userId,
      role: v.role,
    });
  }

  /** The lead, if this member may see it (the lead list's rule). */
  async visibleLead(v: SalesViewer, leadId: string) {
    if (!isUuid(leadId)) throw new NotFoundException('Lead not found');
    const [lead] = await this.db
      .select({ id: leads.id, assigned: leads.assignedUserId })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, v.organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    if (!canAccessAssignedUser(await this.team(v), lead.assigned))
      throw new ForbiddenException('You do not have access to this lead');
    return lead;
  }

  /**
   * Visibility of a sale = the lead list's rule on its lead. A sale with no lead is seen by the
   * whole org for owner / admin, else by the team of its salesperson.
   */
  private visibilitySql(team: TeamDataScope): SQL {
    if (team.unrestricted) return sql``;
    return sql`and (
      (s.lead_id is not null ${assignedUserSqlAnd(sql`l.assigned_user_id`, team)})
      or (s.lead_id is null ${assignedUserSqlAnd(sql`s.salesperson_id`, team)})
    )`;
  }

  private filterSql(f: SalesListFilters): SQL {
    const parts: SQL[] = [];
    if (f.from && DATE_RE.test(f.from))
      parts.push(sql`and s.sale_date >= ${f.from}`);
    if (f.to && DATE_RE.test(f.to)) parts.push(sql`and s.sale_date <= ${f.to}`);
    if (f.status) {
      if (!SALE_STATUSES.includes(f.status as SaleStatus))
        throw new BadRequestException('Unknown sale status');
      parts.push(sql`and s.status = ${f.status}`);
    } else {
      parts.push(sql`and s.status <> 'cancelled'`);
    }
    if (f.source) parts.push(sql`and s.source = ${f.source}`);
    if (f.link === 'linked' || f.link === 'unlinked')
      parts.push(sql`and s.link_state = ${f.link}`);
    if (f.salespersonId && isUuid(f.salespersonId))
      parts.push(sql`and s.salesperson_id = ${f.salespersonId}`);
    if (f.customerId && isUuid(f.customerId))
      parts.push(sql`and s.customer_id = ${f.customerId}`);
    if (f.leadId && isUuid(f.leadId))
      parts.push(sql`and s.lead_id = ${f.leadId}`);
    if (f.family) parts.push(sql`and s.product_family = ${f.family}`);
    if (f.leadSource) parts.push(sql`and l.source = ${f.leadSource}`);
    if (f.winState) parts.push(sql`and s.win_state = ${f.winState}`);
    if (f.valueStanding === 'to_confirm')
      parts.push(sql`and s.value_standing in ('estimated', 'missing')`);
    else if (f.valueStanding) {
      if (!SALE_VALUE_STANDINGS.includes(f.valueStanding as never))
        throw new BadRequestException(
          'Value standing must be exact, estimated, missing or to_confirm',
        );
      parts.push(sql`and s.value_standing = ${f.valueStanding}`);
    }
    if (f.q?.trim()) {
      const q = `%${f.q.trim().slice(0, 80)}%`;
      parts.push(sql`and (s.customer_name ilike ${q} or s.customer_phone ilike ${q} or l.name ilike ${q}
        or c.name ilike ${q} or s.items::text ilike ${q} or s.notes ilike ${q})`);
    }
    return sql.join(parts, sql` `);
  }

  private fromSql(): SQL {
    return sql`from sales s
      left join leads l on l.id = s.lead_id and l.organization_id = s.organization_id
      left join customers c on c.id = s.customer_id and c.organization_id = s.organization_id
      left join users u on u.id = s.salesperson_id`;
  }

  async list(v: SalesViewer, f: SalesListFilters = {}) {
    await this.assertOn(v.organizationId);
    const team = await this.team(v);
    const limit = Math.min(200, Math.max(1, Math.round(f.limit ?? 50)));
    const offset = Math.max(0, Math.round(f.offset ?? 0));
    return withOrg(this.db, v.organizationId, async (tx) => {
      const where = sql`where s.organization_id = ${v.organizationId} ${this.visibilitySql(team)} ${this.filterSql(f)}`;
      const rows = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select s.*, l.name as lead_name, l.source as lead_source, c.name as customer_display,
            u.name as salesperson_display
          ${this.fromSql()} ${where}
          order by s.sale_date desc, s.created_at desc
          limit ${limit} offset ${offset}`),
      );
      const [tot] = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select count(*)::int as n,
            count(*) filter (where s.value_standing = 'missing')::int as missing_value,
            count(*) filter (where s.value_standing = 'estimated')::int as estimated_value,
            count(*) filter (where s.link_state = 'unlinked')::int as unlinked
          ${this.fromSql()} ${where}`),
      );
      // S3: values are summed per currency, never across currencies.
      const perCurrency = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select s.currency, coalesce(sum(s.value), 0)::float as value, count(*)::int as sales
          ${this.fromSql()} ${where} group by s.currency`),
      );
      const money = await this.moneyTotals(
        v.organizationId,
        perCurrency.map((r) => ({
          currency: String(r.currency),
          value: Number(r.value),
          sales: Number(r.sales),
        })),
      );
      return {
        items: rows.map((r) => ({
          ...saleJson(mapRow(r)),
          leadName: r.lead_name ?? null,
          leadSource: r.lead_source ?? null,
          customerDisplayName:
            r.customer_display ?? r.customer_name ?? r.lead_name ?? null,
          salespersonDisplayName:
            r.salesperson_display ?? r.salesperson_name ?? null,
        })),
        total: Number(tot?.n ?? 0),
        // In `currency` (the org's default, or the one currency of the list); other currencies are
        // in `byCurrency`, and `converted` when the owner set a reporting currency.
        totalValue: money.value,
        currency: money.currency,
        byCurrency: money.byCurrency,
        converted: money.converted,
        missingValue: Number(tot?.missing_value ?? 0),
        estimatedValue: Number(tot?.estimated_value ?? 0),
        unlinked: Number(tot?.unlinked ?? 0),
        limit,
        offset,
      };
    });
  }

  /** Totals by period (day / week / month), salesperson, customer, product family or lead source. */
  async totals(
    v: SalesViewer,
    groupBy: SalesGroupBy,
    f: SalesListFilters & { period?: 'day' | 'week' | 'month' } = {},
  ) {
    await this.assertOn(v.organizationId);
    if (!SALES_GROUP_BYS.includes(groupBy))
      throw new BadRequestException(
        'groupBy must be period, salesperson, customer, family or leadSource',
      );
    const team = await this.team(v);
    const period =
      f.period === 'day' || f.period === 'week' ? f.period : 'month';
    const key: SQL =
      groupBy === 'period'
        ? sql`to_char(date_trunc(${sql.raw(`'${period}'`)}, s.sale_date::timestamp), 'YYYY-MM-DD')`
        : groupBy === 'salesperson'
          ? sql`coalesce(s.salesperson_id::text, 'name:' || coalesce(s.salesperson_name, ''))`
          : groupBy === 'customer'
            ? sql`coalesce(s.customer_id::text, 'lead:' || s.lead_id::text, 'name:' || coalesce(s.customer_name, ''))`
            : groupBy === 'family'
              ? sql`coalesce(s.product_family, '')`
              : sql`coalesce(l.source, '')`;
    const label: SQL =
      groupBy === 'period'
        ? key
        : groupBy === 'salesperson'
          ? sql`coalesce(max(u.name), max(s.salesperson_name))`
          : groupBy === 'customer'
            ? sql`coalesce(max(c.name), max(l.name), max(s.customer_name))`
            : key;
    return withOrg(this.db, v.organizationId, async (tx) => {
      const rows = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select ${key} as key, ${label} as label, s.currency as currency, count(*)::int as sales,
            coalesce(sum(s.value), 0)::float as value,
            coalesce(sum(s.paid_amount), 0)::float as paid,
            count(*) filter (where s.value_standing = 'missing')::int as missing_value,
            count(*) filter (where s.value_standing = 'estimated')::int as estimated_value
          ${this.fromSql()}
          where s.organization_id = ${v.organizationId} ${this.visibilitySql(team)} ${this.filterSql(f)}
          group by 1, 3 order by ${groupBy === 'period' ? sql`1 asc` : sql`5 desc`}
          limit 1000`),
      );
      return this.groupTotals(v.organizationId, groupBy, period, rows);
    });
  }

  /**
   * S3: one group per key with its values per currency. `value` / `paid` are in the org's default
   * currency (or the group's only currency); `byCurrency` lists every currency; `converted` is the
   * total in the owner's reporting currency at the owner's rates, when set.
   */
  private async groupTotals(
    organizationId: string,
    groupBy: SalesGroupBy,
    period: string,
    rows: Record<string, any>[],
  ) {
    const fx = await this.settings.valueSettings(organizationId);
    const { defaultCurrency } = await this.settings.get(organizationId);
    const byKey = new Map<string, Record<string, any>[]>();
    for (const r of rows) {
      const k = String(r.key ?? '');
      byKey.set(k, [...(byKey.get(k) ?? []), r]);
    }
    const groups = [...byKey.entries()].map(([key, rs]) => {
      const byCurrency = sumByCurrency(
        rs.map((r) => ({
          currency: r.currency,
          value: Number(r.value),
          sales: Number(r.sales),
        })),
        defaultCurrency,
      );
      const main = pickMainCurrency(byCurrency, defaultCurrency);
      const mainRows = rs.filter((r) => String(r.currency) === main);
      const label = rs.find(
        (r) => r.label !== null && r.label !== undefined && r.label !== '',
      )?.label;
      return {
        key,
        label: label === undefined ? null : String(label),
        sales: rs.reduce((a, r) => a + Number(r.sales), 0),
        value: round2(mainRows.reduce((a, r) => a + Number(r.value), 0)),
        paid: round2(mainRows.reduce((a, r) => a + Number(r.paid), 0)),
        currency: main,
        byCurrency,
        converted: convertTotals(byCurrency, fx.reportingCurrency, fx.fxRates),
        missingValue: rs.reduce((a, r) => a + Number(r.missing_value), 0),
        estimatedValue: rs.reduce((a, r) => a + Number(r.estimated_value), 0),
      };
    });
    if (groupBy !== 'period') groups.sort((a, b) => b.value - a.value);
    const byCurrency = sumByCurrency(
      groups.flatMap((g) => g.byCurrency),
      defaultCurrency,
    );
    const currency = pickMainCurrency(byCurrency, defaultCurrency);
    return {
      groupBy,
      period: groupBy === 'period' ? period : null,
      groups: groups.slice(0, 500),
      sales: groups.reduce((a, g) => a + g.sales, 0),
      value: byCurrency.find((c) => c.currency === currency)?.value ?? 0,
      currency,
      byCurrency,
      converted: convertTotals(byCurrency, fx.reportingCurrency, fx.fxRates),
    };
  }

  /** Per-currency sums of a list → the headline value (one currency), every currency, converted. */
  private async moneyTotals(organizationId: string, parts: CurrencyAmount[]) {
    const fx = await this.settings.valueSettings(organizationId);
    const { defaultCurrency } = await this.settings.get(organizationId);
    const byCurrency = sumByCurrency(parts, defaultCurrency);
    const currency = pickMainCurrency(byCurrency, defaultCurrency);
    return {
      value: byCurrency.find((c) => c.currency === currency)?.value ?? 0,
      currency,
      byCurrency,
      converted: convertTotals(byCurrency, fx.reportingCurrency, fx.fxRates),
    };
  }

  private async getVisible(v: SalesViewer, id: string): Promise<SaleRow> {
    const sale = await this.getRaw(v.organizationId, id);
    if (!sale) throw new NotFoundException('Sale not found');
    const team = await this.team(v);
    if (team.unrestricted) return sale;
    if (sale.leadId) {
      const [l] = await this.db
        .select({ assigned: leads.assignedUserId })
        .from(leads)
        .where(
          and(
            eq(leads.id, sale.leadId),
            eq(leads.organizationId, v.organizationId),
          ),
        )
        .limit(1);
      if (!canAccessAssignedUser(team, l?.assigned ?? null))
        throw new ForbiddenException('You do not have access to this sale');
    } else if (!canAccessAssignedUser(team, sale.salespersonId)) {
      throw new ForbiddenException('You do not have access to this sale');
    }
    return sale;
  }

  /** One sale with its source record (proforma, trade deal, form entry). */
  async detail(v: SalesViewer, id: string) {
    await this.assertOn(v.organizationId);
    const sale = await this.getVisible(v, id);
    const org = v.organizationId;
    let sourceRecord: Record<string, unknown> | null = null;
    if (sale.source === 'proforma' && isUuid(sale.sourceId)) {
      const [p] = rowsOf<Record<string, any>>(
        await this.db
          .execute(sql`select id, number, status, currency, grand_total, received_total, accepted_at, issue_date
          from proforma_invoices where id = ${sale.sourceId} and organization_id = ${org}`),
      );
      if (p)
        sourceRecord = {
          kind: 'proforma',
          id: p.id,
          number: p.number,
          status: p.status,
          currency: p.currency,
          grandTotal: Number(p.grand_total),
          receivedTotal: Number(p.received_total),
          acceptedAt: p.accepted_at,
          issueDate: p.issue_date,
        };
    } else if (sale.source === 'trade_deal' && isUuid(sale.sourceId)) {
      const [t] = rowsOf<Record<string, any>>(
        await this.db
          .execute(sql`select id, deal_no, stage, total_value, currency, qty, unit, customer_rate
          from trade_deals where id = ${sale.sourceId} and organization_id = ${org}`),
      );
      if (t)
        sourceRecord = {
          kind: 'trade_deal',
          id: t.id,
          dealNo: t.deal_no,
          stage: t.stage,
          totalValue: t.total_value === null ? null : Number(t.total_value),
          currency: t.currency,
          qty: t.qty === null ? null : Number(t.qty),
          unit: t.unit,
          customerRate:
            t.customer_rate === null ? null : Number(t.customer_rate),
        };
    } else if (sale.source === 'form_entry' && isUuid(sale.sourceId)) {
      const [e] = rowsOf<Record<string, any>>(
        await this.db
          .execute(sql`select s.id, s.form_id, s.payload, s.created_at, s.lead_id, f.name, f.fields
          from ops_form_submissions s join ops_forms f on f.id = s.form_id
          where s.id = ${sale.sourceId} and s.organization_id = ${org}`),
      );
      if (e) {
        const fields = (e.fields ?? []) as Array<{
          key: string;
          label?: string;
        }>;
        const payload = (e.payload ?? {}) as Record<string, unknown>;
        sourceRecord = {
          kind: 'form_entry',
          id: e.id,
          formId: e.form_id,
          formName: e.name,
          submittedAt: e.created_at,
          answers: fields
            .filter(
              (fd) => payload[fd.key] !== undefined && payload[fd.key] !== '',
            )
            .slice(0, 40)
            .map((fd) => ({
              key: fd.key,
              label: fd.label ?? fd.key,
              value: payload[fd.key],
            })),
        };
      }
    }
    let lead: Record<string, unknown> | null = null;
    if (sale.leadId) {
      const [l] = rowsOf<Record<string, any>>(
        await this.db
          .execute(sql`select l.id, l.name, l.phone, l.source, l.deal_sequence, st.name as stage_name, st.kind as stage_kind
          from leads l left join lead_stages st on st.id = l.stage_id where l.id = ${sale.leadId} and l.organization_id = ${org}`),
      );
      if (l)
        lead = {
          id: l.id,
          name: l.name,
          phone: l.phone,
          source: l.source,
          dealSequence: l.deal_sequence,
          stageName: l.stage_name,
          stageKind: l.stage_kind,
        };
    }
    return { sale: saleJson(sale), lead, sourceRecord };
  }

  /** A lead's sales and a customer's sales (all their deals), newest first. */
  async historyForLead(v: SalesViewer, leadId: string) {
    await this.visibleLead(v, leadId);
    return this.list(v, { leadId, limit: 200 });
  }

  async historyForCustomer(v: SalesViewer, customerId: string) {
    if (!isUuid(customerId)) throw new NotFoundException('Customer not found');
    return this.list(v, { customerId, limit: 200 });
  }

  // ───────────────────────────── Form mappings ─────────────────────────────

  /** Forms of the org with their sale mapping (owner picks which forms record a sale; none by default). */
  async listForms(organizationId: string) {
    const forms = rowsOf<Record<string, any>>(
      await this.db.execute(sql`select id, name, fields from ops_forms
        where organization_id = ${organizationId} and deleted_at is null order by name`),
    );
    const maps = await withOrg(this.db, organizationId, async (tx) =>
      rowsOf<Record<string, any>>(
        await tx.execute(sql`select form_id, records_sale, mapping, updated_at from sale_form_mappings
          where organization_id = ${organizationId}`),
      ),
    );
    const byForm = new Map(maps.map((m) => [String(m.form_id), m]));
    return forms.map((f) => {
      const m = byForm.get(String(f.id));
      return {
        formId: f.id,
        name: f.name,
        recordsSale: m?.records_sale === true,
        mapping: (m?.mapping ?? {}) as Record<string, unknown>,
        questions: (
          (f.fields ?? []) as Array<{
            key: string;
            label?: string;
            type?: string;
          }>
        ).map((q) => ({
          key: q.key,
          label: q.label ?? q.key,
          type: q.type ?? null,
        })),
      };
    });
  }

  async getFormMapping(organizationId: string, formId: string) {
    if (!isUuid(formId)) return null;
    return withOrg(this.db, organizationId, async (tx) => {
      const [m] = rowsOf<Record<string, any>>(
        await tx.execute(sql`select records_sale, mapping from sale_form_mappings
          where organization_id = ${organizationId} and form_id = ${formId}`),
      );
      return m
        ? {
            recordsSale: m.records_sale === true,
            mapping: (m.mapping ?? {}) as Record<string, any>,
          }
        : null;
    });
  }

  async saveFormMapping(
    v: SalesViewer,
    formId: string,
    input: { recordsSale?: boolean; mapping?: Record<string, unknown> },
  ) {
    if (!ADMIN.includes(v.role))
      throw new ForbiddenException(
        'Only the owner or an admin can choose which forms record a sale',
      );
    if (!isUuid(formId)) throw new NotFoundException('Form not found');
    const [form] = rowsOf<Record<string, any>>(
      await this.db
        .execute(sql`select id, fields from ops_forms where id = ${formId}
        and organization_id = ${v.organizationId} and deleted_at is null`),
    );
    if (!form) throw new NotFoundException('Form not found');
    const keys = new Set(
      ((form.fields ?? []) as Array<{ key: string }>).map((q) => q.key),
    );
    const mapping: Record<string, unknown> = {};
    const QUESTION_KEYS = [
      'customerName',
      'phone',
      'product',
      'lotRef',
      'family',
      'quantity',
      'unit',
      'rate',
      'amount',
      'currency',
      'date',
      'salesperson',
      'city',
      'notes',
    ];
    for (const [k, val] of Object.entries(input.mapping ?? {})) {
      if (val === null || val === undefined || val === '') continue;
      if (QUESTION_KEYS.includes(k)) {
        if (typeof val !== 'string' || !keys.has(val))
          throw new BadRequestException(
            'The mapping points at a question that is not on this form',
          );
        mapping[k] = val;
      } else if (k === 'fixedUnit') {
        mapping[k] = scalar(val).slice(0, 24);
      } else if (k === 'fixedCurrency') {
        const c = scalar(val).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(c))
          throw new BadRequestException(
            'Currency must be a three-letter code such as INR',
          );
        mapping[k] = c;
      } else if (k === 'status') {
        if (!SALE_STATUSES.includes(val as SaleStatus) || val === 'cancelled')
          throw new BadRequestException('Unknown sale status');
        mapping[k] = val;
      }
    }
    const current = await this.getFormMapping(v.organizationId, formId);
    const recordsSale = input.recordsSale ?? current?.recordsSale ?? false;
    const finalMapping = input.mapping ? mapping : (current?.mapping ?? {});
    await withOrg(this.db, v.organizationId, (tx) =>
      tx.execute(sql`
        insert into sale_form_mappings (organization_id, form_id, records_sale, mapping, updated_by)
        values (${v.organizationId}, ${formId}, ${recordsSale}, ${JSON.stringify(finalMapping)}::jsonb, ${v.userId})
        on conflict (organization_id, form_id) do update set records_sale = excluded.records_sale,
          mapping = excluded.mapping, updated_by = excluded.updated_by, updated_at = now()`),
    );
    return { formId, recordsSale, mapping: finalMapping };
  }

  /** Total value of the live sales on a lead (for the legacy columns). */
  async leadTotal(organizationId: string, leadId: string): Promise<number> {
    const sales = await this.liveForLead(organizationId, leadId);
    return round2(sales.reduce((a, s) => a + (num(s.value) ?? 0), 0));
  }
}

/** The currency a headline total is shown in: the org default when present, else the biggest. */
export function pickMainCurrency(
  parts: CurrencyAmount[],
  defaultCurrency: string,
): string {
  if (!parts.length || parts.some((p) => p.currency === defaultCurrency))
    return defaultCurrency;
  return parts[0].currency;
}

/** A money value as the 2-decimal string the numeric column returns (null stays null). */
function money(v: unknown): string | null {
  const n = num(v);
  return n === null ? null : round2(n).toFixed(2);
}

function cleanItem(i: SaleItem): SaleItem {
  const str = (x: unknown, max: number) =>
    typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null;
  return {
    productId: isUuid(i?.productId) ? i.productId : null,
    name: str(i?.name, 255),
    lotRef: str(i?.lotRef, 120),
    family: str(i?.family, 160),
    quantity: num(i?.quantity),
    unit: str(i?.unit, 24),
    rate: num(i?.rate),
    amount: num(i?.amount),
  };
}
