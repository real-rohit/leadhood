import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import type { SaleFormMapping } from '../../core/database/schema/sales.js';
import {
  META_CAPI_SIGNAL_EVENT,
  type MetaCapiSignalEvent,
} from '../../shared/events/meta-capi.event.js';
import { LEDGER_DOMAIN_EVENT } from '../ledger/contracts.js';
import {
  OPS_SUBMISSION_CREATED_EVENT,
  OPS_SUBMISSION_DELETED_EVENT,
  OPS_SUBMISSION_UPDATED_EVENT,
  type OpsSubmissionEvent,
} from '../operations/forms/forms.service.js';
import {
  leadLinkFieldKey,
  phoneLast10,
} from '../operations/forms/form-lead-link.util.js';
import type { OpsFieldDefinition } from '../../core/database/schema/operations.js';
import {
  LEAD_MARKED_CUSTOMER_EVENT,
  OPS_SUBMISSION_LEAD_LINKED_EVENT,
  SALES_MODULE_KEY,
  dateIst,
  draftFromFormEntry,
  num,
  proformaToStatus,
  tradeStageToStatus,
  type LeadMarkedCustomerEvent,
  type OpsSubmissionLeadLinkedEvent,
} from './contracts.js';
import { isUuid, rowsOf, withOrg } from './sales-db.util.js';
import { SalesEffectsService } from './sales-effects.service.js';
import { SalesSettingsService } from './sales-settings.service.js';
import { SalesService } from './sales.service.js';

const RECONCILE_MS = 10 * 60_000;
const RECONCILE_WINDOW_DAYS = 3;

/**
 * Writers of the sales ledger. All idempotent: one row per source record, a second call only updates.
 * - form entries of forms the owner marked "records a sale" (per-form mapping);
 * - proformas: accepted, paid, payments (signals + reconcile);
 * - trade deals: agreed onwards (reconcile);
 * - "mark as customer" (REST and MCP) through `lead.marked_customer`;
 * - a lead moved to Won by any path closes its sales' "mark Won" proposals.
 * Nothing runs while the org's module is off.
 */
@Injectable()
export class SalesWritersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SalesWritersService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly effects: SalesEffectsService,
    private readonly settings: SalesSettingsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    this.timer = setInterval(() => {
      void this.reconcileAll().catch((err) =>
        this.logger.warn(
          `sales reconcile failed: ${String(err?.message || err)}`,
        ),
      );
    }, RECONCILE_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async on(organizationId: string | undefined | null) {
    return !!organizationId && (await this.settings.moduleOn(organizationId));
  }

  // ───────────────────────────── Form entries ─────────────────────────────

  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onSubmitted(e: OpsSubmissionEvent) {
    await this.safe(`entry ${e?.submissionId}`, () =>
      this.syncFormEntry(e.organizationId, e.submissionId),
    );
  }

  @OnEvent(OPS_SUBMISSION_UPDATED_EVENT, { async: true })
  async onEdited(e: OpsSubmissionEvent) {
    await this.safe(`entry ${e?.submissionId}`, () =>
      this.syncFormEntry(e.organizationId, e.submissionId),
    );
  }

  @OnEvent(OPS_SUBMISSION_DELETED_EVENT, { async: true })
  async onDeleted(e: OpsSubmissionEvent) {
    await this.safe(`entry ${e?.submissionId}`, () =>
      this.syncFormEntry(e.organizationId, e.submissionId),
    );
  }

  /** FormLeadLinkService linked (or created) the lead after the entry was saved. */
  @OnEvent(OPS_SUBMISSION_LEAD_LINKED_EVENT, { async: true })
  async onEntryLinked(e: OpsSubmissionLeadLinkedEvent) {
    await this.safe(`entry ${e?.submissionId}`, () =>
      this.syncFormEntry(e.organizationId, e.submissionId),
    );
  }

  /**
   * One form entry → one sale, when its form records a sale. Lead: the entry's own link, else the
   * mapped phone (open deal first, then the latest), else unlinked. A deleted entry cancels its sale.
   */
  async syncFormEntry(organizationId: string, submissionId: string) {
    if (!(await this.on(organizationId)) || !isUuid(submissionId)) return null;
    const [row] = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select s.id, s.form_id, s.payload, s.lead_id, s.created_at, s.deleted_at, s.submitted_by,
          f.fields, f.deleted_at as form_deleted_at
        from ops_form_submissions s join ops_forms f on f.id = s.form_id
        where s.id = ${submissionId} and s.organization_id = ${organizationId}`),
    );
    if (!row) return null;
    const map = await this.sales.getFormMapping(organizationId, row.form_id);
    if (!map?.recordsSale) return null;
    const mapping = map.mapping as SaleFormMapping;
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const draft = draftFromFormEntry(payload, mapping, row.created_at);
    const gone = !!row.deleted_at || !!row.form_deleted_at;

    let leadId: string | null = row.lead_id ?? null;
    if (!leadId) {
      const phoneKey =
        mapping.phone || leadLinkFieldKey(row.fields as OpsFieldDefinition[]);
      const last10 = phoneKey ? phoneLast10(payload[phoneKey]) : null;
      if (last10) leadId = await this.findLeadByPhone(organizationId, last10);
    }
    const salespersonId =
      (draft.salespersonName &&
        (await this.memberByName(organizationId, draft.salespersonName))) ||
      (!mapping.salesperson ? (row.submitted_by ?? null) : null);
    const res = await this.sales.upsertFromSource({
      organizationId,
      source: 'form_entry',
      sourceId: row.id,
      leadId,
      ...draft,
      status: gone ? 'cancelled' : draft.status,
      salespersonId,
      metadata: { formId: row.form_id },
      actorId: row.submitted_by ?? null,
    });
    return res?.sale ?? null;
  }

  // ───────────────────────────── Proformas ─────────────────────────────

  @OnEvent(META_CAPI_SIGNAL_EVENT, { async: true })
  async onCapiSignal(e: MetaCapiSignalEvent) {
    if (
      !e?.leadId ||
      !['proforma_accepted', 'payment_added'].includes(e.reason)
    )
      return;
    await this.safe(`proformas of lead ${e.leadId}`, () =>
      this.syncProformasForLead(e.organizationId, e.leadId!),
    );
  }

  @OnEvent(LEDGER_DOMAIN_EVENT, { async: true })
  async onDomainEvent(e: {
    organizationId?: string;
    type?: string;
    entityId?: string;
    leadId?: string | null;
    payload?: Record<string, unknown>;
  }) {
    if (!e?.organizationId) return;
    if (
      (e.type === 'proforma.accepted' || e.type === 'proforma.paid') &&
      e.entityId
    ) {
      await this.safe(`proforma ${e.entityId}`, () =>
        this.syncProforma(e.organizationId!, e.entityId!),
      );
    } else if (e.type === 'lead.stage_changed' && e.leadId) {
      await this.safe(`won lead ${e.leadId}`, () =>
        this.closeProposals(e.organizationId!, e.leadId!),
      );
    }
  }

  async syncProformasForLead(organizationId: string, leadId: string) {
    if (!(await this.on(organizationId))) return;
    const rows = rowsOf<{ id: string }>(
      await this.db
        .execute(sql`select id from proforma_invoices where organization_id = ${organizationId}
        and lead_id = ${leadId} and kind = 'proforma'`),
    );
    for (const r of rows) await this.syncProforma(organizationId, r.id);
  }

  /** One proforma → one sale once accepted or paid; cancelled / revised cancels it. */
  async syncProforma(organizationId: string, proformaId: string) {
    if (!(await this.on(organizationId)) || !isUuid(proformaId)) return null;
    const [p] = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select id, lead_id, status, kind, currency, grand_total, received_total, accepted_at, issue_date,
          created_by, data, number
        from proforma_invoices where id = ${proformaId} and organization_id = ${organizationId}`),
    );
    if (!p || p.kind !== 'proforma') return null;
    const grand = num(p.grand_total) ?? 0;
    const received = num(p.received_total) ?? 0;
    const status = proformaToStatus({
      status: p.status,
      grandTotal: grand,
      receivedTotal: received,
    });
    if (!status) return null;
    if (status === 'cancelled') {
      // Only cancel a sale that exists; a never-accepted, cancelled PI is not a sale.
      const existing = await this.existing(organizationId, 'proforma', p.id);
      if (!existing) return null;
    }
    const lines = Array.isArray(p.data?.items)
      ? p.data.items
      : Array.isArray(p.data?.lines)
        ? p.data.lines
        : [];
    const items = lines.slice(0, 50).map((l: Record<string, any>) => ({
      productId: isUuid(l.productId) ? l.productId : null,
      name:
        typeof l.name === 'string'
          ? l.name
          : typeof l.description === 'string'
            ? l.description
            : null,
      lotRef: typeof l.lotRef === 'string' ? l.lotRef : null,
      family: typeof l.category === 'string' ? l.category : null,
      quantity: num(l.quantity ?? l.qty),
      unit: typeof l.unit === 'string' ? l.unit : null,
      rate: num(l.rate ?? l.price),
      amount: num(l.amount ?? l.total),
    }));
    await this.fillFamilies(organizationId, items);
    const res = await this.sales.upsertFromSource({
      organizationId,
      source: 'proforma',
      sourceId: p.id,
      leadId: p.lead_id ?? null,
      saleDate: dateIst(p.accepted_at ?? p.issue_date ?? new Date()),
      value: grand > 0 ? grand : null,
      currency: p.currency,
      paidAmount: received,
      items,
      status,
      salespersonId: p.created_by ?? null,
      notes: p.number ? `PI ${p.number}` : null,
      metadata: { proformaNumber: p.number ?? null },
      actorId: null,
    });
    return res?.sale ?? null;
  }

  // ───────────────────────────── Trade deals ─────────────────────────────

  /** One trade deal → one sale from AGREED on; LOST cancels it. */
  async syncTradeDeal(organizationId: string, dealId: string) {
    if (!(await this.on(organizationId)) || !isUuid(dealId)) return null;
    const [t] = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select id, deal_no, customer_lead_id, stage, owner_user_id, unit, qty, customer_rate, total_value,
          currency, customer_advance_received, requirement, updated_at
        from trade_deals where id = ${dealId} and organization_id = ${organizationId}`),
    );
    if (!t) return null;
    const status = tradeStageToStatus(String(t.stage));
    if (!status) return null;
    if (
      status === 'cancelled' &&
      !(await this.existing(organizationId, 'trade_deal', t.id))
    )
      return null;
    const req = (t.requirement ?? {}) as Record<string, any>;
    const res = await this.sales.upsertFromSource({
      organizationId,
      source: 'trade_deal',
      sourceId: t.id,
      leadId: t.customer_lead_id ?? null,
      saleDate: dateIst(t.updated_at),
      value: num(t.total_value),
      currency: t.currency,
      paidAmount: num(t.customer_advance_received) ?? 0,
      items: [
        {
          name:
            typeof req.product === 'string'
              ? req.product
              : typeof req.name === 'string'
                ? req.name
                : null,
          family: typeof req.category === 'string' ? req.category : null,
          quantity: num(t.qty),
          unit: t.unit ?? null,
          rate: num(t.customer_rate),
          amount: num(t.total_value),
        },
      ],
      status,
      salespersonId: t.owner_user_id ?? null,
      notes: `Deal #${t.deal_no}`,
      metadata: { dealNo: t.deal_no },
      actorId: null,
    });
    return res?.sale ?? null;
  }

  // ───────────────────────────── Mark as customer ─────────────────────────────

  @OnEvent(LEAD_MARKED_CUSTOMER_EVENT, { async: true })
  async onMarkedCustomer(e: LeadMarkedCustomerEvent) {
    await this.safe(`mark customer ${e?.leadId}`, () =>
      this.syncMarkedCustomer(e),
    );
  }

  /**
   * "Mark as customer": a sale for the lead (source manual, one per lead). Without an amount and with
   * sales already on the lead, nothing is added (the lead's value already is those sales).
   */
  async syncMarkedCustomer(e: LeadMarkedCustomerEvent) {
    if (!(await this.on(e.organizationId)) || !isUuid(e.leadId)) return null;
    const given = num(e.saleValue);
    const sourceId = `lead:${e.leadId}`;
    const existing = await this.existing(e.organizationId, 'manual', sourceId);
    if (!(given && given > 0) && !existing) {
      const live = await this.sales.liveForLead(e.organizationId, e.leadId);
      if (live.length) return null;
    }
    const [l] = rowsOf<Record<string, any>>(
      await this.db
        .execute(sql`select id, name, phone, value, assigned_user_id from leads
        where id = ${e.leadId} and organization_id = ${e.organizationId} and deleted_at is null`),
    );
    if (!l) return null;
    const leadValue = num(l.value);
    const value =
      given && given > 0
        ? given
        : existing
          ? num(existing.value)
          : leadValue && leadValue > 0
            ? leadValue
            : null;
    const res = await this.sales.upsertFromSource({
      organizationId: e.organizationId,
      source: 'manual',
      sourceId,
      leadId: e.leadId,
      saleDate: existing?.sale_date
        ? String(existing.sale_date).slice(0, 10)
        : dateIst(),
      value,
      salespersonId: l.assigned_user_id ?? e.userId ?? null,
      customerName: l.name ?? null,
      customerPhone: l.phone ?? null,
      metadata: {
        via: 'mark_as_customer',
        // S3: the amount was asked and the person chose to skip it (the confirm list shows it).
        ...(e.valueSkipped && !(given && given > 0)
          ? { valueSkipped: true, valueSkippedBy: e.userId ?? null }
          : {}),
      },
      actorId: e.userId ?? null,
    });
    return res?.sale ?? null;
  }

  /** The lead is Won now (any path): its sales' proposals are done, customer + history follow. */
  async closeProposals(organizationId: string, leadId: string) {
    if (!(await this.on(organizationId))) return;
    const [l] = rowsOf<Record<string, any>>(
      await this.db
        .execute(sql`select st.kind from leads l left join lead_stages st on st.id = l.stage_id
        where l.id = ${leadId} and l.organization_id = ${organizationId}`),
    );
    if (l?.kind !== 'won') return;
    const live = await this.sales.liveForLead(organizationId, leadId);
    for (const s of live.filter((x) => x.winState === 'proposed')) {
      await this.sales.patchInternal(organizationId, s.id, {
        winState: 'applied',
      });
      await this.effects.apply({
        organizationId,
        saleId: s.id,
        leadId,
        change: 'updated',
      });
    }
  }

  // ───────────────────────────── Reconcile ─────────────────────────────

  /**
   * Every 10 minutes, for orgs with the module on: proformas and trade deals changed in the last 3 days
   * (and not before the module was switched on) are synced. Catches paths that raise no signal
   * (deleted payments, trade stage moves, PIs without a lead).
   */
  async reconcileAll() {
    const orgs = rowsOf<{ id: string; settings: Record<string, any> }>(
      await this.db.execute(sql`select id, settings from organizations
        where coalesce(settings->'enabledModules'->>${SALES_MODULE_KEY}, 'false') = 'true'`),
    );
    for (const o of orgs) {
      if (!(await this.on(o.id))) continue;
      await this.reconcileOrg(o.id, o.settings?.sales?.enabledAt ?? null);
    }
  }

  async reconcileOrg(organizationId: string, enabledAt: string | null = null) {
    const floor = new Date(Date.now() - RECONCILE_WINDOW_DAYS * 86_400_000);
    const since =
      enabledAt && new Date(enabledAt) > floor ? new Date(enabledAt) : floor;
    const pis = rowsOf<{ id: string }>(
      await this.db
        .execute(sql`select id from proforma_invoices where organization_id = ${organizationId}
        and kind = 'proforma' and updated_at >= ${since.toISOString()}::timestamptz limit 500`),
    );
    for (const p of pis)
      await this.safe(`proforma ${p.id}`, () =>
        this.syncProforma(organizationId, p.id),
      );
    const deals = rowsOf<{ id: string }>(
      await this.db
        .execute(sql`select id from trade_deals where organization_id = ${organizationId}
        and updated_at >= ${since.toISOString()}::timestamptz limit 500`),
    );
    for (const d of deals)
      await this.safe(`trade deal ${d.id}`, () =>
        this.syncTradeDeal(organizationId, d.id),
      );
    return { proformas: pis.length, tradeDeals: deals.length };
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  private async existing(
    organizationId: string,
    source: string,
    sourceId: string,
  ) {
    return withOrg(this.db, organizationId, async (tx) => {
      const [r] = rowsOf<Record<string, any>>(
        await tx.execute(sql`select id, value, sale_date from sales where organization_id = ${organizationId}
          and source = ${source} and source_id = ${sourceId}`),
      );
      return r ?? null;
    });
  }

  /** Product family = the product's category name, for items that name a catalog product. */
  private async fillFamilies(
    organizationId: string,
    items: Array<{ productId?: string | null; family?: string | null }>,
  ) {
    const ids = [...new Set(items.map((i) => i.productId).filter(isUuid))];
    if (!ids.length) return;
    const rows = rowsOf<{ id: string; family: string | null }>(
      await this.db.execute(sql`select p.id, c.name as family from products p
        left join product_categories c on c.id = p.category_id
        where p.organization_id = ${organizationId} and p.id in (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})`),
    );
    const fam = new Map(rows.map((r) => [r.id, r.family]));
    for (const it of items)
      if (it.productId && !it.family) it.family = fam.get(it.productId) ?? null;
  }

  /** Open deal first, then the most recently touched one (same rule as FormLeadLinkService). */
  private async findLeadByPhone(
    organizationId: string,
    last10: string,
  ): Promise<string | null> {
    const [r] = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        select l.id from leads l left join conversations c on c.id = l.conversation_id
        where l.organization_id = ${organizationId} and l.deleted_at is null
          and (right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10) = ${last10}
            or right(regexp_replace(coalesce(c.customer_phone, ''), '[^0-9]', '', 'g'), 10) = ${last10})
        order by l.is_open desc, l.updated_at desc limit 1`),
    );
    return r?.id ?? null;
  }

  /** A member of the org whose name matches (case and spaces ignored), when exactly one does. */
  private async memberByName(
    organizationId: string,
    name: string,
  ): Promise<string | null> {
    const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!n) return null;
    const rows = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        select u.id from users u join organization_memberships m on m.user_id = u.id
        where m.organization_id = ${organizationId} and u.deleted_at is null
          and lower(regexp_replace(trim(u.name), '\\s+', ' ', 'g')) = ${n}
        limit 2`),
    );
    return rows.length === 1 ? rows[0].id : null;
  }

  private async safe(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      this.logger.warn(
        `sales writer (${what}) failed: ${String((err as Error)?.message || err)}`,
      );
    }
  }
}
