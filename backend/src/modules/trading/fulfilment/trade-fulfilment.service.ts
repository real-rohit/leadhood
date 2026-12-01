import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  tradeComplaints,
  tradeDealItems,
  tradeDeals,
  tradeShipments,
  tradeVendorQuotes,
  type TradeDealRow,
  type TradeMediaRef,
  type TradeShipmentRow,
} from '../../../core/database/schema/index.js';
import { vendorProfiles } from '../../../core/database/schema/vendors.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { TradingService } from '../trading.service.js';
import { materialTitle } from '../close/close.util.js';
import { evaluateApprovalTriggers } from '../control/approval-triggers.util.js';
import { TradeAlertsService } from '../control/trade-alerts.service.js';
import { TradeApprovalsService } from '../control/trade-approvals.service.js';
import {
  CLAIM_WINDOW_HOURS,
  normalizeChecklist,
  qcFollowUpStep,
  qcProtocolText,
  transportRfqText,
  withinClaimWindow,
} from './fulfilment.util.js';
import { QcPhotoMatchService } from './qc-photo-match.service.js';
import { ModuleRef } from '@nestjs/core';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';

const QC_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const QC_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export const SHIPMENT_ACTIONS = ['request_qc', 'qc_photos', 'customer_qc_ok', 'transport_rfq', 'transport', 'dispatch', 'tracking', 'delivered'] as const;
export type ShipmentAction = (typeof SHIPMENT_ACTIONS)[number];

const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const media = (v: unknown): TradeMediaRef[] =>
  Array.isArray(v)
    ? v
        .filter((m) => m && typeof m === 'object')
        .map((m: any) => ({ url: s(m.url, 2000) ?? undefined, storageKey: s(m.storageKey, 500) ?? undefined, messageId: s(m.messageId) ?? undefined, mediaType: s(m.mediaType, 80) ?? undefined }))
        .filter((m) => m.url || m.storageKey)
        .slice(0, 30)
    : [];

/**
 * Fulfilment (spec sections 14 and 16): QC protocol to the vendor, QC photo match vs the quote photos
 * (< min → stop + approval), QC photos to the customer and their OK, 24 h reminder then a team task,
 * transport RFQ, LR / vehicle / e-way bill, tracking, delivery proof + breakage within 48 h,
 * complaints → task (no refund promises).
 */
@Injectable()
export class TradeFulfilmentService implements OnModuleInit {
  private readonly logger = new Logger(TradeFulfilmentService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly trading: TradingService,
    private readonly alerts: TradeAlertsService,
    private readonly approvals: TradeApprovalsService,
    private readonly photoMatch: QcPhotoMatchService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.approvals.registerExecutor('qc_override', (org, a) => this.sendQcToCustomer(org, a.dealId, a.id));
  }

  private async shipmentFor(orgId: string, dealId: string): Promise<TradeShipmentRow> {
    const [row] = await this.db.db.select().from(tradeShipments).where(and(eq(tradeShipments.organizationId, orgId), eq(tradeShipments.dealId, dealId))).orderBy(desc(tradeShipments.createdAt)).limit(1);
    if (row) return row;
    const [created] = await this.db.db.insert(tradeShipments).values({ organizationId: orgId, dealId, status: 'awaiting_qc' }).returning();
    return created;
  }

  private async patchShipment(id: string, patch: Partial<typeof tradeShipments.$inferInsert>) {
    const [row] = await this.db.db.update(tradeShipments).set({ ...patch, updatedAt: new Date() }).where(eq(tradeShipments.id, id)).returning();
    return row;
  }

  private async titleOf(deal: TradeDealRow) {
    const [item] = await this.db.db.select().from(tradeDealItems).where(eq(tradeDealItems.dealId, deal.id)).orderBy(tradeDealItems.createdAt).limit(1);
    const quote = deal.chosenQuoteId ? (await this.db.db.select().from(tradeVendorQuotes).where(eq(tradeVendorQuotes.id, deal.chosenQuoteId)).limit(1))[0] : undefined;
    const spec = item?.spec ?? {};
    return { title: materialTitle(item?.materialGuess, spec, deal.requirement ?? {}), item, quote, thicknessMm: spec.thicknessMm ?? quote?.thicknessMm ?? null, lotNo: quote?.lotNo ?? spec.lotNo ?? null };
  }

  private async setMeta(deal: TradeDealRow, add: Record<string, unknown>) {
    await this.db.db
      .update(tradeDeals)
      .set({ metadata: sql`coalesce(${tradeDeals.metadata}, '{}'::jsonb) || ${JSON.stringify(add)}::jsonb`, updatedAt: new Date() })
      .where(eq(tradeDeals.id, deal.id));
  }

  /**
   * One QC photo from the web (raw bytes): stored under outbound/<org>/trading/<deal>/qc/ and
   * returned as a media ref. Nothing is added to the shipment until the `qc_photos` action.
   */
  async uploadQcPhoto(orgId: string, dealId: string, file: { buffer: unknown; mimeType?: string; fileName?: string }): Promise<TradeMediaRef> {
    if (!Buffer.isBuffer(file.buffer) || !file.buffer.length) throw new BadRequestException('Send the photo as the request body (Content-Type: application/octet-stream).');
    const mimeType = String(file.mimeType ?? '').split(';')[0].trim().toLowerCase();
    if (!QC_PHOTO_TYPES.includes(mimeType)) throw new BadRequestException('QC photos must be JPG, PNG or WebP images.');
    if (file.buffer.length > QC_PHOTO_MAX_BYTES) throw new BadRequestException('Image must be 8 MB or smaller');
    const storage = this.moduleRef.get(StorageService, { strict: false });
    const key = storage.buildObjectKey('outbound', orgId, 'trading', dealId, 'qc', storage.buildUniqueFileName(file.fileName, mimeType));
    const up = await storage.uploadBuffer(key, file.buffer, mimeType);
    return { storageKey: up.key, url: up.publicUrl, mediaType: mimeType };
  }

  async getShipment(orgId: string, dealId: string) {
    const [shipment] = await this.db.db.select().from(tradeShipments).where(and(eq(tradeShipments.organizationId, orgId), eq(tradeShipments.dealId, dealId))).orderBy(desc(tradeShipments.createdAt)).limit(1);
    const complaints = await this.db.db.select().from(tradeComplaints).where(and(eq(tradeComplaints.organizationId, orgId), eq(tradeComplaints.dealId, dealId))).orderBy(desc(tradeComplaints.createdAt));
    return { shipment: shipment ?? null, complaints };
  }

  /** One entry point for REST / MCP (`update_trade_shipment`). */
  async update(orgId: string, dealId: string, action: ShipmentAction, body: Record<string, unknown>, actorUserId: string | null) {
    switch (action) {
      case 'request_qc':
        return this.requestQc(orgId, dealId, { dryRun: body.dryRun === true });
      case 'qc_photos':
        return this.addQcPhotos(orgId, dealId, { photos: media(body.photos), checklist: (body.checklist as Record<string, unknown>) ?? {}, thicknessMm: n(body.thicknessMm) || null, dryRun: body.dryRun === true });
      case 'customer_qc_ok':
        return this.customerQcOk(orgId, dealId, actorUserId);
      case 'transport_rfq':
        return this.transportRfq(orgId, dealId, {
          transporterLeadIds: Array.isArray(body.transporterLeadIds) ? (body.transporterLeadIds as unknown[]).filter((x): x is string => typeof x === 'string') : undefined,
          dryRun: body.dryRun === true,
        });
      case 'transport':
        return this.saveTransport(orgId, dealId, { transporterName: s(body.transporterName, 160), transportRate: n(body.transportRate) || null });
      case 'dispatch':
        return this.dispatch(orgId, dealId, {
          transporterName: s(body.transporterName, 160),
          transportRate: n(body.transportRate) || null,
          lrNo: s(body.lrNo, 80),
          vehicleNo: s(body.vehicleNo, 40),
          driverPhone: s(body.driverPhone, 32),
          ewayBillNo: s(body.ewayBillNo, 40),
          dryRun: body.dryRun === true,
        }, actorUserId);
      case 'tracking':
        return this.addTracking(orgId, dealId, s(body.note, 500), body.notifyCustomer === true);
      case 'delivered':
        return this.delivered(orgId, dealId, { photos: media(body.photos), breakageQty: body.breakageQty == null ? null : n(body.breakageQty) }, actorUserId);
    }
    throw new BadRequestException('Unknown shipment action.');
  }

  // ---------------------------------------------------------------- QC

  async requestQc(orgId: string, dealId: string, opts: { dryRun?: boolean } = {}) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (!['PO_SENT', 'QC_PENDING'].includes(deal.stage)) throw new BadRequestException('Ask for QC photos after the PO is sent.');
    if (!deal.chosenVendorLeadId) throw new BadRequestException('This deal has no vendor.');
    const t = await this.titleOf(deal);
    const text = qcProtocolText({ title: t.title, lotNo: t.lotNo, thicknessMm: t.thicknessMm });
    if (opts.dryRun) return { dryRun: true, text };
    const ship = await this.shipmentFor(orgId, dealId);
    const res = await this.alerts.sendOrDraft(orgId, { dealId, to: 'vendor', vendorLeadId: deal.chosenVendorLeadId, text, purpose: 'qc_request' });
    const settings = await this.trading.getSettings(orgId);
    const slaDueAt = new Date(Date.now() + settings.sla.qcHours * 3600_000);
    if (deal.stage === 'PO_SENT') await this.trading.transition(orgId, dealId, { to: 'QC_PENDING', actor: 'bot', reason: 'QC photos asked from the vendor', patch: { slaDueAt } });
    else await this.trading.patchDeal(orgId, dealId, { slaDueAt });
    return { dryRun: false, shipmentId: ship.id, text, ...res };
  }

  async addQcPhotos(orgId: string, dealId: string, input: { photos: TradeMediaRef[]; checklist?: Record<string, unknown>; thicknessMm?: number | null; dryRun?: boolean }) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (deal.stage !== 'QC_PENDING') throw new BadRequestException('This deal is not waiting for QC photos.');
    if (!input.photos.length) throw new BadRequestException('Add at least one QC photo.');
    const ship = await this.shipmentFor(orgId, dealId);
    const t = await this.titleOf(deal);
    const reference = [...(t.quote?.photos ?? []), ...(t.item?.photos ?? [])];
    const photos = [...(ship.qcPhotos ?? []), ...input.photos].slice(0, 60);
    const checklist = normalizeChecklist({ ...(ship.qcChecklist ?? {}), ...(input.checklist ?? {}) });
    if (input.dryRun) return { dryRun: true, photos: photos.length, checklist, referencePhotos: reference.length };
    const pct = await this.photoMatch.match(orgId, input.photos, reference);
    const settings = await this.trading.getSettings(orgId);
    await this.patchShipment(ship.id, { qcPhotos: photos, qcChecklist: checklist, qcMatchPct: pct });
    if (input.thicknessMm) await this.setMeta(deal, { qcThicknessMm: input.thicknessMm });
    await this.trading.logEvent(orgId, dealId, { kind: 'qc', actor: 'bot', reason: pct === null ? 'QC photos in (match not checked)' : `QC photos in, match ${pct}%`, data: { photos: input.photos.length, pct, checklist } });
    const hits = evaluateApprovalTriggers({ qcMatchPct: pct }, settings);
    const missing = Object.entries(checklist).filter(([, ok]) => !ok).map(([k]) => k);
    if (hits.length) {
      // Stop: nothing goes to the customer until a person says OK.
      await this.patchShipment(ship.id, { status: 'qc_failed' });
      const a = await this.approvals.request(orgId, dealId, {
        trigger: 'qc_low_match',
        contextLine: `${t.title}: ${hits[0].reason}${missing.length ? `, missing ${missing.join(', ')}` : ''}. Send the QC photos to the customer anyway?`,
        payload: { kind: 'qc_override' },
      });
      return { dryRun: false, matchPct: pct, stopped: true, approvalId: a.id };
    }
    const sent = await this.sendQcToCustomer(orgId, dealId, null);
    return { dryRun: false, matchPct: pct, stopped: false, ...sent };
  }

  async sendQcToCustomer(orgId: string, dealId: string, approvalId: string | null) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const ship = await this.shipmentFor(orgId, dealId);
    const t = await this.titleOf(deal);
    const text = `QC photos of your ${t.title}${t.lotNo ? `, lot ${t.lotNo}` : ''} before dispatch. Please check and reply OK to approve dispatch.`;
    const res = await this.alerts.sendOrDraft(orgId, { dealId, to: 'customer', text, media: (ship.qcPhotos ?? []).slice(0, 10), purpose: 'qc_photos', approvalId });
    await this.patchShipment(ship.id, { status: 'qc_sent' });
    await this.setMeta(deal, { qcSentAt: new Date().toISOString(), qcReminderAt: null, qcTaskAt: null });
    return { sent: res.sent, blocked: res.blocked ?? null };
  }

  async customerQcOk(orgId: string, dealId: string, actorUserId: string | null) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (deal.stage !== 'QC_PENDING') throw new BadRequestException('This deal is not waiting for the QC OK.');
    const ship = await this.shipmentFor(orgId, dealId);
    if (ship.status !== 'qc_sent') throw new BadRequestException('Send the QC photos to the customer first.');
    await this.patchShipment(ship.id, { status: 'qc_approved', customerQcOkAt: new Date() });
    const updated = await this.trading.transition(orgId, dealId, { to: 'QC_APPROVED', actor: actorUserId ? 'human' : 'bot', actorUserId, reason: 'Customer approved the QC photos', patch: { slaDueAt: null } });
    const rfq = await this.transportRfq(orgId, dealId, {}).catch((e: Error) => ({ error: e.message }));
    return { deal: updated, transportRfq: rfq };
  }

  /** Every 5 min: QC photos with the customer and no OK → reminder after 24 h, task 24 h later. */
  async qcFollowUps(now = new Date()): Promise<number> {
    const rows = await this.db.db
      .select({ deal: tradeDeals, ship: tradeShipments })
      .from(tradeShipments)
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeShipments.dealId))
      .where(and(eq(tradeShipments.status, 'qc_sent'), isNull(tradeShipments.customerQcOkAt), eq(tradeDeals.stage, 'QC_PENDING')))
      .limit(200);
    let acted = 0;
    for (const { deal, ship } of rows) {
      try {
        const meta = (deal.metadata ?? {}) as Record<string, any>;
        const step = qcFollowUpStep(meta.qcSentAt ?? ship.updatedAt, { reminderAt: meta.qcReminderAt, taskAt: meta.qcTaskAt }, now);
        if (step === 'remind') {
          await this.setMeta(deal, { qcReminderAt: now.toISOString() });
          await this.alerts.sendOrDraft(deal.organizationId, { dealId: deal.id, to: 'customer', text: 'Reminder: please check the QC photos we sent and reply OK so we can dispatch your material.', purpose: 'qc_reminder' });
          acted++;
        } else if (step === 'task') {
          await this.setMeta(deal, { qcTaskAt: now.toISOString() });
          await this.alerts.createTask(deal.organizationId, {
            title: `Call the customer for QC OK on Deal #${deal.dealNo}`,
            description: 'QC photos were sent 2 days ago and the customer has not replied. Call them and get the OK or their concerns.',
            assignees: deal.ownerUserId ? [deal.ownerUserId] : await this.alerts.approvers(deal.organizationId),
            dealId: deal.id,
            leadId: deal.customerLeadId,
            taskType: 'trade_qc_followup',
          });
          acted++;
        }
      } catch (e) {
        this.logger.warn(`QC follow-up for deal ${deal.id} failed: ${(e as Error).message}`);
      }
    }
    return acted;
  }

  // ---------------------------------------------------------------- transport

  private async transporters(orgId: string, explicit?: string[]): Promise<string[]> {
    if (explicit?.length) return explicit.slice(0, 10);
    const [org] = await this.db.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const configured = ((org?.settings as Record<string, any>)?.tradingOps?.transporterLeadIds ?? []) as unknown[];
    const ids = configured.filter((x): x is string => typeof x === 'string');
    if (ids.length) return ids.slice(0, 10);
    const rows = await this.db.db
      .select({ leadId: vendorProfiles.leadId })
      .from(vendorProfiles)
      .where(
        and(
          eq(vendorProfiles.organizationId, orgId),
          eq(vendorProfiles.vendorKind, 'service'),
          isNotNull(vendorProfiles.leadId),
          sql`(coalesce(${vendorProfiles.company}, '') || ' ' || coalesce(${vendorProfiles.notes}, '')) ~* '(transport|logistic|truck|carrier)'`,
        ),
      )
      .limit(5);
    return rows.map((r) => r.leadId).filter((x): x is string => !!x);
  }

  async transportRfq(orgId: string, dealId: string, opts: { transporterLeadIds?: string[]; dryRun?: boolean }) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (!['QC_PENDING', 'QC_APPROVED'].includes(deal.stage)) throw new BadRequestException('Ask transporters once QC is under way.');
    const t = await this.titleOf(deal);
    const [vp] = deal.chosenVendorLeadId
      ? await this.db.db.select({ city: vendorProfiles.city }).from(vendorProfiles).where(and(eq(vendorProfiles.organizationId, orgId), eq(vendorProfiles.leadId, deal.chosenVendorLeadId))).limit(1)
      : [];
    const text = transportRfqText({ title: t.title, qty: n(deal.qty) || null, unit: deal.unit, fromCity: vp?.city ?? null, toCity: deal.requirement?.city ?? null });
    const ids = await this.transporters(orgId, opts.transporterLeadIds);
    if (opts.dryRun) return { dryRun: true, text, transporterLeadIds: ids };
    if (!ids.length) return { dryRun: false, text, transporterLeadIds: [], sent: 0, note: 'No transporter found. Add transporters as service vendors or in settings.tradingOps.transporterLeadIds.' };
    let sent = 0;
    for (const id of ids) {
      const res = await this.alerts.sendOrDraft(orgId, { dealId, to: 'vendor', vendorLeadId: id, text, purpose: 'transport_rfq' });
      if (res.sent) sent++;
    }
    await this.trading.logEvent(orgId, dealId, { kind: 'dispatch', actor: 'bot', reason: `Transport rate asked from ${ids.length}`, data: { transporterLeadIds: ids, sent } });
    return { dryRun: false, text, transporterLeadIds: ids, sent };
  }

  async saveTransport(orgId: string, dealId: string, input: { transporterName: string | null; transportRate: number | null }) {
    await this.trading.getDealRow(orgId, dealId);
    const ship = await this.shipmentFor(orgId, dealId);
    return this.patchShipment(ship.id, {
      ...(input.transporterName ? { transporterName: input.transporterName } : {}),
      ...(input.transportRate ? { transportRate: String(input.transportRate) } : {}),
    });
  }

  async dispatch(
    orgId: string,
    dealId: string,
    input: { transporterName: string | null; transportRate: number | null; lrNo: string | null; vehicleNo: string | null; driverPhone: string | null; ewayBillNo: string | null; dryRun?: boolean },
    actorUserId: string | null,
  ) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (deal.stage !== 'QC_APPROVED') throw new BadRequestException('Dispatch after the customer approves QC.');
    if (!input.lrNo && !input.vehicleNo) throw new BadRequestException('Give the LR number or the vehicle number.');
    // The driver's number is kept on the shipment; phone numbers never go in trade messages.
    const text = [
      'Your material is dispatched.',
      input.lrNo ? `LR no: ${input.lrNo}` : '',
      input.vehicleNo ? `Vehicle: ${input.vehicleNo}` : '',
      input.ewayBillNo ? `E-way bill: ${input.ewayBillNo}` : '',
      'Please check the material on delivery and tell us about any breakage within 48 hours, with photos.',
    ]
      .filter(Boolean)
      .join('\n');
    if (input.dryRun) return { dryRun: true, text };
    const ship = await this.shipmentFor(orgId, dealId);
    const updated = await this.patchShipment(ship.id, {
      status: 'dispatched',
      dispatchedAt: new Date(),
      ...(input.transporterName ? { transporterName: input.transporterName } : {}),
      ...(input.transportRate ? { transportRate: String(input.transportRate) } : {}),
      lrNo: input.lrNo ?? ship.lrNo,
      vehicleNo: input.vehicleNo ?? ship.vehicleNo,
      driverPhone: input.driverPhone ?? ship.driverPhone,
      ewayBillNo: input.ewayBillNo ?? ship.ewayBillNo,
    });
    await this.trading.transition(orgId, dealId, { to: 'DISPATCHED', actor: actorUserId ? 'human' : 'bot', actorUserId, reason: `Dispatched${input.lrNo ? `, LR ${input.lrNo}` : ''}` });
    const res = await this.alerts.sendOrDraft(orgId, { dealId, to: 'customer', text, purpose: 'dispatch' });
    return { dryRun: false, shipment: updated, sent: res.sent };
  }

  async addTracking(orgId: string, dealId: string, note: string | null, notifyCustomer: boolean) {
    if (!note) throw new BadRequestException('Write the tracking update.');
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (deal.stage !== 'DISPATCHED') throw new BadRequestException('Tracking updates are for dispatched deals.');
    const ship = await this.shipmentFor(orgId, dealId);
    const tracking = [...(ship.tracking ?? []), { at: new Date().toISOString(), note }].slice(-100);
    const updated = await this.patchShipment(ship.id, { tracking });
    let sent = false;
    if (notifyCustomer) sent = (await this.alerts.sendOrDraft(orgId, { dealId, to: 'customer', text: `Delivery update: ${note}`, purpose: 'tracking' })).sent;
    return { shipment: updated, sent };
  }

  async delivered(orgId: string, dealId: string, input: { photos: TradeMediaRef[]; breakageQty: number | null }, actorUserId: string | null) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (deal.stage !== 'DISPATCHED') throw new BadRequestException('Mark delivered after dispatch.');
    const ship = await this.shipmentFor(orgId, dealId);
    const updated = await this.patchShipment(ship.id, {
      status: 'delivered',
      deliveredAt: new Date(),
      deliveryPhotos: [...(ship.deliveryPhotos ?? []), ...input.photos].slice(0, 30),
      ...(input.breakageQty !== null ? { breakageQty: String(input.breakageQty) } : {}),
    });
    await this.trading.transition(orgId, dealId, { to: 'DELIVERED', actor: actorUserId ? 'human' : 'bot', actorUserId, reason: 'Delivered', data: { breakageQty: input.breakageQty } });
    if (input.breakageQty && input.breakageQty > 0) {
      await this.complaint(orgId, dealId, { description: `Breakage on delivery: ${input.breakageQty} ${deal.unit}.`, photos: input.photos, fault: 'unknown', claimAmount: null, notifyCustomer: false });
    }
    return { shipment: updated };
  }

  /** Deals delivered more than 48 h ago with no open complaint → CLOSED. */
  async autoClose(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - CLAIM_WINDOW_HOURS * 3600_000);
    const rows = await this.db.db
      .select({ deal: tradeDeals })
      .from(tradeShipments)
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeShipments.dealId))
      .where(and(eq(tradeDeals.stage, 'DELIVERED'), isNotNull(tradeShipments.deliveredAt), lt(tradeShipments.deliveredAt, cutoff)))
      .limit(200);
    let closed = 0;
    for (const { deal } of rows) {
      const [open] = await this.db.db
        .select({ id: tradeComplaints.id })
        .from(tradeComplaints)
        .where(and(eq(tradeComplaints.dealId, deal.id), inArray(tradeComplaints.status, ['open', 'with_vendor'])))
        .limit(1);
      if (open) continue;
      try {
        await this.trading.transition(deal.organizationId, deal.id, { to: 'CLOSED', actor: 'system', reason: 'Claim window over, no open complaint' });
        closed++;
      } catch (e) {
        this.logger.warn(`auto close of deal ${deal.id} failed: ${(e as Error).message}`);
      }
    }
    return closed;
  }

  // ---------------------------------------------------------------- complaints

  async complaint(
    orgId: string,
    dealId: string,
    input: { description: string | null; photos: TradeMediaRef[]; fault?: string | null; claimAmount?: number | null; notifyCustomer?: boolean },
  ) {
    const description = s(input.description, 4000);
    if (!description) throw new BadRequestException('Describe the complaint.');
    const deal = await this.trading.getDealRow(orgId, dealId);
    const { shipment } = await this.getShipment(orgId, dealId);
    const late = !withinClaimWindow(shipment?.deliveredAt ?? null);
    const fault = ['vendor', 'transport', 'customer', 'unknown'].includes(String(input.fault)) ? String(input.fault) : 'unknown';
    const [row] = await this.db.db
      .insert(tradeComplaints)
      .values({ organizationId: orgId, dealId, description, photos: input.photos, fault, claimAmount: input.claimAmount ? String(input.claimAmount) : null, status: 'open' })
      .returning();
    const assignees = deal.ownerUserId ? [deal.ownerUserId] : await this.alerts.approvers(orgId);
    const [taskId] = await this.alerts.createTask(orgId, {
      title: `Complaint on Deal #${deal.dealNo}`,
      description: [
        description,
        late ? `Raised after the ${CLAIM_WINDOW_HOURS} h claim window.` : `Raised within the ${CLAIM_WINDOW_HOURS} h claim window.`,
        'Check the photos with the vendor / transporter. Do not promise a refund or replacement before the owner decides.',
      ].join('\n'),
      assignees,
      dealId,
      leadId: deal.customerLeadId,
      taskType: 'trade_complaint',
      priority: 'urgent',
    });
    if (taskId) await this.db.db.update(tradeComplaints).set({ taskId }).where(eq(tradeComplaints.id, row.id));
    await this.trading.logEvent(orgId, dealId, { kind: 'note', actor: 'bot', reason: 'Complaint logged', data: { complaintId: row.id, late, fault } });
    const approvers = await this.alerts.approvers(orgId);
    await this.alerts.notify(orgId, approvers, 'Trading complaint', `Deal #${deal.dealNo}: ${description.slice(0, 200)}`, { dealId, complaintId: row.id });
    let sent = false;
    if (input.notifyCustomer) {
      sent = (await this.alerts.sendOrDraft(orgId, { dealId, to: 'customer', text: `We have noted your concern on order #${deal.dealNo}. Our team will check it and get back to you soon.`, purpose: 'complaint_ack' })).sent;
    }
    return { complaint: { ...row, taskId: taskId ?? null }, late, sent };
  }
}
