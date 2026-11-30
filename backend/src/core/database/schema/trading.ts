import {
  pgTable,
  uuid,
  varchar,
  text,
  jsonb,
  numeric,
  real,
  integer,
  boolean,
  date,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { users } from './users.js';

/**
 * Trading desk (back-to-back trading): a customer asks for a product the catalog does not have, the
 * bot sources it from vendors (multi-vendor RFQ), quotes the customer with a margin, relays questions
 * between the two sides without revealing either identity, negotiates both sides, then closes (PI,
 * advance, PO, QC, dispatch). The business acts as PRINCIPAL: it buys from the vendor and sells to the
 * customer in its own name. Contract: backend/src/modules/trading/CONTRACT.md.
 *
 * Money columns are numeric (per unit = per sqft unless `unit` says otherwise). Limits (floor, target,
 * min margin) are never sent to an AI model; the negotiation engine (pure code) applies them.
 */

export type TradeStage =
  | 'NEW'
  | 'MATCHING'
  | 'IN_STOCK'
  | 'SOURCING'
  | 'QUOTES_IN'
  | 'OFFERED'
  | 'NEGOTIATING'
  | 'AGREED'
  | 'VENDOR_RECONFIRMED'
  | 'PI_SENT'
  | 'ADVANCE_PAID'
  | 'PO_SENT'
  | 'QC_PENDING'
  | 'QC_APPROVED'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'CLOSED'
  | 'LOST'
  | 'ESCALATED'
  | 'ON_HOLD';

export type TradeAutonomy = 'shadow' | 'assisted' | 'auto';
export type TradeSource = 'chat' | 'group_enquiry' | 'ad' | 'indiamart' | 'manual';
export type TradeProductForm = 'block' | 'slab' | 'tile' | 'other';
export type TradeRfqStatus = 'draft' | 'queued' | 'sent' | 'replied' | 'no_reply' | 'declined' | 'expired';
/** warm = vendor chatted both ways in the last 90 days (free-form from a sales number); template = cold vendor, approved template from the official (Cloud API) number. */
export type TradeRfqChannel = 'warm' | 'template';
export type TradeRelayStatus = 'open' | 'asked_vendor' | 'answered' | 'expired' | 'escalated';
export type TradeRelayAnsweredBy = 'bot_kb' | 'vendor' | 'human';
export type TradeNegotiationSide = 'customer' | 'vendor';
export type TradeApprovalStatus = 'pending' | 'approved' | 'rejected' | 'countered' | 'expired';
export type TradeActor = 'bot' | 'human' | 'system';
export type TradeShipmentStatus = 'awaiting_qc' | 'qc_sent' | 'qc_approved' | 'qc_failed' | 'dispatched' | 'delivered';
export type TradeComplaintStatus = 'open' | 'with_vendor' | 'resolved' | 'rejected';
export type TradePaymentStatus = 'created' | 'paid' | 'partially_paid' | 'expired' | 'cancelled';

export interface TradeRequirement {
  material?: string;
  size?: string;
  thickness?: string;
  finish?: string;
  qty?: number;
  unit?: string;
  city?: string;
  budget?: number;
  timeline?: string;
  notes?: string;
}

export interface TradeItemSpec {
  size?: string;
  thicknessMm?: number;
  thicknessToleranceMm?: number;
  finish?: string;
  form?: TradeProductForm;
  lotNo?: string;
  resinAllowed?: boolean;
  breakagePct?: number;
}

export interface TradeMediaRef {
  url?: string;
  storageKey?: string;
  messageId?: string;
  mediaType?: string;
}

export const tradeDeals = pgTable(
  'trade_deals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    /** Short human number per org ("Deal #212"). */
    dealNo: integer('deal_no').notNull(),
    customerLeadId: uuid('customer_lead_id').references(() => leads.id, { onDelete: 'set null' }),
    customerConversationId: uuid('customer_conversation_id'),
    enquiryId: uuid('enquiry_id'),
    source: varchar('source', { length: 24 }).$type<TradeSource>().notNull().default('chat'),
    requirement: jsonb('requirement').$type<TradeRequirement>().notNull().default({}),
    stage: varchar('stage', { length: 24 }).$type<TradeStage>().notNull().default('NEW'),
    /** Stage before ON_HOLD / ESCALATED, so the deal can resume. */
    resumeStage: varchar('resume_stage', { length: 24 }).$type<TradeStage>(),
    autonomy: varchar('autonomy', { length: 12 }).$type<TradeAutonomy>().notNull().default('shadow'),
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    chosenVendorLeadId: uuid('chosen_vendor_lead_id').references(() => leads.id, { onDelete: 'set null' }),
    chosenQuoteId: uuid('chosen_quote_id'),
    unit: varchar('unit', { length: 16 }).notNull().default('sqft'),
    qty: numeric('qty', { precision: 14, scale: 3 }),
    customerRate: numeric('customer_rate', { precision: 14, scale: 2 }),
    vendorRate: numeric('vendor_rate', { precision: 14, scale: 2 }),
    freightRate: numeric('freight_rate', { precision: 14, scale: 2 }),
    otherCostRate: numeric('other_cost_rate', { precision: 14, scale: 2 }),
    marginRate: numeric('margin_rate', { precision: 14, scale: 2 }),
    marginPct: real('margin_pct'),
    totalValue: numeric('total_value', { precision: 16, scale: 2 }),
    currency: varchar('currency', { length: 8 }).notNull().default('INR'),
    gstPct: real('gst_pct'),
    hsnCode: varchar('hsn_code', { length: 16 }),
    customerAdvanceReceived: numeric('customer_advance_received', { precision: 16, scale: 2 }).notNull().default('0'),
    vendorAdvancePaid: numeric('vendor_advance_paid', { precision: 16, scale: 2 }).notNull().default('0'),
    /** WhatsApp message cost spent on this deal (INR), for deal P&L. */
    messageCost: numeric('message_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    proformaId: uuid('proforma_id'),
    purchaseOrderId: uuid('purchase_order_id'),
    quoteValidTill: timestamp('quote_valid_till', { withTimezone: true }),
    lostReason: text('lost_reason'),
    /** When the current stage's SLA runs out (SLA watcher). */
    slaDueAt: timestamp('sla_due_at', { withTimezone: true }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('trade_deals_org_no_uq').on(t.organizationId, t.dealNo),
    index('trade_deals_org_stage_idx').on(t.organizationId, t.stage),
    index('trade_deals_org_owner_idx').on(t.organizationId, t.ownerUserId),
    index('trade_deals_customer_lead_idx').on(t.customerLeadId),
    index('trade_deals_sla_idx').on(t.slaDueAt),
  ],
);

export const tradeDealItems = pgTable(
  'trade_deal_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    photos: jsonb('photos').$type<TradeMediaRef[]>().notNull().default([]),
    materialGuess: varchar('material_guess', { length: 200 }),
    spec: jsonb('spec').$type<TradeItemSpec>().notNull().default({}),
    qty: numeric('qty', { precision: 14, scale: 3 }),
    unit: varchar('unit', { length: 16 }).notNull().default('sqft'),
    hsnCode: varchar('hsn_code', { length: 16 }),
    gstPct: real('gst_pct'),
    /** Catalog match result when the photo was checked (exact | similar | weak | none). */
    catalogMatch: varchar('catalog_match', { length: 12 }),
    chosenQuoteId: uuid('chosen_quote_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_deal_items_deal_idx').on(t.dealId)],
);

export const tradeRfqs = pgTable(
  'trade_rfqs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    dealItemId: uuid('deal_item_id').notNull().references(() => tradeDealItems.id, { onDelete: 'cascade' }),
    vendorLeadId: uuid('vendor_lead_id').notNull().references(() => leads.id, { onDelete: 'cascade' }),
    vendorConversationId: uuid('vendor_conversation_id'),
    wave: integer('wave').notNull().default(1),
    rankScore: real('rank_score'),
    rankReasons: jsonb('rank_reasons').$type<Record<string, number>>().notNull().default({}),
    channel: varchar('channel', { length: 12 }).$type<TradeRfqChannel>().notNull().default('warm'),
    fromInstanceId: uuid('from_instance_id'),
    status: varchar('status', { length: 12 }).$type<TradeRfqStatus>().notNull().default('draft'),
    messageText: text('message_text'),
    messageId: varchar('message_id', { length: 200 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    reminderCount: integer('reminder_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('trade_rfqs_deal_idx').on(t.dealId),
    index('trade_rfqs_vendor_idx').on(t.organizationId, t.vendorLeadId, t.sentAt),
    index('trade_rfqs_status_idx').on(t.organizationId, t.status),
  ],
);

export const tradeVendorQuotes = pgTable(
  'trade_vendor_quotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    dealItemId: uuid('deal_item_id').notNull().references(() => tradeDealItems.id, { onDelete: 'cascade' }),
    rfqId: uuid('rfq_id').references(() => tradeRfqs.id, { onDelete: 'set null' }),
    vendorLeadId: uuid('vendor_lead_id').notNull().references(() => leads.id, { onDelete: 'cascade' }),
    /** Rate as the vendor said it, and normalised per `unit` (sqft by default). */
    rawRate: numeric('raw_rate', { precision: 14, scale: 2 }),
    rawUnit: varchar('raw_unit', { length: 24 }),
    rate: numeric('rate', { precision: 14, scale: 2 }),
    unit: varchar('unit', { length: 16 }).notNull().default('sqft'),
    stockQty: numeric('stock_qty', { precision: 14, scale: 3 }),
    size: varchar('size', { length: 80 }),
    thicknessMm: real('thickness_mm'),
    finish: varchar('finish', { length: 80 }),
    lotNo: varchar('lot_no', { length: 80 }),
    photos: jsonb('photos').$type<TradeMediaRef[]>().notNull().default([]),
    validTill: timestamp('valid_till', { withTimezone: true }),
    freightRate: numeric('freight_rate', { precision: 14, scale: 2 }),
    landedRate: numeric('landed_rate', { precision: 14, scale: 2 }),
    photoMatchPct: real('photo_match_pct'),
    rawText: text('raw_text'),
    parseConfidence: real('parse_confidence'),
    /** unusual_rate | unit_unclear | watermark | contact_in_photo | low_photo_match */
    flags: jsonb('flags').$type<string[]>().notNull().default([]),
    isConfirmed: boolean('is_confirmed').notNull().default(false),
    isFinal: boolean('is_final').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_vendor_quotes_deal_idx').on(t.dealId), index('trade_vendor_quotes_vendor_idx').on(t.organizationId, t.vendorLeadId)],
);

export const tradeRelayThreads = pgTable(
  'trade_relay_threads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    vendorLeadId: uuid('vendor_lead_id').references(() => leads.id, { onDelete: 'set null' }),
    customerMessageId: varchar('customer_message_id', { length: 200 }),
    vendorMessageId: varchar('vendor_message_id', { length: 200 }),
    question: text('question').notNull(),
    /** The question as sent to the vendor (identity removed). */
    vendorQuestion: text('vendor_question'),
    answer: text('answer'),
    answeredBy: varchar('answered_by', { length: 12 }).$type<TradeRelayAnsweredBy>(),
    status: varchar('status', { length: 16 }).$type<TradeRelayStatus>().notNull().default('open'),
    reminderCount: integer('reminder_count').notNull().default(0),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
  },
  (t) => [index('trade_relay_threads_deal_idx').on(t.dealId)],
);

export const tradeNegotiationRounds = pgTable(
  'trade_negotiation_rounds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    side: varchar('side', { length: 10 }).$type<TradeNegotiationSide>().notNull(),
    roundNo: integer('round_no').notNull(),
    vendorLeadId: uuid('vendor_lead_id').references(() => leads.id, { onDelete: 'set null' }),
    theirOffer: numeric('their_offer', { precision: 14, scale: 2 }),
    ourCounter: numeric('our_counter', { precision: 14, scale: 2 }),
    /** accept | counter | escalate | approval | wait_vendor | reject */
    action: varchar('action', { length: 16 }),
    reason: text('reason'),
    /** Multi-term packages offered (MESO): [{rate, advancePct, deliveryDays, qty}]. */
    packages: jsonb('packages').$type<Record<string, unknown>[]>().notNull().default([]),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_negotiation_rounds_deal_idx').on(t.dealId, t.side, t.roundNo)],
);

export const tradeApprovals = pgTable(
  'trade_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    /** low_margin | high_value | first_vendor_deal | credit | vendor_rate_changed | unusual_rate | qc_low_match | shadow_quote | unbacked_exposure | max_rounds */
    trigger: varchar('trigger', { length: 32 }).notNull(),
    /** One line the owner reads on WhatsApp. */
    contextLine: text('context_line').notNull(),
    /** What happens on OK: {kind:'send_customer_quote', rate, ...}. */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    status: varchar('status', { length: 12 }).$type<TradeApprovalStatus>().notNull().default('pending'),
    counterValue: numeric('counter_value', { precision: 14, scale: 2 }),
    notifiedMessageId: varchar('notified_message_id', { length: 200 }),
    decidedById: uuid('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
    decidedVia: varchar('decided_via', { length: 12 }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_approvals_org_status_idx').on(t.organizationId, t.status), index('trade_approvals_deal_idx').on(t.dealId)],
);

export const tradeDealEvents = pgTable(
  'trade_deal_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    /** stage_change | rfq_sent | quote_in | relay | offer | approval | payment | po | qc | dispatch | note | blocked_send */
    kind: varchar('kind', { length: 24 }).notNull(),
    fromStage: varchar('from_stage', { length: 24 }).$type<TradeStage>(),
    toStage: varchar('to_stage', { length: 24 }).$type<TradeStage>(),
    actor: varchar('actor', { length: 8 }).$type<TradeActor>().notNull().default('bot'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_deal_events_deal_idx').on(t.dealId, t.at)],
);

export const tradeShipments = pgTable(
  'trade_shipments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 16 }).$type<TradeShipmentStatus>().notNull().default('awaiting_qc'),
    qcPhotos: jsonb('qc_photos').$type<TradeMediaRef[]>().notNull().default([]),
    qcMatchPct: real('qc_match_pct'),
    /** Protocol checks: {numberedSlabs, tapeOnEdge, daylight, fullLot, referenceCard}. */
    qcChecklist: jsonb('qc_checklist').$type<Record<string, boolean>>().notNull().default({}),
    customerQcOkAt: timestamp('customer_qc_ok_at', { withTimezone: true }),
    packingListId: uuid('packing_list_id'),
    transporterName: varchar('transporter_name', { length: 160 }),
    transportRate: numeric('transport_rate', { precision: 14, scale: 2 }),
    lrNo: varchar('lr_no', { length: 80 }),
    vehicleNo: varchar('vehicle_no', { length: 40 }),
    driverPhone: varchar('driver_phone', { length: 32 }),
    ewayBillNo: varchar('eway_bill_no', { length: 40 }),
    tracking: jsonb('tracking').$type<{ at: string; note: string }[]>().notNull().default([]),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveryPhotos: jsonb('delivery_photos').$type<TradeMediaRef[]>().notNull().default([]),
    breakageQty: numeric('breakage_qty', { precision: 14, scale: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_shipments_deal_idx').on(t.dealId)],
);

export const tradeComplaints = pgTable(
  'trade_complaints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    photos: jsonb('photos').$type<TradeMediaRef[]>().notNull().default([]),
    /** vendor | transport | customer | unknown */
    fault: varchar('fault', { length: 12 }).notNull().default('unknown'),
    claimAmount: numeric('claim_amount', { precision: 14, scale: 2 }),
    status: varchar('status', { length: 12 }).$type<TradeComplaintStatus>().notNull().default('open'),
    taskId: uuid('task_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_complaints_deal_idx').on(t.dealId)],
);

export const tradePayments = pgTable(
  'trade_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    dealId: uuid('deal_id').notNull().references(() => tradeDeals.id, { onDelete: 'cascade' }),
    proformaId: uuid('proforma_id'),
    /** advance | balance */
    kind: varchar('kind', { length: 12 }).notNull().default('advance'),
    provider: varchar('provider', { length: 16 }).notNull().default('razorpay'),
    providerLinkId: varchar('provider_link_id', { length: 80 }),
    shortUrl: text('short_url'),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    amountPaid: numeric('amount_paid', { precision: 16, scale: 2 }).notNull().default('0'),
    status: varchar('status', { length: 16 }).$type<TradePaymentStatus>().notNull().default('created'),
    lastEventId: varchar('last_event_id', { length: 80 }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trade_payments_deal_idx').on(t.dealId), uniqueIndex('trade_payments_link_uq').on(t.providerLinkId)],
);

/** Webhook event ids already applied (Razorpay sends duplicates). */
export const tradePaymentEvents = pgTable(
  'trade_payment_events',
  {
    eventId: varchar('event_id', { length: 80 }).primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id').references(() => tradePayments.id, { onDelete: 'cascade' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
);

/** Stone Gyaan: what the bot may say about a material without asking the vendor. */
export const materialKnowledge = pgTable(
  'material_knowledge',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    material: varchar('material', { length: 160 }).notNull(),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    category: varchar('category', { length: 80 }),
    usage: text('usage'),
    thicknessOptions: jsonb('thickness_options').$type<string[]>().notNull().default([]),
    finishes: jsonb('finishes').$type<string[]>().notNull().default([]),
    pros: text('pros'),
    cons: text('cons'),
    care: text('care'),
    faq: jsonb('faq').$type<{ q: string; a: string; approved?: boolean; source?: string }[]>().notNull().default([]),
    approved: boolean('approved').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('material_knowledge_org_material_uq').on(t.organizationId, t.material)],
);

/** Rate Index: daily rate range per material × city, from vendor quotes and group posts. */
export const rateIndexPoints = pgTable(
  'rate_index_points',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    material: varchar('material', { length: 160 }).notNull(),
    city: varchar('city', { length: 80 }).notNull().default(''),
    day: date('day').notNull(),
    unit: varchar('unit', { length: 16 }).notNull().default('sqft'),
    minRate: numeric('min_rate', { precision: 14, scale: 2 }),
    medianRate: numeric('median_rate', { precision: 14, scale: 2 }),
    maxRate: numeric('max_rate', { precision: 14, scale: 2 }),
    sampleCount: integer('sample_count').notNull().default(0),
    sources: jsonb('sources').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rate_index_points_uq').on(t.organizationId, t.material, t.city, t.day)],
);

export type TradeDealRow = typeof tradeDeals.$inferSelect;
export type TradeDealItemRow = typeof tradeDealItems.$inferSelect;
export type TradeRfqRow = typeof tradeRfqs.$inferSelect;
export type TradeVendorQuoteRow = typeof tradeVendorQuotes.$inferSelect;
export type TradeRelayThreadRow = typeof tradeRelayThreads.$inferSelect;
export type TradeNegotiationRoundRow = typeof tradeNegotiationRounds.$inferSelect;
export type TradeApprovalRow = typeof tradeApprovals.$inferSelect;
export type TradeDealEventRow = typeof tradeDealEvents.$inferSelect;
export type TradeShipmentRow = typeof tradeShipments.$inferSelect;
export type TradeComplaintRow = typeof tradeComplaints.$inferSelect;
export type TradePaymentRow = typeof tradePayments.$inferSelect;
export type MaterialKnowledgeRow = typeof materialKnowledge.$inferSelect;
export type RateIndexPointRow = typeof rateIndexPoints.$inferSelect;
