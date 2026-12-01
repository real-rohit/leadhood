import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  customerPurchases,
  leadActivities,
  leadStages,
  leads,
} from '../../core/database/schema/leads.js';
import type { SaleRow } from '../../core/database/schema/sales.js';
import {
  META_CAPI_SIGNAL_EVENT,
  type MetaCapiSignalEvent,
} from '../../shared/events/meta-capi.event.js';
import { CustomersService } from '../customers/customers.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import {
  SALE_RECORDED_EVENT,
  SALE_WON_NOTICE_EVENT,
  isRepeatSale,
  num,
  round2,
  type SaleRecordedEvent,
  type SaleWonNoticeEvent,
  type SalesViewer,
} from './contracts.js';
import { saleJson, SalesService } from './sales.service.js';
import { SalesSettingsService } from './sales-settings.service.js';

type LeadCore = {
  id: string;
  organizationId: string;
  conversationId: string | null;
  customerId: string | null;
  dealSequence: number;
  assignedUserId: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  source: string | null;
  stageId: string | null;
  stageKind: string | null;
  value: string;
};

/**
 * What a linked sale changes, in one place (package S1 §3):
 * 1. a repeat sale on an already-won deal opens a new deal on the same customer (previous_lead_id /
 *    deal_sequence, as a returning chat does);
 * 2. the lead becomes Won (setting autoMarkWon) or a "mark Won" proposal waits for a person;
 * 3. once Won: customer upsert + purchase history (CustomersService.upsertOnWon);
 * 4. `leads.value` and `customer_purchases.value` = the lead's live sales, so old readers stay right;
 * 5. an `outcome` event with the amount in the experience ledger;
 * 6. the Meta "funnel changed" signal (META_CAPI_SIGNAL_EVENT), so the Meta module can send events.
 *
 * Runs on `sales.sale_recorded`, after the sale row is committed. Never throws into the writer.
 */
@Injectable()
export class SalesEffectsService {
  private readonly logger = new Logger(SalesEffectsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly settings: SalesSettingsService,
    private readonly leadsService: LeadsService,
    private readonly customers: CustomersService,
    @Optional() private readonly ledger?: LedgerService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  @OnEvent(SALE_RECORDED_EVENT, { async: true })
  async onRecorded(e: SaleRecordedEvent) {
    try {
      await this.apply(e);
    } catch (err) {
      this.logger.warn(
        `sale ${e?.saleId} effects failed: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** Exposed for tests and the backfill: run the effects of one change now. */
  async apply(e: SaleRecordedEvent) {
    if (!e?.organizationId || !e.saleId) return;
    if (!(await this.settings.moduleOn(e.organizationId))) return;
    let sale = await this.sales.getRaw(e.organizationId, e.saleId);
    if (!sale) return;

    // A sale that moved off a lead or was cancelled: only that lead's totals change.
    if (e.leadId && e.leadId !== sale.leadId) {
      await this.syncLegacy(e.organizationId, e.leadId);
      return;
    }
    if (!sale.leadId) return; // unlinked: waits for S2 / a person

    if (sale.status === 'cancelled') {
      await this.syncLegacy(e.organizationId, sale.leadId);
      await this.outcome(sale, 'sale_cancelled');
      this.metaSignal(sale.organizationId, sale.leadId);
      return;
    }

    sale = await this.resolveDeal(sale);
    const lead = await this.leadCore(e.organizationId, sale.leadId!);
    if (!lead) return;

    // Value on the lead before a Won move, so the purchase snapshot gets it.
    await this.syncLegacy(e.organizationId, lead.id);
    const s = await this.settings.get(e.organizationId);
    if (lead.stageKind !== 'won') {
      if (s.autoMarkWon) {
        await this.markWon(lead, sale, null, 'Sale recorded');
        sale =
          (await this.sales.patchInternal(e.organizationId, sale.id, {
            winState: 'applied',
          })) ?? sale;
        this.wonNotice(sale, lead.id, 'won');
      } else if (sale.winState === 'none') {
        sale =
          (await this.sales.patchInternal(e.organizationId, sale.id, {
            winState: 'proposed',
          })) ?? sale;
        await this.db.insert(leadActivities).values({
          organizationId: e.organizationId,
          leadId: lead.id,
          type: 'other',
          description: 'Sale recorded. Confirm it to mark this lead Won.',
          performedById: null,
          metadata: {
            source: 'sales_ledger',
            saleId: sale.id,
            winProposal: true,
          },
        });
        this.wonNotice(sale, lead.id, 'proposed');
      }
    }
    await this.afterWon(e.organizationId, sale);
    await this.outcome(
      sale,
      e.change === 'created' || e.change === 'linked'
        ? 'sale_recorded'
        : 'sale_updated',
    );
    this.metaSignal(sale.organizationId, sale.leadId!);
  }

  /** Customer + purchase history once the lead is Won, and the sale's customer id. */
  private async afterWon(organizationId: string, sale: SaleRow) {
    const lead = await this.leadCore(organizationId, sale.leadId!);
    if (!lead || lead.stageKind !== 'won') return;
    if (!lead.customerId) {
      await this.customers.upsertOnWon({
        organizationId,
        leadId: lead.id,
        phone: lead.phone,
        name: lead.name,
        email: lead.email,
        company: lead.company,
        value: lead.value,
        closedAt: new Date(`${sale.saleDate}T12:00:00+05:30`),
      });
    }
    await this.syncLegacy(organizationId, lead.id);
    const after = await this.leadCore(organizationId, lead.id);
    if (after?.customerId && after.customerId !== sale.customerId) {
      await this.sales.patchInternal(organizationId, sale.id, {
        customerId: after.customerId,
      });
    }
  }

  /**
   * A repeat sale (lead already Won, its other sales far apart) moves to a new deal on the same customer.
   * Decided once per sale (metadata.dealResolved), so a later edit does not open another deal.
   */
  private async resolveDeal(sale: SaleRow): Promise<SaleRow> {
    if (sale.metadata?.dealResolved === true) return sale;
    const lead = await this.leadCore(sale.organizationId, sale.leadId!);
    if (!lead) return sale;
    const s = await this.settings.get(sale.organizationId);
    const others = (
      await this.sales.liveForLead(sale.organizationId, lead.id)
    ).filter((x) => x.id !== sale.id);
    const repeat = isRepeatSale({
      leadStageKind: lead.stageKind,
      saleDate: sale.saleDate,
      otherSaleDates: others.map((o) => o.saleDate),
      gapDays: s.repeatSaleGapDays,
    });
    if (!repeat) {
      return (
        (await this.sales.patchInternal(sale.organizationId, sale.id, {
          metadata: { dealResolved: true },
        })) ?? sale
      );
    }
    const newLeadId = await this.openNewDeal(lead, sale);
    // The old deal's totals lose this sale.
    const moved = await this.sales.patchInternal(sale.organizationId, sale.id, {
      leadId: newLeadId,
      metadata: { dealResolved: true, repeatOfLeadId: lead.id },
    });
    await this.syncLegacy(sale.organizationId, lead.id);
    return moved ?? sale;
  }

  /** New deal on the same customer: next deal number, first open stage, linked to the prior deal. */
  async openNewDeal(prior: LeadCore, sale: SaleRow): Promise<string> {
    const openStageId = await this.customers.resolveFirstOpenStageId(
      prior.organizationId,
    );
    return this.db.transaction(async (tx) => {
      // One open deal per chat: attach the chat only when it has no open deal.
      let conversationId = prior.conversationId;
      if (conversationId) {
        const [open] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.conversationId, conversationId),
              eq(leads.isOpen, true),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);
        if (open) conversationId = null;
      }
      const [created] = await tx
        .insert(leads)
        .values({
          organizationId: prior.organizationId,
          conversationId,
          customerId: prior.customerId,
          previousLeadId: prior.id,
          dealSequence: (prior.dealSequence || 1) + 1,
          isOpen: true,
          name: prior.name,
          phone: prior.phone,
          email: prior.email,
          company: prior.company,
          priority: 'medium',
          stageId: openStageId,
          value: '0.00',
          tags: ['returning-customer'],
          source: prior.source,
          customerData: {},
          industryData: {},
          assignedUserId: sale.salespersonId ?? prior.assignedUserId,
          aiMemory: {
            summary: 'Returning customer: new deal opened for a repeat sale.',
          },
        } as any)
        .returning({ id: leads.id, dealSequence: leads.dealSequence });
      await tx.insert(leadActivities).values({
        organizationId: prior.organizationId,
        leadId: created.id,
        type: 'lead_created',
        description: `Deal #${created.dealSequence} opened for a repeat sale (prior lead ${prior.id}).`,
        performedById: null,
        metadata: {
          source: 'sales_ledger',
          saleId: sale.id,
          previousLeadId: prior.id,
        },
      });
      this.events?.emit('lead.created', {
        organizationId: prior.organizationId,
        leadId: created.id,
        source: 'sales_ledger',
      });
      return created.id;
    });
  }

  /** The normal stage path: activity row, customer upsert, domain event → ledger outcome, Meta. */
  private async markWon(
    lead: LeadCore,
    sale: SaleRow,
    actorId: string | null,
    why: string,
  ) {
    const [won] = await this.db
      .select({ id: leadStages.id })
      .from(leadStages)
      .where(
        and(
          eq(leadStages.organizationId, lead.organizationId),
          eq(leadStages.kind, 'won'),
        ),
      )
      .orderBy(asc(leadStages.order))
      .limit(1);
    if (!won)
      throw new BadRequestException(
        'No Won stage configured. Set a pipeline stage kind to "won" in settings.',
      );
    await this.leadsService.update(
      lead.organizationId,
      actorId,
      lead.id,
      { stageId: won.id },
      undefined,
      {
        stageChangeDescription: `${why}: marked Won`,
        stageChangeMetadata: { source: 'sales_ledger', saleId: sale.id },
      },
    );
  }

  /** A person confirms the "mark Won" proposal of a sale. */
  async confirmWon(v: SalesViewer, saleId: string) {
    await this.sales.assertOn(v.organizationId);
    const { sale } = await this.sales.detail(v, saleId);
    if (!sale.leadId)
      throw new BadRequestException('Link the sale to a lead first');
    await this.sales.visibleLead(v, sale.leadId);
    const raw = await this.sales.getRaw(v.organizationId, saleId);
    const lead = await this.leadCore(v.organizationId, sale.leadId);
    if (!raw || !lead) throw new NotFoundException('Sale not found');
    if (lead.stageKind !== 'won') {
      await this.syncLegacy(v.organizationId, lead.id);
      await this.markWon(lead, raw, v.userId, 'Sale confirmed');
    }
    const next = await this.sales.patchInternal(v.organizationId, saleId, {
      winState: 'applied',
    });
    await this.afterWon(v.organizationId, next ?? raw);
    const fresh = await this.sales.getRaw(v.organizationId, saleId);
    return saleJson(fresh ?? raw);
  }

  async dismissWon(v: SalesViewer, saleId: string) {
    await this.sales.assertOn(v.organizationId);
    await this.sales.detail(v, saleId);
    const next = await this.sales.patchInternal(v.organizationId, saleId, {
      winState: 'dismissed',
    });
    if (!next) throw new NotFoundException('Sale not found');
    return saleJson(next);
  }

  /** leads.value and customer_purchases.value = the lead's live sales (only when there is a value). */
  async syncLegacy(organizationId: string, leadId: string) {
    const total = await this.sales.leadTotal(organizationId, leadId);
    if (!(total > 0)) return;
    const amount = round2(Math.min(total, 9_999_999_999.99)).toFixed(2);
    await this.db
      .update(leads)
      .set({ value: amount, updatedAt: new Date() })
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      );
    await this.db
      .update(customerPurchases)
      .set({ value: amount })
      .where(
        and(
          eq(customerPurchases.leadId, leadId),
          eq(customerPurchases.organizationId, organizationId),
        ),
      );
  }

  private async outcome(sale: SaleRow, kind: string) {
    try {
      await this.ledger?.append({
        organizationId: sale.organizationId,
        type: 'outcome',
        leadId: sale.leadId,
        actorKind: sale.updatedBy ? 'staff' : 'system',
        actorId: sale.updatedBy,
        sourceRef: `sales:${sale.id}`,
        payload: {
          kind,
          saleId: sale.id,
          value: num(sale.value),
          currency: sale.currency,
          valueStanding: sale.valueStanding,
          status: sale.status,
          source: sale.source,
        },
        dedupeKey: `outcome:${kind}:${sale.id}:${sale.updatedAt.toISOString().slice(0, 16)}`,
      });
    } catch (err) {
      this.logger.warn(
        `sale outcome not logged: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** Tell the owner (won-notice module: settings, grouping, once per sale). */
  private wonNotice(sale: SaleRow, leadId: string, mode: 'won' | 'proposed') {
    const e: SaleWonNoticeEvent = {
      organizationId: sale.organizationId,
      saleId: sale.id,
      leadId,
      mode,
    };
    this.events?.emit(SALE_WON_NOTICE_EVENT, e);
  }

  private metaSignal(organizationId: string, leadId: string) {
    const signal: MetaCapiSignalEvent = {
      organizationId,
      leadId,
      reason: 'sale_recorded',
    };
    this.events?.emit(META_CAPI_SIGNAL_EVENT, signal);
  }

  private async leadCore(
    organizationId: string,
    leadId: string,
  ): Promise<LeadCore | null> {
    const [l] = await this.db
      .select({
        id: leads.id,
        organizationId: leads.organizationId,
        conversationId: leads.conversationId,
        customerId: leads.customerId,
        dealSequence: leads.dealSequence,
        assignedUserId: leads.assignedUserId,
        name: leads.name,
        phone: leads.phone,
        email: leads.email,
        company: leads.company,
        source: leads.source,
        stageId: leads.stageId,
        stageKind: leadStages.kind,
        value: leads.value,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    return l ?? null;
  }
}
