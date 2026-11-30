import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leadEnquiries,
  leads,
  messages,
  tradeDealItems,
  tradeDeals,
  tradeRfqs,
  tradeVendorQuotes,
  vendorProfiles,
  type TradeDealItemRow,
  type TradeDealRow,
  type TradeMediaRef,
  type TradeRequirement,
  type TradeRfqRow,
  type TradeVendorQuoteRow,
} from '../../../core/database/schema/index.js';
import { VendorPhotoMatchService } from '../../vendors/vendor-photo-match.service.js';
import { VendorsService } from '../../vendors/vendors.service.js';
import type { MessagePhotoMatch } from '../../vendors/vendor-suite.types.js';
import { TradingService } from '../trading.service.js';
import { TRADING_QUEUE } from '../trading.types.js';
import { TRADE_APPROVALS, TRADE_KNOWLEDGE, type TradeApprovalsPort, type TradeKnowledgePort } from '../trading.ports.js';
import { TRADING_JOBS, tradingJobId } from '../trading-jobs.js';
import { TradeSendService } from '../privacy/trade-send.service.js';
import { checkPrivacy } from '../privacy/privacy-filter.util.js';
import { TradePricingService } from '../pricing/trade-pricing.service.js';
import { landedCost } from '../pricing/landed-cost.util.js';
import { TradeQuoteParserService } from './trade-quote-parser.service.js';
import { gradeFromHistory, rankVendors, type RankedVendor, type VendorCandidate, type VendorHistory } from './vendor-rank.util.js';
import { CUSTOMER_HOLD_TEXT, buildRfqText, rfqReminderText, rfqSchedule, rfqTemplateValues } from './rfq.util.js';
import { UNIT_QUESTION_TEXT, isVendorStop, normalizeRate, quoteFlags } from './quote-normalize.util.js';
import { autoPick, nextWaveStep, pickBlockers, readyToCompare, type QuoteForPick } from './quote-pick.util.js';

const OPEN_RFQ: TradeRfqRow['status'][] = ['queued', 'sent', 'replied'];
const OPEN_DEAL_STAGES = ['NEW', 'MATCHING', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED'] as const;

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

export interface ComparisonRow {
  quoteId: string;
  vendorLeadId: string;
  vendor: string | null;
  rate: number | null;
  rawRate: number | null;
  rawUnit: string | null;
  unit: string;
  stockQty: number | null;
  size: string | null;
  thicknessMm: number | null;
  finish: string | null;
  freight: number | null;
  landed: number | null;
  grade: string;
  photoMatch: number | null;
  flags: string[];
  replyMinutes: number | null;
  blockers: string[];
  picked: boolean;
}

/**
 * Sourcing (CONTRACT.md TradeSourcingService, spec sections 6–8): intake from a customer photo / enquiry,
 * vendor ranking, RFQ waves with 30–90 s gaps (trading queue), reminders and no-reply, vendor quote
 * parsing, comparison rows and auto-pick. Every message goes through TradeSendService.
 */
@Injectable()
export class TradeSourcingService {
  private readonly logger = new Logger(TradeSourcingService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly trading: TradingService,
    private readonly sender: TradeSendService,
    private readonly pricing: TradePricingService,
    private readonly parser: TradeQuoteParserService,
    private readonly moduleRef: ModuleRef,
    @InjectQueue(TRADING_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(TRADE_APPROVALS) private readonly approvals?: TradeApprovalsPort,
    @Optional() @Inject(TRADE_KNOWLEDGE) private readonly knowledge?: TradeKnowledgePort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async itemRow(orgId: string, dealItemId: string): Promise<TradeDealItemRow> {
    const [it] = await this.db.select().from(tradeDealItems).where(and(eq(tradeDealItems.id, dealItemId), eq(tradeDealItems.organizationId, orgId))).limit(1);
    if (!it) throw new NotFoundException('Deal item not found.');
    return it;
  }

  // ── intake ──────────────────────────────────────────────────────────────────────────────────

  /**
   * A customer photo / enquiry the catalog cannot serve → a deal in SOURCING, the hold message to the
   * customer, and (sendMode auto_top_n) RFQs to the top vendors. An open deal for the same customer is
   * returned instead of a second one.
   */
  async startFromMessage(orgId: string, conversationId: string, messageId: string, opts: { actorUserId?: string | null } = {}) {
    const [msg] = await this.db
      .select({ id: messages.id, content: messages.content, metadata: messages.metadata, conversationId: messages.conversationId })
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.organizationId, orgId), isNull(messages.deletedAt)))
      .limit(1);
    if (!msg || msg.conversationId !== conversationId) throw new NotFoundException('Message not found.');
    const [lead] = await this.db
      .select({ id: leads.id, customerData: leads.customerData })
      .from(leads)
      .where(and(eq(leads.organizationId, orgId), eq(leads.conversationId, conversationId), isNull(leads.deletedAt)))
      .orderBy(desc(leads.isOpen), desc(leads.updatedAt))
      .limit(1);

    if (lead) {
      const [open] = await this.db
        .select()
        .from(tradeDeals)
        .where(and(eq(tradeDeals.organizationId, orgId), eq(tradeDeals.customerLeadId, lead.id), inArray(tradeDeals.stage, [...OPEN_DEAL_STAGES])))
        .orderBy(desc(tradeDeals.updatedAt))
        .limit(1);
      if (open) return { deal: open, created: false };
    }

    let photoMatch: MessagePhotoMatch | null = null;
    try {
      photoMatch = await this.moduleRef.get(VendorPhotoMatchService, { strict: false }).getForMessage(orgId, messageId);
    } catch (err) {
      this.logger.warn(`photo match read failed for ${messageId}: ${String((err as Error)?.message || err)}`);
    }
    const [enq] = lead
      ? await this.db
          .select({ id: leadEnquiries.id, name: leadEnquiries.requestedName, qty: leadEnquiries.quantity, unit: leadEnquiries.unit, timeline: leadEnquiries.timeline })
          .from(leadEnquiries)
          .where(and(eq(leadEnquiries.organizationId, orgId), eq(leadEnquiries.leadId, lead.id)))
          .orderBy(desc(leadEnquiries.createdAt))
          .limit(1)
      : [];
    const recent = await this.db
      .select({ content: messages.content })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.senderType, 'customer'), isNull(messages.deletedAt)))
      .orderBy(desc(messages.createdAt))
      .limit(8);
    const cd = (lead?.customerData ?? {}) as Record<string, unknown>;
    const base: TradeRequirement = {
      material: enq?.name ?? photoMatch?.vendorMatches?.[0]?.offeringName ?? undefined,
      qty: num(enq?.qty) ?? undefined,
      unit: enq?.unit ?? undefined,
      timeline: enq?.timeline ?? undefined,
      city: typeof cd.city === 'string' ? cd.city : undefined,
    };
    const requirement = await this.parser.extractRequirement(orgId, recent.map((r) => r.content).reverse(), base);
    const meta = (msg.metadata ?? {}) as Record<string, unknown>;
    const photo: TradeMediaRef | null =
      typeof meta.storageKey === 'string' || typeof meta.mediaUrl === 'string'
        ? { storageKey: (meta.storageKey as string) || undefined, url: (meta.mediaUrl as string) || undefined, messageId, mediaType: (meta.mediaType as string) || 'image' }
        : null;

    const created = await this.trading.createDeal(
      orgId,
      {
        customerLeadId: lead?.id ?? null,
        customerConversationId: conversationId,
        enquiryId: enq?.id ?? null,
        source: 'chat',
        requirement,
        items: [{ photos: photo ? [photo] : [], materialGuess: requirement.material ?? null, qty: requirement.qty ?? null, unit: requirement.unit, catalogMatch: photoMatch?.matchMode ?? null }],
      },
      opts.actorUserId ? 'human' : 'bot',
      opts.actorUserId ?? null,
    );
    const photoScores: Record<string, number> = {};
    const vendorIds = (photoMatch?.vendorMatches ?? []).map((v) => v.vendorId);
    if (vendorIds.length) {
      const rows = await this.db.select({ id: vendorProfiles.id, leadId: vendorProfiles.leadId }).from(vendorProfiles).where(and(eq(vendorProfiles.organizationId, orgId), inArray(vendorProfiles.id, vendorIds)));
      const byId = new Map(rows.map((r) => [r.id, r.leadId]));
      for (const v of photoMatch!.vendorMatches!) {
        const lid = byId.get(v.vendorId);
        if (lid) photoScores[lid] = Math.max(photoScores[lid] ?? 0, v.score);
      }
    }
    await this.trading.patchDeal(orgId, created.id, { metadata: { photoVendorScores: photoScores, startMessageId: messageId } });
    await this.trading.transition(orgId, created.id, { to: 'SOURCING', actor: 'bot', reason: 'Not in stock: asking vendors' });
    await this.sender.send(orgId, { dealId: created.id, to: 'customer', text: CUSTOMER_HOLD_TEXT, purpose: 'hold' });

    const settings = await this.trading.getSettings(orgId);
    let rfq: unknown = null;
    if (settings.rfq.sendMode === 'auto_top_n' && created.items[0]) {
      rfq = await this.sendRfq(orgId, created.items[0].id, { topN: settings.rfq.topN }).catch((err: unknown) => {
        this.logger.warn(`auto RFQ failed for deal ${created.id}: ${String((err as Error)?.message || err)}`);
        return null;
      });
    }
    return { deal: await this.trading.getDealRow(orgId, created.id), created: true, rfq };
  }

  // ── ranking ─────────────────────────────────────────────────────────────────────────────────

  async rankVendors(orgId: string, dealItemId: string): Promise<RankedVendor[]> {
    const item = await this.itemRow(orgId, dealItemId);
    const deal = await this.trading.getDealRow(orgId, item.dealId);
    const settings = await this.trading.getSettings(orgId);
    const material = item.materialGuess || deal.requirement?.material || '';
    const photoScores = (((deal.metadata ?? {}) as Record<string, unknown>).photoVendorScores ?? {}) as Record<string, number>;
    const offerByLead = new Map<string, string[]>();
    if (material) {
      try {
        const sup = await this.moduleRef.get(VendorsService, { strict: false }).findSuppliersForProduct(orgId, material, { limit: 30 });
        for (const s of sup) offerByLead.set(s.leadId, [...(offerByLead.get(s.leadId) ?? []), s.offeringName]);
      } catch (err) {
        this.logger.warn(`supplier search failed: ${String((err as Error)?.message || err)}`);
      }
    }
    const leadIds = [...new Set([...Object.keys(photoScores), ...offerByLead.keys()])];
    if (!leadIds.length) return [];
    const rows = await this.db
      .select({
        leadId: leads.id,
        vendorId: vendorProfiles.id,
        name: sql<string | null>`coalesce(${vendorProfiles.company}, ${vendorProfiles.contactName}, ${leads.name})`,
        city: vendorProfiles.city,
        state: vendorProfiles.state,
        status: vendorProfiles.status,
        merged: vendorProfiles.mergedIntoId,
        optin: leads.optinStatus,
        lastContactAt: vendorProfiles.lastContactAt,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .leftJoin(vendorProfiles, and(eq(vendorProfiles.leadId, leads.id), eq(vendorProfiles.organizationId, orgId)))
      .where(and(eq(leads.organizationId, orgId), inArray(leads.id, leadIds), isNull(leads.deletedAt)));
    const hist = await this.history(orgId, leadIds);
    const candidates: VendorCandidate[] = rows.map((r) => ({
      vendorLeadId: r.leadId,
      vendorId: r.vendorId,
      name: r.name,
      city: r.city,
      state: r.state,
      photoScore: photoScores[r.leadId] ?? null,
      offeringNames: offerByLead.get(r.leadId) ?? [],
      history: hist.get(r.leadId)?.history ?? null,
      lastSeenAt: hist.get(r.leadId)?.lastSeenAt ?? r.lastContactAt,
      optedOut: r.optin === 'opted_out',
      removed: r.status === 'removed' || !!r.merged,
      rfqsToday: hist.get(r.leadId)?.rfqsToday ?? 0,
    }));
    return rankVendors(candidates, {
      material,
      city: deal.requirement?.city ?? null,
      now: new Date(),
      maxPerVendorPerDay: settings.rfq.maxPerVendorPerDay,
    });
  }

  /** Trade history, last inbound time and RFQs in the last 24 h, per vendor lead. */
  private async history(orgId: string, leadIds: string[]): Promise<Map<string, { history: VendorHistory; lastSeenAt: Date | null; rfqsToday: number }>> {
    const out = new Map<string, { history: VendorHistory; lastSeenAt: Date | null; rfqsToday: number }>();
    if (!leadIds.length) return out;
    const ids = sql.join(leadIds.map((id) => sql`${id}::uuid`), sql`, `);
    const rows = (await this.db.execute(sql`
      SELECT l.id AS lead_id,
        (SELECT count(*)::int FROM trade_rfqs r WHERE r.organization_id = ${orgId}::uuid AND r.vendor_lead_id = l.id AND r.sent_at IS NOT NULL) AS sent,
        (SELECT count(*)::int FROM trade_rfqs r WHERE r.organization_id = ${orgId}::uuid AND r.vendor_lead_id = l.id AND r.replied_at IS NOT NULL) AS replied,
        (SELECT count(*)::int FROM trade_rfqs r WHERE r.organization_id = ${orgId}::uuid AND r.vendor_lead_id = l.id AND r.sent_at > now() - interval '24 hours') AS today,
        (SELECT count(*)::int FROM trade_deals d WHERE d.organization_id = ${orgId}::uuid AND d.chosen_vendor_lead_id = l.id AND d.stage IN ('PO_SENT','QC_PENDING','QC_APPROVED','DISPATCHED','DELIVERED','CLOSED')) AS won,
        (SELECT count(*)::int FROM trade_deals d WHERE d.organization_id = ${orgId}::uuid AND d.chosen_vendor_lead_id = l.id AND d.stage IN ('DELIVERED','CLOSED')) AS delivered,
        (SELECT count(*)::int FROM trade_complaints c JOIN trade_deals d ON d.id = c.deal_id WHERE d.organization_id = ${orgId}::uuid AND d.chosen_vendor_lead_id = l.id AND c.fault = 'vendor') AS complaints,
        (SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer') AS last_seen
      FROM leads l WHERE l.organization_id = ${orgId}::uuid AND l.id IN (${ids})
    `)) as unknown as Array<Record<string, unknown>>;
    for (const r of rows) {
      out.set(String(r.lead_id), {
        history: {
          rfqsSent: Number(r.sent) || 0,
          rfqsReplied: Number(r.replied) || 0,
          dealsWon: Number(r.won) || 0,
          dealsDelivered: Number(r.delivered) || 0,
          complaintsVendorFault: Number(r.complaints) || 0,
        },
        lastSeenAt: r.last_seen ? new Date(String(r.last_seen)) : null,
        rfqsToday: Number(r.today) || 0,
      });
    }
    return out;
  }

  // ── RFQ ─────────────────────────────────────────────────────────────────────────────────────

  async listRfqs(orgId: string, dealId: string) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    return this.db
      .select({
        id: tradeRfqs.id,
        dealItemId: tradeRfqs.dealItemId,
        vendorLeadId: tradeRfqs.vendorLeadId,
        vendor: sql<string | null>`coalesce(${vendorProfiles.company}, ${vendorProfiles.contactName}, ${leads.name})`,
        wave: tradeRfqs.wave,
        rankScore: tradeRfqs.rankScore,
        rankReasons: tradeRfqs.rankReasons,
        channel: tradeRfqs.channel,
        status: tradeRfqs.status,
        messageText: tradeRfqs.messageText,
        sentAt: tradeRfqs.sentAt,
        repliedAt: tradeRfqs.repliedAt,
        reminderCount: tradeRfqs.reminderCount,
      })
      .from(tradeRfqs)
      .leftJoin(leads, eq(leads.id, tradeRfqs.vendorLeadId))
      .leftJoin(vendorProfiles, and(eq(vendorProfiles.leadId, tradeRfqs.vendorLeadId), eq(vendorProfiles.organizationId, orgId)))
      .where(and(eq(tradeRfqs.dealId, deal.id), eq(tradeRfqs.organizationId, orgId)))
      .orderBy(asc(tradeRfqs.wave), desc(tradeRfqs.rankScore));
  }

  /**
   * Queue RFQs to the given vendors or the top N ranked ones not asked yet for this item. The first goes
   * now, the next ones 30–90 s apart. dryRun → the plan only.
   */
  async sendRfq(orgId: string, dealItemId: string, opts: { vendorLeadIds?: string[]; topN?: number; dryRun?: boolean; wave?: number } = {}) {
    const item = await this.itemRow(orgId, dealItemId);
    const deal = await this.trading.getDealRow(orgId, item.dealId);
    if (!['NEW', 'MATCHING', 'SOURCING', 'QUOTES_IN'].includes(deal.stage)) throw new BadRequestException('RFQs can only go out while the deal is sourcing.');
    const settings = await this.trading.getSettings(orgId);
    const asked = await this.db.select({ v: tradeRfqs.vendorLeadId, wave: tradeRfqs.wave }).from(tradeRfqs).where(eq(tradeRfqs.dealItemId, item.id));
    const askedSet = new Set(asked.map((a) => a.v));
    const wave = opts.wave ?? (asked.length ? Math.max(...asked.map((a) => a.wave)) + 1 : 1);
    if (wave > settings.rfq.maxWaves && !opts.vendorLeadIds?.length) throw new BadRequestException('No more RFQ waves are allowed for this item.');
    const ranked = await this.rankVendors(orgId, item.id);
    let chosen: RankedVendor[];
    if (opts.vendorLeadIds?.length) {
      const byId = new Map(ranked.map((r) => [r.vendorLeadId, r]));
      chosen = opts.vendorLeadIds.filter((id) => !askedSet.has(id)).map((id) => byId.get(id) ?? { vendorLeadId: id, vendorId: null, name: null, city: null, score: 0, grade: 'B', reasons: { photo: 0, name: 0, grade: 0, freshness: 0, distance: 0 } });
    } else {
      chosen = ranked.filter((r) => !askedSet.has(r.vendorLeadId)).slice(0, Math.max(1, Math.min(20, opts.topN ?? settings.rfq.topN)));
    }
    const text = buildRfqText({ material: item.materialGuess, spec: item.spec, requirement: deal.requirement, qty: item.qty, unit: item.unit });
    const delays = rfqSchedule(chosen.length, settings.rfq.gapSecondsMin, settings.rfq.gapSecondsMax);
    const plan = chosen.map((c, i) => ({ vendorLeadId: c.vendorLeadId, vendor: c.name, score: c.score, grade: c.grade, delaySeconds: Math.round(delays[i] / 1000) }));
    if (opts.dryRun || !chosen.length) return { wave, text, vendors: plan, queued: 0, dryRun: !!opts.dryRun };

    const rows = await this.db
      .insert(tradeRfqs)
      .values(
        chosen.map((c) => ({
          organizationId: orgId,
          dealId: deal.id,
          dealItemId: item.id,
          vendorLeadId: c.vendorLeadId,
          wave,
          rankScore: c.score,
          rankReasons: c.reasons,
          status: 'queued' as const,
          messageText: text,
        })),
      )
      .returning({ id: tradeRfqs.id, vendorLeadId: tradeRfqs.vendorLeadId });
    for (let i = 0; i < rows.length; i++) {
      await this.queue
        .add(TRADING_JOBS.RFQ_SEND, { orgId, rfqId: rows[i].id }, { delay: delays[i], jobId: tradingJobId(TRADING_JOBS.RFQ_SEND, rows[i].id), removeOnComplete: true, removeOnFail: 50 })
        .catch((err: unknown) => this.logger.warn(`RFQ job not queued: ${String(err)}`));
    }
    await this.queue
      .add(
        TRADING_JOBS.RFQ_WAVE_CHECK,
        { orgId, dealItemId: item.id, wave },
        { delay: (delays[delays.length - 1] ?? 0) + settings.rfq.waitMinutes * 60_000, jobId: tradingJobId(TRADING_JOBS.RFQ_WAVE_CHECK, item.id, wave), removeOnComplete: true, removeOnFail: 50 },
      )
      .catch((err: unknown) => this.logger.warn(`RFQ wave check not queued: ${String(err)}`));
    if (deal.stage === 'NEW' || deal.stage === 'MATCHING') await this.trading.transition(orgId, deal.id, { to: 'SOURCING', actor: 'bot', reason: 'RFQs queued' });
    await this.trading.logEvent(orgId, deal.id, { kind: 'rfq_sent', reason: `RFQ wave ${wave} queued to ${rows.length} vendor(s)`, data: { wave, vendors: plan } });
    return { wave, text, vendors: plan, queued: rows.length };
  }

  /** Job: send one queued RFQ (cap re-checked at send time). */
  async runRfqSend(orgId: string, rfqId: string) {
    const [rfq] = await this.db.select().from(tradeRfqs).where(and(eq(tradeRfqs.id, rfqId), eq(tradeRfqs.organizationId, orgId))).limit(1);
    if (!rfq || rfq.status !== 'queued') return { skipped: true };
    const settings = await this.trading.getSettings(orgId);
    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tradeRfqs)
      .where(and(eq(tradeRfqs.organizationId, orgId), eq(tradeRfqs.vendorLeadId, rfq.vendorLeadId), sql`${tradeRfqs.sentAt} > now() - interval '24 hours'`))) as { n: number }[];
    if (Number(n) >= settings.rfq.maxPerVendorPerDay) {
      await this.db.update(tradeRfqs).set({ status: 'expired', updatedAt: new Date() }).where(eq(tradeRfqs.id, rfq.id));
      return { skipped: true, reason: 'daily_cap' };
    }
    const item = await this.itemRow(orgId, rfq.dealItemId);
    const deal = await this.trading.getDealRow(orgId, rfq.dealId);
    const values = rfqTemplateValues({ material: item.materialGuess, spec: item.spec, requirement: deal.requirement, qty: item.qty, unit: item.unit });
    const res = await this.sender.send(orgId, {
      dealId: rfq.dealId,
      to: 'vendor',
      vendorLeadId: rfq.vendorLeadId,
      text: rfq.messageText || buildRfqText({ material: item.materialGuess, spec: item.spec, requirement: deal.requirement, qty: item.qty, unit: item.unit }),
      media: (item.photos ?? []).slice(0, 2),
      purpose: 'rfq',
      phrase: false,
      templateValues: values,
      approvalPayload: { dealId: rfq.dealId, rfqId: rfq.id },
    });
    const now = new Date();
    if (res.sent) {
      await this.db
        .update(tradeRfqs)
        .set({ status: 'sent', sentAt: now, messageId: res.messageId ?? null, channel: res.channel === 'template' ? 'template' : 'warm', updatedAt: now })
        .where(eq(tradeRfqs.id, rfq.id));
      const add = (name: string, minutes: number) =>
        this.queue
          .add(name, { orgId, rfqId: rfq.id }, { delay: minutes * 60_000, jobId: tradingJobId(name, rfq.id), removeOnComplete: true, removeOnFail: 50 })
          .catch((err: unknown) => this.logger.warn(`RFQ timer not queued: ${String(err)}`));
      await add(TRADING_JOBS.RFQ_REMINDER, settings.rfq.reminderMinutes);
      await add(TRADING_JOBS.RFQ_NO_REPLY, settings.rfq.noReplyMinutes);
    } else {
      await this.db.update(tradeRfqs).set({ status: res.draftId ? 'draft' : 'expired', updatedAt: now }).where(eq(tradeRfqs.id, rfq.id));
    }
    return res;
  }

  /** Job: one reminder at 20 min when the vendor has not replied. */
  async runRfqReminder(orgId: string, rfqId: string) {
    const [rfq] = await this.db.select().from(tradeRfqs).where(and(eq(tradeRfqs.id, rfqId), eq(tradeRfqs.organizationId, orgId))).limit(1);
    if (!rfq || rfq.status !== 'sent' || rfq.reminderCount > 0 || rfq.channel === 'template') return { skipped: true };
    const item = await this.itemRow(orgId, rfq.dealItemId);
    const deal = await this.trading.getDealRow(orgId, rfq.dealId);
    const res = await this.sender.send(orgId, {
      dealId: rfq.dealId,
      to: 'vendor',
      vendorLeadId: rfq.vendorLeadId,
      text: rfqReminderText({ material: item.materialGuess, spec: item.spec, requirement: deal.requirement, qty: item.qty, unit: item.unit }),
      purpose: 'rfq_reminder',
      phrase: false,
    });
    await this.db.update(tradeRfqs).set({ reminderCount: rfq.reminderCount + 1, updatedAt: new Date() }).where(eq(tradeRfqs.id, rfq.id));
    return res;
  }

  /** Job: no reply at 60 min. */
  async runRfqNoReply(orgId: string, rfqId: string) {
    await this.db
      .update(tradeRfqs)
      .set({ status: 'no_reply', updatedAt: new Date() })
      .where(and(eq(tradeRfqs.id, rfqId), eq(tradeRfqs.organizationId, orgId), eq(tradeRfqs.status, 'sent')));
    return { ok: true };
  }

  /** Job: after the wait, compare (auto-pick + customer quote), run wave 2, or escalate. */
  async runWaveCheck(orgId: string, dealItemId: string, wave: number) {
    const item = await this.itemRow(orgId, dealItemId);
    const deal = await this.trading.getDealRow(orgId, item.dealId);
    if (!['SOURCING', 'QUOTES_IN'].includes(deal.stage) || deal.chosenQuoteId) return { skipped: true };
    const settings = await this.trading.getSettings(orgId);
    const [first] = await this.db
      .select({ at: sql<Date | null>`min(${tradeRfqs.sentAt})` })
      .from(tradeRfqs)
      .where(and(eq(tradeRfqs.dealItemId, item.id), eq(tradeRfqs.wave, wave)));
    const minutes = first?.at ? (Date.now() - new Date(first.at).getTime()) / 60_000 : settings.rfq.waitMinutes;
    const valid = await this.validQuoteCount(item.id);
    const step = nextWaveStep({ validQuotes: valid, minutesSinceSent: minutes, wave, maxWaves: settings.rfq.maxWaves, waitQuotes: settings.rfq.waitQuotes, waitMinutes: settings.rfq.waitMinutes });
    if (step === 'wait') {
      await this.queue
        .add(TRADING_JOBS.RFQ_WAVE_CHECK, { orgId, dealItemId, wave }, { delay: 5 * 60_000, jobId: tradingJobId(TRADING_JOBS.RFQ_WAVE_CHECK, item.id, wave, Date.now()), removeOnComplete: true })
        .catch(() => undefined);
      return { step };
    }
    if (step === 'compare') return { step, ...(await this.compareAndPick(orgId, deal, item)) };
    if (step === 'wave2') return { step, rfq: await this.sendRfq(orgId, item.id, { wave: wave + 1 }) };
    await this.trading.transition(orgId, deal.id, { to: 'ESCALATED', actor: 'bot', reason: 'No vendor quoted after the RFQ waves' });
    await this.approvals
      ?.request(orgId, deal.id, {
        trigger: 'no_quotes',
        contextLine: `Deal #${deal.dealNo} · no vendor quoted after ${wave} RFQ wave(s). Please source this one by hand.`,
        payload: { kind: 'blocked_send' },
      })
      .catch(() => undefined);
    return { step };
  }

  private async validQuoteCount(dealItemId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tradeVendorQuotes)
      .where(and(eq(tradeVendorQuotes.dealItemId, dealItemId), sql`${tradeVendorQuotes.rate} IS NOT NULL`, sql`NOT (${tradeVendorQuotes.flags} ? 'unit_unclear')`));
    return Number(r?.n ?? 0);
  }

  private async compareAndPick(orgId: string, deal: TradeDealRow, item: TradeDealItemRow) {
    const settings = await this.trading.getSettings(orgId);
    const rows = await this.listQuotes(orgId, deal.id);
    const pick = autoPick(rows.filter((r) => r.quoteId && r.landed != null).map((r) => this.forPick(r, item)), settings.qcPhotoMatchMin);
    if (deal.stage === 'SOURCING') await this.trading.transition(orgId, deal.id, { to: 'QUOTES_IN', actor: 'bot', reason: 'Vendor quotes in' });
    if (!pick) {
      await this.approvals
        ?.request(orgId, deal.id, {
          trigger: 'pick_quote',
          contextLine: `Deal #${deal.dealNo} · ${rows.length} vendor quote(s) in, none passes the auto-pick rules. Please pick one in Trading.`,
          payload: { kind: 'blocked_send' },
        })
        .catch(() => undefined);
      return { picked: null };
    }
    await this.pickQuote(orgId, pick.quoteId, { actor: 'bot', reason: pick.reason });
    const quote = await this.pricing.sendCustomerQuote(orgId, deal.id, { quoteId: pick.quoteId });
    return { picked: pick, quote };
  }

  private forPick(r: ComparisonRow, item: TradeDealItemRow): QuoteForPick {
    return {
      quoteId: r.quoteId,
      vendorLeadId: r.vendorLeadId,
      landed: r.landed,
      rate: r.rate,
      grade: r.grade as QuoteForPick['grade'],
      photoMatchPct: r.photoMatch,
      flags: r.flags,
      replyMinutes: r.replyMinutes,
      stockQty: r.stockQty,
      qtyNeeded: num(item.qty),
    };
  }

  // ── vendor replies ──────────────────────────────────────────────────────────────────────────

  /** Open RFQs of this vendor on deals still sourcing (for the inbound router). */
  async openRfqFor(orgId: string, vendorLeadId: string): Promise<TradeRfqRow | null> {
    const [rfq] = await this.db
      .select({ rfq: tradeRfqs })
      .from(tradeRfqs)
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeRfqs.dealId))
      .where(
        and(
          eq(tradeRfqs.organizationId, orgId),
          eq(tradeRfqs.vendorLeadId, vendorLeadId),
          inArray(tradeRfqs.status, ['sent', 'replied', 'no_reply']),
          inArray(tradeDeals.stage, ['SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING']),
        ),
      )
      .orderBy(desc(tradeRfqs.sentAt))
      .limit(1);
    return rfq?.rfq ?? null;
  }

  /**
   * A vendor message: STOP → opted out; else read it as the quote for their open RFQ (photos attach to
   * it). An unclear unit gets one question back. Returns false when the vendor has no open RFQ.
   */
  async ingestVendorReply(orgId: string, vendorLeadId: string, message: { id?: string | null; content: string; metadata?: Record<string, unknown> | null }): Promise<boolean> {
    const text = String(message.content ?? '');
    if (isVendorStop(text)) {
      await this.db.update(leads).set({ optinStatus: 'opted_out', updatedAt: new Date() }).where(and(eq(leads.id, vendorLeadId), eq(leads.organizationId, orgId)));
      await this.db
        .update(tradeRfqs)
        .set({ status: 'declined', updatedAt: new Date() })
        .where(and(eq(tradeRfqs.organizationId, orgId), eq(tradeRfqs.vendorLeadId, vendorLeadId), inArray(tradeRfqs.status, OPEN_RFQ)));
      return true;
    }
    const rfq = await this.openRfqFor(orgId, vendorLeadId);
    if (!rfq) return false;
    const item = await this.itemRow(orgId, rfq.dealItemId);
    const deal = await this.trading.getDealRow(orgId, rfq.dealId);
    const settings = await this.trading.getSettings(orgId);
    const meta = (message.metadata ?? {}) as Record<string, unknown>;
    const isImage = String(meta.mediaType || '').toLowerCase().startsWith('image');
    const photo: TradeMediaRef | null = isImage && (meta.storageKey || meta.mediaUrl) ? { storageKey: meta.storageKey as string | undefined, url: meta.mediaUrl as string | undefined, messageId: message.id ?? undefined, mediaType: 'image' } : null;

    const [existing] = await this.db.select().from(tradeVendorQuotes).where(eq(tradeVendorQuotes.rfqId, rfq.id)).limit(1);
    const raw = text.trim() ? await this.parser.parseQuote(orgId, text, { material: item.materialGuess ?? deal.requirement?.material, dealUnit: item.unit }) : {};
    // A caption with a number / email on a vendor photo: the photo carries contact details.
    const photoFlags = photo && !checkPrivacy({ text }).ok ? ['contact_in_photo'] : [];
    const rawRate = raw.rate ?? num(existing?.rawRate);
    const rawUnit = raw.unit ?? existing?.rawUnit ?? null;
    const norm = normalizeRate(rawRate, rawUnit, item.unit || 'sqft', raw.size ?? existing?.size ?? item.spec?.size ?? null);
    const range = this.knowledge && (item.materialGuess || deal.requirement?.material) ? await this.knowledge.rateRange(orgId, (item.materialGuess || deal.requirement?.material)!, deal.requirement?.city).catch(() => null) : null;
    const photoMatchPct = existing?.photoMatchPct ?? (rfq.rankReasons?.photo ? Math.round(rfq.rankReasons.photo * 100) : null);
    const flags = [
      ...new Set([
        ...(existing?.flags ?? []).filter((f) => f !== 'unit_unclear' && f !== 'unusual_rate'),
        ...quoteFlags({ rate: norm.rate, unitUnclear: norm.unitUnclear && rawRate != null, rateRange: range, deviationPct: settings.rateIndexDeviationPct, photoMatchPct, photoMatchMin: settings.qcPhotoMatchMin, photoFlags }),
      ]),
    ];
    const freight = raw.freightRate ?? num(existing?.freightRate) ?? num(deal.freightRate);
    const landed = norm.rate != null ? landedCost({ vendorRate: norm.rate, freight, other: num(deal.otherCostRate) }) : null;
    const values = {
      rawRate: rawRate != null ? String(rawRate) : null,
      rawUnit,
      rate: norm.rate != null ? String(norm.rate) : null,
      unit: item.unit || 'sqft',
      stockQty: raw.stockQty != null ? String(raw.stockQty) : existing?.stockQty ?? null,
      size: raw.size ?? existing?.size ?? null,
      thicknessMm: raw.thicknessMm ?? existing?.thicknessMm ?? null,
      finish: raw.finish ?? existing?.finish ?? null,
      lotNo: raw.lotNo ?? existing?.lotNo ?? null,
      photos: [...(existing?.photos ?? []), ...(photo ? [photo] : [])].slice(0, 10),
      validTill: raw.validDays ? new Date(Date.now() + raw.validDays * 86_400_000) : existing?.validTill ?? null,
      freightRate: freight != null ? String(freight) : null,
      landedRate: landed != null ? String(landed) : null,
      photoMatchPct,
      rawText: [existing?.rawText, text].filter(Boolean).join('\n').slice(0, 4000),
      parseConfidence: raw.confidence ?? existing?.parseConfidence ?? null,
      flags,
      updatedAt: new Date(),
    };
    let quote: TradeVendorQuoteRow;
    if (existing) {
      [quote] = await this.db.update(tradeVendorQuotes).set(values).where(eq(tradeVendorQuotes.id, existing.id)).returning();
    } else {
      [quote] = await this.db
        .insert(tradeVendorQuotes)
        .values({ ...values, organizationId: orgId, dealId: rfq.dealId, dealItemId: rfq.dealItemId, rfqId: rfq.id, vendorLeadId })
        .returning();
    }
    const now = new Date();
    await this.db.update(tradeRfqs).set({ status: 'replied', repliedAt: rfq.repliedAt ?? now, updatedAt: now }).where(eq(tradeRfqs.id, rfq.id));
    await this.trading.logEvent(orgId, deal.id, { kind: 'quote_in', reason: norm.rate != null ? `Vendor quoted ₹${norm.rate} per ${values.unit}` : 'Vendor replied', data: { quoteId: quote.id, rfqId: rfq.id, flags } });

    // One question when the unit was unclear (never guessed).
    if (norm.unitUnclear && rawRate != null && !(existing?.flags ?? []).includes('unit_unclear')) {
      await this.sender.send(orgId, { dealId: deal.id, to: 'vendor', vendorLeadId, text: UNIT_QUESTION_TEXT, purpose: 'unit_question' });
    }
    if (norm.rate != null && deal.stage === 'SOURCING') await this.trading.transition(orgId, deal.id, { to: 'QUOTES_IN', actor: 'bot', reason: 'First vendor quote in' }).catch(() => undefined);

    // Enough valid quotes in: compare now instead of waiting for the timer.
    if (!deal.chosenQuoteId && norm.rate != null) {
      const valid = await this.validQuoteCount(item.id);
      if (readyToCompare(valid, 0, settings.rfq.waitQuotes, Number.POSITIVE_INFINITY)) {
        await this.compareAndPick(orgId, await this.trading.getDealRow(orgId, deal.id), item).catch((err: unknown) =>
          this.logger.warn(`auto compare failed for deal ${deal.id}: ${String((err as Error)?.message || err)}`),
        );
      }
    }
    return true;
  }

  // ── quotes ──────────────────────────────────────────────────────────────────────────────────

  async listQuotes(orgId: string, dealId: string): Promise<ComparisonRow[]> {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const settings = await this.trading.getSettings(orgId);
    const rows = await this.db
      .select({
        q: tradeVendorQuotes,
        vendor: sql<string | null>`coalesce(${vendorProfiles.company}, ${vendorProfiles.contactName}, ${leads.name})`,
        sentAt: tradeRfqs.sentAt,
        repliedAt: tradeRfqs.repliedAt,
      })
      .from(tradeVendorQuotes)
      .leftJoin(tradeRfqs, eq(tradeRfqs.id, tradeVendorQuotes.rfqId))
      .leftJoin(leads, eq(leads.id, tradeVendorQuotes.vendorLeadId))
      .leftJoin(vendorProfiles, and(eq(vendorProfiles.leadId, tradeVendorQuotes.vendorLeadId), eq(vendorProfiles.organizationId, orgId)))
      .where(and(eq(tradeVendorQuotes.dealId, deal.id), eq(tradeVendorQuotes.organizationId, orgId)));
    const hist = await this.history(orgId, [...new Set(rows.map((r) => r.q.vendorLeadId))]);
    const out = rows.map((r): ComparisonRow => {
      const grade = gradeFromHistory(hist.get(r.q.vendorLeadId)?.history).grade;
      const replyMinutes = r.sentAt && r.repliedAt ? Math.round((new Date(r.repliedAt).getTime() - new Date(r.sentAt).getTime()) / 60_000) : null;
      const row: ComparisonRow = {
        quoteId: r.q.id,
        vendorLeadId: r.q.vendorLeadId,
        vendor: r.vendor,
        rate: num(r.q.rate),
        rawRate: num(r.q.rawRate),
        rawUnit: r.q.rawUnit,
        unit: r.q.unit,
        stockQty: num(r.q.stockQty),
        size: r.q.size,
        thicknessMm: r.q.thicknessMm,
        finish: r.q.finish,
        freight: num(r.q.freightRate),
        landed: num(r.q.landedRate),
        grade,
        photoMatch: r.q.photoMatchPct,
        flags: r.q.flags ?? [],
        replyMinutes,
        blockers: [],
        picked: deal.chosenQuoteId === r.q.id,
      };
      row.blockers = pickBlockers({ ...row, quoteId: row.quoteId, grade, photoMatchPct: row.photoMatch, qtyNeeded: num(deal.qty) }, settings.qcPhotoMatchMin);
      return row;
    });
    return out.sort((a, b) => (a.landed ?? Infinity) - (b.landed ?? Infinity));
  }

  /** Choose a quote for the deal (bot auto-pick or a person). */
  async pickQuote(orgId: string, quoteId: string, actor: { actor: 'bot' | 'human'; userId?: string | null; reason?: string }) {
    const [q] = await this.db.select().from(tradeVendorQuotes).where(and(eq(tradeVendorQuotes.id, quoteId), eq(tradeVendorQuotes.organizationId, orgId))).limit(1);
    if (!q) throw new NotFoundException('Quote not found.');
    if (q.rate == null) throw new BadRequestException('This quote has no rate yet.');
    const deal = await this.trading.getDealRow(orgId, q.dealId);
    if (!['SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING'].includes(deal.stage)) throw new BadRequestException('A quote can only be picked while sourcing or negotiating.');
    await this.db.update(tradeDealItems).set({ chosenQuoteId: q.id, updatedAt: new Date() }).where(eq(tradeDealItems.id, q.dealItemId));
    await this.db.update(tradeVendorQuotes).set({ isFinal: false }).where(and(eq(tradeVendorQuotes.dealId, deal.id), notInArray(tradeVendorQuotes.id, [q.id])));
    await this.db.update(tradeVendorQuotes).set({ isFinal: true, updatedAt: new Date() }).where(eq(tradeVendorQuotes.id, q.id));
    const patch = { chosenQuoteId: q.id, chosenVendorLeadId: q.vendorLeadId, vendorRate: q.rate, freightRate: q.freightRate ?? deal.freightRate };
    if (deal.stage === 'SOURCING') await this.trading.transition(orgId, deal.id, { to: 'QUOTES_IN', actor: actor.actor, actorUserId: actor.userId ?? null, reason: 'Quote picked', patch });
    else await this.trading.patchDeal(orgId, deal.id, patch);
    await this.trading.logEvent(orgId, deal.id, { kind: 'quote_picked', actor: actor.actor, actorUserId: actor.userId ?? null, reason: actor.reason ?? 'Quote picked', data: { quoteId: q.id, vendorLeadId: q.vendorLeadId, rate: num(q.rate) } });
    return { quoteId: q.id, dealId: deal.id, vendorLeadId: q.vendorLeadId, rate: num(q.rate) };
  }
}
