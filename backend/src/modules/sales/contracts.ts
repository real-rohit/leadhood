import type {
  SaleFormMapping,
  SaleItem,
  SaleSource,
  SaleStatus,
  SaleValueStanding,
} from '../../core/database/schema/sales.js';
import { completeItem } from './value/value-estimate.util.js';

export type {
  SaleFormMapping,
  SaleItem,
  SaleSource,
  SaleStatus,
  SaleValueStanding,
};

/** Org module switch (Super Admin → Modules, and Settings → Sales for the owner). Default off. */
export const SALES_MODULE_KEY = 'salesLedger';

/** Raised after any sale is written or changed (S2 / S3 / S4 / M0 can listen). */
export const SALE_RECORDED_EVENT = 'sales.sale_recorded';
export interface SaleRecordedEvent {
  organizationId: string;
  saleId: string;
  leadId: string | null;
  /** created | updated | cancelled | linked */
  change: 'created' | 'updated' | 'cancelled' | 'linked';
}

/** Raised by FormLeadLinkService (one emit line) when it links an entry to a lead after the save. */
export const OPS_SUBMISSION_LEAD_LINKED_EVENT =
  'operations.form.submission_lead_linked';
export interface OpsSubmissionLeadLinkedEvent {
  organizationId: string;
  submissionId: string;
  leadId: string;
}

/** Raised by LeadsService.markAsCustomer (one emit line) so the ledger hears every "mark as customer". */
export const LEAD_MARKED_CUSTOMER_EVENT = 'lead.marked_customer';
export interface LeadMarkedCustomerEvent {
  organizationId: string;
  leadId: string;
  userId: string | null;
  saleValue?: number | null;
  /** S3: asked for the amount, the person chose to skip it. */
  valueSkipped?: boolean;
  /** S3: where it was marked (rest / mcp / action_card). */
  via?: string;
}

// ───────────────────────────── Settings ─────────────────────────────

/** organizations.settings.sales */
export interface SalesSettings {
  /**
   * A linked sale entry marks the lead Won by itself. Off (owner question 12, safe default): the sale
   * raises a "mark Won" proposal that a person confirms.
   */
  autoMarkWon: boolean;
  /**
   * A sale on a lead that is already Won and already has a sale more than this many days older opens a
   * new deal on the same customer (a repeat sale). Closer sales belong to the same deal.
   */
  repeatSaleGapDays: number;
  /** Currency of manual sales and form entries. */
  defaultCurrency: string;
  /** Tell the owner when a sale marks a lead Won (or proposes it). Default on (owner 2026-11-24). */
  wonNoticeOn: boolean;
  /** Who hears it: the owner, or the owner and admins. */
  wonNoticeTo: WonNoticeTo;
  /** In-app only, or in-app plus WhatsApp from the default notifier number (when one is set). */
  wonNoticeChannel: WonNoticeChannel;
}

export const WON_NOTICE_TO = ['owner', 'owner_admins'] as const;
export type WonNoticeTo = (typeof WON_NOTICE_TO)[number];
export const WON_NOTICE_CHANNELS = ['inapp', 'inapp_whatsapp'] as const;
export type WonNoticeChannel = (typeof WON_NOTICE_CHANNELS)[number];

export const REPEAT_GAP_MIN = 1;
export const REPEAT_GAP_MAX = 365;

export const SALES_DEFAULTS: SalesSettings = {
  autoMarkWon: false,
  repeatSaleGapDays: 30,
  defaultCurrency: 'INR',
  wonNoticeOn: true,
  wonNoticeTo: 'owner',
  wonNoticeChannel: 'inapp_whatsapp',
};

export function resolveSalesSettings(raw: unknown): SalesSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const gap = Number(o.repeatSaleGapDays);
  const cur =
    typeof o.defaultCurrency === 'string' &&
    /^[A-Z]{3}$/.test(o.defaultCurrency)
      ? o.defaultCurrency
      : SALES_DEFAULTS.defaultCurrency;
  return {
    autoMarkWon: o.autoMarkWon === true,
    repeatSaleGapDays: Number.isFinite(gap)
      ? Math.min(REPEAT_GAP_MAX, Math.max(REPEAT_GAP_MIN, Math.round(gap)))
      : SALES_DEFAULTS.repeatSaleGapDays,
    defaultCurrency: cur,
    wonNoticeOn: o.wonNoticeOn !== false,
    wonNoticeTo: (WON_NOTICE_TO as readonly string[]).includes(
      o.wonNoticeTo as string,
    )
      ? (o.wonNoticeTo as WonNoticeTo)
      : SALES_DEFAULTS.wonNoticeTo,
    wonNoticeChannel: (WON_NOTICE_CHANNELS as readonly string[]).includes(
      o.wonNoticeChannel as string,
    )
      ? (o.wonNoticeChannel as WonNoticeChannel)
      : SALES_DEFAULTS.wonNoticeChannel,
  };
}

/**
 * Raised by SalesEffectsService when a sale marks a lead Won by itself ('won') or raises a
 * "mark Won" proposal ('proposed'). The won-notice module tells the owner (grouped, once per sale).
 */
export const SALE_WON_NOTICE_EVENT = 'sales.won_notice';
export interface SaleWonNoticeEvent {
  organizationId: string;
  saleId: string;
  leadId: string;
  mode: 'won' | 'proposed';
}

// ───────────────────────────── Drafts ─────────────────────────────

/** What a writer hands to SalesService.upsertFromSource. */
export interface SaleDraft {
  organizationId: string;
  source: SaleSource;
  sourceId: string;
  leadId?: string | null;
  saleDate: string; // YYYY-MM-DD
  value?: number | null;
  /** True when the value is a guess (S3: lot price × quantity). */
  valueEstimated?: boolean;
  currency?: string | null;
  paidAmount?: number | null;
  items?: SaleItem[];
  salespersonId?: string | null;
  salespersonName?: string | null;
  status?: SaleStatus;
  customerName?: string | null;
  customerPhone?: string | null;
  city?: string | null;
  notes?: string | null;
  metadata?: Record<string, unknown>;
  actorId?: string | null;
}

/** A primitive as text; objects and arrays give ''. */
export function scalar(v: unknown): string {
  return typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean'
    ? String(v)
    : '';
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = scalar(v)
    .replace(/[₹,\s]/g, '')
    .replace(/^rs\.?/i, '')
    .trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Value of a sale from its items: each item's amount, else quantity × rate. Null when nothing is known. */
export function itemsValue(
  items: SaleItem[] | undefined | null,
): number | null {
  if (!items?.length) return null;
  let total = 0;
  let known = false;
  for (const it of items) {
    const amount = num(it.amount);
    const q = num(it.quantity);
    const r = num(it.rate);
    if (amount !== null && amount > 0) {
      total += amount;
      known = true;
    } else if (q !== null && r !== null && q > 0 && r > 0) {
      total += q * r;
      known = true;
    }
  }
  return known ? round2(total) : null;
}

export function valueStandingOf(
  value: number | null | undefined,
  estimated?: boolean,
): SaleValueStanding {
  if (value === null || value === undefined || !(value > 0)) return 'missing';
  return estimated ? 'estimated' : 'exact';
}

/** YYYY-MM-DD in India time (the date a sale is booked on). */
export function dateIst(
  d: Date | string | null | undefined = new Date(),
): string {
  const t = d ? new Date(d) : new Date();
  const ms = Number.isNaN(t.getTime()) ? Date.now() : t.getTime();
  return new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/** A form answer as a date (YYYY-MM-DD), or null. Accepts ISO and dd/mm/yyyy. */
export function answerDate(v: unknown): string | null {
  if (!v) return null;
  const s = scalar(v).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (dmy)
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return null;
}

function text(v: unknown, max = 255): string | null {
  if (v === null || v === undefined) return null;
  const s = Array.isArray(v)
    ? v
        .map((x) => scalar(x))
        .filter(Boolean)
        .join(', ')
    : typeof v === 'object'
      ? scalar(
          (v as Record<string, unknown>).label ??
            (v as Record<string, unknown>).name ??
            (v as Record<string, unknown>).value,
        )
      : scalar(v);
  const t = s.trim();
  return t ? t.slice(0, max) : null;
}

/**
 * A form entry as a sale, through the form's sale mapping. Pure: lead matching and salesperson lookup
 * are the caller's job. Returns the parts the mapping points at; missing answers stay null.
 */
export function draftFromFormEntry(
  payload: Record<string, unknown>,
  mapping: SaleFormMapping,
  createdAt: Date | string,
): Omit<SaleDraft, 'organizationId' | 'source' | 'sourceId'> {
  const get = (k?: string | null) => (k ? payload[k] : undefined);
  const quantity = num(get(mapping.quantity));
  const rate = num(get(mapping.rate));
  const amount = num(get(mapping.amount));
  const item: SaleItem = completeItem({
    name: text(get(mapping.product)),
    lotRef: text(get(mapping.lotRef), 120),
    family: text(get(mapping.family), 160),
    quantity,
    unit: text(get(mapping.unit), 24) ?? mapping.fixedUnit ?? null,
    rate,
    amount,
  });
  const hasItem = Object.entries(item).some(
    ([k, v]) => k !== 'unit' && v !== null && v !== undefined,
  );
  const items = hasItem ? [item] : [];
  const value =
    amount !== null && amount > 0 ? round2(amount) : itemsValue(items);
  const cur = text(get(mapping.currency), 8)?.toUpperCase() ?? null;
  return {
    saleDate: answerDate(get(mapping.date)) ?? dateIst(createdAt),
    value,
    valueEstimated: false,
    currency:
      cur && /^[A-Z]{3}$/.test(cur)
        ? cur
        : mapping.fixedCurrency && /^[A-Z]{3}$/.test(mapping.fixedCurrency)
          ? mapping.fixedCurrency
          : undefined,
    items,
    salespersonName: text(get(mapping.salesperson)),
    status: mapping.status ?? 'booked',
    customerName: text(get(mapping.customerName)),
    customerPhone: text(get(mapping.phone), 50),
    city: text(get(mapping.city), 120),
    notes: text(get(mapping.notes), 2000),
  };
}

/** Trade deal stage → sale status, or null while the deal is not agreed yet. */
export function tradeStageToStatus(stage: string): SaleStatus | null {
  switch (stage) {
    case 'AGREED':
    case 'VENDOR_RECONFIRMED':
    case 'PI_SENT':
    case 'ADVANCE_PAID':
    case 'PO_SENT':
    case 'QC_PENDING':
    case 'QC_APPROVED':
      return 'booked';
    case 'DISPATCHED':
    case 'DELIVERED':
    case 'CLOSED':
      return 'dispatched';
    case 'LOST':
      return 'cancelled';
    default:
      return null;
  }
}

/** Proforma state → sale status, or null while it is not a sale (not accepted, nothing paid). */
export function proformaToStatus(p: {
  status: string;
  grandTotal: number;
  receivedTotal: number;
}): SaleStatus | null {
  if (p.status === 'cancelled' || p.status === 'revised') return 'cancelled';
  const paid = p.grandTotal > 0 && p.receivedTotal >= p.grandTotal;
  if (paid) return 'paid';
  if (p.status === 'accepted' || p.receivedTotal > 0) return 'booked';
  return null;
}

/**
 * Does this sale open a new deal on the same customer? Only when the lead is already Won and it already
 * has another live sale more than `gapDays` before (or after) this one. A sale on a Won lead with no
 * sale yet is that deal's sale.
 */
export function isRepeatSale(input: {
  leadStageKind: string | null;
  saleDate: string;
  otherSaleDates: string[];
  gapDays: number;
}): boolean {
  if (input.leadStageKind !== 'won') return false;
  if (!input.otherSaleDates.length) return false;
  const t = Date.parse(input.saleDate);
  if (Number.isNaN(t)) return false;
  const gapMs = input.gapDays * 86_400_000;
  // Repeat only when every other sale of the deal is far from this one.
  return input.otherSaleDates.every((d) => {
    const o = Date.parse(d);
    return Number.isNaN(o) ? true : Math.abs(t - o) > gapMs;
  });
}

// ───────────────────────────── Read side ─────────────────────────────

export interface SalesViewer {
  organizationId: string;
  userId: string;
  role: string;
}

export interface SalesListFilters {
  from?: string;
  to?: string;
  status?: string;
  source?: string;
  link?: 'linked' | 'unlinked';
  salespersonId?: string;
  customerId?: string;
  leadId?: string;
  family?: string;
  leadSource?: string;
  winState?: string;
  /** exact / estimated / missing (S3), or to_confirm = estimated or missing. */
  valueStanding?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export type SalesGroupBy =
  'period' | 'salesperson' | 'customer' | 'family' | 'leadSource';

export const SALES_GROUP_BYS: readonly SalesGroupBy[] = [
  'period',
  'salesperson',
  'customer',
  'family',
  'leadSource',
];
