import api, { resolveBaseUrl } from '@/utils/api';

/**
 * Trading desk API client (backend/src/modules/trading/CONTRACT.md, REST section). The shared axios
 * instance unwraps the body, so each call resolves to the data. Routes live under `/trading`
 * (served at `/api/trading/...`; the `/api` prefix comes from the base URL, there is no `/v1`).
 *
 * Builders A (sourcing, pricing, relay, negotiation) and B (approvals, close, fulfilment, control)
 * add their routes in parallel: a route that is not on the server yet answers 404 "Cannot GET …";
 * `isRouteMissing(err)` tells that apart from a real "Deal not found." so pages can show
 * "not live yet" instead of an error.
 */

const BASE = '/trading';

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

/** Happy path order (spec section 5); LOST / ESCALATED / ON_HOLD sit outside it. */
export const TRADE_STAGES: TradeStage[] = [
  'NEW',
  'MATCHING',
  'IN_STOCK',
  'SOURCING',
  'QUOTES_IN',
  'OFFERED',
  'NEGOTIATING',
  'AGREED',
  'VENDOR_RECONFIRMED',
  'PI_SENT',
  'ADVANCE_PAID',
  'PO_SENT',
  'QC_PENDING',
  'QC_APPROVED',
  'DISPATCHED',
  'DELIVERED',
  'CLOSED',
  'LOST',
  'ESCALATED',
  'ON_HOLD',
];

/** Stage filter groups on the deals list. */
export const TRADE_STAGE_GROUPS: Record<'sourcing' | 'quoting' | 'closing' | 'fulfilment' | 'done' | 'paused', TradeStage[]> = {
  sourcing: ['NEW', 'MATCHING', 'SOURCING', 'QUOTES_IN'],
  quoting: ['OFFERED', 'NEGOTIATING', 'AGREED'],
  closing: ['VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT'],
  fulfilment: ['QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED'],
  done: ['CLOSED', 'IN_STOCK', 'LOST'],
  paused: ['ESCALATED', 'ON_HOLD'],
};

/** Stages a person may move a deal to by hand from the stage menu (the server checks the rest). */
export const MANUAL_STAGE_TARGETS: TradeStage[] = ['ON_HOLD', 'ESCALATED', 'LOST'];

export type TradeAutonomy = 'shadow' | 'assisted' | 'auto';
export const TRADE_AUTONOMIES: TradeAutonomy[] = ['shadow', 'assisted', 'auto'];
export const TRADE_STEPS = ['rfq', 'customer_quote', 'relay', 'negotiation', 'close', 'qc_dispatch'] as const;
export type TradeStep = (typeof TRADE_STEPS)[number];
export type TradeSource = 'chat' | 'group_enquiry' | 'ad' | 'indiamart' | 'manual';
export type TradeProductForm = 'block' | 'slab' | 'tile' | 'other';
export type TradeNegotiationSide = 'customer' | 'vendor';
export type TradeApprovalStatus = 'pending' | 'approved' | 'rejected' | 'countered' | 'expired';
export type TradeApprovalDecision = 'approve' | 'reject' | 'counter';
export type TradeActor = 'bot' | 'human' | 'system';
export type TradeVendorPaymentTerms = 'advance' | 'after_qc' | 'after_dispatch';

// ------------------------------------------------------------------ settings (trading.types.ts)

export interface TradeMarginPolicy {
  category: string;
  minMarginPerUnit: number;
  targetMarginPerUnit: number;
  minMarginPct: number;
  targetMarginPct: number;
}

export interface TradingSettings {
  enabled: boolean;
  autonomy: TradeAutonomy;
  stepAutonomy: Partial<Record<TradeStep, TradeAutonomy>>;
  rfq: {
    sendMode: 'manual' | 'auto_top_n';
    topN: number;
    maxWaves: number;
    waitMinutes: number;
    waitQuotes: number;
    reminderMinutes: number;
    noReplyMinutes: number;
    gapSecondsMin: number;
    gapSecondsMax: number;
    maxPerVendorPerDay: number;
    warmDays: number;
    warmInstanceId: string | null;
    templateInstanceId: string | null;
    templateName: string | null;
  };
  customerHoldMessageMinutes: number;
  margins: TradeMarginPolicy[];
  negotiation: {
    maxCustomerRounds: number;
    maxVendorRounds: number;
    maxDiscountPerRoundPct: number;
    bufferPct: number;
    vendorReplyMinutes: number;
  };
  approvalValueLimit: number;
  quoteValidityHours: number;
  advancePct: number;
  vendorPaymentTerms: TradeVendorPaymentTerms;
  qcPhotoMatchMin: number;
  rateIndexDeviationPct: number;
  roundUpTo: number;
  relay: { reminderMinutes: number; fallbackMinutes: number };
  sla: { rfqReplyMinutes: number; customerQuoteMinutes: number; relayMinutes: number; approvalMinutes: number; qcHours: number };
  workingHours: { start: string; end: string };
  approverUserIds: string[];
  traderUserIds: string[];
  razorpay: { keyId: string | null; hasSecret: boolean; hasWebhookSecret: boolean };
}

/** Same as the server's DEFAULT_TRADING_SETTINGS: the settings page starts from it while loading fails. */
export const DEFAULT_TRADING_SETTINGS: TradingSettings = {
  enabled: false,
  autonomy: 'shadow',
  stepAutonomy: {},
  rfq: {
    sendMode: 'manual',
    topN: 5,
    maxWaves: 2,
    waitMinutes: 30,
    waitQuotes: 3,
    reminderMinutes: 20,
    noReplyMinutes: 60,
    gapSecondsMin: 30,
    gapSecondsMax: 90,
    maxPerVendorPerDay: 5,
    warmDays: 90,
    warmInstanceId: null,
    templateInstanceId: null,
    templateName: null,
  },
  customerHoldMessageMinutes: 45,
  margins: [{ category: 'default', minMarginPerUnit: 15, targetMarginPerUnit: 25, minMarginPct: 8, targetMarginPct: 12 }],
  negotiation: { maxCustomerRounds: 3, maxVendorRounds: 2, maxDiscountPerRoundPct: 3, bufferPct: 2, vendorReplyMinutes: 30 },
  approvalValueLimit: 200000,
  quoteValidityHours: 48,
  advancePct: 50,
  vendorPaymentTerms: 'after_qc',
  qcPhotoMatchMin: 80,
  rateIndexDeviationPct: 25,
  roundUpTo: 5,
  relay: { reminderMinutes: 20, fallbackMinutes: 45 },
  sla: { rfqReplyMinutes: 60, customerQuoteMinutes: 45, relayMinutes: 45, approvalMinutes: 120, qcHours: 24 },
  workingHours: { start: '09:00', end: '20:00' },
  approverUserIds: [],
  traderUserIds: [],
  razorpay: { keyId: null, hasSecret: false, hasWebhookSecret: false },
};

// ------------------------------------------------------------------ deals (schema/trading.ts rows)

/** Numeric columns arrive as strings (Postgres numeric). */
type Num = string | number | null;

export interface TradeMediaRef {
  url?: string;
  storageKey?: string;
  messageId?: string;
  mediaType?: string;
}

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

export interface TradeDeal {
  id: string;
  dealNo: number;
  customerLeadId: string | null;
  customerConversationId: string | null;
  enquiryId: string | null;
  source: TradeSource;
  requirement: TradeRequirement;
  stage: TradeStage;
  resumeStage: TradeStage | null;
  autonomy: TradeAutonomy;
  ownerUserId: string | null;
  chosenVendorLeadId: string | null;
  chosenQuoteId: string | null;
  unit: string;
  qty: Num;
  customerRate: Num;
  vendorRate: Num;
  freightRate: Num;
  otherCostRate: Num;
  marginRate: Num;
  marginPct: number | null;
  totalValue: Num;
  currency: string;
  gstPct: number | null;
  hsnCode: string | null;
  customerAdvanceReceived: Num;
  vendorAdvancePaid: Num;
  messageCost: Num;
  proformaId: string | null;
  purchaseOrderId: string | null;
  quoteValidTill: string | null;
  lostReason: string | null;
  slaDueAt: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  /** Joined by the server when it can (not in the core row). */
  customerName?: string | null;
  vendorName?: string | null;
}

export interface TradeDealItem {
  id: string;
  dealId: string;
  photos: TradeMediaRef[];
  materialGuess: string | null;
  spec: TradeItemSpec;
  qty: Num;
  unit: string;
  hsnCode: string | null;
  gstPct: number | null;
  catalogMatch: string | null;
  chosenQuoteId: string | null;
  createdAt: string;
}

export interface TradeDealEvent {
  id: string;
  /** stage_change | rfq_sent | quote_in | relay | offer | approval | payment | po | qc | dispatch | note | blocked_send */
  kind: string;
  fromStage: TradeStage | null;
  toStage: TradeStage | null;
  actor: TradeActor;
  actorUserId: string | null;
  reason: string | null;
  data: Record<string, unknown>;
  at: string;
}

export interface TradeDealDetail extends TradeDeal {
  items: TradeDealItem[];
  events: TradeDealEvent[];
}

export interface TradeDealList {
  items: TradeDeal[];
  limit: number;
  offset: number;
}

export interface CreateTradeDealInput {
  customerLeadId?: string | null;
  requirement?: TradeRequirement;
  ownerUserId?: string | null;
  items?: { photos?: TradeMediaRef[]; materialGuess?: string | null; spec?: TradeItemSpec; qty?: number | null; unit?: string }[];
}

// ------------------------------------------------------------------ builder A: sourcing / pricing / relay / negotiation

/** GET deals/:id/rfqs (sourcing/trade-sourcing.service.ts listRfqs). */
export interface TradeRfq {
  id: string;
  dealItemId: string;
  vendorLeadId: string;
  vendor: string | null;
  wave: number;
  rankScore: number | null;
  rankReasons: Record<string, number>;
  channel: 'warm' | 'template';
  status: 'draft' | 'queued' | 'sent' | 'replied' | 'no_reply' | 'declined' | 'expired';
  messageText: string | null;
  sentAt: string | null;
  repliedAt: string | null;
  reminderCount: number;
}

/** GET items/:itemId/vendors (sourcing/vendor-rank.util.ts RankedVendor). */
export interface TradeRankedVendor {
  vendorLeadId: string;
  vendorId: string | null;
  name: string | null;
  city: string | null;
  score: number;
  grade: string;
  reasons: { photo: number; name: number; grade: number; freshness: number; distance: number };
}

/** POST items/:itemId/rfq: the plan (dry run) or what was queued. */
export interface SendRfqResult {
  wave: number;
  text: string;
  vendors: { vendorLeadId: string; vendor: string | null; score: number; grade: string; delaySeconds: number }[];
  queued: number;
  dryRun?: boolean;
}

/** One row of the vendor comparison (GET deals/:id/quotes, sourcing ComparisonRow). */
export interface TradeQuoteRow {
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

/** POST deals/:id/customer-quote (pricing/trade-pricing.service.ts). */
export interface CustomerQuoteResult {
  landed: number;
  customerRate: number;
  /** The engine rate (landed + target margin, rounded). */
  suggestedRate?: number;
  /** Dry run: approvals a real send at this rate would need. */
  needsApproval?: string[];
  floor: number;
  message: string;
  photos?: number;
  sent: boolean;
  dryRun?: boolean;
  blocked?: string | null;
  approvalId?: string | null;
  approval?: string[];
  text?: string;
}

export interface TradeRelayThread {
  id: string;
  question: string;
  vendorQuestion: string | null;
  answer: string | null;
  answeredBy: 'bot_kb' | 'vendor' | 'human' | null;
  status: 'open' | 'asked_vendor' | 'answered' | 'expired' | 'escalated';
  vendorLeadId: string | null;
  askedAt: string;
  answeredAt: string | null;
}

/** POST deals/:id/relay (relay/trade-relay.service.ts ask). */
export interface RelayAskResult {
  threadId: string;
  answeredBy?: 'bot_kb' | 'vendor' | 'human';
  answer?: string;
  askedVendor?: boolean;
  vendorQuestion?: string;
  escalated?: boolean;
  sent?: boolean;
  dryRun?: boolean;
  blocked?: string | null;
}

export interface TradeNegotiationRound {
  id: string;
  side: TradeNegotiationSide;
  roundNo: number;
  theirOffer: Num;
  ourCounter: Num;
  action: string | null;
  reason: string | null;
  packages: Record<string, unknown>[];
  at: string;
}

/** GET deals/:id/negotiation (negotiation/trade-negotiation.service.ts getNegotiation). */
export interface TradeNegotiationView {
  dealId: string;
  stage: TradeStage;
  customerRate: number | null;
  vendorRate: number | null;
  rounds: TradeNegotiationRound[];
  pendingVendorAsk: { customerOffer: number; askVendor: number; vendorOldRate: number; askedAt: string } | null;
}

/** The engine's decision (negotiation/negotiation-engine.util.ts NegotiationDecision). */
export interface NegotiationDecision {
  action: 'accept' | 'counter' | 'ask_vendor' | 'escalate' | string;
  rate?: number;
  margin?: number;
  landed?: number;
  askVendor?: number;
  vendorTarget?: number;
  approval?: string[];
  reason: string;
}

/** POST deals/:id/negotiate. */
export interface NegotiationResult {
  decision?: NegotiationDecision | null;
  vendorDecision?: NegotiationDecision | null;
  dryRun?: boolean;
  sent?: boolean;
  approvalId?: string;
  blocked?: string | null;
  packages?: Record<string, unknown>[];
}

// ------------------------------------------------------------------ builder B: approvals / close / fulfilment / control

export interface TradeApproval {
  id: string;
  dealId: string;
  dealNo?: number | null;
  trigger: string;
  contextLine: string;
  payload: Record<string, unknown>;
  status: TradeApprovalStatus;
  counterValue: Num;
  decidedAt: string | null;
  createdAt: string;
  dealStage?: TradeStage;
  /** Both sides of the deal (joined by the server; internal screens only). */
  customerName?: string | null;
  vendorName?: string | null;
}

export interface TradePayment {
  id: string;
  kind: string;
  shortUrl: string | null;
  amount: Num;
  amountPaid: Num;
  status: 'created' | 'paid' | 'partially_paid' | 'expired' | 'cancelled';
  paidAt: string | null;
  createdAt: string;
}

/** An approval trigger that a step hit (close_deal dry run, approval requests). */
export interface TradeTriggerHit {
  trigger: string;
  reason: string;
}

/** POST deals/:id/close (builder B, close/trade-close.service.ts). */
export interface CloseDealResult {
  dryRun: boolean;
  /** Dry run: triggers that would send the close for approval (empty = goes straight out). */
  needsApproval?: TradeTriggerHit[];
  preview?: {
    title: string;
    qty: number;
    unit: string;
    rate: number;
    hsn: string | null;
    gstPct: number;
    freight: number;
    specLines: string[];
    advancePct: number;
    estimatedTotal: number;
    estimatedAdvance: number;
    razorpay: boolean;
  };
  /** Real run that hit a trigger: an approval was asked instead. */
  approvalRequested?: boolean;
  approvalId?: string;
  reasons?: TradeTriggerHit[];
  /** Real run: PI made and sent. */
  proformaId?: string;
  number?: string;
  grandTotal?: number;
  advance?: number;
  paymentLink?: string | null;
  sent?: boolean;
  blocked?: string | null;
}

/** POST deals/:id/reconfirm: the message to the vendor (dry run) or the send result. */
export interface ReconfirmResult {
  dryRun: boolean;
  text?: string;
  sent?: boolean;
  blocked?: string | null;
}

export interface PoResult {
  dryRun?: boolean;
  needsApproval?: string[];
  text?: string;
  sent?: boolean;
  [k: string]: unknown;
}

/** GET vendor-scorecard (control/vendor-scorecard.util.ts). */
export interface TradeVendorScorecard {
  vendorLeadId: string;
  vendorName?: string | null;
  grade: 'A' | 'B' | 'C' | 'D' | null;
  score: number | null;
  medianReplyMinutes: number | null;
  replyRatePct: number | null;
  rateAccuracyPct: number | null;
  qcPassPct: number | null;
  thicknessVarianceMm: number | null;
  breakagePct: number | null;
  complaints: number;
  deals: number;
}

/** GET autonomy-suggestions: steps whose approvals were nearly all OK'd unedited (14 days). */
export interface TradeAutonomySuggestion {
  step: TradeStep;
  current: TradeAutonomy;
  suggested: 'auto';
  approvals: number;
  unedited: number;
  uneditedPct: number;
}

export interface TradeShipment {
  id: string;
  status: 'awaiting_qc' | 'qc_sent' | 'qc_approved' | 'qc_failed' | 'dispatched' | 'delivered';
  qcPhotos: TradeMediaRef[];
  qcMatchPct: number | null;
  qcChecklist: Record<string, boolean>;
  customerQcOkAt: string | null;
  transporterName: string | null;
  transportRate: Num;
  lrNo: string | null;
  vehicleNo: string | null;
  driverPhone: string | null;
  ewayBillNo: string | null;
  tracking: { at: string; note: string }[];
  dispatchedAt: string | null;
  deliveredAt: string | null;
  deliveryPhotos: TradeMediaRef[];
  breakageQty: Num;
}

/** POST deals/:id/shipment takes one action at a time (fulfilment/trade-fulfilment.service.ts). */
export type TradeShipmentAction = 'request_qc' | 'qc_photos' | 'customer_qc_ok' | 'transport_rfq' | 'transport' | 'dispatch' | 'tracking' | 'delivered';

export interface TradeShipmentInput {
  action: TradeShipmentAction;
  dryRun?: boolean;
  transporterName?: string | null;
  transportRate?: number | null;
  lrNo?: string | null;
  vehicleNo?: string | null;
  driverPhone?: string | null;
  ewayBillNo?: string | null;
  photos?: TradeMediaRef[];
  checklist?: Record<string, boolean>;
  thicknessMm?: number | null;
  note?: string | null;
  notifyCustomer?: boolean;
  breakageQty?: number | null;
}

/** Shipment action results vary by action; the panel reads these when present. */
export interface TradeShipmentResult {
  dryRun?: boolean;
  text?: string;
  sent?: boolean | number;
  note?: string;
  blocked?: string | null;
  matchPct?: number | null;
  stopped?: boolean;
  [k: string]: unknown;
}

/** GET deals/:id/shipment. */
export interface TradeShipmentView {
  shipment: TradeShipment | null;
  complaints: TradeComplaint[];
}

export interface TradeComplaint {
  id: string;
  description: string;
  fault: 'vendor' | 'transport' | 'customer' | 'unknown';
  claimAmount: Num;
  status: 'open' | 'with_vendor' | 'resolved' | 'rejected';
  photos?: TradeMediaRef[];
  createdAt: string;
}

/** A deal card on the Today screen: the deal row plus what the bot did and what is next. */
export type TradeTodayDeal = Partial<TradeDeal> & {
  id: string;
  dealNo: number;
  stage: TradeStage;
  botAction?: string | null;
  pending?: string | null;
  lastOffer?: Num;
  nextStep?: string | null;
};

export interface TraderToday {
  newEnquiries: TradeTodayDeal[];
  negotiating: TradeTodayDeal[];
  approvals: TradeApproval[];
  qcDispatch: TradeTodayDeal[];
  todayMargin: number;
  todayDeals: number;
}

/** GET/PATCH ops-settings: settings.tradingOps (daily brief, transporters). */
export interface TradingOpsSettings {
  briefEnabled: boolean;
  briefHour: number;
  transporterLeadIds: string[];
  lastBriefDay: string | null;
  timezone?: string;
  transporters?: { leadId: string; name: string | null }[];
}

export interface RazorpayKeysInput {
  keyId: string;
  keySecret?: string;
  webhookSecret?: string;
}

// ------------------------------------------------------------------ helpers

/** True when the route is not on the server yet (404 "Cannot GET /api/trading/…"). */
export function isRouteMissing(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number; data?: { message?: unknown } } } | null;
  const status = e?.status ?? e?.response?.status;
  if (status === 404) {
    const msg = e?.response?.data?.message;
    return typeof msg === 'string' && /^Cannot (GET|POST|PATCH|PUT|DELETE)\b/.test(msg);
  }
  return status === 501;
}

/** Postgres numeric (string) → number, or null. */
export function num(v: Num | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Webhook URL to paste in the Razorpay dashboard (builder B's route). */
export function razorpayWebhookUrl(orgId: string): string {
  return `${resolveBaseUrl()}/webhooks/razorpay/trading/${orgId}`;
}

const clean = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== ''));

export const TRADING_KEYS = {
  settings: ['trading', 'settings'] as const,
  today: ['trading', 'today'] as const,
  deals: (q: Record<string, unknown>) => ['trading', 'deals', q] as const,
  deal: (id: string) => ['trading', 'deal', id] as const,
  part: (id: string, part: string) => ['trading', 'deal', id, part] as const,
  approvals: (status?: string) => ['trading', 'approvals', status ?? 'all'] as const,
};

export const TradingService = {
  // Foundation
  settings: () => api.get<TradingSettings>(`${BASE}/settings`),
  updateSettings: (patch: Partial<TradingSettings>) => api.patch<TradingSettings>(`${BASE}/settings`, patch),
  listDeals: (q: { stage?: string; ownerUserId?: string; from?: string; to?: string; limit?: number; offset?: number } = {}) =>
    api.get<TradeDealList>(`${BASE}/deals`, clean(q)),
  createDeal: (input: CreateTradeDealInput) => api.post<TradeDealDetail>(`${BASE}/deals`, input),
  getDeal: (id: string) => api.get<TradeDealDetail>(`${BASE}/deals/${id}`),
  setStage: (id: string, to: TradeStage, reason?: string) => api.post<TradeDeal>(`${BASE}/deals/${id}/stage`, { to, reason }),

  // A: sourcing
  rfqs: (dealId: string) => api.get<TradeRfq[]>(`${BASE}/deals/${dealId}/rfqs`),
  sendRfq: (itemId: string, body: { vendorLeadIds?: string[]; topN?: number; dryRun?: boolean }) => api.post<SendRfqResult>(`${BASE}/items/${itemId}/rfq`, body),
  rankedVendors: (itemId: string) => api.get<TradeRankedVendor[]>(`${BASE}/items/${itemId}/vendors`),
  quotes: (dealId: string) => api.get<TradeQuoteRow[]>(`${BASE}/deals/${dealId}/quotes`),
  pickQuote: (quoteId: string) =>
    api.post<{ quoteId: string; dealId: string; vendorLeadId: string; rate: number | null }>(`${BASE}/quotes/${quoteId}/pick`),
  /** Start a sourcing deal from a customer's chat message or photo (inbox "Source this"). */
  intake: (body: { conversationId: string; messageId: string }) =>
    api.post<{ deal: TradeDeal; created: boolean; rfq?: SendRfqResult }>(`${BASE}/intake`, body),
  // A: pricing
  customerQuote: (dealId: string, body: { quoteId?: string; rate?: number; dryRun?: boolean }) =>
    api.post<CustomerQuoteResult>(`${BASE}/deals/${dealId}/customer-quote`, body),
  // A: relay
  relay: (dealId: string) => api.get<TradeRelayThread[]>(`${BASE}/deals/${dealId}/relay`),
  ask: (dealId: string, question: string, dryRun = false) => api.post<RelayAskResult>(`${BASE}/deals/${dealId}/relay`, { question, dryRun }),
  // A: negotiation
  negotiation: (dealId: string) => api.get<TradeNegotiationView>(`${BASE}/deals/${dealId}/negotiation`),
  negotiate: (dealId: string, body: { side: TradeNegotiationSide; offer: number; dryRun?: boolean }) =>
    api.post<NegotiationResult>(`${BASE}/deals/${dealId}/negotiate`, body),

  // B: approvals
  approvals: (q: { status?: TradeApprovalStatus; dealId?: string; limit?: number } = {}) => api.get<TradeApproval[]>(`${BASE}/approvals`, clean(q)),
  requestApproval: (body: { dealId: string; trigger: string; contextLine: string; payload?: Record<string, unknown> }) =>
    api.post<TradeApproval>(`${BASE}/approvals`, body),
  decide: (approvalId: string, body: { decision: TradeApprovalDecision; counter?: number; note?: string }) =>
    api.post<{ approval: TradeApproval; executed: { ok: boolean; error?: string } | null }>(`${BASE}/approvals/${approvalId}/decide`, body),
  // B: close
  reconfirm: (dealId: string, body: { dryRun?: boolean } = {}) => api.post<ReconfirmResult>(`${BASE}/deals/${dealId}/reconfirm`, body),
  /** The vendor's reconfirm answer typed in by a person. */
  reconfirmReply: (dealId: string, body: { confirmed: boolean; rate?: number | null; stockQty?: number | null }) =>
    api.post<{ status: 'reconfirmed' | 'back_to_sourcing' | 'approval_requested'; approvalId?: string }>(`${BASE}/deals/${dealId}/reconfirm-reply`, body),
  close: (dealId: string, body: { dryRun?: boolean }) => api.post<CloseDealResult>(`${BASE}/deals/${dealId}/close`, body),
  payments: (dealId: string) => api.get<TradePayment[]>(`${BASE}/deals/${dealId}/payments`),
  /** A bank-transfer screenshot: creates an accounts verify task only (never marks paid). */
  paymentProof: (dealId: string, body: { media?: TradeMediaRef[]; note?: string | null; amount?: number | null }) =>
    api.post<{ taskIds: string[] }>(`${BASE}/deals/${dealId}/payment-proof`, body),
  sendPo: (dealId: string, body: { dryRun?: boolean }) => api.post<PoResult>(`${BASE}/deals/${dealId}/po`, body),
  // B: fulfilment
  shipment: (dealId: string) => api.get<TradeShipmentView>(`${BASE}/deals/${dealId}/shipment`),
  /** One QC photo as raw bytes → a media ref for the qc_photos action. */
  uploadQcPhoto: (dealId: string, file: File) =>
    api.post<TradeMediaRef>(`${BASE}/deals/${dealId}/qc-photo`, file, {
      params: { mimeType: file.type || 'image/jpeg', fileName: file.name },
      headers: { 'Content-Type': 'application/octet-stream' },
      timeout: 0,
    }),
  updateShipment: (dealId: string, body: TradeShipmentInput) => api.post<TradeShipmentResult>(`${BASE}/deals/${dealId}/shipment`, body),
  addComplaint: (dealId: string, body: { description: string; fault?: TradeComplaint['fault']; claimAmount?: number | null; notifyCustomer?: boolean }) =>
    api.post<{ complaint: TradeComplaint; late?: boolean; sent?: boolean }>(`${BASE}/deals/${dealId}/complaints`, body),
  // B: control
  today: () => api.get<TraderToday>(`${BASE}/today`),
  vendorScorecard: (vendorLeadId?: string) => api.get<TradeVendorScorecard[]>(`${BASE}/vendor-scorecard`, clean({ vendorLeadId })),
  opsSettings: () => api.get<TradingOpsSettings>(`${BASE}/ops-settings`),
  updateOpsSettings: (patch: Partial<Pick<TradingOpsSettings, 'briefEnabled' | 'briefHour' | 'transporterLeadIds'>>) =>
    api.patch<TradingOpsSettings>(`${BASE}/ops-settings`, patch),
  autonomySuggestions: () => api.get<TradeAutonomySuggestion[]>(`${BASE}/autonomy-suggestions`),
  razorpayKeys: (body: RazorpayKeysInput) =>
    api.post<{ keyId: string | null; hasSecret: boolean; hasWebhookSecret: boolean; webhookPath?: string }>(`${BASE}/razorpay-keys`, body),
};
